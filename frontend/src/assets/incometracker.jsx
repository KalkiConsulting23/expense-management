import React, { useState, useEffect, useMemo } from 'react'

// ─────────────────────────────────────────────────────────────
//  INCOME TRACKER — one table per month, like the Project Tracker
//
//  For every project, every month:
//    This month        = the month's "To Be Received" (same maths as the Project Tracker:
//                        gross + GST − TDS, days from attendance) — or the invoice, if one was raised
//    Carried forward   = what was still unpaid at the end of last month
//    Total to receive  = this month + carried forward
//    Received          = paid invoices (in the month the payment came in)
//                        + "Received" typed in the Project Tracker for months without a paid invoice
//    Balance           = total to receive − received  → carried to the next month
// ─────────────────────────────────────────────────────────────

const CAL_MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const MONTH_FULL = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const FY_ORDER = [3,4,5,6,7,8,9,10,11,0,1,2]; // Apr → Mar
const API_BASE = import.meta.env.VITE_API_BASE || 'http://localhost:5000/api';
const GST_RATE = 0.18;
const HOURS_PER_DAY = 8;

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const fmt = (n) => {
  const v = round2(n);
  return (v < 0 ? '−₹' : '₹') + Math.abs(v).toLocaleString('en-IN', { maximumFractionDigits: 2 });
};
// Money in the project's own currency, e.g. "$1,250" (international projects)
const CURRENCY_SYMBOLS = { INR: '₹', USD: '$', EUR: '€', GBP: '£', AED: 'AED ', SGD: 'S$' };
const fmtCur = (n, cur) => {
  const sym = CURRENCY_SYMBOLS[cur] || `${cur || ''} `;
  return sym + round2(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
};
const numOr = (v, fallback) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? fallback : Number(v));

// FY start year for a calendar date (Jan–Mar belong to the previous FY)
const fyStartYearForDate = (calYear, monthIndex) => (monthIndex >= 3 ? calYear : calYear - 1);
const fyLabel = (fy) => `${fy}-${String((fy + 1) % 100).padStart(2, '0')}`;
const calYearInFY = (monthIndex, fy) => (monthIndex >= 3 ? fy : fy + 1);

function parseUTCDate(dateStr) {
  if (!dateStr) return null;
  const d = new Date(dateStr);
  if (isNaN(d)) return null;
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

// Is the project running at any point in this calendar month?
function isMonthActive(project, monthIndex, year) {
  const start = parseUTCDate(project.startDate);
  if (!start) return false;
  const end = parseUTCDate(project.endDate);
  const monthStart = new Date(year, monthIndex, 1);
  const monthEnd = new Date(year, monthIndex + 1, 0);
  if (monthEnd < start) return false;
  if (end && monthStart > end) return false;
  return true;
}

const isDomestic = (p) => (p.projectScope || 'domestic') === 'domestic';
const findBreakdown = (p, monthIndex, year) =>
  (p.monthlyBreakdowns || []).find(b => b.month === CAL_MONTHS[monthIndex] && Number(b.year) === Number(year));

// ─── Days worked come from the Attendance Tracker (project rows) ───
// Present / Late = 1 day, Half Day = 0.5, Absent / Leave = 0.
// For a project with several staff, days are added up (person-days).
const DAY_VALUE = { present: 1, late: 1, halfday: 0.5 };

// Mon–Fri in the month, minus company holidays
function workingDaysIn(year, monthIndex, holidaySet) {
  const dim = new Date(year, monthIndex + 1, 0).getDate();
  let n = 0;
  for (let d = 1; d <= dim; d++) {
    const wd = new Date(year, monthIndex, d).getDay();
    if (wd !== 0 && wd !== 6 && !holidaySet.has(d)) n++;
  }
  return n;
}

// /attendance/month response → { workingDays, byProject: { projectId: { days, staff:Set } } }
function summariseAttendance(data, year, monthIndex) {
  const holidaySet = new Set((data.holidays || []).map(h => Number(h.day)));
  const byProject = {};
  (data.projectAttendance || []).forEach(sheet => {
    const pid = String(sheet.projectId);
    const entry = byProject[pid] || (byProject[pid] = { days: 0, staff: new Set() });
    let personDays = 0;
    Object.values(sheet.days || {}).forEach(v => { personDays += DAY_VALUE[v && v.status] || 0; });
    entry.days += personDays;
    if (Object.keys(sheet.days || {}).length) entry.staff.add(String(sheet.staffId));
  });
  return { workingDays: workingDaysIn(year, monthIndex, holidaySet), byProject };
}

// Everything shown in one row: project p in one month.
// att = summariseAttendance(...) for that month (null while loading).
// `over` lets the editor preview unsaved values (Received, exchange rate).
function computeRow(p, monthIndex, year, att, over = {}) {
  const bd = findBreakdown(p, monthIndex, year) || {};
  const type = (p.projectType || 'monthly').toLowerCase();
  const domestic = isDomestic(p);
  // New international projects keep their rate in their own currency; each month has its own ₹ rate
  const foreign = !domestic && Boolean(p.amountsInForeignCurrency);
  const currency = p.currency || 'INR';
  const loaded = Boolean(att);

  // Staff on the project this month: assigned now + anyone with attendance on it
  const stats = (att && att.byProject[String(p._id)]) || { days: 0, staff: new Set() };
  const staffIds = new Set([...(p.assignedStaff || []).map(String), ...stats.staff]);
  const staffCount = staffIds.size;
  const days = round2(stats.days);                  // person-days worked
  const workingDays = att ? att.workingDays : 0;

  let rate = 0, hoursPerDay = HOURS_PER_DAY, gross = 0, fullMonth = false;
  if (type === 'monthly') {
    const expected = Number(p.expectedAmount) || 0;
    if (staffCount === 0) {
      gross = expected;                              // nobody to take attendance from → full amount
      fullMonth = true;
    } else {
      gross = workingDays > 0 ? expected * days / (workingDays * staffCount) : 0;
    }
  } else if (type === 'daily') {
    rate = numOr(bd.dailyRate, Number(p.defaultDailyRate) || 0);
    gross = rate * days;
  } else {
    rate = numOr(bd.hourlyRate, Number(p.defaultHourlyRate) || 0);
    gross = rate * days * hoursPerDay;
  }

  // International: gross so far is in the project's currency → turn it into ₹ with this month's rate
  const grossForeign = foreign ? gross : null;
  const fxRate = foreign ? numOr(over.fxRate, numOr(bd.fxRate, numOr(p.defaultFxRate, 0))) : 1;
  const needsRate = foreign && !(fxRate > 0);
  if (foreign) gross = needsRate ? 0 : gross * fxRate;

  const gstOn = Boolean(p.gstApplicable);                 // domestic and international
  const tdsPercent = Number(p.tdsPercent) || 0;           // set on the project, not per month
  const gst = gstOn ? gross * GST_RATE : 0;
  const invoice = gross + gst;
  const tds = gross * tdsPercent / 100;
  const toReceive = gross + gst - tds;
  const received = numOr(over.paid, numOr(bd.paid, 0));
  const hasReceived = received > 0;

  return {
    type, domestic, gstOn, rate, days, hoursPerDay, tdsPercent,
    foreign, currency, fxRate, needsRate, grossForeign: grossForeign === null ? null : round2(grossForeign),
    loaded, staffCount, workingDays, fullMonth,
    gross: round2(gross), gst: round2(gst), invoice: round2(invoice),
    tds: round2(tds), toReceive: round2(toReceive), received: round2(received),
    deduction: hasReceived ? round2(toReceive - received) : null,
    saved: Boolean(findBreakdown(p, monthIndex, year)),
    savedAmt: bd.amt !== undefined ? round2(bd.amt) : null,
  };
}


// Months as one number so they're easy to step through: 2026*12 + 10 = Nov 2026
const mKey = (year, month) => year * 12 + month
const fromKey = (k) => ({ year: Math.floor(k / 12), month: k % 12 })

// Paid invoice → ₹ received, and the month it came in
const invoiceInr = (inv, amount) => (inv.currency && inv.currency !== 'INR' ? amount * (Number(inv.fxRate) || 0) : amount)
const monthOfIso = (iso) => {
  const [y, m] = String(iso || '').split('-').map(Number)
  return y && m ? mKey(y, m - 1) : null
}
const fmtDay = (iso) => {
  const [y, m, d] = String(iso || '').split('-').map(Number)
  return y ? `${d} ${CAL_MONTHS[m - 1]} ${y}` : ''
}
// Money has come in for this invoice (in full or in part)
const hasPayment = (inv) => inv.status !== 'cancelled' && Boolean(inv.paidDate) && Number(inv.amountPaid) > 0
// What the customer is expected to pay for an invoice (total − TDS they keep), in ₹
const invoiceDue = (inv) => round2(invoiceInr(inv, (Number(inv.total) || 0) - (inv.status === 'paid' ? Number(inv.amountWithheld) || 0 : Number(inv.tdsAmount) || 0)))

// The month the work was done for an invoice (set on the invoice) — e.g. invoice raised in
// December for November's work → November. Falls back to the invoice date if no month is set.
const workMonthOf = (inv) => {
  if (inv.month !== null && inv.month !== undefined && inv.month !== '' && inv.year) {
    return { month: Number(inv.month), year: Number(inv.year), fromInvoiceDate: false }
  }
  const k = monthOfIso(inv.invoiceDate)
  return k === null ? null : { ...fromKey(k), fromInvoiceDate: true }
}
const workLabel = (inv, short = false) => {
  const w = workMonthOf(inv)
  if (!w) return 'Not set'
  return `${(short ? CAL_MONTHS : MONTH_FULL)[w.month]} ${w.year}`
}

// Does this project need attendance to work out its amount this month?
const needsAttendance = (p) => (p.projectType || 'monthly').toLowerCase() !== 'monthly' || (p.assignedStaff || []).length > 0

// Coloured initials box for each project / customer row
const AVATAR_COLORS = [
  ['#eef2ff', '#4338ca'], ['#f0fdf4', '#15803d'], ['#fff7ed', '#c2410c'],
  ['#fdf2f8', '#be185d'], ['#ecfeff', '#0e7490'], ['#f5f3ff', '#6d28d9'],
]
const initialsOf = (name) =>
  String(name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?'
const avatarOf = (name) => {
  const s = String(name || '')
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0
  return AVATAR_COLORS[h % AVATAR_COLORS.length]
}

const Incometracker = () => {
  const now = new Date()
  const [projects, setProjects] = useState([])
  const [invoices, setInvoices] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [view, setView] = useState(`m-${now.getFullYear()}-${now.getMonth()}`)
  const [attByMonth, setAttByMonth] = useState({}) // "2026-10" → { status, summary }
  const [detail, setDetail] = useState(null)       // { r, year, month } → "Received" details popup

  // Esc closes the details popup
  useEffect(() => {
    if (!detail) return
    const onKey = (e) => { if (e.key === 'Escape') setDetail(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [detail])

  // ─── Load projects + invoices (again whenever you come back to this tab) ───
  const [reloadTick, setReloadTick] = useState(0)
  useEffect(() => {
    const onShow = () => { if (document.visibilityState === 'visible') setReloadTick(t => t + 1) }
    document.addEventListener('visibilitychange', onShow)
    window.addEventListener('focus', onShow)
    return () => { document.removeEventListener('visibilitychange', onShow); window.removeEventListener('focus', onShow) }
  }, [])
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const [res, invRes] = await Promise.all([
          fetch(`${API_BASE}/project/all`),
          fetch(`${API_BASE}/invoices/all`).catch(() => null),
        ])
        if (!res.ok) throw new Error(`Request failed (${res.status})`)
        const data = await res.json()
        const invData = invRes && invRes.ok ? await invRes.json().catch(() => []) : []
        if (!cancelled) {
          setProjects(Array.isArray(data) ? data : [])
          setInvoices((Array.isArray(invData) ? invData : []).filter(i => i.status !== 'cancelled' && i.status !== 'draft')) // drafts aren't billed until confirmed
        }
      } catch (err) {
        if (!cancelled) setError(err.message)
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [reloadTick])

  // ─── Month picker (earliest project start → latest end / today), grouped by FY ───
  const monthOptions = useMemo(() => {
    let min = mKey(now.getFullYear(), now.getMonth()), max = min
    projects.forEach(p => {
      const s = parseUTCDate(p.startDate), e = parseUTCDate(p.endDate)
      if (s) min = Math.min(min, mKey(s.getFullYear(), s.getMonth()))
      if (e) max = Math.max(max, mKey(e.getFullYear(), e.getMonth()))
    })
    invoices.forEach(inv => { const k = monthOfIso(inv.paidDate); if (k !== null) max = Math.max(max, k) })
    const byFY = {}
    for (let k = min; k <= max; k++) {
      const { year, month } = fromKey(k)
      const fy = fyStartYearForDate(year, month)
      ;(byFY[fy] = byFY[fy] || []).push({ year, month })
    }
    return Object.keys(byFY).map(Number).sort((a, b) => b - a).map(fy => ({ fy, months: byFY[fy] }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects, invoices])

  const monthsInView = useMemo(() => {
    if (view.startsWith('fy-')) {
      const fy = Number(view.slice(3))
      return FY_ORDER.map(m => ({ year: calYearInFY(m, fy), month: m }))
    }
    const [, y, m] = view.split('-')
    return [{ year: Number(y), month: Number(m) }]
  }, [view])

  // Balances build up from the first month any project started, up to the last month on screen
  const range = useMemo(() => {
    let start = null
    projects.forEach(p => {
      const s = parseUTCDate(p.startDate)
      if (s) start = start === null ? mKey(s.getFullYear(), s.getMonth()) : Math.min(start, mKey(s.getFullYear(), s.getMonth()))
    })
    invoices.forEach(inv => {
      const k = inv.month !== null && inv.month !== undefined && inv.year ? mKey(inv.year, inv.month) : monthOfIso(inv.invoiceDate)
      if (k !== null) start = start === null ? k : Math.min(start, k)
    })
    const end = Math.max(...monthsInView.map(({ year, month }) => mKey(year, month)))
    return { start: start === null ? end : Math.min(start, end), end }
  }, [projects, invoices, monthsInView])

  // ─── Attendance for every month that needs it (days worked → amount) ───
  useEffect(() => {
    for (let k = range.start; k <= range.end; k++) {
      const { year, month } = fromKey(k)
      const key = `${year}-${month}`
      if (attByMonth[key]) continue
      if (!projects.some(p => isMonthActive(p, month, year) && needsAttendance(p))) continue
      setAttByMonth(a => ({ ...a, [key]: { status: 'loading' } }))
      fetch(`${API_BASE}/attendance/month?year=${year}&month=${month}`)
        .then(r => { if (!r.ok) throw new Error('bad status'); return r.json() })
        .then(data => setAttByMonth(a => ({ ...a, [key]: { status: 'ok', summary: summariseAttendance(data, year, month) } })))
        .catch(() => setAttByMonth(a => ({ ...a, [key]: { status: 'error' } })))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range, projects])

  // ─── The ledger: every project (and customer without a project), month by month ───
  const ledger = useMemo(() => {
    const projectIds = new Set(projects.map(p => String(p._id)))
    // Invoices for a project month (not cancelled)
    const invoiceFor = {}
    invoices.forEach(inv => {
      if (inv.projectId && inv.month !== null && inv.month !== undefined && inv.year) invoiceFor[`${inv.projectId}|${inv.month}|${inv.year}`] = inv
    })
    // Any payment counts — paid in full or part paid (an invoice keeps the date the money came in)
    const paidInvoices = invoices.filter(hasPayment)

    const entities = []

    projects.forEach(p => {
      const pid = String(p._id)
      const myPaid = paidInvoices.filter(inv => String(inv.projectId) === pid)
      entities.push({
        id: pid, name: p.projectName || 'Untitled', type: (p.projectType || 'monthly').toLowerCase(),
        intl: !isDomestic(p), currency: p.currency,
        monthData: (k) => {
          const { year, month } = fromKey(k)
          const inv = invoiceFor[`${pid}|${month}|${year}`]
          let due = 0, pending = false, source = ''
          if (inv) { due = invoiceDue(inv); source = `Invoice ${inv.invoiceNumber}` }
          else if (isMonthActive(p, month, year)) {
            const a = attByMonth[`${year}-${month}`]
            const bd = findBreakdown(p, month, year)
            if (needsAttendance(p) && (!a || a.status === 'loading')) { pending = true; due = bd ? Number(bd.amt) || 0 : 0 }
            else if (needsAttendance(p) && a.status === 'error') { due = bd ? Number(bd.amt) || 0 : 0; source = 'saved amount' }
            else due = computeRow(p, month, year, a && a.summary).toReceive
          }
          // Received: "Received" typed in the Project Tracker, unless a paid invoice covers that month …
          const bd = findBreakdown(p, month, year)
          const coveredByInvoice = inv && hasPayment(inv)
          const typed = !coveredByInvoice && bd ? Number(bd.paid) || 0 : 0
          // … plus paid invoices whose payment came in this month
          const invs = myPaid.filter(i => monthOfIso(i.paidDate) === k)
          const received = round2(typed + invs.reduce((s, i) => s + invoiceInr(i, Number(i.amountPaid) || 0), 0))
          return { due: round2(due), received, invoices: invs, typed: round2(typed), pending, source, active: isMonthActive(p, month, year) }
        },
      })
    })

    // Invoices not linked to a project → one row per customer
    const byCustomer = {}
    invoices.filter(inv => !inv.projectId || !projectIds.has(String(inv.projectId))).forEach(inv => {
      const key = String(inv.customerId || inv.buyer?.legalName || 'other')
      ;(byCustomer[key] = byCustomer[key] || { name: inv.buyer?.legalName || 'Customer', list: [] }).list.push(inv)
    })
    Object.entries(byCustomer).forEach(([key, c]) => {
      entities.push({
        id: `cust-${key}`, name: c.name, type: 'invoice', intl: false,
        monthData: (k) => {
          const dueInvs = c.list.filter(inv => (inv.month !== null && inv.month !== undefined && inv.year ? mKey(inv.year, inv.month) : monthOfIso(inv.invoiceDate)) === k)
          const invs = c.list.filter(inv => hasPayment(inv) && monthOfIso(inv.paidDate) === k)
          return {
            due: round2(dueInvs.reduce((s, inv) => s + invoiceDue(inv), 0)),
            received: round2(invs.reduce((s, i) => s + invoiceInr(i, Number(i.amountPaid) || 0), 0)),
            invoices: invs, typed: 0, pending: false, source: dueInvs.map(i => `Invoice ${i.invoiceNumber}`).join(', '), active: dueInvs.length > 0,
          }
        },
      })
    })

    // Walk the months, carrying each balance forward
    const byMonth = {} // monthKey → rows
    entities.forEach(e => {
      let balance = 0
      for (let k = range.start; k <= range.end; k++) {
        const d = e.monthData(k)
        const carried = round2(balance)
        const total = round2(carried + d.due)
        balance = round2(total - d.received)
        const show = d.active || Math.abs(carried) >= 0.5 || d.received !== 0 || d.due !== 0
        if (show) (byMonth[k] = byMonth[k] || []).push({ e, ...d, carried, total, balance })
      }
    })
    return byMonth
  }, [projects, invoices, attByMonth, range])

  const tables = monthsInView.map(({ year, month }) => {
    const rows = (ledger[mKey(year, month)] || []).slice().sort((a, b) => a.e.name.localeCompare(b.e.name))
    const sum = (f) => round2(rows.reduce((s, r) => s + (r[f] || 0), 0))
    return {
      year, month, rows,
      totals: { due: sum('due'), carried: sum('carried'), total: sum('total'), received: sum('received'), balance: sum('balance') },
      pending: rows.some(r => r.pending),
    }
  }).filter(t => view.startsWith('m-') || t.rows.length > 0)

  // Chips: for what's on screen
  const chips = {
    due: round2(tables.reduce((s, t) => s + t.totals.due, 0)),
    received: round2(tables.reduce((s, t) => s + t.totals.received, 0)),
    outstanding: tables.length ? tables[tables.length - 1].totals.balance : 0,
  }

  const stepMonth = (delta) => {
    const [, y, m] = view.startsWith('m-') ? view.split('-') : ['', now.getFullYear(), now.getMonth()]
    const d = new Date(Number(y), Number(m) + delta, 1)
    setView(`m-${d.getFullYear()}-${d.getMonth()}`)
  }

  // KPI banner: which period is on screen, and how many projects/customers appear in it
  const periodLabel = view.startsWith('fy-')
    ? `FY ${fyLabel(Number(view.slice(3)))}`
    : (() => { const [, y, m] = view.split('-'); return `${MONTH_FULL[Number(m)]} ${y}` })()
  const projectCount = new Set(tables.flatMap(t => t.rows.map(r => r.e.id))).size

  const balanceCell = (v) => (Math.abs(v) < 0.5
    ? <span className="it-ok">✓ Settled</span>
    : v < 0 ? <span className="it-adv" title="Received more than was due — counts against next month">Advance {fmt(-v)}</span>
    : <span className="it-due">{fmt(v)}</span>)

  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@500;600&display=swap');
        .it-wrap, .it-wrap * { box-sizing: border-box; }
        .it-wrap {
          font-family: 'Inter', -apple-system, sans-serif; color: #0f172a; background: #f8fafc; min-height: 100vh; width: 100%;
          padding: clamp(16px,2.2vw,32px) clamp(14px,2.4vw,36px) 60px;
        }

        /* Header */
        .it-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-bottom: 22px; }
        .it-eyebrow { font-size: 11px; font-weight: 700; letter-spacing: .8px; text-transform: uppercase; color: #4f46e5; margin-bottom: 6px; }
        .it-eyebrow span { color: #94a3b8; margin: 0 6px; }
        .it-title { font-size: clamp(24px,2.4vw,32px); font-weight: 800; letter-spacing: -.6px; margin: 0 0 6px; }
        .it-sub { font-size: 13.5px; color: #64748b; margin: 0; max-width: 760px; line-height: 1.5; }
        .it-filter { display: inline-flex; align-items: center; gap: 8px; padding: 6px; background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; box-shadow: 0 1px 2px rgba(15,23,42,.04); }
        .it-nav { width: 38px; height: 38px; border-radius: 10px; border: 1px solid #e2e8f0; background: #fff; color: #334155; font-size: 17px; font-weight: 600; cursor: pointer; transition: all .13s; }
        .it-nav:hover:not(:disabled) { background: #eef2ff; border-color: #c7d2fe; color: #4338ca; }
        .it-nav:disabled { opacity: .35; cursor: default; }
        .it-select-wrap { position: relative; }
        .it-select-wrap svg { position: absolute; right: 12px; top: 50%; transform: translateY(-50%); color: #64748b; pointer-events: none; }
        .it-select {
          appearance: none; -webkit-appearance: none; height: 38px; border-radius: 10px; border: 1px solid #cbd5e1; background: #fff; color: #0f172a;
          font: inherit; font-size: 13.5px; font-weight: 600; padding: 0 36px 0 14px; cursor: pointer; min-width: 220px; outline: none;
        }
        .it-select:focus { border-color: #6366f1; box-shadow: 0 0 0 4px rgba(99,102,241,.12); }

        /* KPI banner */
        .it-kpi {
          display: flex; align-items: stretch; flex-wrap: wrap; border-radius: 20px; padding: 22px 8px; margin-bottom: 24px;
          background: linear-gradient(90deg,#1e1b4b 0%,#312e81 55%,#3730a3 100%); color: #fff; box-shadow: 0 12px 30px rgba(49,46,129,.25);
        }
        .it-kpi-item { flex: 1 1 170px; padding: 4px 22px; border-right: 1px solid rgba(255,255,255,.12); }
        .it-kpi-lbl { font-size: 10.5px; font-weight: 700; letter-spacing: .8px; text-transform: uppercase; color: #c7d2fe; }
        .it-kpi-val { font-size: clamp(20px,2vw,26px); font-weight: 800; letter-spacing: -.5px; margin-top: 6px; font-variant-numeric: tabular-nums; }
        .it-kpi-val.green { color: #86efac; } .it-kpi-val.amber { color: #fcd34d; } .it-kpi-val.sky { color: #7dd3fc; }
        .it-kpi-note { font-size: 11.5px; color: #a5b4fc; margin-top: 3px; }
        .it-kpi-pills { display: flex; flex-direction: column; justify-content: center; gap: 8px; padding: 0 22px; }
        .it-kpi-pill { padding: 6px 12px; border-radius: 999px; background: rgba(255,255,255,.1); border: 1px solid rgba(255,255,255,.18); font-size: 12px; font-weight: 600; white-space: nowrap; text-align: center; }

        /* Month cards */
        .it-card { margin-bottom: 24px; border-radius: 20px; border: 1px solid #e2e8f0; overflow: hidden; background: #fff; box-shadow: 0 1px 3px rgba(15,23,42,.04); }
        .it-card-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 16px 22px; border-bottom: 1px solid #e2e8f0; flex-wrap: wrap; }
        .it-card-left { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
        .it-card-cal { width: 42px; height: 42px; border-radius: 12px; background: #eef2ff; border: 1px solid #e0e7ff; color: #4338ca; display: flex; flex-direction: column; align-items: center; justify-content: center; line-height: 1; }
        .it-card-cal b { font-size: 9.5px; font-weight: 800; letter-spacing: .6px; text-transform: uppercase; }
        .it-card-cal span { font-size: 11px; font-weight: 600; color: #6366f1; margin-top: 3px; }
        .it-card-title { font-size: 17px; font-weight: 800; letter-spacing: -.3px; }
        .it-card-sub { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; color: #475569; background: #f1f5f9; border-radius: 999px; padding: 3px 10px; margin-top: 4px; }
        .it-card-sums { display: flex; gap: 8px; flex-wrap: wrap; }
        .it-sum { padding: 6px 12px; border-radius: 10px; border: 1px solid #e2e8f0; background: #f8fafc; font-size: 11px; font-weight: 600; color: #64748b; text-transform: uppercase; letter-spacing: .4px; }
        .it-sum b { display: block; font-size: 13.5px; text-transform: none; letter-spacing: 0; color: #0f172a; margin-top: 1px; font-variant-numeric: tabular-nums; }
        .it-sum.rec b { color: #15803d; } .it-sum.bal b { color: #b91c1c; }
        .it-scroll { overflow-x: auto; }
        .it-scroll::-webkit-scrollbar { height: 8px; }
        .it-scroll::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 4px; }
        table.it-table { border-collapse: collapse; width: 100%; white-space: nowrap; }
        .it-table th { background: #f8fafc; color: #64748b; font-size: 10.5px; font-weight: 700; letter-spacing: .6px; text-transform: uppercase; padding: 12px 18px; border-bottom: 1px solid #e2e8f0; text-align: right; }
        .it-table th .sub { display: block; font-size: 10px; font-weight: 500; text-transform: none; color: #94a3b8; letter-spacing: 0; margin-top: 3px; }
        .it-table th.left, .it-table td.left { text-align: left; }
        .it-table td { padding: 14px 18px; border-bottom: 1px solid #f1f5f9; font-size: 13px; color: #334155; text-align: right; font-variant-numeric: tabular-nums; vertical-align: middle; }
        .it-table tbody tr:hover td { background: #fafbff; }
        .it-who { display: flex; align-items: center; gap: 12px; min-width: 220px; }
        .it-av { width: 38px; height: 38px; border-radius: 11px; display: flex; align-items: center; justify-content: center; font-size: 12.5px; font-weight: 800; flex-shrink: 0; }
        .it-name { font-weight: 700; font-size: 13.5px; color: #0f172a; }
        .it-tags { display: flex; gap: 5px; flex-wrap: wrap; margin-top: 4px; }
        .it-tag { display: inline-block; font-size: 9.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .3px; padding: 2px 7px; border-radius: 999px; background: #eef2ff; border: 1px solid #e0e7ff; color: #4338ca; }
        .it-tag.intl { background: #f0f9ff; border-color: #bae6fd; color: #0369a1; }
        .it-tag.ended { background: #f1f5f9; border-color: #e2e8f0; color: #64748b; }
        .it-small { display: block; font-size: 11px; color: #94a3b8; margin-top: 3px; font-weight: 500; }
        .it-muted { color: #cbd5e1; }
        .it-carry { color: #b45309; font-weight: 600; }
        .it-total { font-weight: 800; color: #4338ca; }
        .it-rec { color: #15803d; font-weight: 700; }
        .it-due { display: inline-block; color: #b91c1c; font-weight: 700; background: #fef2f2; border: 1px solid #fecaca; border-radius: 999px; padding: 3px 10px; }
        .it-ok { display: inline-block; color: #15803d; font-weight: 700; background: #dcfce7; border-radius: 999px; padding: 3px 10px; font-size: 12px; }
        .it-adv { display: inline-block; color: #0369a1; font-weight: 700; background: #f0f9ff; border: 1px solid #bae6fd; border-radius: 999px; padding: 3px 10px; font-size: 12px; }
        .it-foot td { background: #f8fafc; font-weight: 800; color: #0f172a; border-top: 2px solid #c7d2fe; border-bottom: none; }
        .it-foot td.left { color: #4338ca; text-transform: uppercase; font-size: 11.5px; letter-spacing: .6px; }
        .it-empty { padding: 52px 20px; text-align: center; color: #64748b; font-size: 14px; }
        .it-err { color: #b91c1c; }
        .it-spin { width: 28px; height: 28px; border: 2.5px solid #e2e8f0; border-top-color: #4f46e5; border-radius: 50%; animation: itSpin .7s linear infinite; margin: 0 auto 12px; }
        @keyframes itSpin { to { transform: rotate(360deg); } }
        .it-legend { margin: 4px auto 0; max-width: 980px; font-size: 11.5px; color: #94a3b8; text-align: center; line-height: 1.7; }
        .it-rec-btn { all: unset; cursor: pointer; display: inline-flex; flex-direction: column; align-items: flex-end; gap: 2px; padding: 4px 8px; margin: -4px -8px; border-radius: 9px; color: #15803d; font-weight: 700; }
        .it-rec-btn:hover { background: #f0fdf4; box-shadow: inset 0 0 0 1px #bbf7d0; }
        .it-rec-btn:hover > span:first-child { text-decoration: underline; text-underline-offset: 3px; }
        .it-rec-btn:focus-visible { outline: 2px solid #86efac; }
        .it-work { font-size: 10.5px; font-weight: 600; color: #6366f1; }

        .it-ov { position: fixed; inset: 0; z-index: 1000; background: rgba(15,23,42,.45); backdrop-filter: blur(3px); display: flex; align-items: center; justify-content: center; padding: 20px; animation: itFade .15s ease; }
        .it-pop { width: 100%; max-width: 640px; max-height: 88vh; display: flex; flex-direction: column; background: #fff; border-radius: 18px; border: 1px solid #e2e8f0; box-shadow: 0 24px 60px rgba(15,23,42,.25); overflow: hidden; animation: itPop .18s ease; font-family: 'Inter', -apple-system, sans-serif; color: #18181b; }
        .it-pop * { box-sizing: border-box; }
        .it-pop-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; padding: 18px 22px; background: linear-gradient(135deg,#f8fafc,#eef2ff); border-bottom: 1px solid #e2e8f0; }
        .it-pop-eyebrow { font-size: 10.5px; font-weight: 700; letter-spacing: .6px; text-transform: uppercase; color: #4f46e5; }
        .it-pop-title { font-size: 17px; font-weight: 700; margin-top: 3px; }
        .it-pop-sub { font-size: 12px; color: #64748b; margin-top: 3px; }
        .it-x { width: 32px; height: 32px; flex-shrink: 0; border-radius: 9px; border: 1px solid #e2e8f0; background: #fff; color: #475569; font-size: 16px; cursor: pointer; }
        .it-x:hover { background: #f1f5f9; }
        .it-pop-body { padding: 16px 22px; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; }
        .it-pay { border: 1px solid #e2e8f0; border-radius: 14px; padding: 14px 16px; }
        .it-pay-top { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
        .it-pay-no { font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 12.5px; font-weight: 600; color: #334155; }
        .it-pay-amt { font-size: 16px; font-weight: 700; color: #15803d; font-variant-numeric: tabular-nums; }
        .it-pay-amt small { display: block; text-align: right; font-size: 10.5px; font-weight: 500; color: #94a3b8; }
        .it-workbox { margin-top: 12px; display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 10px; background: #eef2ff; border: 1px solid #e0e7ff; }
        .it-workbox-ic { width: 30px; height: 30px; border-radius: 8px; background: #fff; border: 1px solid #c7d2fe; display: flex; align-items: center; justify-content: center; font-size: 14px; }
        .it-workbox-lbl { font-size: 10px; font-weight: 700; letter-spacing: .5px; text-transform: uppercase; color: #6366f1; }
        .it-workbox-val { font-size: 14px; font-weight: 700; color: #312e81; }
        .it-workbox-note { font-size: 10.5px; color: #6b7280; font-weight: 400; margin-left: 6px; }
        .it-pay-grid { margin-top: 10px; display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
        .it-pay-grid div { font-size: 12.5px; font-weight: 600; color: #334155; }
        .it-pay-grid span { display: block; font-size: 10px; font-weight: 600; letter-spacing: .4px; text-transform: uppercase; color: #94a3b8; margin-bottom: 2px; }
        .it-pop-foot { display: flex; justify-content: space-between; align-items: center; padding: 14px 22px; border-top: 1px solid #e2e8f0; background: #f8fafc; font-size: 13px; font-weight: 600; }
        .it-pop-foot b { color: #15803d; font-size: 15px; }
        @keyframes itFade { from { opacity: 0 } to { opacity: 1 } }
        @keyframes itPop { from { opacity: 0; transform: translateY(8px) scale(.98) } to { opacity: 1; transform: none } }
        @media (max-width: 560px) { .it-pay-grid { grid-template-columns: 1fr 1fr; } }
        @media (max-width: 720px) { .it-select { min-width: 0; width: 100%; } .it-select-wrap { flex: 1; } .it-filter { width: 100%; } .it-kpi-item { border-right: none; padding: 8px 18px; } .it-kpi-pills { flex-direction: row; flex-wrap: wrap; padding: 8px 18px 0; } }
      `}</style>

      <div className="it-wrap">
        <div className="it-head">
          <div>
            <div className="it-eyebrow">Finance<span>/</span>Income Tracker</div>
            <h2 className="it-title">Received vs To Be Received</h2>
            <p className="it-sub">
              Each month: what's due for the month, what's still unpaid from earlier months (carried forward), and what came in.
              Whatever isn't received is carried to the next month.
            </p>
          </div>
          <div className="it-filter">
            <button className="it-nav" onClick={() => stepMonth(-1)} disabled={!view.startsWith('m-')} aria-label="Previous month">‹</button>
            <div className="it-select-wrap">
              <select className="it-select" value={view} onChange={e => setView(e.target.value)} aria-label="Select month">
                {monthOptions.map(({ fy, months }) => (
                  <optgroup key={fy} label={`FY ${fyLabel(fy)}`}>
                    <option value={`fy-${fy}`}>All months · FY {fyLabel(fy)}</option>
                    {months.map(({ year, month }) => (
                      <option key={`${year}-${month}`} value={`m-${year}-${month}`}>{MONTH_FULL[month]} {year}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9" /></svg>
            </div>
            <button className="it-nav" onClick={() => stepMonth(1)} disabled={!view.startsWith('m-')} aria-label="Next month">›</button>
          </div>
        </div>

        {!loading && !error && (
          <div className="it-kpi">
            <div className="it-kpi-item">
              <div className="it-kpi-lbl">Due this period</div>
              <div className="it-kpi-val">{fmt(chips.due)}</div>
              <div className="it-kpi-note">{periodLabel}</div>
            </div>
            <div className="it-kpi-item">
              <div className="it-kpi-lbl">Received</div>
              <div className="it-kpi-val green">{fmt(chips.received)}</div>
              <div className="it-kpi-note">came in during the period</div>
            </div>
            <div className="it-kpi-item">
              <div className="it-kpi-lbl">Outstanding</div>
              <div className={`it-kpi-val ${chips.outstanding < 0 ? 'sky' : 'amber'}`}>{fmt(chips.outstanding)}</div>
              <div className="it-kpi-note">balance carried to the next month</div>
            </div>
            <div className="it-kpi-pills">
              <span className="it-kpi-pill">🗓 {periodLabel}</span>
              <span className="it-kpi-pill">{projectCount} project{projectCount !== 1 ? 's' : ''}</span>
            </div>
          </div>
        )}

        {loading ? (
          <div className="it-card"><div className="it-empty"><div className="it-spin" />Loading…</div></div>
        ) : error ? (
          <div className="it-card"><div className="it-empty it-err">Failed to load: {error}</div></div>
        ) : tables.length === 0 ? (
          <div className="it-card"><div className="it-empty">Nothing due or received in this period.</div></div>
        ) : tables.map(t => (
          <div key={`${t.year}-${t.month}`} className="it-card">
            <div className="it-card-head">
              <div className="it-card-left">
                <div className="it-card-cal"><b>{CAL_MONTHS[t.month]}</b><span>{t.year}</span></div>
                <div>
                  <div className="it-card-title">{MONTH_FULL[t.month]} {t.year}</div>
                  <div className="it-card-sub">
                    {t.rows.length} project{t.rows.length !== 1 ? 's' : ''}
                    {t.pending && ' · loading attendance…'}
                  </div>
                </div>
              </div>
              {t.rows.length > 0 && (
                <div className="it-card-sums">
                  <span className="it-sum">Total to receive<b>{fmt(t.totals.total)}</b></span>
                  <span className="it-sum rec">Received<b>{fmt(t.totals.received)}</b></span>
                  <span className="it-sum bal">Balance<b>{fmt(t.totals.balance)}</b></span>
                </div>
              )}
            </div>
            {t.rows.length === 0 ? (
              <div className="it-empty">Nothing due or received in {MONTH_FULL[t.month]} {t.year}.</div>
            ) : (
              <div className="it-scroll">
                <table className="it-table">
                  <thead>
                    <tr>
                      <th className="left">Project</th>
                      <th>This Month<span className="sub">to be received for the month</span></th>
                      <th>Carried Forward<span className="sub">unpaid from earlier months</span></th>
                      <th>Total To Be Received<span className="sub">this month + carried</span></th>
                      <th>Received<span className="sub">came in this month</span></th>
                      <th>Balance<span className="sub">carried to next month</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {t.rows.map(r => {
                      const tip = [
                        ...r.invoices.map(i => `🧾 ${i.invoiceNumber} · ${fmt(invoiceInr(i, Number(i.amountPaid) || 0))} received ${fmtDay(i.paidDate)} · work for ${workLabel(i)}`),
                        r.typed ? `${fmt(r.typed)} entered as Received in the Project Tracker` : '',
                      ].filter(Boolean).join('\n')
                      // Working months of the invoices paid this month (e.g. "Nov 2026")
                      const workMonths = [...new Set(r.invoices.map(i => workLabel(i, true)))]
                      return (
                        <tr key={r.e.id}>
                          <td className="left">
                            <div className="it-who">
                              <div className="it-av" style={{ background: avatarOf(r.e.name)[0], color: avatarOf(r.e.name)[1] }}>{initialsOf(r.e.name)}</div>
                              <div>
                                <span className="it-name">{r.e.name}</span>
                                <div className="it-tags">
                                  <span className="it-tag">{r.e.type}</span>
                                  {r.e.intl && <span className="it-tag intl">Intl</span>}
                                  {!r.active && r.e.type !== 'invoice' && <span className="it-tag ended">not running</span>}
                                </div>
                                {r.source && <span className="it-small">{r.source}</span>}
                              </div>
                            </div>
                          </td>
                          <td>{r.pending ? '…' : r.due ? fmt(r.due) : <span className="it-muted">—</span>}</td>
                          <td className={r.carried ? 'it-carry' : ''}>{Math.abs(r.carried) < 0.5 ? <span className="it-muted">—</span> : r.carried < 0 ? `− ${fmt(-r.carried)}` : fmt(r.carried)}</td>
                          <td className="it-total">{fmt(r.total)}</td>
                          <td className={r.received ? 'it-rec' : ''}>
                            {r.received ? (
                              <button
                                type="button"
                                className="it-rec-btn"
                                title={tip ? `${tip}\n\nClick for details` : 'Click for details'}
                                onClick={() => setDetail({ r, year: t.year, month: t.month })}
                              >
                                <span>{r.invoices.length > 0 && '🧾 '}{fmt(r.received)}</span>
                                {workMonths.length > 0 && <span className="it-work">for {workMonths.join(', ')} work</span>}
                              </button>
                            ) : <span className="it-muted">—</span>}
                          </td>
                          <td>{balanceCell(r.balance)}</td>
                        </tr>
                      )
                    })}
                    <tr className="it-foot">
                      <td className="left">Total</td>
                      <td>{fmt(t.totals.due)}</td>
                      <td className="it-carry">{fmt(t.totals.carried)}</td>
                      <td className="it-total">{fmt(t.totals.total)}</td>
                      <td className="it-rec">{fmt(t.totals.received)}</td>
                      <td>{balanceCell(t.totals.balance)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ))}

        <p className="it-legend">
          This month = the Project Tracker's "To Be Received" (gross + GST − TDS), or the invoice amount if one was raised ·
          Received = paid invoices in the month the payment came in (🧾) + "Received" entered in the Project Tracker ·
          "for Nov 2026 work" = the working month set on the invoice · click a received amount for details ·
          Balance = total to be received − received, carried to the next month
        </p>
      </div>

      {detail && (() => {
        const { r, year, month } = detail
        return (
          <div className="it-ov" onMouseDown={e => { if (e.target === e.currentTarget) setDetail(null) }}>
            <div className="it-pop" role="dialog" aria-modal="true" aria-label="Payment details">
              <div className="it-pop-head">
                <div>
                  <div className="it-pop-eyebrow">Received in {MONTH_FULL[month]} {year}</div>
                  <div className="it-pop-title">{r.e.name}</div>
                  <div className="it-pop-sub">
                    {r.invoices.length} invoice payment{r.invoices.length !== 1 ? 's' : ''}
                    {r.typed ? ' · plus an amount entered in the Project Tracker' : ''}
                  </div>
                </div>
                <button type="button" className="it-x" onClick={() => setDetail(null)} aria-label="Close">✕</button>
              </div>

              <div className="it-pop-body">
                {r.invoices.map(inv => {
                  const w = workMonthOf(inv)
                  const foreign = inv.currency && inv.currency !== 'INR'
                  return (
                    <div key={inv._id || inv.invoiceNumber} className="it-pay">
                      <div className="it-pay-top">
                        <span className="it-pay-no">🧾 {inv.invoiceNumber || 'Invoice'}{inv.status !== 'paid' && <span style={{ marginLeft: 8, fontFamily: 'Inter, sans-serif', fontSize: 10.5, fontWeight: 700, color: '#b45309', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 999, padding: '2px 8px' }}>Part paid</span>}</span>
                        <span className="it-pay-amt">
                          {fmt(invoiceInr(inv, Number(inv.amountPaid) || 0))}
                          {foreign && <small>{fmtCur(Number(inv.amountPaid) || 0, inv.currency)} @ ₹{round2(inv.fxRate)}</small>}
                        </span>
                      </div>
                      <div className="it-workbox">
                        <div className="it-workbox-ic">🗓</div>
                        <div>
                          <div className="it-workbox-lbl">Working month (work done in)</div>
                          <div className="it-workbox-val">
                            {w ? `${MONTH_FULL[w.month]} ${w.year}` : 'Not set on the invoice'}
                            {w && w.fromInvoiceDate && <span className="it-workbox-note">(no month on the invoice — taken from invoice date)</span>}
                          </div>
                        </div>
                      </div>
                      <div className="it-pay-grid">
                        <div><span>Invoice date</span>{fmtDay(inv.invoiceDate) || '—'}</div>
                        <div><span>Payment received</span>{fmtDay(inv.paidDate) || '—'}</div>
                        <div><span>Invoice total</span>{foreign ? fmtCur(Number(inv.total) || 0, inv.currency) : fmt(Number(inv.total) || 0)}</div>
                      </div>
                    </div>
                  )
                })}

                {r.typed > 0 && (
                  <div className="it-pay">
                    <div className="it-pay-top">
                      <span className="it-pay-no">✍ Entered in the Project Tracker</span>
                      <span className="it-pay-amt">{fmt(r.typed)}</span>
                    </div>
                    <div className="it-workbox">
                      <div className="it-workbox-ic">🗓</div>
                      <div>
                        <div className="it-workbox-lbl">Working month (work done in)</div>
                        <div className="it-workbox-val">{MONTH_FULL[month]} {year}</div>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="it-pop-foot">
                <span>Total received in {MONTH_FULL[month]} {year}</span>
                <b>{fmt(r.received)}</b>
              </div>
            </div>
          </div>
        )
      })()}
    </>
  )
}

export default Incometracker