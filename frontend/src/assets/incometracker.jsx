import React, { useState, useEffect, useMemo } from 'react'

// ─────────────────────────────────────────────────────────────
//  INCOME TRACKER — what is due to come in each month, by the month the work was done
//
//  Work done in a month is paid after the project's days cycle (Project Master):
//    due date = last day of the work month + days cycle; shown in the due date's month,
//    or the next month when the due date is after the 25th (due 26 Nov → December)
//    e.g. November work · 15 days → due 15 Dec → December · 30 days → due 30 Dec → January
//  One row per project + work month due in the month on screen:
//    To Be Received = the invoice for that work month (total − TDS, in ₹), else the Project Tracker's
//                     "To Be Received" for the month
//    Received       = payments recorded on that invoice (₹ actually received), else "Received" typed
//                     in the Project Tracker
//    Balance        = to be received − received — stays on that row; nothing is carried forward
//  ⓘ on a row: the work month, when it was due, the invoice and each payment.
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
// Unpaid dues from up to this many months before are carried forward into a month
const CARRY_MONTHS = 12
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

// ─── When work gets paid ───
// Days cycle from Project Master (15, 30, 45, 60 …; 30 if not set)
const cycleOf = (p) => (Number(p && p.daysCycle) > 0 ? Number(p.daysCycle) : 30)
// Due date for a work month: its last day + the days cycle → "YYYY-MM-DD"
const dueDateIso = (year, month, cycle) => {
  const d = new Date(Date.UTC(year, month + 1, 0) + cycle * 86400000)
  return d.toISOString().slice(0, 10)
}
// The Income Tracker month a due date falls in: on or before the 25th → that month; after the 25th → the next month
// (due 26 Nov → December · due 25 Nov → November)
const trackerMonthOfIso = (iso) => {
  const k = monthOfIso(iso)
  if (k === null) return null
  const day = Number(String(iso).slice(8, 10)) || 1
  return day > 25 ? k + 1 : k
}
const dueMonthKey = (year, month, cycle) => trackerMonthOfIso(dueDateIso(year, month, cycle))
// Payments on an invoice, each with the ₹ that came in (₹ typed on international invoices, else amount × rate)
const paymentsOfInv = (inv) => {
  const list = Array.isArray(inv.payments) ? inv.payments : []
  const rows = list.length ? list : (Number(inv.amountPaid) > 0 ? [{ date: inv.paidDate, amount: inv.amountPaid }] : [])
  return rows.map(x => ({
    date: x.date, amount: Number(x.amount) || 0, withheld: Number(x.withheld) || 0, note: x.note || '',
    inr: round2(x.amountInr !== null && x.amountInr !== undefined ? Number(x.amountInr)
      : invoiceInr({ ...inv, fxRate: Number(x.fxRate) || inv.fxRate }, Number(x.amount) || 0)),
    fxRate: Number(x.fxRate) || null, expectedFxRate: Number(x.expectedFxRate) || null,
  }))
}

// Does this project need attendance to work out its amount this month?
const needsAttendance = (p) => (p.projectType || 'monthly').toLowerCase() !== 'milestone'
  && ((p.projectType || 'monthly').toLowerCase() !== 'monthly' || (p.assignedStaff || []).length > 0)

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
      // Milestones can be due after the project's end date
      ;(p.milestones || []).forEach(m => { const k = trackerMonthOfIso(String(m.dueDate || '').slice(0, 10)); if (k !== null) { max = Math.max(max, k); min = Math.min(min, k) } })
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

  // Work months whose payment can fall in the months on screen (days cycles up to ~4 months back),
  // plus the CARRY_MONTHS before them: dues from then that are still unpaid are carried forward
  const range = useMemo(() => {
    const keys = monthsInView.map(({ year, month }) => mKey(year, month))
    return { start: Math.min(...keys) - CARRY_MONTHS - 5, end: Math.max(...keys) }
  }, [monthsInView])

  // ─── Attendance for work months without a saved amount (days worked → amount) ───
  useEffect(() => {
    const todo = []
    for (let k = range.start; k <= range.end; k++) {
      const { year, month } = fromKey(k)
      if (attByMonth[`${year}-${month}`]) continue
      if (!projects.some(p => isMonthActive(p, month, year) && needsAttendance(p) && !findBreakdown(p, month, year))) continue
      todo.push({ year, month })
    }
    if (!todo.length) return
    setAttByMonth(a => { const out = { ...a }; todo.forEach(({ year, month }) => { out[`${year}-${month}`] = { status: 'loading' } }); return out })
    const put = (year, month, value) => setAttByMonth(a => ({ ...a, [`${year}-${month}`]: value }))
    const oneMonth = ({ year, month }) => fetch(`${API_BASE}/attendance/month?year=${year}&month=${month}`)
      .then(r => { if (!r.ok) throw new Error('bad status'); return r.json() })
      .then(data => put(year, month, { status: 'ok', summary: summariseAttendance(data, year, month) }))
      .catch(() => put(year, month, { status: 'error' }))
    if (todo.length === 1) { oneMonth(todo[0]); return }
    // Many months (carried-forward dues go back a year) → one request; an older server → one per month
    ;(async () => {
      for (let i = 0; i < todo.length; i += 24) {
        const part = todo.slice(i, i + 24)
        try {
          const r = await fetch(`${API_BASE}/attendance/months?list=${part.map(({ year, month }) => `${year}-${month}`).join(',')}`)
          if (r.status === 404) { part.forEach(oneMonth); continue }
          const data = await r.json().catch(() => null)
          if (!r.ok || !data || !Array.isArray(data.months)) throw new Error('bad status')
          setAttByMonth(a => {
            const out = { ...a }
            part.forEach(({ year, month }) => {
              const got = data.months.find(x => x.year === year && x.month === month)
              out[`${year}-${month}`] = got ? { status: 'ok', summary: summariseAttendance(got, year, month) } : { status: 'error' }
            })
            return out
          })
        } catch { part.forEach(({ year, month }) => put(year, month, { status: 'error' })) }
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range, projects])

  // ─── Rows: every project work month (and invoice without a project), placed in the month it is due ───
  const ledger = useMemo(() => {
    const projectIds = new Set(projects.map(p => String(p._id)))
    const invoiceFor = {}
    const invoiceForMilestone = {}
    invoices.forEach(inv => {
      if (inv.milestoneId) { invoiceForMilestone[String(inv.milestoneId)] = inv; return }
      if (inv.projectId && inv.month !== null && inv.month !== undefined && inv.year) invoiceFor[`${inv.projectId}|${inv.month}|${inv.year}`] = inv
    })
    const byMonth = {} // due month key → rows
    const add = (k, row) => { (byMonth[k] = byMonth[k] || []).push(row) }

    projects.forEach(p => {
      const pid = String(p._id)
      // Milestone project: one row per milestone, in the month of its due date (after the 25th → next month)
      if (String(p.projectType || '').toLowerCase() === 'milestone') {
        ;(p.milestones || []).forEach(m => {
          const dueDay = String(m.dueDate || '').slice(0, 10)
          const dueK = trackerMonthOfIso(dueDay)
          if (dueK === null || dueK < range.start || dueK > range.end) return
          const inv = invoiceForMilestone[String(m._id)]
          let due = 0, source = ''
          if (inv) { due = invoiceDue(inv); source = inv.invoiceNumber ? `Invoice ${inv.invoiceNumber}` : 'Invoice' }
          else {
            // Not invoiced yet: the milestone amount (× the month's rate for international) + GST − TDS
            const domestic = isDomestic(p)
            const [y, mo] = dueDay.split('-').map(Number)
            const bd = findBreakdown(p, mo - 1, y) || {}
            const foreign = !domestic && Boolean(p.amountsInForeignCurrency)
            const fx = foreign ? numOr(bd.fxRate, numOr(p.defaultFxRate, 0)) : 1
            const base = (Number(m.amount) || 0) * fx
            const gst = domestic && p.gstApplicable ? base * GST_RATE : 0
            const tds = domestic ? base * (Number(p.tdsPercent) || 0) / 100 : 0
            due = base + gst - tds
            source = 'Milestone · not invoiced yet'
          }
          const pays = inv ? paymentsOfInv(inv) : []
          const received = round2(pays.reduce((t, x) => t + x.inr, 0))
          const settled = inv && inv.status === 'paid'
          if (!(due > 0) && !(received > 0)) return
          const wk = fromKey(dueK)
          add(dueK, {
            id: `${pid}|ms-${m._id}`, e: { id: pid, name: p.projectName || 'Untitled', type: 'milestone', intl: !isDomestic(p), currency: p.currency },
            milestone: { name: m.name || 'Milestone', percent: Number(m.percent) || 0 },
            workYear: wk.year, workMonth: wk.month, cycle: null, dueDay, inv, pays, typed: 0,
            due: round2(due), received, balance: settled ? 0 : round2(due - received), rateDiff: settled ? round2(received - due) : 0, pending: false, source,
          })
        })
        return
      }
      const cycle = cycleOf(p)
      const s = parseUTCDate(p.startDate), e = parseUTCDate(p.endDate)
      if (!s) return
      const first = Math.max(range.start, mKey(s.getFullYear(), s.getMonth()))
      const last = Math.min(range.end, e ? mKey(e.getFullYear(), e.getMonth()) : range.end)
      for (let wk = first; wk <= last; wk++) {
        const { year, month } = fromKey(wk)
        const dueK = dueMonthKey(year, month, cycle)
        if (dueK < range.start || dueK > range.end) continue
        const inv = invoiceFor[`${pid}|${month}|${year}`]
        const bd = findBreakdown(p, month, year)
        let due = 0, pending = false, source = ''
        if (inv) { due = invoiceDue(inv); source = inv.invoiceNumber ? `Invoice ${inv.invoiceNumber}` : 'Invoice' }
        else if (bd && Number(bd.amt) > 0) { due = Number(bd.amt) || 0; source = 'Project Tracker' }
        else {
          const a = attByMonth[`${year}-${month}`]
          if (needsAttendance(p) && (!a || a.status === 'loading')) pending = true
          else if (!(needsAttendance(p) && a.status === 'error')) due = computeRow(p, month, year, a && a.summary).toReceive
          source = 'Project Tracker'
        }
        const pays = inv ? paymentsOfInv(inv) : []
        const typed = !pays.length && bd ? Number(bd.paid) || 0 : 0
        const received = round2(pays.reduce((t, x) => t + x.inr, 0) + typed)
        // A paid invoice is settled even if the ₹ came in at a lower rate (shown as the rate difference)
        const settled = inv && inv.status === 'paid'
        const balance = settled ? 0 : round2(due - received)
        if (!(due > 0) && !(received > 0) && !pending) continue
        add(dueK, {
          id: `${pid}|${wk}`, e: { id: pid, name: p.projectName || 'Untitled', type: (p.projectType || 'monthly').toLowerCase(), intl: !isDomestic(p), currency: p.currency },
          workYear: year, workMonth: month, cycle, dueDay: dueDateIso(year, month, cycle), inv, pays, typed: round2(typed),
          due: round2(due), received, balance, rateDiff: settled ? round2(received - due) : 0, pending, source,
        })
      }
    })

    // Invoices not linked to a project → due in the month of their due date
    invoices.filter(inv => !inv.projectId || !projectIds.has(String(inv.projectId))).forEach(inv => {
      const k = trackerMonthOfIso(inv.dueDate || inv.invoiceDate)
      if (k === null || k < range.start || k > range.end) return
      const w = workMonthOf(inv)
      const pays = paymentsOfInv(inv)
      const due = invoiceDue(inv)
      const received = round2(pays.reduce((t, x) => t + x.inr, 0))
      const settled = inv.status === 'paid'
      add(k, {
        id: `inv-${inv._id}`, e: { id: `cust-${inv.customerId || inv.buyer?.legalName}`, name: inv.buyer?.legalName || 'Customer', type: 'invoice', intl: false },
        workYear: w ? w.year : null, workMonth: w ? w.month : null, cycle: null, dueDay: inv.dueDate || '', inv, pays, typed: 0,
        due, received, balance: settled ? 0 : round2(due - received), rateDiff: settled ? round2(received - due) : 0, pending: false,
        source: inv.invoiceNumber ? `Invoice ${inv.invoiceNumber}` : 'Invoice',
      })
    })
    return byMonth
  }, [projects, invoices, attByMonth, range])

  const tables = monthsInView.map(({ year, month }) => {
    const rows = (ledger[mKey(year, month)] || []).slice()
      .sort((a, b) => a.e.name.localeCompare(b.e.name) || (mKey(a.workYear, a.workMonth) - mKey(b.workYear, b.workMonth)))
    const sum = (f, list = rows) => round2(list.reduce((t, r) => t + (r[f] || 0), 0))
    // Carried forward: due in the CARRY_MONTHS before this month and still not paid in full (as of now).
    // Settling the invoice (or receiving the rest) takes it off.
    const k = mKey(year, month)
    const carry = []
    for (let d = k - CARRY_MONTHS; d < k; d++) {
      ;(ledger[d] || []).forEach(r => { if (!r.pending && r.balance > 0.5) carry.push({ ...r, dueKey: d }) })
    }
    carry.sort((a, b) => a.dueKey - b.dueKey || a.e.name.localeCompare(b.e.name))
    const totals = { due: sum('due'), received: sum('received'), balance: sum('balance') }
    const carryTotals = { due: sum('due', carry), received: sum('received', carry), balance: sum('balance', carry) }
    // One table: each project's carried-forward dues go in the Carry Forward column of its row
    // (a project with nothing due this month gets a row of its own for them)
    const lines = rows.map(r => ({ ...r, carryItems: [], carry: 0 }))
    carry.forEach(c => {
      let line = lines.find(l => l.e.id === c.e.id && !l.carryOnly)
      if (!line) line = lines.find(l => l.e.id === c.e.id)
      if (!line) { line = { id: `carry-${c.e.id}`, e: c.e, carryOnly: true, carryItems: [], carry: 0, due: 0, received: 0, balance: 0, pays: [], typed: 0, rateDiff: 0, pending: false }; lines.push(line) }
      line.carryItems.push(c)
      line.carry = round2(line.carry + c.balance)
    })
    lines.sort((a, b) => a.e.name.localeCompare(b.e.name) || (a.carryOnly ? 1 : 0) - (b.carryOnly ? 1 : 0))
    return {
      year, month, rows, carry, lines, totals, carryTotals,
      // What is left to collect: this month's balance + what is still owed from earlier months
      grand: { collect: round2(totals.due + carryTotals.balance), received: totals.received, balance: round2(totals.balance + carryTotals.balance) },
      pending: rows.some(r => r.pending),
    }
  }).filter(t => view.startsWith('m-') || t.lines.length > 0)

  // Chips: for what's on screen
  const chips = {
    due: round2(tables.reduce((t, x) => t + x.totals.due, 0)),
    received: round2(tables.reduce((t, x) => t + x.totals.received, 0)),
    outstanding: round2(tables.reduce((t, x) => t + x.totals.balance, 0)),
    // Still owed from before the period on screen (the first month's carried forward)
    carried: tables.length ? tables[0].carryTotals.balance : 0,
  }
  chips.total = round2(chips.outstanding + chips.carried)

  // Download what's on screen (opens in Excel): one line per payment due, with its work month
  const downloadExcel = () => {
    const esc = (v) => { const x = String(v ?? ''); return /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x }
    const lines = [['Due Month', 'Project', 'Type', 'Days Cycle', 'Work Month', 'Due Date', 'Invoice', 'This Month (₹)', 'Carry Forward (₹)', 'Carried From', 'Total (₹)', 'Received (₹)', 'Balance (₹)', 'Status', 'Payments']]
    tables.forEach(t => {
      t.lines.forEach(r => {
        const total = round2((r.due || 0) + r.carry)
        const bal = round2((r.balance || 0) + r.carry)
        const status = r.pending ? 'Loading' : Math.abs(bal) < 1 ? 'Settled' : bal < 0 ? 'Extra received' : r.received > 0 ? 'Part received' : 'Not received'
        const pays = [
          ...(r.pays || []).map(x => `${fmtDay(String(x.date || '').slice(0, 10))}: ₹${round2(x.inr)}${x.fxRate ? ` @ ₹${round2(x.fxRate)}` : ''}${x.note ? ` (${x.note})` : ''}`),
          ...(r.typed > 0 ? [`Project Tracker: ₹${r.typed}`] : []),
        ].join(' | ')
        const from = r.carryItems.map(c => `${c.milestone ? c.milestone.name : c.workMonth !== null ? `${CAL_MONTHS[c.workMonth]} ${c.workYear}` : 'Earlier'}${c.inv && c.inv.invoiceNumber ? ` (${c.inv.invoiceNumber})` : ''}: ₹${c.balance}`).join(' | ')
        lines.push([
          `${MONTH_FULL[t.month]} ${t.year}`, r.e.name, r.e.type, r.cycle ? `${r.cycle} days` : '',
          r.carryOnly ? '' : r.milestone ? `Milestone: ${r.milestone.name} (${round2(r.milestone.percent)}%)` : r.workMonth !== null ? `${MONTH_FULL[r.workMonth]} ${r.workYear}` : '',
          !r.carryOnly && r.dueDay ? fmtDay(r.dueDay) : '', r.inv ? (r.inv.invoiceNumber || 'Draft') : '',
          r.due || 0, r.carry, from, total, r.received || 0, Math.abs(bal) < 1 ? 0 : bal, status, pays,
        ])
      })
      lines.push([`${MONTH_FULL[t.month]} ${t.year}`, 'Total', '', '', '', '', '', t.totals.due, t.carryTotals.balance, '', t.grand.collect, t.totals.received, Math.abs(t.grand.balance) < 1 ? 0 : t.grand.balance, '', ''])
    })
    const blob = new Blob(['\ufeff' + lines.map(l => l.map(esc).join(',')).join('\n')], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `Income_Tracker_${periodLabel.replace(/[^a-z0-9]+/gi, '_')}.csv`
    a.click()
    URL.revokeObjectURL(url)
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
  const projectCount = new Set(tables.flatMap(t => [...t.rows, ...t.carry].map(r => r.e.id))).size

  const balanceCell = (v) => (Math.abs(v) < 1
    ? <span className="it-ok">✓ Settled</span>
    : v < 0 ? <span className="it-adv" title="Received more than was due">Extra {fmt(-v)}</span>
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
        .it-dl { display: inline-flex; align-items: center; gap: 7px; height: 38px; padding: 0 14px; border-radius: 10px; border: 1px solid #0f172a; background: #0f172a; color: #fff; font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
        .it-dl:hover:not(:disabled) { background: #000; }
        .it-dl:disabled { opacity: .4; cursor: default; }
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
        .it-sum.rec b { color: #15803d; } .it-sum.bal b { color: #b91c1c; } .it-sum.carry b { color: #b45309; }
        .it-sec { display: flex; align-items: baseline; gap: 10px; padding: 12px 22px 10px; font-size: 11.5px; font-weight: 800; letter-spacing: .7px; text-transform: uppercase; color: #4338ca; background: #f8fafc; border-bottom: 1px solid #e2e8f0; }
        .it-sec span { font-size: 12px; font-weight: 500; letter-spacing: 0; text-transform: none; color: #64748b; }
        .it-sec.carry { color: #b45309; background: #fffbeb; border-top: 1px solid #fde68a; border-bottom-color: #fde68a; }
        .it-tag.carry { background: #fef3c7; color: #92400e; border-color: #fde68a; }
        .it-empty.sm { padding: 18px 22px; text-align: left; font-size: 13px; }
        .it-table th.it-cf-h, .it-table td.it-cf { background: #fffbeb; }
        .it-table td.it-cf b { color: #b45309; font-variant-numeric: tabular-nums; }
        .it-cf-item { display: block; margin: 3px 0 0 auto; padding: 0; border: 0; background: none; font: inherit; font-size: 11.5px; color: #92400e; cursor: pointer; text-align: right; white-space: nowrap; }
        .it-cf-item:hover { text-decoration: underline; }
        .it-grand { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 28px; padding: 16px 22px; background: #eef2ff; border-top: 2px solid #c7d2fe; }
        .it-grand > span { font-size: 11px; font-weight: 700; letter-spacing: .5px; text-transform: uppercase; color: #64748b; }
        .it-grand > span b { display: block; font-size: 17px; font-weight: 800; letter-spacing: -.2px; text-transform: none; color: #0f172a; font-variant-numeric: tabular-nums; margin-top: 2px; }
        .it-grand > span i { display: block; font-style: normal; font-size: 11.5px; font-weight: 500; letter-spacing: 0; text-transform: none; color: #64748b; }
        .it-grand > span.lbl { color: #4338ca; font-weight: 800; letter-spacing: .7px; margin-right: auto; }
        .it-grand > span.rec b { color: #15803d; } .it-grand > span.bal b { color: #b91c1c; }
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
        .it-table th.center, .it-table td.center { text-align: center; }
        .it-info { width: 30px; height: 30px; border-radius: 9px; border: 1px solid #c7d2fe; background: #eef2ff; color: #4338ca; font-size: 15px; font-weight: 700; cursor: pointer; }
        .it-info:hover { background: #e0e7ff; }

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
              Each month: the payments due in it — work done in an earlier month, paid after the project's days cycle —
              what came in for them, and what is still to come. Anything due earlier and still unpaid shows in the
              Carry Forward column until it is settled.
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
            <button className="it-dl" onClick={downloadExcel} disabled={loading || tables.every(t => t.lines.length === 0)} title="Download this period (opens in Excel)">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"/></svg>
              Download Excel
            </button>
          </div>
        </div>

        {!loading && !error && (
          <div className="it-kpi">
            <div className="it-kpi-item">
              <div className="it-kpi-lbl">To be received</div>
              <div className="it-kpi-val">{fmt(chips.due)}</div>
              <div className="it-kpi-note">{periodLabel}</div>
            </div>
            <div className="it-kpi-item">
              <div className="it-kpi-lbl">Received</div>
              <div className="it-kpi-val green">{fmt(chips.received)}</div>
              <div className="it-kpi-note">for the payments due in this period</div>
            </div>
            <div className="it-kpi-item">
              <div className="it-kpi-lbl">Outstanding</div>
              <div className={`it-kpi-val ${chips.outstanding < 0 ? 'sky' : 'amber'}`}>{fmt(chips.outstanding)}</div>
              <div className="it-kpi-note">still to come for this period</div>
            </div>
            <div className="it-kpi-item">
              <div className="it-kpi-lbl">Carried forward</div>
              <div className="it-kpi-val amber">{fmt(chips.carried)}</div>
              <div className="it-kpi-note">unpaid from earlier months</div>
            </div>
            <div className="it-kpi-item">
              <div className="it-kpi-lbl">Total outstanding</div>
              <div className={`it-kpi-val ${chips.total < 0 ? 'sky' : 'amber'}`}>{fmt(chips.total)}</div>
              <div className="it-kpi-note">this period + carried forward</div>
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
                    {t.rows.length} payment{t.rows.length !== 1 ? 's' : ''} due{t.carry.length > 0 ? ` · ${t.carry.length} unpaid from earlier months` : ''}
                    {t.pending && ' · loading attendance…'}
                  </div>
                </div>
              </div>
              {t.lines.length > 0 && (
                <div className="it-card-sums">
                  <span className="it-sum">This month<b>{fmt(t.totals.due)}</b></span>
                  <span className="it-sum carry">Carry forward<b>{fmt(t.carryTotals.balance)}</b></span>
                  <span className="it-sum">Total<b>{fmt(t.grand.collect)}</b></span>
                  <span className="it-sum rec">Received<b>{fmt(t.totals.received)}</b></span>
                  <span className="it-sum bal">Balance<b>{fmt(t.grand.balance)}</b></span>
                </div>
              )}
            </div>
            {t.lines.length === 0 ? (
              <div className="it-empty">Nothing due or received in {MONTH_FULL[t.month]} {t.year}, and nothing unpaid from earlier months.</div>
            ) : (
              <div className="it-scroll">
                <table className="it-table">
                  <thead>
                    <tr>
                      <th className="left">Project</th>
                      <th className="left">Work Month<span className="sub">work done in · paid after the days cycle</span></th>
                      <th>This Month<span className="sub">to be received</span></th>
                      <th className="it-cf-h">Carry Forward<span className="sub">unpaid from earlier months</span></th>
                      <th>Total<span className="sub">this month + carry forward</span></th>
                      <th>Received<span className="sub">₹ that came in</span></th>
                      <th>Balance<span className="sub">still to come</span></th>
                      <th className="center">Info</th>
                    </tr>
                  </thead>
                  <tbody>
                    {t.lines.map(r => {
                      const total = round2((r.due || 0) + r.carry)
                      const bal = round2((r.balance || 0) + r.carry)
                      return (
                        <tr key={r.id}>
                          <td className="left">
                            <div className="it-who">
                              <div className="it-av" style={{ background: avatarOf(r.e.name)[0], color: avatarOf(r.e.name)[1] }}>{initialsOf(r.e.name)}</div>
                              <div>
                                <span className="it-name">{r.e.name}</span>
                                <div className="it-tags">
                                  <span className="it-tag">{r.e.type}</span>
                                  {r.e.intl && <span className="it-tag intl">Intl</span>}
                                  {r.cycle && <span className="it-tag ended">{r.cycle}-day cycle</span>}
                                </div>
                                {r.source && <span className="it-small">{r.source}</span>}
                              </div>
                            </div>
                          </td>
                          <td className="left">
                            {r.carryOnly ? <span className="it-muted">Nothing due this month</span>
                              : r.milestone ? <b>🎯 {r.milestone.name} · {round2(r.milestone.percent)}%</b>
                              : r.workMonth !== null ? <b>{MONTH_FULL[r.workMonth]} {r.workYear}</b> : <span className="it-muted">Not set</span>}
                            {!r.carryOnly && r.dueDay && <span className="it-small">due {fmtDay(r.dueDay)}</span>}
                          </td>
                          <td>{r.carryOnly ? <span className="it-muted">—</span> : r.pending ? '…' : r.due ? fmt(r.due) : <span className="it-muted">—</span>}</td>
                          <td className="it-cf">
                            {r.carry > 0 ? <>
                              <b>{fmt(r.carry)}</b>
                              {r.carryItems.map(c => (
                                <button key={c.id} type="button" className="it-cf-item" onClick={() => setDetail({ r: c, year: fromKey(c.dueKey).year, month: fromKey(c.dueKey).month })}
                                  title={`${c.inv && c.inv.invoiceNumber ? c.inv.invoiceNumber + ' · ' : ''}${fmt(c.due)} due, ${fmt(c.received)} received`}>
                                  {c.milestone ? c.milestone.name : c.workMonth !== null ? `${CAL_MONTHS[c.workMonth]} ${c.workYear}` : 'Earlier'} work · {fmt(c.balance)}
                                </button>
                              ))}
                            </> : <span className="it-muted">—</span>}
                          </td>
                          <td><b>{r.pending ? '…' : fmt(total)}</b></td>
                          <td className={r.received ? 'it-rec' : ''}>
                            {r.received ? fmt(r.received) : <span className="it-muted">—</span>}
                            {r.rateDiff < -0.5 && <span className="it-small" style={{ color: '#dc2626' }}>rate difference −{fmt(-r.rateDiff)}</span>}
                          </td>
                          <td>{r.pending ? '…' : balanceCell(bal)}</td>
                          <td className="center">
                            {!r.carryOnly ? (
                              <button type="button" className="it-info" onClick={() => setDetail({ r, year: t.year, month: t.month })}
                                aria-label={`Details for ${r.e.name}, ${r.workMonth !== null ? MONTH_FULL[r.workMonth] : ''} work`} title="Which months these amounts are for">ⓘ</button>
                            ) : (
                              <button type="button" className="it-info" onClick={() => { const c = r.carryItems[0]; setDetail({ r: c, year: fromKey(c.dueKey).year, month: fromKey(c.dueKey).month }) }}
                                aria-label={`Details for ${r.e.name}, carried forward`} title="Details of the earliest unpaid month">ⓘ</button>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                    <tr className="it-foot">
                      <td className="left">Total</td>
                      <td></td>
                      <td>{fmt(t.totals.due)}</td>
                      <td className="it-cf">{fmt(t.carryTotals.balance)}</td>
                      <td>{fmt(t.grand.collect)}</td>
                      <td className="it-rec">{fmt(t.totals.received)}</td>
                      <td>{balanceCell(t.grand.balance)}</td>
                      <td></td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ))}

        <p className="it-legend">
          Each month lists the payments due in it: last day of the work month + the project's days cycle; a due date after the 25th shows in the next month (due 26 Nov → December) ·
          To be received = the invoice for that work month (total − TDS), else the Project Tracker's amount ·
          Received = payments recorded on the invoice (₹ that came in), else "Received" in the Project Tracker ·
          Balance = to be received − received ·
          Carry Forward = what is still unpaid of payments due in the 12 months before (click one for its details); it goes away once the invoice is settled ·
          Total = this month + carry forward · Balance = total − received · ⓘ shows the months and payments
        </p>
      </div>

      {detail && (() => {
        const { r, year, month } = detail
        const inv = r.inv
        const foreign = inv && inv.currency && inv.currency !== 'INR'
        const wl = r.milestone ? `milestone "${r.milestone.name}" (${round2(r.milestone.percent)}% of the project)`
          : r.workMonth !== null ? `${MONTH_FULL[r.workMonth]} ${r.workYear}` : 'Not set'
        return (
          <div className="it-ov" onMouseDown={e => { if (e.target === e.currentTarget) setDetail(null) }}>
            <div className="it-pop" role="dialog" aria-modal="true" aria-label="Payment details">
              <div className="it-pop-head">
                <div>
                  <div className="it-pop-eyebrow">Due in {MONTH_FULL[month]} {year}</div>
                  <div className="it-pop-title">{r.e.name}</div>
                  <div className="it-pop-sub">{r.milestone ? `For ${wl}` : `For work done in ${wl}`}{r.cycle ? ` · ${r.cycle}-day cycle` : ''}</div>
                </div>
                <button type="button" className="it-x" onClick={() => setDetail(null)} aria-label="Close">✕</button>
              </div>

              <div className="it-pop-body">
                <div className="it-pay">
                  <div className="it-workbox" style={{ marginTop: 0 }}>
                    <div className="it-workbox-ic">🗓</div>
                    <div>
                      <div className="it-workbox-lbl">{r.milestone ? 'Milestone → due' : 'Work month → due'}</div>
                      <div className="it-workbox-val">
                        {r.milestone ? r.milestone.name : wl} → {r.dueDay ? fmtDay(r.dueDay) : `${MONTH_FULL[month]} ${year}`}
                        {r.milestone && r.dueDay && Number(r.dueDay.slice(8, 10)) > 25 && <span className="it-workbox-note">(after the 25th, so shown in the next month)</span>}
                        {r.cycle && <span className="it-workbox-note">(last day of {r.workMonth !== null ? MONTH_FULL[r.workMonth] : 'the month'} + {r.cycle} days{r.dueDay && Number(r.dueDay.slice(8, 10)) > 25 ? ' · after the 25th, so shown in the next month' : ''})</span>}
                      </div>
                    </div>
                  </div>
                  <div className="it-pay-grid">
                    <div><span>To be received</span>{r.pending ? '…' : fmt(r.due)}</div>
                    <div><span>Received</span>{fmt(r.received)}</div>
                    <div><span>Balance</span>{Math.abs(r.balance) < 1 ? 'Settled' : fmt(r.balance)}</div>
                  </div>
                  <div className="it-small" style={{ marginTop: 8 }}>
                    {inv ? <>From invoice {inv.invoiceNumber || '(draft)'}{foreign ? ` · ${fmtCur(Number(inv.total) || 0, inv.currency)} at ₹${round2(inv.fxRate)} expected` : ''}</>
                      : r.milestone ? 'No invoice for this milestone yet — the amount is the milestone’s share of the project (+ GST − TDS)'
                      : 'No invoice for this work month yet — the amount is from the Project Tracker'}
                  </div>
                </div>

                {inv && (
                  <div className="it-pay">
                    <div className="it-pay-top">
                      <span className="it-pay-no">🧾 {inv.invoiceNumber || 'Invoice'}</span>
                      <span className="it-small" style={{ marginTop: 0 }}>{inv.status === 'paid' ? 'Paid' : r.received > 0 ? 'Part paid' : 'Not paid yet'}</span>
                    </div>
                    <div className="it-pay-grid">
                      <div><span>Invoice date</span>{fmtDay(inv.invoiceDate) || '—'}</div>
                      <div><span>Due date</span>{fmtDay(inv.dueDate) || '—'}</div>
                      <div><span>Invoice total</span>{foreign ? fmtCur(Number(inv.total) || 0, inv.currency) : fmt(Number(inv.total) || 0)}</div>
                    </div>
                  </div>
                )}

                {r.pays.length > 0 && r.pays.map((x, i) => (
                  <div key={i} className="it-pay">
                    <div className="it-pay-top">
                      <span className="it-pay-no">Payment {r.pays.length > 1 ? i + 1 : ''} · {fmtDay(String(x.date || '').slice(0, 10)) || '—'}</span>
                      <span className="it-pay-amt">
                        {fmt(x.inr)}
                        {foreign && <small>{fmtCur(x.amount, inv.currency)}{x.fxRate ? ` @ ₹${round2(x.fxRate)}` : ''}{x.expectedFxRate ? ` · expected ₹${round2(x.expectedFxRate)}` : ''}</small>}
                      </span>
                    </div>
                    <div className="it-small">For {wl} work{x.withheld > 0 ? ` · TDS ${fmt(x.withheld)}` : ''}{x.note ? ` · ${x.note}` : ''}</div>
                  </div>
                ))}

                {r.typed > 0 && (
                  <div className="it-pay">
                    <div className="it-pay-top">
                      <span className="it-pay-no">✍ Entered in the Project Tracker</span>
                      <span className="it-pay-amt">{fmt(r.typed)}</span>
                    </div>
                    <div className="it-small">For {wl} work</div>
                  </div>
                )}
                {r.rateDiff < -0.5 && <div className="it-small" style={{ color: '#dc2626' }}>Invoice paid in full — {fmt(-r.rateDiff)} less in ₹ than expected because of the exchange rate.</div>}
              </div>

              <div className="it-pop-foot">
                <span>Still to come for {wl}</span>
                <b style={{ color: r.balance > 0.5 ? '#b91c1c' : '#15803d' }}>{Math.abs(r.balance) < 1 ? '✓ Settled' : fmt(r.balance)}</b>
              </div>
            </div>
          </div>
        )
      })()}
    </>
  )
}

export default Incometracker