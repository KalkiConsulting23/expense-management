import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { RaiseInvoiceModal } from './invoices';

// ─────────────────────────────────────────────────────────────
//  PROJECT TRACKER — one table per month
//  Columns: Project · Gross Amount · GST 18% · TDS % · Invoice Amount ·
//           TDS · To Be Received · Received · Deduction
//
//  Gross Amount — worked out person by person from each staff member's rate
//  and the days they worked (Attendance Tracker), then added up:
//    monthly → rate × days worked ÷ working days
//    daily   → rate × days worked
//    hourly  → rate × 8 hours × days worked
//  (Older projects without staff rates use the single project amount.)
//  International  = amounts in the project's currency × that month's exchange rate (₹)
//  GST            = 18% of gross (projects with GST on — domestic or international)
//  Invoice Amount = gross + GST
//  TDS            = gross × TDS %   (TDS % entered per month)
//  To Be Received = gross + GST − TDS
//  Deduction      = To Be Received − Received
//
//  PROJECT REVENUE (section under the month tables)
//  Each person's pay on the project (₹, set in ⋯ → Team) is worked out from
//  the days they worked the same way as their billing rate, then:
//    Revenue = Gross Amount (before GST) − pay to staff
//
//  YEARLY (month-wise summary for one project or all projects)
//  One row per month of a financial year (Apr → Mar) or calendar year (Jan → Dec):
//    Hours Raised (Days Worked for daily / monthly projects) · Rate · Gross · GST ·
//    Net (gross + GST) · TDS · Expected Amount (net − TDS) · Received ·
//    Variance (expected − received, for months with a received amount)
//  Download saves the table as shown (opens in Excel).
//
//  INTERNATIONAL PROJECTS PAID IN ₹ (receiveInInr)
//  The ₹ amount you receive is billed as it is (monthly → that month's pay; daily / hourly →
//  ₹ rate × days worked). It is also shown in the project's currency (÷ the month's rate).
//  ⋯ → "Pay received in ₹" keeps the changes: each amount applies from its month until the next one.
// ─────────────────────────────────────────────────────────────

const CAL_MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const MONTH_FULL = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const FY_ORDER = [3,4,5,6,7,8,9,10,11,0,1,2]; // Apr → Mar
const CAL_ORDER = [0,1,2,3,4,5,6,7,8,9,10,11]; // Jan → Dec
const PROJECT_CACHE_KEY = 'local_project_data_cache';
const API_BASE = import.meta.env.VITE_API_BASE;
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
// Variance / deduction under ₹1 either way (e.g. 0.45 or −0.8) counts as 0
const zeroSmall = (v) => (v === null || v === undefined ? v : Math.abs(v) < 1 ? 0 : round2(v));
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

// ─── Milestone projects ───
// A fixed project amount paid in parts; each milestone shows in its due date's month.
const isMilestoneProject = (p) => String((p && p.projectType) || '').toLowerCase() === 'milestone';
// Milestones due in a month (month 0 = Jan), earliest first
const milestonesIn = (p, monthIndex, year) => {
  const key = `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
  return ((p && p.milestones) || []).filter(m => String(m.dueDate || '').slice(0, 7) === key)
    .slice().sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));
};

// Is the project running at any point in this calendar month?
// (milestone projects: only months with a milestone due)
function isMonthActive(project, monthIndex, year) {
  if (isMilestoneProject(project)) return milestonesIn(project, monthIndex, year).length > 0;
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

// ─── Pay received in ₹ (international projects) ───
// "2026-06" for June 2026 (month 0 = Jan) · "Jun 2026" for "2026-06"
const ymKey = (year, monthIndex) => `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
const ymLabel = (ym) => { const [y, m] = String(ym || '').split('-').map(Number); return y && m ? `${CAL_MONTHS[m - 1]} ${y}` : ''; };
const ymPrev = (ym) => { const [y, m] = ym.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; };
const inrPayList = (p) => (p.inrPay || [])
  .filter(e => e && e.from && Number(e.amount) > 0)
  .map(e => ({ from: String(e.from).slice(0, 7), amount: Number(e.amount) }))
  .sort((a, b) => (a.from < b.from ? -1 : 1));
const isInrPaid = (p) => !isDomestic(p) && Boolean(p.receiveInInr) && inrPayList(p).length > 0;
// The ₹ pay in effect in a month: the latest change on or before it (before the first change → the first amount)
const inrPayFor = (p, monthIndex, year) => {
  const list = inrPayList(p);
  if (!list.length) return null;
  const key = ymKey(year, monthIndex);
  let hit = list[0];
  list.forEach(e => { if (e.from <= key) hit = e; });
  return hit;
};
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

// A person's rate in a month: staffRates[].rates [{ from: 'YYYY-MM' ('' = since the start), rate }]
// → the latest change on or before that month (no history = their one rate). E.g. Nov $100, Dec onward $200.
const rateFor = (r, year, m0) => {
  const list = ((r && r.rates) || []).filter(e => e && e.rate !== undefined && e.rate !== null)
  if (!list.length) return Number(r && r.rate) || 0
  const key = `${year}-${String(m0 + 1).padStart(2, '0')}`
  let hit = null
  ;[...list].sort((a, b) => (String(a.from || '') < String(b.from || '') ? -1 : 1)).forEach(e => { if (String(e.from || '') <= key) hit = e })
  return Number((hit || list[0]).rate) || 0
}

// ─── When each person is billed on a project ───
// staffRates[].from / .to (see models/project.js): someone added on 1 July is billed only from July.
// Returns { from, to } as "YYYY-MM-DD" ('' = open: since the start / still on it)
const memberSpan = (p, staffId) => {
  const r = ((p && p.staffRates) || []).find(x => String(x.staffId) === String(staffId));
  const day = (v) => { if (!v) return ''; const x = new Date(v); return isNaN(x) ? '' : x.toISOString().slice(0, 10); };
  return { from: r ? day(r.from) : '', to: r ? day(r.to) : '' };
};
const ymdKey = (y, m0, d) => `${y}-${String(m0 + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const inSpan = (span, key) => (!span.from || key >= span.from) && (!span.to || key <= span.to);
const spanTouchesMonth = (span, y, m0) =>
  (!span.from || span.from <= ymdKey(y, m0, new Date(y, m0 + 1, 0).getDate())) && (!span.to || span.to >= ymdKey(y, m0, 1));

// /attendance/month response →
//   { workingDays, byProject: { projectId: { days, staff:Set, byStaff: { staffId: days } } } }
function summariseAttendance(data, year, monthIndex) {
  const holidaySet = new Set((data.holidays || []).map(h => Number(h.day)));
  const byProject = {};
  (data.projectAttendance || []).forEach(sheet => {
    // A shadow's own sheet isn't billed — the person they cover already has these days (server applies shadows)
    if (sheet.shadowFor) return;
    const pid = String(sheet.projectId);
    const sid = String(sheet.staffId);
    const entry = byProject[pid] || (byProject[pid] = { days: 0, staff: new Set(), byStaff: {}, daysOf: {} });
    // Each day's value too, so days before someone joined (or after they left) can be left out
    const dm = entry.daysOf[sid] || (entry.daysOf[sid] = {});
    Object.entries(sheet.days || {}).forEach(([d, v]) => { dm[d] = (dm[d] || 0) + (DAY_VALUE[v && v.status] || 0); });
    let personDays = 0;
    Object.values(sheet.days || {}).forEach(v => { personDays += DAY_VALUE[v && v.status] || 0; });
    entry.days += personDays;
    entry.byStaff[sid] = (entry.byStaff[sid] || 0) + personDays;
    if (Object.keys(sheet.days || {}).length) entry.staff.add(sid);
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
  // Milestone projects don't use attendance
  const loaded = Boolean(att) || type === 'milestone';
  const monthMilestones = type === 'milestone' ? milestonesIn(p, monthIndex, year) : [];

  // Staff on the project this month: assigned now + anyone with attendance on it
  const stats = (att && att.byProject[String(p._id)]) || { days: 0, staff: new Set(), byStaff: {} };
  const shadowIds = new Set((p.shadows || []).map(s => String(s.staffId)));
  const staffIds = new Set([...(p.assignedStaff || []).map(String), ...stats.staff].filter(id => !shadowIds.has(id)));
  const staffCount = staffIds.size;
  const days = round2(stats.days);                  // person-days worked
  // Working days: the number typed for this month (⋯ Edit under the gross amount), else Mon–Fri minus holidays
  const autoWorkingDays = att ? att.workingDays : 0;
  const wdOverride = Number(bd.workingDaysOverride) > 0 ? Number(bd.workingDaysOverride) : 0;
  const workingDays = att ? (wdOverride || autoWorkingDays) : 0;

  let rate = 0, hoursPerDay = HOURS_PER_DAY, gross = 0, fullMonth = false;
  // Exceptional monthly project: this many days = a full month (fewer → rate × days ÷ these days)
  const fullPayDays = type === 'monthly' && Number(p.fullPayDays) > 0 ? Number(p.fullPayDays) : 0;
  // Each person's line: { staffId, days, rate, amount } (projects with staff rates)
  let staffLines = null;
  const rateList = p.staffRates || [];
  if (type === 'milestone') {
    // The milestones due this month (each = project amount × its %), in the project's currency
    gross = monthMilestones.reduce((t, m) => t + (Number(m.amount) || 0), 0);
  } else if (rateList.length > 0) {
    // Everyone's own rate × their own days (people taken off the project keep their rate for past months)
    // Each person's rate for THIS month (rate changes apply from their month onward)
    const rateOf = new Map(rateList.map(r => [String(r.staffId), rateFor(r, year, monthIndex)]));
    const costOf = new Map(rateList.map(r => [String(r.staffId), Number(r.cost) || 0])); // pay, in ₹
    // Days each person worked this month, counting only days they're billed for (from … to)
    const daysIn = (id) => {
      const span = memberSpan(p, id);
      const dm = (stats.daysOf || {})[id];
      if (!dm) return span.from || span.to ? 0 : (stats.byStaff || {})[id] || 0;
      return Object.entries(dm).reduce((t, [d, v]) => (inSpan(span, ymdKey(year, monthIndex, Number(d))) ? t + v : t), 0);
    };
    // The team on the project this month (not someone who joins later / left before), plus anyone with billable days
    const ids = new Set([
      ...rateList.filter(r => r.active !== false && spanTouchesMonth(memberSpan(p, r.staffId), year, monthIndex)).map(r => String(r.staffId)),
      ...Object.keys(stats.byStaff || {}).filter(id => rateOf.has(id) && daysIn(id) > 0),
    ]);
    staffLines = [...ids].map(id => {
      const d = round2(daysIn(id));
      const r = rateOf.get(id) || 0;
      const per = (unit) => (type === 'monthly'
        ? (fullPayDays ? unit * Math.min(d, fullPayDays) / fullPayDays
          : workingDays > 0 ? unit * d / workingDays : 0)
        : type === 'daily' ? unit * d : unit * hoursPerDay * d);
      const c = costOf.get(id) || 0;
      return { staffId: id, days: d, rate: r, amount: round2(per(r)), cost: c, costAmount: round2(per(c)) };
    });
    gross = staffLines.reduce((s, l) => s + l.amount, 0);
    rate = round2(rateList.filter(r => ids.has(String(r.staffId))).reduce((s, r) => s + rateFor(r, year, monthIndex), 0));
  } else if (type === 'monthly') {
    const expected = Number(p.expectedAmount) || 0;
    if (staffCount === 0) {
      gross = expected;                              // nobody to take attendance from → full amount
      fullMonth = true;
    } else {
      gross = fullPayDays
        ? expected * Math.min(days, fullPayDays * staffCount) / (fullPayDays * staffCount)
        : workingDays > 0 ? expected * days / (workingDays * staffCount) : 0;
    }
  } else if (type === 'daily') {
    rate = numOr(bd.dailyRate, Number(p.defaultDailyRate) || 0);
    gross = rate * days;
  } else {
    rate = numOr(bd.hourlyRate, Number(p.defaultHourlyRate) || 0);
    gross = rate * days * hoursPerDay;
  }

  // Paid in ₹: the ₹ pay in effect this month is the gross (monthly = fixed, daily / hourly × days worked)
  const inrMode = isInrPaid(p);
  const payEntry = inrMode ? inrPayFor(p, monthIndex, year) : null;
  if (inrMode) {
    const pay = payEntry.amount;
    gross = type === 'monthly' ? pay : type === 'daily' ? pay * days : pay * hoursPerDay * days;
  }

  // International: gross so far is in the project's currency → turn it into ₹ with this month's rate
  // (paid in ₹: the gross is already ₹ → shown in the project's currency ÷ the rate)
  const fxRate = foreign || inrMode ? numOr(over.fxRate, numOr(bd.fxRate, numOr(p.defaultFxRate, 0))) : 1;
  let grossForeign = null, needsRate = false;
  if (inrMode) {
    grossForeign = fxRate > 0 ? gross / fxRate : null;
  } else if (foreign) {
    grossForeign = gross;
    needsRate = !(fxRate > 0);
    gross = needsRate ? 0 : gross * fxRate;
  }

  // GST and TDS apply to domestic projects only — international projects have neither
  const gstOn = domestic && Boolean(p.gstApplicable);
  const tdsPercent = domestic ? Number(p.tdsPercent) || 0 : 0;
  const gst = gstOn ? gross * GST_RATE : 0;
  const invoice = gross + gst;
  const tds = gross * tdsPercent / 100;
  const toReceive = gross + gst - tds;
  const received = numOr(over.paid, numOr(bd.paid, 0));
  const hasReceived = received > 0;
  // Pay to staff for the month (₹) → revenue = gross − pay
  const staffCost = staffLines ? staffLines.reduce((s, l) => s + l.costAmount, 0) : 0;

  return {
    type, domestic, gstOn, rate, days, hoursPerDay, tdsPercent,
    foreign: foreign || inrMode, currency, fxRate, needsRate, grossForeign: grossForeign === null ? null : round2(grossForeign),
    inrMode, inrPay: payEntry ? payEntry.amount : null, inrPayFrom: payEntry ? payEntry.from : null,
    loaded, staffCount, workingDays, autoWorkingDays, wdEdited: wdOverride > 0, fullMonth, staffLines, fullPayDays,
    milestones: monthMilestones,
    gross: round2(gross), gst: round2(gst), invoice: round2(invoice),
    tds: round2(tds), toReceive: round2(toReceive), received: round2(received),
    deduction: hasReceived ? zeroSmall(toReceive - received) : null,
    staffCost: round2(staffCost), revenue: round2(gross - staffCost),
    saved: Boolean(findBreakdown(p, monthIndex, year)),
    savedAmt: bd.amt !== undefined ? round2(bd.amt) : null,
  };
}

// ─── Page styles ──────────────────────────────────────────────────────────────
const PT_STYLES = `
  @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
  * { box-sizing: border-box; }
  @keyframes spin { to { transform: rotate(360deg); } }

  .pt-page {
    width: 100%; min-height: 100vh; background: #f8fafc; color: #1e293b;
    padding: clamp(16px, 2.2vw, 32px) clamp(14px, 2.4vw, 36px) 60px;
    font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
  }

  /* Header */
  .pt-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-bottom: 22px; }
  .pt-crumb { display: flex; align-items: center; gap: 8px; font-size: 12px; font-weight: 600; letter-spacing: 1px; text-transform: uppercase; color: #3730a3; }
  .pt-crumb .dot { width: 8px; height: 8px; border-radius: 50%; background: #4338ca; display: inline-block; }
  .pt-crumb .sep { color: #cbd5e1; }
  .pt-crumb .muted { color: #64748b; }
  .pt-title { font-size: clamp(24px, 2.2vw, 30px); font-weight: 700; color: #0f172a; margin: 6px 0 0; letter-spacing: -0.6px; }
  .pt-subtitle { font-size: 13.5px; color: #64748b; margin: 4px 0 0; }
  .pt-head-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .pt-btn {
    display: inline-flex; align-items: center; gap: 7px; height: 38px; padding: 0 15px; border-radius: 12px;
    border: 1px solid #e2e8f0; background: #fff; color: #334155; font: inherit; font-size: 13.5px; font-weight: 500;
    cursor: pointer; box-shadow: 0 1px 2px rgba(15,23,42,0.05); transition: background 0.15s, transform 0.1s;
  }
  .pt-btn svg { color: #94a3b8; }
  .pt-btn:hover:not(:disabled) { background: #f8fafc; }
  .pt-btn:disabled { opacity: 0.5; cursor: default; }
  .pt-btn.dark { background: #0f172a; border-color: #0f172a; color: #fff; font-weight: 600; }
  .pt-btn.dark svg { color: #fff; }
  .pt-btn.dark:hover { background: #000; transform: translateY(-1px); }

  /* Month bar */
  .pt-monthbar {
    display: flex; align-items: center; justify-content: space-between; gap: 14px; flex-wrap: wrap;
    background: #fff; border: 1px solid rgba(226,232,240,0.9); border-radius: 16px; padding: 12px 16px;
    box-shadow: 0 1px 2px rgba(15,23,42,0.04); margin-bottom: 22px;
  }
  .pt-monthbar-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .pt-monthbar-meta { font-size: 13px; font-weight: 500; color: #64748b; margin-left: 6px; }
  .pt-nav-btn {
    width: 34px; height: 34px; border-radius: 9px; border: 1px solid #e2e8f0; background: #fff; color: #475569;
    cursor: pointer; display: inline-flex; align-items: center; justify-content: center; transition: background 0.15s;
  }
  .pt-nav-btn:hover:not(:disabled) { background: #f1f5f9; }
  .pt-nav-btn:disabled { opacity: 0.35; cursor: default; }
  .pt-select-wrap { position: relative; display: inline-flex; }
  .pt-filters { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .pt-search { position: relative; display: inline-flex; align-items: center; }
  .pt-search input {
    height: 32px; width: 210px; border-radius: 9px; border: 1px solid #e2e8f0; background: #fff; color: #1e293b;
    font: inherit; font-size: 13px; padding: 0 28px 0 30px;
  }
  .pt-search input:focus { outline: none; border-color: #4338ca; box-shadow: 0 0 0 3px rgba(67,56,202,0.12); }
  .pt-search .ico { position: absolute; left: 10px; color: #94a3b8; pointer-events: none; font-size: 13px; }
  .pt-search .clr { position: absolute; right: 6px; border: 0; background: none; color: #94a3b8; cursor: pointer; font-size: 16px; line-height: 1; padding: 2px 4px; }
  .pt-search .clr:hover { color: #334155; }
  .pt-select {
    appearance: none; -webkit-appearance: none; height: 34px; border-radius: 9px; border: 1px solid #e2e8f0;
    background: #f8fafc; color: #1e293b; font: inherit; font-size: 13.5px; font-weight: 600;
    padding: 0 34px 0 13px; cursor: pointer; min-width: 190px;
  }
  .pt-select:hover { background: #f1f5f9; }
  .pt-select:focus { outline: none; border-color: #4338ca; box-shadow: 0 0 0 3px rgba(67,56,202,0.12); }
  .pt-select.small { min-width: 150px; height: 32px; background: #fff; font-weight: 500; color: #334155; font-size: 13px; }
  .pt-select-caret { position: absolute; right: 11px; top: 50%; transform: translateY(-50%); pointer-events: none; color: #64748b; display: flex; }
  .pt-fy-pills { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .pt-fy {
    padding: 6px 13px; border-radius: 9px; border: 1px solid transparent; background: transparent;
    font: inherit; font-size: 13px; font-weight: 500; color: #64748b; cursor: pointer; transition: all 0.15s;
  }
  .pt-fy:hover { background: #f1f5f9; color: #1e293b; }
  .pt-fy.on { background: #eef2ff; border-color: #c7d2fe; color: #3730a3; font-weight: 600; }

  /* KPI banner */
  .pt-kpi {
    position: relative; overflow: hidden; display: flex; align-items: center; justify-content: space-between; gap: 24px; flex-wrap: wrap;
    border-radius: 18px; padding: clamp(20px, 2vw, 28px) clamp(20px, 2.2vw, 32px); margin-bottom: 24px; color: #fff;
    background: linear-gradient(90deg, #312e81 0%, #3730a3 45%, #1e1b4b 100%);
    box-shadow: 0 12px 28px rgba(49,46,129,0.18);
  }
  .pt-kpi-glow { position: absolute; right: -40px; bottom: -40px; width: 260px; height: 260px; border-radius: 50%; background: rgba(79,70,229,0.18); filter: blur(32px); pointer-events: none; }
  .pt-kpi-grid { position: relative; flex: 1 1 560px; display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: clamp(18px, 3vw, 48px); }
  .pt-kpi-item { border-left: 2px solid; padding-left: 16px; }
  .pt-kpi-label { font-size: 12px; font-weight: 600; letter-spacing: 1px; text-transform: uppercase; color: #c7d2fe; }
  .pt-kpi-value { font-size: clamp(22px, 2vw, 30px); font-weight: 700; letter-spacing: -0.5px; margin-top: 6px; font-variant-numeric: tabular-nums; color: #fff; }
  .pt-kpi-value.amber { color: #fcd34d; } .pt-kpi-value.green { color: #6ee7b7; } .pt-kpi-value.rose { color: #fda4af; }
  .pt-kpi-note { font-size: 11.5px; margin-top: 4px; color: rgba(199,210,254,0.8); }
  .pt-kpi-note.amber { color: rgba(253,230,138,0.8); } .pt-kpi-note.green { color: rgba(167,243,208,0.8); } .pt-kpi-note.rose { color: rgba(254,205,211,0.8); }
  .pt-kpi-pills { position: relative; display: flex; flex-direction: column; align-items: flex-end; gap: 10px; }
  .pt-kpi-pill {
    display: inline-flex; align-items: center; gap: 8px; padding: 5px 13px; border-radius: 999px; white-space: nowrap;
    font-size: 11.5px; font-weight: 600; letter-spacing: 0.6px; text-transform: uppercase;
    background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.12); color: #e0e7ff;
  }
  .pt-kpi-pill.green { background: rgba(16,185,129,0.2); border-color: rgba(52,211,153,0.3); color: #6ee7b7; }
  .pt-kpi-pill .pulse { width: 6px; height: 6px; border-radius: 50%; background: #34d399; animation: ptPulse 1.8s ease-in-out infinite; }
  @keyframes ptPulse { 0%,100% { opacity: 1 } 50% { opacity: 0.35 } }
  @media (max-width: 900px) { .pt-kpi-pills { flex-direction: row; flex-wrap: wrap; align-items: flex-start; width: 100%; } }

  /* Table card */
  .pt-card { margin-bottom: 22px; border-radius: 18px; border: 1px solid #e2e8f0; overflow: hidden; background: #fff; box-shadow: 0 1px 2px rgba(15,23,42,0.04); }
  .pt-card-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 14px 18px; background: rgba(248,250,252,0.6); border-bottom: 1px solid #f1f5f9; }
  .pt-period-pill { display: inline-flex; align-items: center; gap: 7px; padding: 5px 11px; border-radius: 9px; background: #eef2ff; border: 1px solid #c7d2fe; color: #3730a3; font-size: 13px; font-weight: 600; }
  .pt-card-sub { font-size: 12.5px; color: #64748b; }
  .pt-scroll { overflow-x: auto; }
  .pt-scroll::-webkit-scrollbar { height: 6px; }
  .pt-scroll::-webkit-scrollbar-track { background: #f1f5f9; }
  .pt-scroll::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 3px; }
  .pt-table { border-collapse: separate; border-spacing: 0; width: 100%; white-space: nowrap; }
  .pt-table th {
    background: rgba(248,250,252,0.9); color: #64748b; font-size: 12px; font-weight: 700; letter-spacing: 0.8px;
    text-transform: uppercase; padding: 14px 16px; border-bottom: 1px solid #e2e8f0; text-align: right;
  }
  .pt-table th.left { text-align: left; }
  .pt-table th.center, .pt-table td.center { text-align: center; }
  .pt-table th.brand { color: #312e81; }
  .pt-table td { padding: 16px; border-bottom: 1px solid #f1f5f9; font-size: 13.5px; color: #1e293b; text-align: right; font-variant-numeric: tabular-nums; vertical-align: top; }
  .pt-table tr.pt-row:hover td { background: rgba(248,250,252,0.7); }
  .pt-table tr.saving td { opacity: 0.55; }
  .pt-name { position: sticky; left: 0; z-index: 2; background: #fff; text-align: left !important; min-width: 300px; max-width: 360px; }
  .pt-table th.pt-name { background: #f8fafc; z-index: 3; }
  .pt-table tr.pt-row:hover td.pt-name { background: #f8fafc; }
  .pt-proj { display: flex; align-items: flex-start; gap: 12px; }
  .pt-proj-line { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .pt-proj-name { font-size: 15px; font-weight: 600; color: #0f172a; overflow: hidden; text-overflow: ellipsis; }
  .pt-badges { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 7px; }
  .pt-row-actions { display: flex; align-items: center; gap: 2px; opacity: 0.35; transition: opacity 0.15s; }
  .pt-table tr.pt-row:hover .pt-row-actions, .pt-row-actions:focus-within { opacity: 1; }
  @media (hover: none) { .pt-row-actions { opacity: 1; } }
  .pt-gross { font-weight: 600; font-size: 14.5px; color: #0f172a; }
  .pt-gross-sub { display: block; font-size: 12px; color: #94a3b8; margin-top: 4px; }
  .pt-wd { display: flex; align-items: center; justify-content: flex-end; gap: 5px; margin-top: 6px; font-size: 12px; color: #64748b; white-space: nowrap; }
  .pt-wd b { color: #0f172a; }
  .pt-wd-auto { color: #b45309; }
  .pt-wd .pt-inp { width: 54px; height: 28px; }
  .pt-wd-btn { height: 24px; padding: 0 7px; border-radius: 7px; border: 1px solid #e2e8f0; background: #fff; color: #4338ca; font: inherit; font-size: 11.5px; font-weight: 600; cursor: pointer; }
  .pt-wd-btn:hover:not(:disabled) { background: #eef2ff; border-color: #c7d2fe; }
  .pt-wd-btn.save { color: #047857; }
  .pt-gross-edit { display: inline-flex; align-items: center; gap: 4px; justify-content: flex-end; margin-top: 6px; font-size: 12px; color: #64748b; }
  .pt-inp {
    width: 64px; height: 32px; padding: 0 8px; border: 1px solid #cbd5e1; border-radius: 8px; background: #fff;
    font: inherit; font-size: 13.5px; text-align: center; color: #0f172a; outline: none; font-variant-numeric: tabular-nums;
    box-shadow: 0 1px 2px rgba(15,23,42,0.05); transition: border-color 0.15s, box-shadow 0.15s;
  }
  .pt-inp.wide { width: 104px; }
  .pt-inp:hover { border-color: #94a3b8; }
  .pt-inp:focus { border-color: #4338ca; box-shadow: 0 0 0 3px rgba(67,56,202,0.14); }
  .pt-pct-chip { display: inline-block; padding: 3px 9px; border-radius: 6px; background: #f1f5f9; color: #334155; font-size: 13px; font-weight: 500; }
  /* Written as ".pt-table td.x" so they beat the default ".pt-table td" colour */
  .c-gst, .pt-table td.c-gst { color: #475569; }
  .c-inv, .pt-table td.c-inv { color: #0f172a; }
  .c-tds, .pt-table td.c-tds { color: #64748b; }
  .c-rec, .pt-table td.c-rec { color: #0f172a; font-weight: 700; font-size: 14.5px; }
  /* Variance / Deduction: received less than expected → red, received in full or more → green */
  .c-ded-pos, .pt-table td.c-ded-pos, .pt-total td.c-ded-pos { color: #dc2626; font-weight: 700; }
  .c-ded-zero, .pt-table td.c-ded-zero, .pt-total td.c-ded-zero { color: #059669; font-weight: 700; }
  .c-muted, .pt-table td.c-muted { color: #cbd5e1; }
  .pt-total td { background: #f8fafc; font-weight: 600; border-top: 1px solid #e2e8f0; border-bottom: none; vertical-align: middle; padding-top: 18px; padding-bottom: 18px; }
  .pt-total td.pt-name { background: #f8fafc; font-size: 13px; font-weight: 700; color: #334155; letter-spacing: 0.8px; text-transform: uppercase; }
  .pt-total td.c-rec { color: #4338ca; }
  .pt-rec-chip { display: inline-block; padding: 3px 10px; border-radius: 7px; background: #ecfdf5; border: 1px solid #a7f3d0; color: #047857; font-weight: 700; }
  .pt-empty { padding: 40px 20px; text-align: center; color: #94a3b8; font-size: 13.5px; }
  .pt-type { display: inline-block; background: #eef2ff; border: 1px solid #c7d2fe; color: #4338ca; border-radius: 5px; padding: 2px 6px; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.3px; flex-shrink: 0; }
  .pt-type.intl { background: #f0f9ff; border-color: #bae6fd; color: #0369a1; }
  .pt-legend { margin-top: 8px; font-size: 12px; color: #94a3b8; text-align: center; line-height: 1.7; }
  .pt-toast { position: fixed; bottom: 26px; right: 26px; padding: 12px 16px; border-radius: 12px; font-size: 13px; font-weight: 500; z-index: 9999; background: #fff; box-shadow: 0 8px 28px rgba(15,23,42,0.16); }
  .pt-toast.error { color: #dc2626; border: 1px solid #fecaca; }
  input[type=number].pt-inp::-webkit-inner-spin-button, input[type=number].pt-inp::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
  input[type=number].pt-inp { -moz-appearance: textfield; }
  @media (max-width: 720px) {
    .pt-name { min-width: 220px; max-width: 240px; }
    .pt-select { min-width: 0; }
    .pt-monthbar-meta { width: 100%; margin-left: 0; }
  }

  /* Row badges + buttons */
  .inv-badge {
    display: inline-flex; align-items: center; gap: 4px; cursor: pointer;
    background: #ecfdf5; border: 1px solid #a7f3d0; color: #047857;
    border-radius: 6px; padding: 2px 8px; font-size: 11.5px; font-weight: 500; white-space: nowrap;
  }
  .inv-badge:hover { background: #d1fae5; }
  .team-badge {
    display: inline-flex; align-items: center; gap: 4px; cursor: pointer;
    background: #f1f5f9; border: 1px solid #e2e8f0; color: #475569;
    border-radius: 6px; padding: 2px 8px; font-size: 11.5px; font-weight: 500; white-space: nowrap;
  }
  .team-badge:hover { background: #e2e8f0; }
  .tax-badge { display: inline-flex; align-items: center; background: #fff7ed; border: 1px solid #fed7aa; color: #c2410c; border-radius: 5px; padding: 1px 6px; font-size: 10px; font-weight: 600; }
  .delete-proj-btn, .team-proj-btn {
    width: 30px; height: 30px; border-radius: 8px; flex-shrink: 0; padding: 0;
    border: 1px solid transparent; background: transparent; color: #94a3b8;
    display: flex; align-items: center; justify-content: center; cursor: pointer;
    transition: background 0.15s, border-color 0.15s, color 0.15s;
  }
  .team-proj-btn:hover { background: #eef2ff; border-color: #c7d2fe; color: #4338ca; }
  .delete-proj-btn:hover { background: #fff1f2; border-color: #fecdd3; color: #e11d48; }

  /* ⋯ menu */
  .pt-menu {
    position: fixed; z-index: 900; width: 230px; background: #fff; border: 1px solid #e2e8f0;
    border-radius: 14px; box-shadow: 0 16px 40px rgba(15,23,42,0.16); padding: 6px;
    font-family: 'Inter', -apple-system, sans-serif; animation: ptMenuIn 0.12s ease;
  }
  @keyframes ptMenuIn { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }
  .pt-menu-head { font-size: 11.5px; font-weight: 600; color: #94a3b8; padding: 7px 10px 8px; border-bottom: 1px solid #f1f5f9; margin-bottom: 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .pt-menu-item {
    display: flex; align-items: center; gap: 9px; width: 100%; border: none; background: none;
    padding: 9px 10px; border-radius: 9px; font: inherit; font-size: 13.5px; font-weight: 500;
    color: #334155; cursor: pointer; text-align: left;
  }
  .pt-menu-item:hover { background: #eef2ff; color: #3730a3; }
  .pt-menu-item span { width: 18px; text-align: center; }

  /* Popups */
  .proj-modal-overlay {
    position: fixed; inset: 0; z-index: 100; display: flex; align-items: center; justify-content: center;
    padding: clamp(10px, 3vw, 32px); background: rgba(15,23,42,0.45);
    backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); animation: ptFade 0.15s ease-out;
  }
  @keyframes ptFade { from { opacity: 0 } to { opacity: 1 } }
  @keyframes ptPop { from { opacity: 0; transform: translateY(8px) scale(0.98) } to { opacity: 1; transform: none } }
  .proj-modal-box, .delete-modal-box {
    background: #fff; padding: 26px; border-radius: 20px; width: 400px; max-width: 100%;
    box-shadow: 0 30px 80px rgba(15,23,42,0.28); border: 1px solid #e2e8f0; animation: ptPop 0.18s ease-out;
  }
  .proj-modal-field { display: flex; flex-direction: column; gap: 7px; margin-bottom: 14px; }
  .proj-modal-field label { font-size: 11.5px; color: #64748b; font-weight: 600; letter-spacing: 0.6px; text-transform: uppercase; font-family: 'Inter', sans-serif; }
  .proj-modal-field input {
    height: 42px; padding: 0 12px; border: 1px solid #e2e8f0; border-radius: 11px;
    font-size: 14px; outline: none; background: #f8fafc; font-variant-numeric: tabular-nums; color: #0f172a;
    transition: border-color 0.15s, box-shadow 0.15s;
  }
  .proj-modal-field input:focus { border-color: #4338ca; background: #fff; box-shadow: 0 0 0 3px rgba(67,56,202,0.12); }
  .team-modal-box {
    background: #fff; border-radius: 20px; width: 580px; max-width: 100%; max-height: calc(100vh - 48px);
    display: flex; flex-direction: column; overflow: hidden; border: 1px solid #e2e8f0;
    box-shadow: 0 30px 80px rgba(15,23,42,0.28); font-family: 'Inter', sans-serif; animation: ptPop 0.18s ease-out;
  }
  .team-modal-head { padding: 20px 24px 16px; border-bottom: 1px solid #e2e8f0; background: linear-gradient(135deg, #f8fafc 0%, #eef2ff 100%); }
  .team-modal-body { padding: 18px 24px; overflow-y: auto; flex: 1; min-height: 0; }
  .team-modal-foot { padding: 14px 24px; border-top: 1px solid #f1f5f9; background: #f8fafc; display: flex; justify-content: flex-end; gap: 8px; }
  .team-modal-foot button { height: 40px; border-radius: 11px !important; font-size: 13.5px !important; padding: 0 18px !important; }
  .team-row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  @media (max-width: 480px) { .team-row2 { grid-template-columns: 1fr; } }
  .team-rule { background: #eef2ff; border: 1px solid #e0e7ff; border-radius: 11px; padding: 10px 13px; font-size: 12.5px; color: #3730a3; margin: 4px 0 16px; line-height: 1.6; }
  .team-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
  .team-chip { display: inline-flex; align-items: center; gap: 6px; padding: 4px 6px 4px 11px; border-radius: 999px; background: #eef2ff; border: 1px solid #c7d2fe; color: #3730a3; font-size: 12.5px; font-weight: 500; }
  .team-chip button { border: none; background: transparent; color: #6366f1; cursor: pointer; font-size: 15px; line-height: 1; padding: 0 2px; }
  .team-search { width: 100%; height: 40px; padding: 0 12px; border: 1px solid #e2e8f0; border-radius: 11px; background: #f8fafc; font-size: 13.5px; outline: none; margin-bottom: 8px; font-family: inherit; }
  .team-search:focus { border-color: #4338ca; background: #fff; box-shadow: 0 0 0 3px rgba(67,56,202,0.12); }
  .team-list { border: 1px solid #e2e8f0; border-radius: 12px; max-height: 240px; overflow-y: auto; }
  .team-item { display: flex; align-items: center; gap: 10px; padding: 10px 13px; cursor: pointer; border-bottom: 1px solid #f1f5f9; font-size: 13.5px; color: #0f172a; }
  .team-item:last-child { border-bottom: none; }
  .team-item:hover { background: #f8fafc; }
  .team-item input { width: 16px; height: 16px; accent-color: #4338ca; cursor: pointer; }
  .team-item .meta { font-size: 11.5px; color: #94a3b8; }
  .team-err { margin-top: 12px; padding: 10px 13px; border-radius: 10px; background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; font-size: 12.5px; }

  /* Per-person gross lines + team rates (staff-rate billing) */
  .pt-staff-lines { display: flex; flex-direction: column; align-items: flex-end; gap: 1px; }
  .pt-staff-line { white-space: nowrap; }
  .team-rates { border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden; margin-bottom: 12px; }
  .team-rate-row { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid #f1f5f9; }
  .team-rate-name { flex: 1; min-width: 0; font-size: 13px; font-weight: 500; color: #0f172a; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .team-rate-input { display: inline-flex; align-items: center; gap: 4px; border: 1px solid #e2e8f0; border-radius: 9px; padding: 0 9px; background: #fff; font-size: 12.5px; color: #94a3b8; }
  .team-rate-input:focus-within { border-color: #4338ca; box-shadow: 0 0 0 3px rgba(67,56,202,0.12); }
  .team-rate-input input { width: 80px; border: none; outline: none; padding: 7px 0; font: inherit; font-size: 13px; color: #0f172a; text-align: right; background: transparent; }
  .team-rate-input input::-webkit-inner-spin-button, .team-rate-input input::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
  .team-rate-input .unit { font-size: 11.5px; }
  .team-rate-x { border: none; background: transparent; color: #94a3b8; cursor: pointer; font-size: 17px; line-height: 1; padding: 2px 5px; border-radius: 6px; }
  .team-rate-x:hover { color: #dc2626; background: #fef2f2; }
  .team-rate-total { display: flex; justify-content: space-between; padding: 9px 12px; background: #f8fafc; font-size: 12.5px; color: #64748b; }
  .team-rate-total b { color: #0f172a; font-variant-numeric: tabular-nums; }

  /* Staff pay (team popup) */
  .team-rate-row { flex-wrap: wrap; }
  .team-rate-name { flex: 1 1 120px; }
  .team-rate-input > span { white-space: nowrap; }
  .team-rate-input.pay { background: #f0fdf4; border-color: #bbf7d0; color: #15803d; }
  @media (max-width: 520px) { .team-rate-name { flex-basis: 100%; } .team-rate-input { flex: 1; } .team-rate-input input { width: 100%; min-width: 0; } .team-rate-input .unit { display: none; } }
  .team-rate-input.from input { width: 122px; text-align: left; font-size: 12.5px; }
  .team-rate-change { flex-basis: 100%; display: flex; align-items: center; flex-wrap: wrap; gap: 6px; padding: 7px 10px; border-radius: 9px; background: #fffbeb; border: 1px solid #fde68a; color: #92400e; font-size: 12px; }
  .team-rate-change input { height: 28px; border: 1px solid #fcd34d; border-radius: 7px; background: #fff; font: inherit; font-size: 12px; padding: 0 6px; color: #0f172a; }
  .team-rate-input.pay:focus-within { border-color: #16a34a; box-shadow: 0 0 0 3px rgba(22,163,74,0.12); }
  .team-rate-margin { display: flex; justify-content: space-between; padding: 0 12px 9px; background: #f8fafc; font-size: 12.5px; color: #64748b; }
  .team-rate-margin b { font-variant-numeric: tabular-nums; }

  /* Billing / Revenue switch (month bar) */
  .pt-seg { display: inline-flex; gap: 2px; padding: 3px; border-radius: 11px; background: #f1f5f9; border: 1px solid #e2e8f0; margin-right: 6px; }
  .pt-seg button { height: 28px; padding: 0 13px; border: none; border-radius: 8px; background: transparent; font: inherit; font-size: 13px; font-weight: 500; color: #64748b; cursor: pointer; white-space: nowrap; }
  .pt-seg button:hover:not(.on) { color: #0f172a; }
  .pt-seg button.on { background: #fff; color: #3730a3; font-weight: 600; box-shadow: 0 1px 2px rgba(15,23,42,0.1); }
  @media (max-width: 720px) { .pt-seg { width: 100%; margin-right: 0; } .pt-seg button { flex: 1; } }

  /* Project revenue */
  .rv-pos { color: #047857; font-weight: 700; } .rv-neg { color: #dc2626; font-weight: 700; }
  .rv-margin { display: inline-block; min-width: 56px; padding: 3px 9px; border-radius: 7px; font-size: 12.5px; font-weight: 600; text-align: center; }
  .rv-margin.pos { background: #ecfdf5; border: 1px solid #a7f3d0; color: #047857; }
  .rv-margin.neg { background: #fef2f2; border: 1px solid #fecaca; color: #dc2626; }
  .rv-lines { display: flex; flex-direction: column; align-items: flex-end; gap: 1px; font-size: 12px; color: #94a3b8; margin-top: 4px; font-weight: 400; }
  .rv-warn { color: #d97706; }
  .rv-set { border: none; background: none; padding: 0; font: inherit; font-size: 12px; color: #4338ca; font-weight: 600; cursor: pointer; margin-top: 4px; }
  .rv-set:hover { text-decoration: underline; }
  .rv-edit { display: inline-flex; align-items: center; justify-content: flex-end; gap: 4px; font-weight: 600; color: #475569; }
  .rv-minus { color: #94a3b8; margin-right: 1px; }
  .rv-row-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; margin-top: 6px; }
  .rv-ms-pay { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
  .rv-ms-line { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .rv-ms-line select.pt-inp { width: 160px; text-align: left; }
  .rv-ms-x { border: none; background: none; color: #94a3b8; font-size: 17px; cursor: pointer; padding: 0 4px; }
  .rv-ms-x:hover { color: #e11d48; }
  .rv-edit-btn { display: inline-flex; align-items: center; gap: 4px; height: 26px; padding: 0 8px; border-radius: 7px; border: 1px solid #e2e8f0; background: #fff; color: #4338ca; font: inherit; font-size: 11.5px; font-weight: 600; cursor: pointer; }
  .rv-edit-btn:hover:not(:disabled) { background: #eef2ff; border-color: #c7d2fe; }
  .rv-edit-btn.save { color: #047857; }
  .rv-edit-btn.save:hover { background: #ecfdf5; border-color: #a7f3d0; }

  /* Shadows */
  .team-badge.shadow { background: #f5f3ff; border-color: #ddd6fe; color: #6d28d9; }
  .pt-via { font-style: normal; color: #7c3aed; }
  .team-sh { border: 1px solid #ede9fe; background: #faf8ff; border-radius: 12px; padding: 12px; margin-bottom: 14px; }
  .team-sh-title { font-size: 12px; font-weight: 600; color: #5b21b6; margin-bottom: 4px; }
  .team-sh-help { font-size: 11.5px; color: #6b7280; line-height: 1.55; margin-bottom: 10px; }
  .team-sh-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 10px; margin-bottom: 6px; border-radius: 9px; background: #fff; border: 1px solid #ede9fe; font-size: 12.5px; color: #334155; }
  .team-sh-row b { color: #0f172a; font-weight: 600; }
  .team-sh-add { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .team-sh-add select, .team-sh-add input { height: 34px; border: 1px solid #e2e8f0; border-radius: 9px; background: #fff; font: inherit; font-size: 12.5px; color: #0f172a; padding: 0 8px; min-width: 0; }
  .team-sh-add select { flex: 1 1 120px; }
  .team-sh-add input { flex: 0 0 132px; }
  .team-sh-word { font-size: 12px; color: #6b7280; }
  .team-sh-btn { height: 34px; padding: 0 14px; border: none; border-radius: 9px; background: #6d28d9; color: #fff; font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; }
  .team-sh-btn:disabled { opacity: 0.5; }

  /* Yearly (month-wise) */
  .pt-table th.yr-month, .pt-table td.yr-month { position: sticky; left: 0; z-index: 2; background: #fff; text-align: left; min-width: 140px; font-weight: 600; color: #0f172a; }
  .pt-table th.yr-month { background: #f8fafc; z-index: 3; color: #64748b; }
  .pt-table tr.pt-row:hover td.yr-month { background: #f8fafc; }
  .pt-table tr.yr-off td { color: #cbd5e1; }
  .pt-table tr.yr-off td.yr-month { color: #94a3b8; font-weight: 500; }
  .pt-total td.yr-month { background: #f8fafc; font-size: 13px; font-weight: 700; color: #334155; letter-spacing: 0.8px; text-transform: uppercase; }
  .yr-err { color: #dc2626; font-weight: 700; }
`;

// "09:00" → "9:00 AM"
const fmtTime12 = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
  if (!m) return '';
  const h = Number(m[1]);
  return `${((h + 11) % 12) + 1}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
};
// "09:00" + 30 → "09:30"
const addMinutes = (hhmm, mins) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
  if (!m) return '';
  const t = Math.min(24 * 60 - 1, Number(m[1]) * 60 + Number(m[2]) + Number(mins || 0));
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};
const staffName = (s) => `${s.firstName || ''} ${s.lastName || ''}`.trim() || s.employeeId || 'Staff';

// A project's current team as { staffId: "rate" } for editing.
// Older projects without staff rates get their single amount split so the totals don't change:
//   monthly → expected amount ÷ staff · daily / hourly → the old rate for each person
const initialStaffRates = (p) => {
  const list = p.staffRates || [];
  if (list.length > 0) {
    const out = {};
    list.filter(r => r.active !== false).forEach(r => { out[String(r.staffId)] = String(round2(r.rate)); });
    return out;
  }
  const ids = (p.assignedStaff || []).map(String);
  const type = (p.projectType || 'monthly').toLowerCase();
  const each = type === 'monthly'
    ? (Number(p.expectedAmount) || 0) / (ids.length || 1)
    : type === 'daily' ? Number(p.defaultDailyRate) || 0 : Number(p.defaultHourlyRate) || 0;
  const out = {};
  ids.forEach(id => { out[id] = each > 0 ? String(round2(each)) : ''; });
  return out;
};
// A project's current team pay as { staffId: "pay" } (₹, same unit as the rate)
const initialStaffCosts = (p) => {
  const out = {};
  (p.staffRates || []).filter(r => r.active !== false).forEach(r => { out[String(r.staffId)] = Number(r.cost) > 0 ? String(round2(r.cost)) : ''; });
  return out;
};
// The rate saved for someone on the project now (null = not on it yet) · "2026-12" for this month
const savedRateOf = (p, id) => {
  const r = ((p && p.staffRates) || []).find(x => String(x.staffId) === String(id) && x.active !== false);
  return r ? Number(r.rate) || 0 : null;
};
const thisMonthKey = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 7);
// "$100 to Nov 2026 · $200 from Dec 2026" for someone whose rate changed
const rateHistoryText = (p, id, sym) => {
  const r = ((p && p.staffRates) || []).find(x => String(x.staffId) === String(id));
  const list = [...((r && r.rates) || [])].sort((a, b) => (String(a.from || '') < String(b.from || '') ? -1 : 1));
  if (list.length < 2) return '';
  return list.map((e, i) => {
    const next = list[i + 1];
    const amt = `${sym}${round2(e.rate).toLocaleString('en-IN')}`;
    if (!e.from) return `${amt} to ${ymLabel(ymPrev(next.from))}`;
    return next ? `${amt} ${ymLabel(e.from)}–${ymLabel(ymPrev(next.from))}` : `${amt} from ${ymLabel(e.from)}`;
  }).join(' · ');
};
// ─── Shadows ───
const isoDay = (d) => { if (!d) return ''; const x = new Date(d); return isNaN(x) ? '' : x.toISOString().slice(0, 10); };
const todayISO = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
const fmtDay = (iso) => { const [y, m, d] = String(iso || '').split('-').map(Number); return y ? `${d} ${CAL_MONTHS[m - 1]} ${y}` : ''; };
// Shadows still running today (the ones shown and edited in the team popup)
const runningShadows = (p) => (p.shadows || []).filter(s => !s.to || isoDay(s.to) >= todayISO())
  .map(s => ({ staffId: String(s.staffId), forStaffId: String(s.forStaffId), from: isoDay(s.from) }));
// Who covered this person on project p during a month (for the "via" note on their line)
const shadowInMonth = (p, staffId, monthIndex, year) => {
  const first = `${year}-${String(monthIndex + 1).padStart(2, '0')}-01`;
  const last = `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(new Date(year, monthIndex + 1, 0).getDate()).padStart(2, '0')}`;
  return (p.shadows || []).find(s => String(s.forStaffId) === String(staffId) && isoDay(s.from) <= last && (!s.to || isoDay(s.to) >= first));
};

// "/month", "/day" or "/hr" for a project
const rateUnit = (p) => ({ hourly: '/hr', daily: '/day' }[(p.projectType || 'monthly').toLowerCase()] || '/month');
// Symbol the project's rates are entered in
const rateSymbol = (p) => ((p.projectScope || 'domestic') === 'international' && p.amountsInForeignCurrency
  ? (CURRENCY_SYMBOLS[p.currency] || `${p.currency} `).trim()
  : '₹');

function ProjectAvatar({ name = '' }) {
  const palette = ['#4f46e5','#0891b2','#7c3aed','#0d9488','#2563eb','#db2777','#ea580c','#059669'];
  const color   = palette[name.charCodeAt(0) % palette.length];
  const initials = name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
  return (
    <div style={{
      width: 34, height: 34, borderRadius: 10, flexShrink: 0,
      background: color + '12', border: `1px solid ${color}38`,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      fontSize: 12, fontWeight: 700, color,
      fontFamily: "'Inter', sans-serif", letterSpacing: 0.3,
    }}>
      {initials}
    </div>
  );
}

const ProjectTable = () => {
  const navigate = useNavigate();
  const now = new Date();
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Which table(s) to show: "m-2026-10" = one month (0 = Jan), "fy-2026" = every month of FY 2026-27
  const [view, setView] = useState(`m-${now.getFullYear()}-${now.getMonth()}`);
  // What to show for that period: 'billing' = the month tables · 'revenue' = the Project revenue table only
  const [section, setSection] = useState('billing');
  // Project type filter for the tables: 'all' | 'monthly' | 'daily' | 'hourly'
  const [typeFilter, setTypeFilter] = useState('all');
  // Find projects by name (also matches the client's name); shared by the monthly, revenue and yearly tables
  const [nameQuery, setNameQuery] = useState('');
  const nameQ = nameQuery.trim().toLowerCase();
  const nameMatch = (p) => !nameQ || [p.projectName, p.clientName, p.companyName].filter(Boolean).join(' ').toLowerCase().includes(nameQ);
  // Pick one project, and/or see only projects by payment: fully received, still to receive, or nothing billed
  const [pickProject, setPickProject] = useState('all');
  const [payFilter, setPayFilter] = useState('all'); // 'all' | 'received' | 'pending' | 'none'
  const projectMatch = (p) => pickProject === 'all' || String(p._id) === pickProject;
  const payMatch = (r) => {
    if (payFilter === 'all') return true;
    const due = Number(r.toReceive) || 0, got = Number(r.received) || 0;
    if (payFilter === 'none') return due <= 0;
    if (payFilter === 'received') return due > 0 && got >= due - 1;   // ₹1 leeway for rounding
    return due > 0 && got < due - 1;                                   // pending
  };
  // Yearly view: 'fy' (Apr → Mar) or 'cal' (Jan → Dec), the year, and the project ('all' or an id)
  const [yearMode, setYearMode] = useState('fy');
  const [yearlyYear, setYearlyYear] = useState(fyStartYearForDate(now.getFullYear(), now.getMonth()));
  const [yearlyProject, setYearlyProject] = useState('all');

  // Cells being typed in: key `${projectId}|${month}|${year}|${field}` → text
  const [drafts, setDrafts] = useState({});
  const [savingRow, setSavingRow] = useState(null);
  // Attendance per month: "2026-10" → { status: 'loading' | 'ok' | 'error', summary }
  const [attByMonth, setAttByMonth] = useState({});
  const syncedRef = React.useRef(new Set()); // rows already brought up to date this visit
  const [toast, setToast] = useState(null);

  // ─── INVOICES (⋯ → Raise invoice) ───
  const [menu, setMenu] = useState(null);             // { p, month, year, r, x, y } — the open ⋯ menu
  const [invoiceFor, setInvoiceFor] = useState(null); // { p, month, year, r, invoice? } — the open invoice popup
  const [invoices, setInvoices] = useState([]);

  // ─── DELETE STATE ───
  const [deleteConfirm, setDeleteConfirm] = useState(null); // { project }
  const [deleting, setDeleting] = useState(false);

  // ─── TEAM STATE (⋯ button: assigned staff + login time) ───
  const [staffList, setStaffList] = useState([]);
  const [teamProject, setTeamProject] = useState(null);
  const [teamLoginTime, setTeamLoginTime] = useState('');
  const [teamLateWindow, setTeamLateWindow] = useState('30');
  const [teamSelected, setTeamSelected] = useState([]);
  const [teamRates, setTeamRates] = useState({}); // staffId → rate text
  const [teamCosts, setTeamCosts] = useState({}); // staffId → pay text (₹, what you pay them on this project)
  const [teamFrom, setTeamFrom] = useState({});   // staffId → billed from "YYYY-MM-DD" ('' = since the project started)
  const [teamRateFrom, setTeamRateFrom] = useState({}); // staffId → "YYYY-MM" a changed rate starts from (earlier months keep the old rate)
  const [teamSearch, setTeamSearch] = useState('');
  const [teamSaving, setTeamSaving] = useState(false);
  const [teamError, setTeamError] = useState('');
  const [teamShadows, setTeamShadows] = useState([]);          // [{ staffId, forStaffId, from: 'YYYY-MM-DD' }]
  const [shadowPick, setShadowPick] = useState({ staffId: '', forStaffId: '', from: '' });
  // ─── PAY RECEIVED IN ₹ popup (international projects) ───
  // { p, on, list: [{ from: 'YYYY-MM', amount }], from, amount, saving, error }
  const [payEdit, setPayEdit] = useState(null);
  // ─── REVENUE table edits: `${projectId}|${month}|${year}|billed|cost` → text being typed ───
  const [rvDraft, setRvDraft] = useState({});
  const [rvSaving, setRvSaving] = useState(null);
  const [rvEditing, setRvEditing] = useState(null);
  // Milestone projects: what you paid each employee, being typed → [{ staffId, amount }]
  const [msPaid, setMsPaid] = useState([]);
  // Working days being edited for one project month: { key: `${projectId}|${month}|${year}`, value }
  const [wdEdit, setWdEdit] = useState(null);
  const [wdSaving, setWdSaving] = useState(null); // `${projectId}|${month}|${year}` of the row open for editing

  const showToast = (type, msg) => {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 2800);
  };

  // ─── LOAD PROJECTS ───
  useEffect(() => {
    const fetchProjects = async () => {
      try {
        const cached = sessionStorage.getItem(PROJECT_CACHE_KEY);
        if (cached) {
          setProjects(JSON.parse(cached));
          setLoading(false);
          return;
        }
        const res = await fetch(`${API_BASE}/project/all`);
        if (!res.ok) throw new Error('bad status');
        const data = await res.json();
        const list = Array.isArray(data) ? data : [];
        sessionStorage.setItem(PROJECT_CACHE_KEY, JSON.stringify(list));
        setProjects(list);
      } catch (err) {
        setError('Failed to load projects.');
      } finally {
        setLoading(false);
      }
    };
    fetchProjects();
  }, []);

  const saveProjects = (next) => {
    sessionStorage.setItem(PROJECT_CACHE_KEY, JSON.stringify(next));
    return next;
  };

  // Staff list for the team popup and the "assigned" badges
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/staff/all`);
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled) setStaffList(Array.isArray(data) ? data : []);
      } catch (e) { /* the badges just won't show names */ }
    })();
    return () => { cancelled = true; };
  }, []);

  // Invoices already raised → "invoiced" tag on the row
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/invoices/all`);
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled) setInvoices(Array.isArray(data) ? data : []);
      } catch (e) { /* the tags just won't show */ }
    })();
    return () => { cancelled = true; };
  }, []);

  // project id + month + year → its (not cancelled) invoice · milestone id → its invoice (milestone projects)
  const invoiceByMonth = useMemo(() => {
    const map = {};
    invoices.forEach(inv => {
      if (inv.status !== 'cancelled' && inv.projectId && !inv.milestoneId) map[`${inv.projectId}|${inv.month}|${inv.year}`] = inv;
    });
    return map;
  }, [invoices]);
  const invoiceByMilestone = useMemo(() => {
    const map = {};
    invoices.forEach(inv => { if (inv.status !== 'cancelled' && inv.milestoneId) map[String(inv.milestoneId)] = inv; });
    return map;
  }, [invoices]);

  useEffect(() => {
    if (!menu) return;
    const shut = () => setMenu(null);
    const onKey = (e) => { if (e.key === 'Escape') shut(); };
    document.addEventListener('mousedown', shut);
    window.addEventListener('scroll', shut, true);
    window.addEventListener('resize', shut);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', shut);
      window.removeEventListener('scroll', shut, true);
      window.removeEventListener('resize', shut);
      document.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  const openMenu = (e, p, month, year, r) => {
    e.stopPropagation();
    const box = e.currentTarget.getBoundingClientRect();
    const width = 230;
    setMenu({
      p, month, year, r,
      x: Math.max(8, Math.min(box.right - width, window.innerWidth - width - 8)),
      y: box.bottom + 6 + 190 > window.innerHeight ? box.top - 6 - 172 : box.bottom + 6,
    });
  };

  // After an invoice is saved: show its tag, remember the customer on the project,
  // and copy the amount received into that month's "Received" (the server saves the same)
  const onInvoiceSaved = (inv) => {
    setInvoices(list => [inv, ...list.filter(x => x._id !== inv._id)]);
    if (inv.projectId) {
      // Every invoice of that project month (milestone projects can have several in one month)
      const paidOf = (x) => (x.status === 'cancelled' ? 0
        : round2((Number(x.amountPaid) || 0) * (x.currency && x.currency !== 'INR' ? Number(x.fxRate) || 0 : 1)));
      const paidInr = round2([inv, ...invoices.filter(x => x._id !== inv._id && String(x.projectId) === String(inv.projectId)
        && Number(x.month) === Number(inv.month) && Number(x.year) === Number(inv.year))].reduce((t, x) => t + paidOf(x), 0));
      const monName = CAL_MONTHS[Number(inv.month)];
      const withPaid = (bds = []) => {
        if (inv.month === null || inv.month === undefined || !inv.year) return bds;
        const i = bds.findIndex(b => b.month === monName && Number(b.year) === Number(inv.year));
        if (i > -1) return bds.map((b, j) => (j === i && (paidInr > 0 || Number(b.paid) > 0) ? { ...b, paid: paidInr } : b));
        return paidInr > 0 ? [...bds, { month: monName, year: Number(inv.year), amt: 0, paid: paidInr }] : bds;
      };
      setProjects(prev => {
        const next = prev.map(p => (String(p._id) === String(inv.projectId)
          ? { ...p, customerId: inv.customerId, billingCompanyId: inv.companyId, monthlyBreakdowns: withPaid(p.monthlyBreakdowns) } : p));
        sessionStorage.setItem(PROJECT_CACHE_KEY, JSON.stringify(next));
        return next;
      });
    }
  };

  // ─── TEAM POPUP ───
  const openTeam = (project) => {
    setTeamProject(project);
    setTeamLoginTime(project.loginTime || '');
    setTeamLateWindow(String(project.lateWindowMinutes ?? 30));
    setTeamSelected((project.assignedStaff || []).map(String));
    setTeamRates(initialStaffRates(project));
    setTeamCosts(initialStaffCosts(project));
    setTeamFrom(Object.fromEntries((project.staffRates || []).filter(r => r.active !== false).map(r => [String(r.staffId), isoDay(r.from)])));
    setTeamRateFrom({});
    const sh = runningShadows(project);
    setTeamShadows(sh);
    // Shadows aren't billed team members — keep them out of the rates list
    setTeamSelected((project.assignedStaff || []).map(String).filter(id => !sh.some(x => x.staffId === id)));
    setShadowPick({ staffId: '', forStaffId: '', from: todayISO() });
    setTeamSearch('');
    setTeamError('');
  };

  const addShadow = () => {
    const { staffId, forStaffId, from } = shadowPick;
    if (!staffId || !forStaffId) { setTeamError('Pick the shadow and the person they cover.'); return; }
    if (staffId === forStaffId) { setTeamError("Someone can't shadow themselves."); return; }
    setTeamShadows(list => [...list.filter(x => x.staffId !== staffId), { staffId, forStaffId, from: from || todayISO() }]);
    setShadowPick({ staffId: '', forStaffId: '', from: todayISO() });
    setTeamError('');
  };

  const toggleTeamStaff = (id) => {
    const removing = teamSelected.includes(id);
    setTeamSelected(sel => (removing ? sel.filter(x => x !== id) : [...sel, id]));
    // Someone added to a project that has already started is billed from today (change the date if needed)
    if (!removing && teamProject) {
      const start = isoDay(teamProject.startDate);
      const wasOn = (teamProject.staffRates || []).some(r => String(r.staffId) === id && r.active !== false);
      if (!wasOn) setTeamFrom(f => ({ ...f, [id]: start && todayISO() > start ? todayISO() : '' }));
    }
    setTeamShadows(list => list.filter(x => (removing ? x.forStaffId !== id : x.staffId !== id)));
  };

  const saveTeam = async () => {
    if (!teamProject) return;
    if (teamSelected.length > 0 && !teamLoginTime) {
      setTeamError('Set a login time before assigning staff.');
      return;
    }
    const startIso = isoDay(teamProject.startDate), endIso = isoDay(teamProject.endDate);
    if (teamSelected.some(id => teamFrom[id] && endIso && teamFrom[id] > endIso)) {
      setTeamError('A "billed from" date is after the project ends.');
      return;
    }
    if (startIso && teamSelected.some(id => teamFrom[id] && teamFrom[id] < startIso)) {
      setTeamError('A "billed from" date is before the project starts — leave it empty to bill from the start.');
      return;
    }
    if (teamSelected.some(id => !(Number(teamRates[id]) > 0))) {
      setTeamError('Enter a rate above 0 for every staff member.');
      return;
    }
    if (teamSelected.some(id => teamCosts[id] !== undefined && teamCosts[id] !== '' && !(Number(teamCosts[id]) >= 0))) {
      setTeamError('Pay must be 0 or more.');
      return;
    }
    setTeamSaving(true);
    setTeamError('');
    try {
      const res = await fetch(`${API_BASE}/project/team/${teamProject._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          loginTime: teamLoginTime,
          lateWindowMinutes: teamLateWindow === '' ? 30 : Number(teamLateWindow) || 0,
          staffRates: teamSelected.map(id => {
            const saved = savedRateOf(teamProject, id);
            const changed = saved !== null && round2(saved) !== round2(Number(teamRates[id]) || 0);
            return {
              staffId: id, rate: Number(teamRates[id]) || 0, cost: Number(teamCosts[id]) || 0, from: teamFrom[id] || null,
              // A changed rate applies from the month picked (this month if none) — earlier months keep the old rate
              ...(changed ? { rateFrom: teamRateFrom[id] || thisMonthKey() } : {}),
            };
          }),
          shadows: teamShadows.filter(x => teamSelected.includes(x.forStaffId) && !teamSelected.includes(x.staffId)),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || 'Failed to save team');
      setProjects(prev => {
        const next = prev.map(p => (p._id === teamProject._id
          ? {
              ...p,
              loginTime: data.loginTime, lateWindowMinutes: data.lateWindowMinutes,
              assignedStaff: data.assignedStaff, staffRates: data.staffRates, shadows: data.shadows,
              expectedAmount: data.expectedAmount, defaultDailyRate: data.defaultDailyRate, defaultHourlyRate: data.defaultHourlyRate,
            }
          : p));
        sessionStorage.setItem(PROJECT_CACHE_KEY, JSON.stringify(next));
        return next;
      });
      setTeamProject(null);
    } catch (err) {
      setTeamError(err.message);
    } finally {
      setTeamSaving(false);
    }
  };

  // Close the team popup with Esc
  useEffect(() => {
    if (!teamProject) return;
    const onKey = (e) => { if (e.key === 'Escape' && !teamSaving) setTeamProject(null); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [teamProject, teamSaving]);

  // ─── PAY RECEIVED IN ₹ ───
  // Opened from ⋯ or "Change from …" on a row: starts on that month with the pay in effect then
  const openPay = (p, month = null, year = null) => {
    const list = inrPayList(p);
    const start = p.startDate ? isoDay(p.startDate).slice(0, 7) : ymKey(now.getFullYear(), now.getMonth());
    const from = month !== null && year !== null ? ymKey(year, month) : (list.length ? ymKey(now.getFullYear(), now.getMonth()) : start);
    const cur = month !== null && year !== null ? inrPayFor(p, month, year) : null;
    setPayEdit({ p, on: Boolean(p.receiveInInr) || list.length === 0, list, from, amount: cur ? String(cur.amount) : '', saving: false, error: '' });
  };
  const addPayChange = () => {
    const x = payEdit;
    const amount = Number(x.amount);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(x.from)) { setPayEdit({ ...x, error: 'Pick the month the pay starts from' }); return; }
    if (!(amount > 0)) { setPayEdit({ ...x, error: 'Enter the pay received in ₹' }); return; }
    const list = [...x.list.filter(e => e.from !== x.from), { from: x.from, amount: round2(amount) }].sort((a, b) => (a.from < b.from ? -1 : 1));
    setPayEdit({ ...x, list, amount: '', error: '' });
  };
  const savePay = async () => {
    const x = payEdit;
    if (x.on && x.list.length === 0) { setPayEdit({ ...x, error: 'Add the pay you receive in ₹ (month + amount), then Save' }); return; }
    setPayEdit({ ...x, saving: true, error: '' });
    try {
      const res = await fetch(`${API_BASE}/project/inr-pay/${x.p._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ receiveInInr: x.on, inrPay: x.list }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(res.status === 404 && !data.message ? 'The server does not have this yet — replace routes/projectRoutes.js and models/project.js and restart it' : data.message || 'Could not save');
      setProjects(prev => saveProjects(prev.map(pr => (pr._id === x.p._id
        ? { ...pr, receiveInInr: data.receiveInInr ?? x.on, inrPay: data.inrPay || x.list } : pr))));
      syncedRef.current = new Set(); // months on screen are saved again with the new amounts
      setPayEdit(null);
      showToast('success', x.on ? `${x.p.projectName}: pay received in ₹ saved` : `${x.p.projectName}: billed in ${x.p.currency || 'its currency'} again`);
    } catch (err) {
      setPayEdit(cur => cur && { ...cur, saving: false, error: err.message });
    }
  };

  // ─── REVENUE: change the billed amount / pay to staff for one project month ───
  // One Edit button per row opens both amounts. values = { billed?: text, cost?: text } —
  // billed → billedOverride · cost → staffCostOverride (₹). Empty text = back to the worked-out amount.
  const rvRowKey = (p, month, year) => `${p._id}|${month}|${year}`;
  const startRevenueEdit = (row, month, year) => {
    const k = rvRowKey(row.p, month, year);
    // Milestone project: only "Paid to staff" opens (empty until you type what you paid)
    if (isMilestoneProject(row.p)) {
      const saved = ((findBreakdown(row.p, month, year) || {}).staffPaid || []).map(x => ({ staffId: String(x.staffId), amount: String(round2(x.amount)) }));
      setMsPaid(saved.length ? saved : [{ staffId: '', amount: '' }]);
      setRvDraft({});
    } else setRvDraft({ [`${k}|billed`]: String(round2(row.billed)), [`${k}|cost`]: String(round2(row.cost)) });
    setRvEditing(k);
  };
  const cancelRevenueEdit = () => { setRvEditing(null); setRvDraft({}); setMsPaid([]); };
  const saveRevenue = async (p, month, year, values) => {
    const k = rvRowKey(p, month, year);
    const bd = findBreakdown(p, month, year) || {};
    const metrics = {};
    for (const [field, metricKey] of [['billed', 'billedOverride'], ['cost', 'staffCostOverride']]) {
      if (values[field] === undefined) continue;
      const text = String(values[field]).trim();
      const value = text === '' ? null : Number(text);
      if (value !== null && !(Number.isFinite(value) && value >= 0)) { showToast('error', 'Enter amounts of 0 or more'); return; }
      const before = bd[metricKey] === undefined || bd[metricKey] === null ? null : round2(bd[metricKey]);
      const next = value === null ? null : round2(value);
      if (before !== next) metrics[metricKey] = next;
    }
    if (values.staffPaid !== undefined) {
      const before = JSON.stringify((bd.staffPaid || []).map(x => ({ staffId: String(x.staffId), amount: round2(x.amount) })));
      if (JSON.stringify(values.staffPaid) !== before) metrics.staffPaid = values.staffPaid;
    }
    setRvEditing(cur => (cur === k ? null : cur));
    setRvDraft({});
    setMsPaid([]);
    if (Object.keys(metrics).length === 0) return;
    const monName = CAL_MONTHS[month];
    const prev = projects;
    setProjects(list => saveProjects(list.map(x => {
      if (x._id !== p._id) return x;
      const bds = [...(x.monthlyBreakdowns || [])];
      const i = bds.findIndex(b => b.month === monName && Number(b.year) === year);
      if (i > -1) bds[i] = { ...bds[i], ...metrics }; else bds.push({ month: monName, year, amt: 0, paid: 0, ...metrics });
      return { ...x, monthlyBreakdowns: bds };
    })));
    setRvSaving(k);
    try {
      const res = await fetch(`${API_BASE}/project/sync-month/${p._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ month: monName, year, metrics }),
      });
      if (!res.ok) throw new Error('Could not save');
      syncedRef.current.delete(k); // let the month amounts save again if needed
      showToast('success', `${p.projectName}: revenue for ${CAL_MONTHS[month]} ${year} saved`);
    } catch (err) {
      setProjects(saveProjects(prev));
      showToast('error', `${p.projectName}: ${err.message}`);
    } finally {
      setRvSaving(null);
    }
  };

  // ─── WORKING DAYS for one project month (monthly rates are divided by this) ───
  // value '' = back to Mon–Fri minus holidays
  const saveWorkingDays = async (p, month, year, value) => {
    const k = `${p._id}|${month}|${year}`;
    const text = String(value ?? '').trim();
    const n = text === '' ? null : Number(text);
    if (n !== null && !(Number.isInteger(n) && n >= 1 && n <= 31)) { showToast('error', 'Working days must be a whole number from 1 to 31'); return; }
    setWdEdit(null);
    const bd = findBreakdown(p, month, year) || {};
    const before = Number(bd.workingDaysOverride) > 0 ? Number(bd.workingDaysOverride) : null;
    if (before === n) return;
    const monName = CAL_MONTHS[month];
    const prev = projects;
    setProjects(list => saveProjects(list.map(x => {
      if (x._id !== p._id) return x;
      const bds = [...(x.monthlyBreakdowns || [])];
      const i = bds.findIndex(b => b.month === monName && Number(b.year) === year);
      if (i > -1) bds[i] = { ...bds[i], workingDaysOverride: n }; else bds.push({ month: monName, year, amt: 0, paid: 0, workingDaysOverride: n });
      return { ...x, monthlyBreakdowns: bds };
    })));
    setWdSaving(k);
    try {
      const res = await fetch(`${API_BASE}/project/sync-month/${p._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ month: monName, year, metrics: { workingDaysOverride: n } }),
      });
      if (!res.ok) throw new Error('Could not save');
      syncedRef.current.delete(k); // the month's amounts are saved again with the new days
      showToast('success', n === null ? `${p.projectName}: working days back to the calendar` : `${p.projectName}: ${n} working days for ${CAL_MONTHS[month]} ${year}`);
    } catch (err) {
      setProjects(saveProjects(prev));
      showToast('error', `${p.projectName}: ${err.message}`);
    } finally {
      setWdSaving(null);
    }
  };

  // ─── DELETE HANDLER ───
  const confirmDelete = async () => {
    if (!deleteConfirm) return;
    const { project } = deleteConfirm;
    setDeleting(true);
    try {
      const res = await fetch(`${API_BASE}/project/delete/${project._id}`, { method: 'DELETE' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'Delete failed');
      }
      setProjects(prev => saveProjects(prev.filter(p => p._id !== project._id)));
      setDeleteConfirm(null);
    } catch (err) {
      alert(`Failed to delete project: ${err.message}`);
    } finally {
      setDeleting(false);
    }
  };

  // ─── MONTH OPTIONS (from the earliest project start to the latest end) ───
  const monthOptions = useMemo(() => {
    let min = new Date(now.getFullYear(), now.getMonth(), 1);
    let max = new Date(now.getFullYear(), now.getMonth(), 1);
    projects.forEach(p => {
      const s = parseUTCDate(p.startDate);
      const e = parseUTCDate(p.endDate);
      if (s && s < min) min = new Date(s.getFullYear(), s.getMonth(), 1);
      if (e && e > max) max = new Date(e.getFullYear(), e.getMonth(), 1);
      // Milestones can be due outside the project dates
      (p.milestones || []).forEach(ms => {
        const [y, m] = String(ms.dueDate || '').split('-').map(Number);
        if (!y || !m) return;
        const d = new Date(y, m - 1, 1);
        if (d < min) min = d;
        if (d > max) max = d;
      });
    });
    const byFY = {};
    const cur = new Date(min);
    while (cur <= max) {
      const y = cur.getFullYear(), m = cur.getMonth();
      const fy = fyStartYearForDate(y, m);
      (byFY[fy] = byFY[fy] || []).push({ year: y, month: m });
      cur.setMonth(cur.getMonth() + 1);
    }
    return Object.keys(byFY).map(Number).sort((a, b) => b - a).map(fy => ({ fy, months: byFY[fy] }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects]);

  // The month tables to draw for the current view
  const tablesToShow = useMemo(() => {
    if (view.startsWith('fy-')) {
      const fy = Number(view.slice(3));
      return FY_ORDER.map(m => ({ year: calYearInFY(m, fy), month: m }));
    }
    const [, y, m] = view.split('-');
    return [{ year: Number(y), month: Number(m) }];
  }, [view]);

  // Months of the Yearly view
  const yearlyMonths = useMemo(() => (yearMode === 'fy'
    ? FY_ORDER.map(m => ({ year: calYearInFY(m, yearlyYear), month: m }))
    : CAL_ORDER.map(m => ({ year: yearlyYear, month: m }))), [yearMode, yearlyYear]);
  const monthsToLoad = section === 'yearly' ? yearlyMonths : tablesToShow;

  // Load attendance (days worked + holidays) for every month on screen
  useEffect(() => {
    const todo = monthsToLoad.filter(({ year, month }) => !attByMonth[`${year}-${month}`]);
    if (!todo.length) return;
    setAttByMonth(a => { const out = { ...a }; todo.forEach(({ year, month }) => { out[`${year}-${month}`] = { status: 'loading' }; }); return out; });
    const put = (year, month, value) => setAttByMonth(a => ({ ...a, [`${year}-${month}`]: value }));
    const oneMonth = ({ year, month }) => fetch(`${API_BASE}/attendance/month?year=${year}&month=${month}`)
      .then(r => { if (!r.ok) throw new Error('bad status'); return r.json(); })
      .then(data => put(year, month, { status: 'ok', summary: summariseAttendance(data, year, month) }))
      .catch(() => put(year, month, { status: 'error' }));
    if (todo.length === 1) { oneMonth(todo[0]); return; }
    // Several months (financial year / yearly view) → one request for all of them;
    // a server without /attendance/months yet → one request per month, as before
    fetch(`${API_BASE}/attendance/months?list=${todo.map(({ year, month }) => `${year}-${month}`).join(',')}`)
      .then(async r => {
        if (r.status === 404) { todo.forEach(oneMonth); return; }
        const data = await r.json().catch(() => null);
        if (!r.ok || !data || !Array.isArray(data.months)) throw new Error('bad status');
        setAttByMonth(a => {
          const out = { ...a };
          todo.forEach(({ year, month }) => {
            const got = data.months.find(x => x.year === year && x.month === month);
            out[`${year}-${month}`] = got ? { status: 'ok', summary: summariseAttendance(got, year, month) } : { status: 'error' };
          });
          return out;
        });
      })
      .catch(() => todo.forEach(({ year, month }) => put(year, month, { status: 'error' })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthsToLoad]);

  const attFor = (year, month) => {
    const a = attByMonth[`${year}-${month}`];
    return a && a.status === 'ok' ? a.summary : null;
  };

  const stepMonth = (delta) => {
    const [, y, m] = view.startsWith('m-') ? view.split('-') : ['', now.getFullYear(), now.getMonth()];
    const d = new Date(Number(y), Number(m) + delta, 1);
    setView(`m-${d.getFullYear()}-${d.getMonth()}`);
  };

  // ─── EDITING (days worked · TDS % · received) ───
  const draftKey = (p, month, year, field) => `${p._id}|${month}|${year}|${field}`;
  const getDraft = (p, month, year, field) => drafts[draftKey(p, month, year, field)];
  const setDraft = (p, month, year, field, value) =>
    setDrafts(d => ({ ...d, [draftKey(p, month, year, field)]: value }));
  const clearDrafts = (p, month, year) =>
    setDrafts(d => {
      const out = { ...d };
      Object.keys(out).forEach(k => { if (k.startsWith(`${p._id}|${month}|${year}|`)) delete out[k]; });
      return out;
    });

  // Values typed but not yet saved, as numbers (for live preview)
  const overridesFor = (p, month, year) => {
    const o = {};
    ['paid', 'fxRate'].forEach(f => {
      const v = getDraft(p, month, year, f);
      if (v !== undefined) o[f] = v === '' ? 0 : Number(v);
    });
    return o;
  };

  // Save one row. Called when Received is changed, and automatically when the
  // amounts worked out from attendance differ from what's saved (keeps Project Master in step).
  const commitRow = async (p, month, year, { auto = false } = {}) => {
    const att = attFor(year, month);
    if (!att) return; // wait until attendance has loaded
    const over = auto ? {} : overridesFor(p, month, year);
    if (!auto) {
      if (Object.keys(over).length === 0) return;
      if ('paid' in over && (!Number.isFinite(over.paid) || over.paid < 0)) {
        showToast('error', 'Enter a valid received amount');
        clearDrafts(p, month, year);
        return;
      }
      if ('fxRate' in over && !(Number.isFinite(over.fxRate) && over.fxRate > 0)) {
        showToast('error', 'Exchange rate must be more than 0');
        clearDrafts(p, month, year);
        return;
      }
    }
    const before = computeRow(p, month, year, att);
    const row = computeRow(p, month, year, att, over);
    if (!auto) clearDrafts(p, month, year);
    if (!auto && before.received === row.received && before.fxRate === row.fxRate && before.saved && before.savedAmt === row.toReceive) return;

    const monName = CAL_MONTHS[month];
    const metrics = {
      tdsPercent: row.tdsPercent,
      baseAmount: row.gross,
      gstAmount: row.gst,
      tdsAmount: row.tds,
      invoiceAmount: row.invoice,
    };
    if (row.foreign) Object.assign(metrics, { fxRate: row.fxRate, grossForeign: row.grossForeign });
    metrics.daysWorked = row.days;           // from the Attendance Tracker
    metrics.workingDays = row.workingDays;
    if (row.type === 'daily') metrics.dailyRate = row.rate;
    if (row.type === 'hourly') Object.assign(metrics, {
      hourlyRate: row.rate, hoursPerDay: row.hoursPerDay, hoursWorked: round2(row.days * row.hoursPerDay),
    });
    const breakdown = { month: monName, year, amt: row.toReceive, paid: row.received, ...metrics };

    // Show it straight away
    const prev = projects;
    setProjects(list => saveProjects(list.map(x => {
      if (x._id !== p._id) return x;
      const bds = [...(x.monthlyBreakdowns || [])];
      const i = bds.findIndex(b => b.month === monName && Number(b.year) === year);
      if (i > -1) bds[i] = { ...bds[i], ...breakdown }; else bds.push(breakdown);
      return { ...x, monthlyBreakdowns: bds };
    })));

    if (!auto) setSavingRow(`${p._id}|${month}|${year}`);
    try {
      const res = await fetch(`${API_BASE}/project/sync-month/${p._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ month: monName, year, amt: row.toReceive, paid: row.received, metrics }),
      });
      if (!res.ok) throw new Error('Could not save');
    } catch (err) {
      setProjects(saveProjects(prev));
      if (!auto) showToast('error', `${p.projectName}: ${err.message}`);
    } finally {
      if (!auto) setSavingRow(null);
    }
  };

  // When attendance changes the amounts, update the saved month record too
  // (so Project Master and the totals stay correct). Once per row per visit.
  useEffect(() => {
    tablesToShow.forEach(({ year, month }) => {
      const att = attFor(year, month);
      if (!att) return;
      projects.forEach(p => {
        if (!isMonthActive(p, month, year)) return;
        const key = `${p._id}|${month}|${year}`;
        if (syncedRef.current.has(key)) return;
        const row = computeRow(p, month, year, att);
        const needsSave = row.saved
          ? row.savedAmt !== row.toReceive
          : row.days > 0;
        if (!needsSave) return;
        syncedRef.current.add(key);
        commitRow(p, month, year, { auto: true });
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attByMonth, projects, tablesToShow]);

  const cellInput = (p, month, year, field, shownValue, opts = {}) => {
    const draft = getDraft(p, month, year, field);
    return (
      <input
        className={`pt-inp${opts.wide ? ' wide' : ''}`}
        type="number"
        min="0"
        max={opts.max}
        step="any"
        value={draft !== undefined ? draft : (shownValue || shownValue === 0 ? String(round2(shownValue)) : '')}
        placeholder={opts.placeholder || '0'}
        onChange={e => setDraft(p, month, year, field, e.target.value)}
        onFocus={e => e.target.select()}
        onBlur={() => commitRow(p, month, year)}
        onKeyDown={e => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') { clearDrafts(p, month, year); e.currentTarget.blur(); }
        }}
        aria-label={opts.label}
      />
    );
  };

  if (loading) return (
    <div style={{ padding: 40, display: 'flex', alignItems: 'center', gap: 12, fontFamily: "'Inter', sans-serif", color: '#64748b', background: '#f8fafc', minHeight: '100vh' }}>
      <div style={{ width: 22, height: 22, border: '2.5px solid #e2e8f0', borderTopColor: '#4338ca', borderRadius: '50%', animation: 'spin 0.7s linear infinite' }} />
      Loading projects…
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );

  if (error) return (
    <div style={{ padding: 40, fontFamily: "'Inter', sans-serif", color: '#dc2626', background: '#f7f7f8', minHeight: '100vh' }}>{error}</div>
  );

  // Rows + totals for every table in view
  const tables = tablesToShow.map(({ year, month }) => {
    const att = attFor(year, month);
    const attState = (attByMonth[`${year}-${month}`] || {}).status || 'loading';
    const rows = projects
      .filter(p => isMonthActive(p, month, year))
      .map(p => ({ p, r: computeRow(p, month, year, att, overridesFor(p, month, year)) }))
      .filter(({ p, r }) => (typeFilter === 'all' || r.type === typeFilter) && nameMatch(p) && projectMatch(p) && payMatch(r));
    const sum = (k) => rows.reduce((s, x) => s + (x.r[k] || 0), 0);
    return {
      year, month, rows, attState, workingDays: att ? att.workingDays : null,
      totals: {
        gross: sum('gross'), gst: sum('gst'), invoice: sum('invoice'), tds: sum('tds'),
        toReceive: sum('toReceive'), received: sum('received'), deduction: zeroSmall(sum('deduction')),
      },
    };
  }).filter(t => view.startsWith('m-') || t.rows.length > 0);

  const overall = tables.reduce((a, t) => ({
    invoice: a.invoice + t.totals.invoice, toReceive: a.toReceive + t.totals.toReceive,
    received: a.received + t.totals.received, deduction: a.deduction + t.totals.deduction,
  }), { invoice: 0, toReceive: 0, received: 0, deduction: 0 });
  overall.deduction = zeroSmall(overall.deduction);

  const viewTitle = view.startsWith('fy-')
    ? `All months · FY ${fyLabel(Number(view.slice(3)))}`
    : `${MONTH_FULL[tablesToShow[0].month]} ${tablesToShow[0].year}`;

  // ─── Header figures for what's on screen ───
  const shownProjects = new Set();
  let invoicesBilled = 0;
  tables.forEach(t => t.rows.forEach(({ p }) => {
    shownProjects.add(String(p._id));
    if (isMilestoneProject(p)) milestonesIn(p, t.month, t.year).forEach(m => { if (invoiceByMilestone[String(m._id)]) invoicesBilled++; });
    else if (invoiceByMonth[`${p._id}|${t.month}|${t.year}`]) invoicesBilled++;
  }));
  const viewFY = view.startsWith('fy-')
    ? Number(view.slice(3))
    : fyStartYearForDate(tablesToShow[0].year, tablesToShow[0].month);
  const fyList = monthOptions.map(o => o.fy).sort((a, b) => a - b);
  const kpiPeriod = view.startsWith('fy-') ? 'ALL MONTHS' : CAL_MONTHS[tablesToShow[0].month].toUpperCase();
  const singleMonth = view.startsWith('m-') ? tables[0] : null;

  // Jump to the same month in another FY (or that FY's first month if it isn't in range)
  const pickFY = (fy) => {
    const opt = monthOptions.find(o => o.fy === fy);
    if (!opt) return;
    if (view.startsWith('m-')) {
      const m = tablesToShow[0].month;
      const y = calYearInFY(m, fy);
      const hit = opt.months.find(x => x.year === y && x.month === m);
      setView(hit ? `m-${y}-${m}` : `m-${opt.months[0].year}-${opt.months[0].month}`);
    } else {
      setView(`fy-${fy}`);
    }
  };

  // ─── Project revenue for what's on screen (one row per project, months added up) ───
  const revenue = (() => {
    const byProject = new Map();
    tables.forEach(t => t.rows.forEach(({ p, r }) => {
      const id = String(p._id);
      const e = byProject.get(id) || { p, billed: 0, cost: 0, autoBilled: 0, autoCost: 0, billedEdited: false, costEdited: false, loaded: true, needsRate: false, noRates: false, missingPay: false, people: new Map() };
      // Amounts typed in this table win over the worked-out ones
      const bd = findBreakdown(p, t.month, t.year) || {};
      // Milestone projects: billed is always the milestones due (not typed); only the pay to staff is typed here
      const hasB = !isMilestoneProject(p) && bd.billedOverride !== undefined && bd.billedOverride !== null;
      const hasC = bd.staffCostOverride !== undefined && bd.staffCostOverride !== null;
      e.billed += hasB ? Number(bd.billedOverride) || 0 : r.gross;
      e.cost += hasC ? Number(bd.staffCostOverride) || 0 : r.staffCost;
      e.autoBilled += r.gross;
      e.autoCost += r.staffCost;
      if (hasB) e.billedEdited = true;
      if (hasC) e.costEdited = true;
      if (!r.loaded) e.loaded = false;
      if (r.needsRate) e.needsRate = true;
      if (!r.staffLines) e.noRates = true;
      // Milestone projects: what was paid to each employee (typed in this table)
      (bd.staffPaid || []).forEach(x => {
        const id = String(x.staffId);
        e.paidTo = e.paidTo || new Map();
        e.paidTo.set(id, round2((e.paidTo.get(id) || 0) + (Number(x.amount) || 0)));
      });
      (r.staffLines || []).forEach(l => {
        const x = e.people.get(l.staffId) || { staffId: l.staffId, days: 0, billed: 0, cost: 0, pay: l.cost };
        x.days += l.days;
        const lineSum = (r.staffLines || []).reduce((s2, y) => s2 + y.amount, 0);
        x.billed += r.inrMode ? (lineSum > 0 ? r.gross * l.amount / lineSum : r.gross / (r.staffLines.length || 1))
          : r.foreign ? l.amount * (r.fxRate || 0) : l.amount;
        x.cost += l.costAmount;
        e.people.set(l.staffId, x);
        if (!(l.cost > 0)) e.missingPay = true;
      });
      byProject.set(id, e);
    }));
    const rows = [...byProject.values()].map(e => ({
      ...e, billed: round2(e.billed), cost: round2(e.cost), autoBilled: round2(e.autoBilled), autoCost: round2(e.autoCost),
      revenue: round2(e.billed - e.cost), people: [...e.people.values()],
      paidTo: e.paidTo ? [...e.paidTo.entries()].map(([staffId, amount]) => ({ staffId, amount })) : [],
    }));
    const billed = round2(rows.reduce((s, x) => s + x.billed, 0));
    const cost = round2(rows.reduce((s, x) => s + x.cost, 0));
    return { rows, billed, cost, revenue: round2(billed - cost) };
  })();
  const marginPct = (rev, billed) => (billed > 0 ? Math.round((rev / billed) * 1000) / 10 : null);
  // Amounts in the Revenue table can be changed when one month is on screen
  const rvEditable = view.startsWith('m-') && tables.length === 1;

  // ─── Yearly view: one row per month for one project (or all added up) ───
  const yearlyTitle = yearMode === 'fy' ? `FY ${fyLabel(yearlyYear)}` : `Jan–Dec ${yearlyYear}`;
  const yearlyActiveProjects = projects.filter(p => yearlyMonths.some(({ year, month }) => isMonthActive(p, month, year)));
  const yearlySelected = yearlyProject === 'all' ? null : (projects.find(p => String(p._id) === yearlyProject) || null);
  const yearlyList = yearlySelected ? [yearlySelected]
    : yearlyActiveProjects.filter(p => (typeFilter === 'all' || (p.projectType || 'monthly').toLowerCase() === typeFilter) && nameMatch(p));

  const buildYearly = (list) => {
    const single = list.length === 1 ? list[0] : null;
    // A single daily / monthly project counts days; hourly projects and "all projects" count hours
    const unitType = single && (single.projectType || 'monthly').toLowerCase() !== 'hourly' ? 'days' : 'hours';
    const months = yearlyMonths.map(({ year, month }) => {
      const active = list.filter(p => isMonthActive(p, month, year));
      if (active.length === 0) return { year, month, active: false };
      const att = attFor(year, month);
      const st = (attByMonth[`${year}-${month}`] || {}).status;
      const m = {
        year, month, active: true, loaded: Boolean(att), attError: st === 'error', needsRate: false,
        units: 0, gross: 0, gst: 0, net: 0, tds: 0, expected: 0, received: 0, variance: null,
      };
      active.forEach(p => {
        const r = computeRow(p, month, year, att, overridesFor(p, month, year));
        m.units += unitType === 'hours' ? r.days * r.hoursPerDay : r.days;
        m.gross += r.gross; m.gst += r.gst; m.net += r.invoice; m.tds += r.tds;
        m.expected += r.toReceive; m.received += r.received;
        if (r.deduction !== null) m.variance = (m.variance || 0) + r.deduction;
        if (r.needsRate) m.needsRate = true;
      });
      ['units', 'gross', 'gst', 'net', 'tds', 'expected', 'received'].forEach(k => { m[k] = round2(m[k]); });
      if (m.variance !== null) m.variance = zeroSmall(m.variance);
      m.rate = single && m.units > 0 ? round2(m.gross / m.units) : null;   // effective ₹ rate
      return m;
    });
    const act = months.filter(x => x.active);
    const sum = (k) => round2(act.reduce((s, x) => s + (x[k] || 0), 0));
    const withVar = act.filter(x => x.variance !== null);
    const totals = {
      units: sum('units'), gross: sum('gross'), gst: sum('gst'), net: sum('net'), tds: sum('tds'),
      expected: sum('expected'), received: sum('received'),
      variance: withVar.length ? zeroSmall(withVar.reduce((s, x) => s + x.variance, 0)) : null,
    };
    totals.rate = single && totals.units > 0 ? round2(totals.gross / totals.units) : null;
    return { single, unitType, months, totals };
  };
  const yearly = buildYearly(yearlyList);
  const yearlyLoading = yearly.months.some(m => m.active && !m.loaded);
  const yearlyMonthsActive = yearly.months.filter(m => m.active).length;
  const yearOptions = (() => {
    const base = yearMode === 'fy' ? fyList : monthOptions.flatMap(o => o.months.map(x => x.year));
    return [...new Set([...base, yearlyYear])].sort((a, b) => b - a);
  })();
  const fmtVar = (v) => (v === null ? '—' : v < 0 ? `+ ${fmt(-v)}` : fmt(v));
  const varClass = (v) => (v === null ? 'c-muted' : v > 0 ? 'c-ded-pos' : 'c-ded-zero');
  const fmtUnits = (n) => round2(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });

  // Download the Yearly table as shown on screen (opens in Excel)
  const downloadYearlyExcel = () => {
    if (yearlyLoading) { showToast('error', 'Attendance is still loading — try again in a moment'); return; }
    const esc = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    // Variance like on screen: received more than expected → "+13000" (kept as text so Excel shows the +)
    const varOut = (v) => (v === null || v === undefined ? '' : v < 0 ? `="+${round2(-v)}"` : round2(v));
    const hours = yearly.unitType === 'hours';
    const lines = [[
      'Month', hours ? 'Hours Raised' : 'Days Worked', yearly.single ? `Rate (₹/${hours ? 'hr' : 'day'})` : 'Rate',
      'Gross', 'GST', 'Net', 'TDS', 'Expected Amount', 'Received', 'Variance',
    ]];
    yearly.months.forEach(m => {
      const label = `${MONTH_FULL[m.month]} ${m.year}`;
      if (!m.active) { lines.push([label, '', '', '', '', '', '', '', '', '']); return; }
      lines.push([label, m.units, m.rate ?? '', m.gross, m.gst, m.net, m.tds, m.expected,
        m.received > 0 ? m.received : '', varOut(m.variance)]);
    });
    const T = yearly.totals;
    lines.push(['Total', T.units, T.rate ?? '', T.gross, T.gst, T.net, T.tds, T.expected, T.received, varOut(T.variance)]);
    const blob = new Blob(['\ufeff' + lines.map(l => l.map(esc).join(',')).join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Yearly_${yearlySelected ? `${yearlySelected.projectName}_` : 'All_projects_'}${yearlyTitle}`.replace(/[^a-z0-9]+/gi, '_') + '.csv';
    a.click();
    URL.revokeObjectURL(url);
  };
  const sectionTitle = { billing: 'Monthly Billing', revenue: 'Project Revenue', yearly: 'Yearly Summary' }[section];

  // CSV of every row on screen
  const downloadCSV = () => {
    const esc = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    if (section === 'revenue') {
      const rl = [['Period', 'Project', 'Type', 'Billed (before GST)', 'Paid to Staff', 'Revenue', 'Margin %']];
      revenue.rows.forEach(x => rl.push([viewTitle, x.p.projectName, (x.p.projectType || 'monthly').toLowerCase(), x.billed, x.cost, x.revenue, marginPct(x.revenue, x.billed) ?? '']));
      rl.push([viewTitle, 'Total', '', revenue.billed, revenue.cost, revenue.revenue, marginPct(revenue.revenue, revenue.billed) ?? '']);
      const rb = new Blob(['\ufeff' + rl.map(l => l.map(esc).join(',')).join('\n')], { type: 'text/csv;charset=utf-8;' });
      const ru = URL.createObjectURL(rb);
      const ra = document.createElement('a');
      ra.href = ru;
      ra.download = `Project_Revenue_${viewTitle.replace(/[^a-z0-9]+/gi, '_')}.csv`;
      ra.click();
      URL.revokeObjectURL(ru);
      return;
    }
    const lines = [['Month', 'Project', 'Type', 'Gross Amount', 'GST', 'TDS %', 'Invoice Amount', 'TDS', 'To Be Received', 'Received', 'Deduction']];
    tables.forEach(t => t.rows.forEach(({ p, r }) => lines.push([
      `${MONTH_FULL[t.month]} ${t.year}`, p.projectName, r.type, r.gross, r.gst, r.tdsPercent,
      r.invoice, r.tds, r.toReceive, r.received, r.deduction === null ? '' : r.deduction,
    ])));
    const blob = new Blob(['﻿' + lines.map(l => l.map(esc).join(',')).join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Monthly_Billing_${viewTitle.replace(/[^a-z0-9]+/gi, '_')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const Ico = {
    left:  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 19l-7-7 7-7"/></svg>,
    right: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 5l7 7-7 7"/></svg>,
    down:  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 9l-7 7-7-7"/></svg>,
    cal:   <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/></svg>,
    dl:    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"/></svg>,
    doc:   <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>,
    user:  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"/></svg>,
    plus:  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>,
  };

  return (
    <div className="pt-page">
      <style>{PT_STYLES}</style>

      {/* Page Header */}
      <div style={{ marginBottom: 22, display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <div className="pt-crumb">
            <span className="dot" />
            <span>Project Tracker</span>
            <span className="sep">/</span>
            <span className="muted">{sectionTitle}</span>
          </div>
          <h1 className="pt-title">{sectionTitle}</h1>
          <p className="pt-subtitle">{projects.length} project{projects.length !== 1 ? 's' : ''}</p>
        </div>
        <div className="pt-head-actions">
          {section === 'yearly' ? (
            <button className="pt-btn" type="button" onClick={downloadYearlyExcel} disabled={yearlyList.length === 0 || yearlyMonthsActive === 0} title="Download this table (opens in Excel)">
              {Ico.dl} Download Excel
            </button>
          ) : (
            <button className="pt-btn" type="button" onClick={downloadCSV} disabled={tables.every(t => t.rows.length === 0)} title="Download what's on screen as CSV">
              {Ico.dl} Download
            </button>
          )}
          <button className="pt-btn dark" type="button" onClick={() => navigate('/project')}>
            {Ico.plus} Add Project
          </button>
        </div>
      </div>

      {/* ─── Month selector bar ─── */}
      <div className="pt-monthbar">
        <div className="pt-monthbar-left">
          <div className="pt-seg" role="tablist" aria-label="Show">
            <button type="button" role="tab" aria-selected={section === 'billing'} className={section === 'billing' ? 'on' : ''} onClick={() => setSection('billing')}>Monthly billing</button>
            <button type="button" role="tab" aria-selected={section === 'revenue'} className={section === 'revenue' ? 'on' : ''} onClick={() => setSection('revenue')}>Revenue</button>
            <button type="button" role="tab" aria-selected={section === 'yearly'} className={section === 'yearly' ? 'on' : ''} onClick={() => setSection('yearly')}>Yearly</button>
          </div>
          {section === 'yearly' ? (<>
          <div className="pt-select-wrap">
            <select className="pt-select" value={yearlySelected ? yearlyProject : 'all'} onChange={e => setYearlyProject(e.target.value)} aria-label="Project">
              <option value="all">All projects</option>
              {[...yearlyActiveProjects, ...(yearlySelected && !yearlyActiveProjects.includes(yearlySelected) ? [yearlySelected] : [])].map(p => (
                <option key={p._id} value={String(p._id)}>{p.projectName}</option>
              ))}
            </select>
            <span className="pt-select-caret">{Ico.down}</span>
          </div>
          <div className="pt-seg" role="tablist" aria-label="Year type">
            <button type="button" role="tab" aria-selected={yearMode === 'fy'} className={yearMode === 'fy' ? 'on' : ''} onClick={() => setYearMode('fy')}>Financial year</button>
            <button type="button" role="tab" aria-selected={yearMode === 'cal'} className={yearMode === 'cal' ? 'on' : ''} onClick={() => setYearMode('cal')}>Calendar year</button>
          </div>
          <div className="pt-select-wrap">
            <select className="pt-select small" value={yearlyYear} onChange={e => setYearlyYear(Number(e.target.value))} aria-label="Year">
              {yearOptions.map(y => <option key={y} value={y}>{yearMode === 'fy' ? `FY ${fyLabel(y)}` : y}</option>)}
            </select>
            <span className="pt-select-caret">{Ico.down}</span>
          </div>
          <span className="pt-monthbar-meta">
            {yearlyMonthsActive} month{yearlyMonthsActive !== 1 ? 's' : ''} with work · {yearlyList.length} project{yearlyList.length !== 1 ? 's' : ''}
          </span>
          </>) : (<>
          <button className="pt-nav-btn" onClick={() => stepMonth(-1)} disabled={!view.startsWith('m-')} aria-label="Previous month">{Ico.left}</button>
          <div className="pt-select-wrap">
            <select className="pt-select" value={view} onChange={e => setView(e.target.value)} aria-label="Select month">
              {monthOptions.map(({ fy, months }) => (
                <optgroup key={fy} label={`FY ${fyLabel(fy)}`}>
                  <option value={`fy-${fy}`}>All months · FY {fyLabel(fy)}</option>
                  {months.map(({ year, month }) => (
                    <option key={`${year}-${month}`} value={`m-${year}-${month}`}>{MONTH_FULL[month]} {year}</option>
                  ))}
                </optgroup>
              ))}
            </select>
            <span className="pt-select-caret">{Ico.down}</span>
          </div>
          <button className="pt-nav-btn" onClick={() => stepMonth(1)} disabled={!view.startsWith('m-')} aria-label="Next month">{Ico.right}</button>
          <span className="pt-monthbar-meta">
            {singleMonth
              ? <>
                  {singleMonth.rows.length} project{singleMonth.rows.length !== 1 ? 's' : ''} running
                  {singleMonth.workingDays !== null && <> · {singleMonth.workingDays} working days</>}
                  {singleMonth.attState === 'error' && <span style={{ color: '#dc2626' }}> · Couldn't load attendance</span>}
                </>
              : <>{tables.length} month{tables.length !== 1 ? 's' : ''} with projects · {shownProjects.size} project{shownProjects.size !== 1 ? 's' : ''}</>}
          </span>
          </>)}
        </div>
        {section !== 'yearly' && fyList.length > 0 && (
          <div className="pt-fy-pills">
            {fyList.map(fy => (
              <button key={fy} type="button" className={`pt-fy${fy === viewFY ? ' on' : ''}`} onClick={() => pickFY(fy)}>
                FY {fyLabel(fy)}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* ─── KPI banner ─── */}
      <div className="pt-kpi">
        <div className="pt-kpi-glow" />
        <div className="pt-kpi-grid">
          {(section === 'revenue' ? [
            { label: 'Billed',        value: revenue.billed,  cls: '',      bar: 'rgba(129,140,248,0.45)', note: 'Gross amount, before GST' },
            { label: 'Paid to Staff', value: revenue.cost,    cls: 'amber', bar: 'rgba(251,191,36,0.55)',  note: 'Pay × days worked' },
            { label: 'Revenue',       value: revenue.revenue, cls: revenue.revenue >= 0 ? 'green' : 'rose', bar: 'rgba(52,211,153,0.55)', note: 'Billed − paid to staff' },
            { label: 'Margin',        value: null,            cls: '',      bar: 'rgba(196,181,253,0.55)', note: 'Revenue ÷ billed',
              text: marginPct(revenue.revenue, revenue.billed) === null ? '—' : `${marginPct(revenue.revenue, revenue.billed)}%` },
          ] : section === 'yearly' ? [
            { label: 'Gross',     value: yearly.totals.gross,    cls: '',      bar: 'rgba(129,140,248,0.45)', note: 'Before GST, all months' },
            { label: 'Expected',  value: yearly.totals.expected, cls: 'amber', bar: 'rgba(251,191,36,0.55)',  note: 'Net − TDS' },
            { label: 'Received',  value: yearly.totals.received, cls: 'green', bar: 'rgba(52,211,153,0.55)',  note: 'Added up for the year' },
            { label: 'Variance',  value: null,                   cls: 'rose',  bar: 'rgba(251,113,133,0.55)', note: 'Expected − received (months paid)',
              text: fmtVar(yearly.totals.variance) },
          ] : [
            { label: 'Total Invoiced', value: overall.invoice,   cls: '',      bar: 'rgba(129,140,248,0.45)', note: `${invoicesBilled} invoice${invoicesBilled !== 1 ? 's' : ''} billed` },
            { label: 'To Receive',     value: overall.toReceive, cls: 'amber', bar: 'rgba(251,191,36,0.55)',  note: 'Gross + GST − TDS' },
            { label: 'Received',       value: overall.received,  cls: 'green', bar: 'rgba(52,211,153,0.55)',  note: overall.received > 0 ? 'Deposited' : 'Pending deposit' },
            { label: 'Deduction',      value: overall.deduction, cls: 'rose',  bar: 'rgba(251,113,133,0.55)', note: 'To receive − received' },
          ]).map(k => (
            <div key={k.label} className="pt-kpi-item" style={{ borderLeftColor: k.bar }}>
              <div className="pt-kpi-label">{k.label}</div>
              <div className={`pt-kpi-value ${k.cls}`}>{k.text !== undefined ? k.text : fmt(k.value)}</div>
              <div className={`pt-kpi-note ${k.cls}`}>{k.note}</div>
            </div>
          ))}
        </div>
        <div className="pt-kpi-pills">
          {(() => { const n = section === 'yearly' ? yearlyList.length : shownProjects.size; return (
            <span className="pt-kpi-pill green"><span className="pulse" />{n} Active Project{n !== 1 ? 's' : ''}</span>
          ); })()}
          <span className="pt-kpi-pill">{section === 'yearly' ? `${yearlyTitle} • MONTH-WISE` : `FY ${fyLabel(viewFY)} • ${kpiPeriod}`}</span>
        </div>
      </div>

      {/* ─── Month tables (Monthly billing) ─── */}
      {section === 'billing' && (projects.length === 0 ? (
        <div className="pt-card"><div className="pt-empty">No projects yet. Add your first project to see it here.</div></div>
      ) : tables.length === 0 ? (
        <div className="pt-card"><div className="pt-empty">No projects running in {viewTitle}.</div></div>
      ) : tables.map(t => (
        <div key={`${t.year}-${t.month}`} className="pt-card">
          <div className="pt-card-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span className="pt-period-pill">
                {Ico.cal}
                {MONTH_FULL[t.month]} {t.year} • FY {fyLabel(fyStartYearForDate(t.year, t.month))} • {typeFilter === 'all' ? 'All Projects' : `${typeFilter[0].toUpperCase()}${typeFilter.slice(1)} Projects`}
              </span>
              {view.startsWith('fy-') && (
                <span className="pt-card-sub">
                  {t.rows.length} running{t.workingDays !== null && <> · {t.workingDays} working days</>}
                  {t.attState === 'error' && <span style={{ color: '#dc2626' }}> · Couldn't load attendance</span>}
                </span>
              )}
            </div>
            <div className="pt-filters">
              <div className="pt-search">
                <span className="ico">⌕</span>
                <input value={nameQuery} onChange={e => setNameQuery(e.target.value)} placeholder="Search project name…" aria-label="Search projects by name" />
                {nameQuery && <button type="button" className="clr" onClick={() => setNameQuery('')} aria-label="Clear search">×</button>}
              </div>
              <div className="pt-select-wrap">
                <select className="pt-select small" value={pickProject} onChange={e => setPickProject(e.target.value)} aria-label="Filter by project">
                  <option value="all">Project: All</option>
                  {[...projects].sort((a, b) => String(a.projectName || '').localeCompare(String(b.projectName || ''))).map(p => (
                    <option key={p._id} value={String(p._id)}>{p.projectName || 'Untitled'}</option>
                  ))}
                </select>
                <span className="pt-select-caret">{Ico.down}</span>
              </div>
              <div className="pt-select-wrap">
                <select className="pt-select small" value={payFilter} onChange={e => setPayFilter(e.target.value)} aria-label="Filter by payment">
                  <option value="all">Payment: All</option>
                  <option value="received">Payment: Received</option>
                  <option value="pending">Payment: Pending</option>
                  <option value="none">Payment: Nothing billed</option>
                </select>
                <span className="pt-select-caret">{Ico.down}</span>
              </div>
              <div className="pt-select-wrap">
                <select className="pt-select small" value={typeFilter} onChange={e => setTypeFilter(e.target.value)} aria-label="Filter by project type">
                  <option value="all">All Projects</option>
                  <option value="monthly">Monthly only</option>
                  <option value="milestone">Milestone only</option>
                  <option value="daily">Daily only</option>
                  <option value="hourly">Hourly only</option>
                </select>
                <span className="pt-select-caret">{Ico.down}</span>
              </div>
            </div>
          </div>

          {t.rows.length === 0 ? (
            <div className="pt-empty">No {typeFilter === 'all' ? '' : `${typeFilter} `}projects {nameQ ? <>matching “{nameQuery.trim()}” </> : ''}running in {MONTH_FULL[t.month]} {t.year}{pickProject !== 'all' || payFilter !== 'all' ? ' with these filters' : ''}.{(nameQ || pickProject !== 'all' || payFilter !== 'all' || typeFilter !== 'all') && <> <button type="button" className="pt-link" style={{ background: 'none', border: 0, color: '#4338ca', cursor: 'pointer', font: 'inherit', padding: 0 }} onClick={() => { setNameQuery(''); setPickProject('all'); setPayFilter('all'); setTypeFilter('all') }}>Clear filters</button></>}</div>
          ) : (
            <div className="pt-scroll">
              <table className="pt-table">
                <thead>
                  <tr>
                    <th className="pt-name left">Project</th>
                    <th title="Days from attendance · international × month rate">Gross Amount</th>
                    <th className="center" title="18% of gross">GST</th>
                    <th className="center" title="Set on the project">TDS %</th>
                    <th title="Gross + GST">Invoice Amount</th>
                    <th title="Gross × TDS %">TDS</th>
                    <th className="brand" title="Gross + GST − TDS">To Be Received</th>
                    <th className="center" title="Enter the amount received">Received</th>
                    <th className="center" title="To receive − received">Deduction</th>
                  </tr>
                </thead>
                <tbody>
                  {t.rows.map(({ p, r }) => {
                    const inv = isMilestoneProject(p) ? null : invoiceByMonth[`${p._id}|${t.month}|${t.year}`];
                    // Milestone projects: each milestone due this month with its invoice (if raised)
                    const msInvs = (r.milestones || []).map(m => ({ m, inv: invoiceByMilestone[String(m._id)] || null }));
                    return (
                      <tr key={p._id} className={`pt-row${savingRow === `${p._id}|${t.month}|${t.year}` ? ' saving' : ''}`}>
                        {/* Project name + badges + actions */}
                        <td className="pt-name">
                          <div className="pt-proj">
                            <ProjectAvatar name={p.projectName || '?'} />
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div className="pt-proj-line">
                                <span className="pt-proj-name" title={p.projectName}>{p.projectName}</span>
                                <span className="pt-type">{r.type}</span>
                                {r.fullPayDays > 0 && <span className="pt-type" style={{ background: '#fffbeb', borderColor: '#fde68a', color: '#b45309' }} title={`Exceptional: ${r.fullPayDays} days = full month`}>{r.fullPayDays}d = full</span>}
                                {!r.domestic && <span className="pt-type intl">Intl{r.foreign ? ` · ${r.currency}` : ''}{r.inrMode ? ' · paid in ₹' : ''}</span>}
                              </div>
                              {(inv || msInvs.some(x => x.inv) || (p.assignedStaff || []).length > 0) && (
                                <div className="pt-badges">
                                  {msInvs.filter(x => x.inv).map(({ m, inv: mi }) => (
                                    <span key={String(m._id)} className="inv-badge" title={`Invoice for milestone "${m.name}" — click to open`}
                                      onClick={(e) => { e.stopPropagation(); setInvoiceFor({ p, month: t.month, year: t.year, r, invoice: mi, milestone: m }); }}>
                                      {Ico.doc} {mi.invoiceNumber}{mi.status === 'paid' ? ' · Paid' : ''}
                                    </span>
                                  ))}
                                  {inv && (
                                    <span className="inv-badge" title="Invoice raised for this month — click to open"
                                      onClick={(e) => { e.stopPropagation(); setInvoiceFor({ p, month: t.month, year: t.year, r, invoice: inv }); }}>
                                      {Ico.doc} {inv.invoiceNumber}{inv.status === 'paid' ? ' · Paid' : ''}
                                    </span>
                                  )}
                                  {runningShadows(p).length > 0 && (
                                    <span className="team-badge shadow" title={runningShadows(p).map(x => {
                                      const n = (id) => { const st = staffList.find(s => String(s._id) === id); return st ? staffName(st) : 'Staff'; };
                                      return `${n(x.staffId)} shadows ${n(x.forStaffId)} from ${fmtDay(x.from)}`;
                                    }).join('\n')} onClick={(e) => { e.stopPropagation(); openTeam(p); }}>
                                      ⇄ {runningShadows(p).length} shadow{runningShadows(p).length !== 1 ? 's' : ''}
                                    </span>
                                  )}
                                  {(p.assignedStaff || []).length > 0 && (
                                    <span className="team-badge" title="Assigned staff — click to manage" onClick={(e) => { e.stopPropagation(); openTeam(p); }}>
                                      {Ico.user} {p.assignedStaff.length - runningShadows(p).length}
                                      {p.loginTime ? (Number(p.lateWindowMinutes) === 0 ? ' · Any time' : ` · ${fmtTime12(p.loginTime)}`) : ''}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                            <div className="pt-row-actions">
                              <button className="team-proj-btn" title="More: team, raise invoice" aria-haspopup="menu" onClick={(e) => openMenu(e, p, t.month, t.year, r)}>
                                <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>
                              </button>
                              <button className="delete-proj-btn" title="Delete project" onClick={(e) => { e.stopPropagation(); setDeleteConfirm({ project: p }); }}>
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>
                                </svg>
                              </button>
                            </div>
                          </div>
                        </td>

                      {/* Gross amount (+ days input for daily / hourly) */}
                      <td>
                        <div style={{ fontWeight: 600 }}>
                          {!r.loaded ? '…' : r.needsRate ? <span style={{ color: '#d97706' }}>Set rate →</span> : fmt(r.gross)}
                        </div>
                        {r.type === 'milestone' ? (
                          <span className="pt-gross-sub" title="Milestones due this month · project amount × %">
                            {(r.milestones || []).map(m => (
                              <span key={String(m._id)} style={{ display: 'block' }}>
                                🎯 {m.name || 'Milestone'} · {Math.round((Number(m.percent) || 0) * 100) / 100}% = {r.foreign ? fmtCur(m.amount, r.currency) : fmt(m.amount)} · due {fmtDay(String(m.dueDate).slice(0, 10))}
                                {invoiceByMilestone[String(m._id)] ? '' : ' · not invoiced'}
                              </span>
                            ))}
                            {r.foreign && r.grossForeign !== null && <span style={{ display: 'block' }}>= {fmtCur(r.grossForeign, r.currency)}{r.needsRate ? '' : ` × ₹${round2(r.fxRate)}`}</span>}
                          </span>
                        ) : r.loaded && r.inrMode ? (
                          <span className="pt-gross-sub" title="Pay received in ₹ — set in ⋯ → Pay received in ₹">
                            {r.type === 'monthly'
                              ? `${fmt(r.inrPay)}/month received in ₹`
                              : `${r.days}d${r.type === 'hourly' ? ` × ${r.hoursPerDay}h` : ''} × ${fmt(r.inrPay)} (₹ ${r.type === 'hourly' ? 'hourly' : 'daily'} rate)`}
                            {' · since '}{ymLabel(r.inrPayFrom)}
                            {r.grossForeign !== null && <> ≈ <b style={{ color: '#475569' }}>{fmtCur(r.grossForeign, r.currency)}</b></>}
                            <button type="button" className="rv-set" style={{ display: 'block', marginLeft: 'auto' }} onClick={() => openPay(p, t.month, t.year)}>
                              Change pay from {CAL_MONTHS[t.month]} {t.year} →
                            </button>
                          </span>
                        ) : r.loaded && r.staffLines ? (
                          <span className="pt-gross-sub pt-staff-lines" title="Each person's rate × the days they worked (from the Attendance Tracker)">
                            {r.staffLines.length === 0 ? 'No staff assigned' : r.staffLines.map(l => {
                              const money = (n) => (r.foreign ? fmtCur(n, r.currency) : fmt(n));
                              const who = staffList.find(s => String(s._id) === l.staffId);
                              const calc = r.type === 'monthly'
                                ? (r.fullPayDays
                                    ? (l.days >= r.fullPayDays ? `${money(l.rate)} · ${l.days}d ≥ ${r.fullPayDays}d (full)` : `${money(l.rate)} × ${l.days} / ${r.fullPayDays}d`)
                                    : `${money(l.rate)} × ${l.days} / ${r.workingDays}d`)
                                : r.type === 'daily'
                                  ? `${l.days}d × ${money(l.rate)}`
                                  : `${l.days}d × ${r.hoursPerDay}h × ${money(l.rate)}`;
                              const sh = shadowInMonth(p, l.staffId, t.month, t.year);
                              const shadowWho = sh && staffList.find(s => String(s._id) === String(sh.staffId));
                              return (
                                <span key={l.staffId} className="pt-staff-line" title={sh ? `From ${fmtDay(isoDay(sh.from))} each day counts their own mark or ${shadowWho ? staffName(shadowWho) : 'the shadow'}'s (shadow), whichever is better` : undefined}>
                                  {who ? staffName(who) : 'Staff'}: {calc}{r.foreign ? ` = ${fmtCur(l.amount, r.currency)}` : ''}
                                  {sh && <em className="pt-via"> · with shadow {shadowWho ? staffName(shadowWho) : ''}</em>}
                                </span>
                              );
                            })}
                          </span>
                        ) : (
                        <span className="pt-gross-sub" title="Days worked come from the project rows in the Attendance Tracker">
                          {(() => {
                            if (!r.loaded) return 'Loading attendance…';
                            const money = (n) => (r.foreign ? fmtCur(n, r.currency) : fmt(n));
                            const expected = money(Number(p.expectedAmount) || 0);
                            const line = r.type === 'monthly'
                              ? (r.fullMonth
                                  ? `${expected} · no staff assigned`
                                  : r.staffCount > 1
                                    ? `${expected} × ${r.days} ÷ (${r.workingDays} × ${r.staffCount} staff)`
                                    : `${expected} × ${r.days} / ${r.workingDays} working days`)
                              : r.staffCount === 0
                                ? 'No staff assigned'
                                : `${r.days} day${r.days === 1 ? '' : 's'}${r.type === 'hourly' ? ` × ${r.hoursPerDay}h` : ''} × ${money(r.rate)}`;
                            return r.foreign && !r.fullMonth && r.staffCount > 0 ? `${line} = ${fmtCur(r.grossForeign, r.currency)}` : line;
                          })()}
                        </span>
                        )}
                        {r.loaded && r.type === 'monthly' && !r.fullPayDays && !r.inrMode && !r.fullMonth && (() => {
                          const k = `${p._id}|${t.month}|${t.year}`;
                          if (wdEdit && wdEdit.key === k) return (
                            <span className="pt-wd edit">
                              ÷
                              <input className="pt-inp" type="number" min="1" max="31" step="1" autoFocus value={wdEdit.value}
                                onFocus={e => e.target.select()}
                                onChange={e => setWdEdit({ key: k, value: e.target.value })}
                                onKeyDown={e => { if (e.key === 'Enter') saveWorkingDays(p, t.month, t.year, wdEdit.value); if (e.key === 'Escape') setWdEdit(null); }}
                                aria-label={`Working days, ${MONTH_FULL[t.month]} ${t.year}`} />
                              working days
                              <button type="button" className="pt-wd-btn save" onClick={() => saveWorkingDays(p, t.month, t.year, wdEdit.value)}>✓</button>
                              <button type="button" className="pt-wd-btn" onClick={() => setWdEdit(null)}>✕</button>
                            </span>
                          );
                          return (
                            <span className="pt-wd" style={wdSaving === k ? { opacity: 0.55 } : undefined}>
                              ÷ <b>{r.workingDays}</b> working days{r.wdEdited && <span className="pt-wd-auto"> (calendar {r.autoWorkingDays})</span>}
                              <button type="button" className="pt-wd-btn" onClick={() => setWdEdit({ key: k, value: String(r.workingDays) })} disabled={wdSaving === k}
                                title={`Change the working days for ${MONTH_FULL[t.month]} ${t.year} — rates are divided by this, and invoices follow`}>✎ Edit</button>
                              {r.wdEdited && <button type="button" className="pt-wd-btn" onClick={() => saveWorkingDays(p, t.month, t.year, '')} disabled={wdSaving === k}
                                title={`Back to ${r.autoWorkingDays} (Mon–Fri minus holidays)`}>Reset</button>}
                            </span>
                          );
                        })()}
                        {r.foreign && (
                          <span className="pt-gross-edit" title={r.inrMode ? `Rate used to show the ₹ pay in ${r.currency} for ${MONTH_FULL[t.month]} ${t.year}` : `Exchange rate for ${MONTH_FULL[t.month]} ${t.year}`}>
                            × ₹{cellInput(p, t.month, t.year, 'fxRate', r.fxRate > 0 ? r.fxRate : '', { placeholder: 'rate', label: `₹ per 1 ${r.currency}` })} / {r.currency}
                          </span>
                        )}
                        </td>

                        <td className="center c-gst">{r.gstOn ? fmt(r.gst) : <span className="c-muted" title="GST is off for this project (turn it on in Project Master)">—</span>}</td>
                        <td className="center"><span className="pt-pct-chip" title="Set when adding / editing the project">{r.tdsPercent}%</span></td>
                        <td className="c-inv">{fmt(r.invoice)}</td>
                        <td className="c-tds">{r.tds ? `− ${fmt(r.tds)}` : <span className="c-muted">—</span>}</td>
                        <td className="c-rec">{fmt(r.toReceive)}</td>
                        <td className="center">
                          {cellInput(p, t.month, t.year, 'paid', r.received || '', { wide: true, placeholder: '0', label: 'Received' })}
                          {(() => {
                            // International: the rate the money actually came in at (₹ received ÷ amount, from Record payment on the invoice)
                            if (!r.foreign || !inv) return null;
                            const pays = (inv.payments || []).filter(x => Number(x.amountInr) > 0 && Number(x.amount) > 0);
                            if (!pays.length) return null;
                            const inr = pays.reduce((a, x) => a + Number(x.amountInr), 0);
                            const amt = pays.reduce((a, x) => a + Number(x.amount), 0);
                            const actual = Math.round((inr / amt) * 100) / 100;
                            const expected = r.fxRate > 0 ? r.fxRate : 0;
                            const low = expected > 0 && actual < expected;
                            return (
                              <span className="pt-gross-sub" style={{ textAlign: 'center', color: low ? '#dc2626' : expected > 0 && actual > expected ? '#047857' : '#64748b' }}
                                title={`Received ${fmt(inr)} for ${fmtCur(amt, r.currency)} — expected ₹${expected || '—'} per ${r.currency}`}>
                                Actual ₹{actual} / {r.currency}{expected > 0 ? ` · expected ₹${expected}` : ''}
                              </span>
                            );
                          })()}
                        </td>
                        <td
                          className={`center ${r.deduction === null ? 'c-muted' : r.deduction > 0 ? 'c-ded-pos' : 'c-ded-zero'}`}
                          title={r.deduction !== null && r.deduction < 0 ? 'Received more than the amount to be received' : undefined}
                        >
                          {r.deduction === null ? '—' : r.deduction < 0 ? `+ ${fmt(-r.deduction)}` : fmt(r.deduction)}
                        </td>
                      </tr>
                    );
                  })}
                  <tr className="pt-total">
                    <td className="pt-name">Total ({t.rows.length})</td>
                    <td className="pt-gross">{fmt(t.totals.gross)}</td>
                    <td className="center c-gst">{fmt(t.totals.gst)}</td>
                    <td className="center c-muted">—</td>
                    <td className="c-inv">{fmt(t.totals.invoice)}</td>
                    <td className="c-tds">{t.totals.tds ? `− ${fmt(t.totals.tds)}` : '—'}</td>
                    <td className="c-rec">{fmt(t.totals.toReceive)}</td>
                    <td className="center"><span className="pt-rec-chip">{fmt(t.totals.received)}</span></td>
                    <td className={`center ${t.totals.deduction > 0 ? 'c-ded-pos' : ''}`}>{fmt(t.totals.deduction)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </div>
      )))}

      {/* ─── Project revenue (Revenue) ─── */}
      {section === 'revenue' && (
        <div className="pt-card">
          <div className="pt-card-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span className="pt-period-pill">{Ico.cal} Project revenue • {viewTitle}</span>
              <span className="pt-card-sub">
                Gross amount (before GST) − what you pay the staff
                {view.startsWith('m-') ? ' · click an amount to change it' : ' · pick a single month to change amounts'}
              </span>
            </div>
            <div className="pt-filters">
              <div className="pt-search">
                <span className="ico">⌕</span>
                <input value={nameQuery} onChange={e => setNameQuery(e.target.value)} placeholder="Search project name…" aria-label="Search projects by name" />
                {nameQuery && <button type="button" className="clr" onClick={() => setNameQuery('')} aria-label="Clear search">×</button>}
              </div>
              <div className="pt-select-wrap">
                <select className="pt-select small" value={pickProject} onChange={e => setPickProject(e.target.value)} aria-label="Filter by project">
                  <option value="all">Project: All</option>
                  {[...projects].sort((a, b) => String(a.projectName || '').localeCompare(String(b.projectName || ''))).map(p => (
                    <option key={p._id} value={String(p._id)}>{p.projectName || 'Untitled'}</option>
                  ))}
                </select>
                <span className="pt-select-caret">{Ico.down}</span>
              </div>
              <div className="pt-select-wrap">
                <select className="pt-select small" value={payFilter} onChange={e => setPayFilter(e.target.value)} aria-label="Filter by payment">
                  <option value="all">Payment: All</option>
                  <option value="received">Payment: Received</option>
                  <option value="pending">Payment: Pending</option>
                  <option value="none">Payment: Nothing billed</option>
                </select>
                <span className="pt-select-caret">{Ico.down}</span>
              </div>
              <div className="pt-select-wrap">
                <select className="pt-select small" value={typeFilter} onChange={e => setTypeFilter(e.target.value)} aria-label="Filter by project type">
                  <option value="all">All Projects</option>
                  <option value="monthly">Monthly only</option>
                  <option value="milestone">Milestone only</option>
                  <option value="daily">Daily only</option>
                  <option value="hourly">Hourly only</option>
                </select>
                <span className="pt-select-caret">{Ico.down}</span>
              </div>
            </div>
          </div>
          {revenue.rows.length === 0 ? (
            <div className="pt-empty">
              {projects.length === 0 ? 'No projects yet. Add your first project to see it here.'
                : `No ${typeFilter === 'all' ? '' : `${typeFilter} `}projects ${nameQ ? `matching “${nameQuery.trim()}” ` : ''}running in ${viewTitle}.`}
            </div>
          ) : (
          <div className="pt-scroll">
            <table className="pt-table">
              <thead>
                <tr>
                  <th className="pt-name left">Project</th>
                  <th title="Gross amount, before GST">Billed</th>
                  <th title="Each person's pay × the days they worked">Paid to Staff</th>
                  <th className="brand" title="Billed − paid to staff">Revenue</th>
                  <th className="center" title="Revenue ÷ billed">Margin</th>
                </tr>
              </thead>
              <tbody>
                {revenue.rows.map(x => {
                  const pct = marginPct(x.revenue, x.billed);
                  const rvMonth = rvEditable ? tables[0] : null;
                  // Billed / Paid to Staff: plain amounts; the row's Edit button (left, by the project name) turns them into boxes
                  const rowKey = rvMonth ? rvRowKey(x.p, rvMonth.month, rvMonth.year) : '';
                  const rowEditing = Boolean(rvMonth) && rvEditing === rowKey;
                  const rowSaving = Boolean(rvMonth) && rvSaving === rowKey;
                  // Milestone project: billed = the milestones due this month; you type only what you paid your staff
                  const msRow = isMilestoneProject(x.p);
                  const saveRow = () => {
                    if (!msRow) return saveRevenue(x.p, rvMonth.month, rvMonth.year, { billed: rvDraft[`${rowKey}|billed`], cost: rvDraft[`${rowKey}|cost`] });
                    // Milestone: each employee + what you paid them; the total is the pay to staff
                    const list = msPaid.filter(l => l.staffId || String(l.amount).trim() !== '');
                    if (list.some(l => !l.staffId)) { showToast('error', 'Pick the employee for every amount'); return; }
                    if (list.some(l => !(Number(l.amount) >= 0) || String(l.amount).trim() === '')) { showToast('error', 'Enter the amount paid to every employee (0 or more)'); return; }
                    if (new Set(list.map(l => l.staffId)).size !== list.length) { showToast('error', 'Each employee can be added once — add their amounts together'); return; }
                    const staffPaid = list.map(l => ({ staffId: l.staffId, amount: round2(Number(l.amount)) }));
                    const total = round2(staffPaid.reduce((t, l) => t + l.amount, 0));
                    saveRevenue(x.p, rvMonth.month, rvMonth.year, { staffPaid, cost: staffPaid.length ? String(total) : '' });
                  };
                  const rvInput = (row, field, shown) => {
                    if (!rowEditing) {
                      const text = field === 'billed'
                        ? (row.needsRate && !row.billedEdited ? <span style={{ color: '#d97706' }}>Set rate</span> : fmt(shown))
                        : (shown > 0 ? `− ${fmt(shown)}` : <span className="c-muted">—</span>);
                      return <div style={{ fontWeight: 600, opacity: rowSaving ? 0.55 : 1 }}>{text}</div>;
                    }
                    const key = `${rowKey}|${field}`;
                    return (
                      <span className="rv-edit">
                        {field === 'cost' && <span className="rv-minus">−</span>}₹
                        <input
                          className="pt-inp wide"
                          type="number" min="0" step="any"
                          value={rvDraft[key] ?? ''}
                          autoFocus={field === 'billed' || (msRow && field === 'cost')}
                          placeholder={msRow && field === 'cost' ? 'Amount paid' : undefined}
                          onFocus={e => e.target.select()}
                          onChange={e => setRvDraft(d => ({ ...d, [key]: e.target.value }))}
                          onKeyDown={e => {
                            if (e.key === 'Enter') saveRow();
                            if (e.key === 'Escape') { e.preventDefault(); cancelRevenueEdit(); }
                          }}
                          aria-label={`${field === 'billed' ? 'Billed' : 'Paid to staff'} — ${row.p.projectName}`}
                          title={msRow ? 'What you paid your staff for this project this month (₹)' : 'Clear the box to go back to the worked-out amount'}
                        />
                      </span>
                    );
                  };
                  // "Edited · worked out ₹X · Reset" under a changed amount
                  const rvNote = (row, field, auto) => (
                    <span className="rv-lines">
                      <span className="rv-warn" style={msRow ? { color: '#64748b' } : undefined}>
                        {msRow ? 'Paid to your staff (typed)' : <>Edited · worked out {fmt(auto)}</>}
                        {rvMonth && !rowEditing && (
                          <> · <button type="button" className="rv-set" style={{ margin: 0 }} onClick={() => {
                            saveRevenue(row.p, rvMonth.month, rvMonth.year, { [field]: '' });
                          }}>Reset</button></>
                        )}
                      </span>
                    </span>
                  );
                  const nameOf = (id) => { const st = staffList.find(s => String(s._id) === id); return st ? staffName(st) : 'Staff'; };
                  return (
                    <tr key={x.p._id} className="pt-row">
                      <td className="pt-name">
                        <div className="pt-proj">
                          <ProjectAvatar name={x.p.projectName || '?'} />
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div className="pt-proj-line">
                              <span className="pt-proj-name" title={x.p.projectName}>{x.p.projectName}</span>
                              <span className="pt-type">{(x.p.projectType || 'monthly').toLowerCase()}</span>
                            </div>
                            <div className="rv-row-actions">
                              {rvMonth && x.loaded && (rowEditing ? (
                                <>
                                  <button type="button" className="rv-edit-btn save" onClick={saveRow} disabled={rowSaving}>✓ Save</button>
                                  <button type="button" className="rv-edit-btn" onClick={cancelRevenueEdit} disabled={rowSaving}>Cancel</button>
                                </>
                              ) : (
                                <button type="button" className="rv-edit-btn" onClick={() => startRevenueEdit(x, rvMonth.month, rvMonth.year)}
                                  disabled={rowSaving || (rvEditing !== null && rvEditing !== rowKey)}
                                  title={msRow ? `Enter what you paid your staff in ${MONTH_FULL[rvMonth.month]} ${rvMonth.year}` : `Edit billed and paid to staff for ${MONTH_FULL[rvMonth.month]} ${rvMonth.year}`}>
                                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z"/></svg>
                                  {rowSaving ? 'Saving…' : msRow ? 'Enter paid' : 'Edit'}
                                </button>
                              ))}
                              {!msRow && <button type="button" className="rv-set" style={{ marginTop: 0 }} onClick={() => openTeam(x.p)}>
                                {x.noRates ? 'Set staff rates & pay →' : x.missingPay ? 'Set staff pay →' : 'Edit staff rates & pay →'}
                              </button>}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td>
                        {rvEditable && x.loaded && !msRow
                          ? rvInput(x, 'billed', x.billed)
                          : <div style={{ fontWeight: 600 }}>{!x.loaded ? '…' : x.needsRate && !x.billedEdited ? <span style={{ color: '#d97706' }}>Set rate</span> : fmt(x.billed)}</div>}
                        {msRow && <span className="rv-lines"><span>Milestones due · before GST</span></span>}
                        {x.billedEdited && rvNote(x, 'billed', x.autoBilled)}
                        {!x.billedEdited && x.people.length > 0 && (
                          <span className="rv-lines">{x.people.map(l => <span key={l.staffId}>{nameOf(l.staffId)}: {fmt(l.billed)}</span>)}</span>
                        )}
                      </td>
                      <td>
                        {msRow && rowEditing ? (
                          <div className="rv-ms-pay">
                            {msPaid.map((l, i) => {
                              const taken = new Set(msPaid.filter((_, j) => j !== i).map(y => y.staffId));
                              return (
                                <div key={i} className="rv-ms-line">
                                  <select className="pt-inp wide" value={l.staffId} aria-label={`Employee ${i + 1}`}
                                    onChange={e => setMsPaid(list => list.map((y, j) => (j === i ? { ...y, staffId: e.target.value } : y)))}>
                                    <option value="">Select employee…</option>
                                    {staffList.filter(st => !taken.has(String(st._id))).map(st => <option key={st._id} value={String(st._id)}>{staffName(st)}</option>)}
                                  </select>
                                  <span className="rv-edit">₹<input className="pt-inp wide" type="number" min="0" step="any" value={l.amount} placeholder="Paid"
                                    aria-label={`Amount paid to employee ${i + 1}`}
                                    onChange={e => setMsPaid(list => list.map((y, j) => (j === i ? { ...y, amount: e.target.value } : y)))}
                                    onKeyDown={e => { if (e.key === 'Enter') saveRow(); if (e.key === 'Escape') { e.preventDefault(); cancelRevenueEdit(); } }} /></span>
                                  <button type="button" className="rv-ms-x" aria-label={`Remove employee ${i + 1}`} onClick={() => setMsPaid(list => list.filter((_, j) => j !== i))}>×</button>
                                </div>
                              );
                            })}
                            <button type="button" className="rv-set" style={{ margin: 0 }} onClick={() => setMsPaid(list => [...list, { staffId: '', amount: '' }])}>+ Add employee</button>
                            <span className="rv-lines"><span>Total paid: <b>{fmt(msPaid.reduce((t, l) => t + (Number(l.amount) || 0), 0))}</b></span></span>
                          </div>
                        ) : rvEditable && x.loaded && !msRow
                          ? rvInput(x, 'cost', x.cost)
                          : <div style={{ fontWeight: 600 }}>{!x.loaded ? '…' : x.cost > 0 ? `− ${fmt(x.cost)}` : <span className="c-muted">—</span>}</div>}
                        {!msRow && x.costEdited && rvNote(x, 'cost', x.autoCost)}
                        {msRow && !rowEditing && (x.paidTo.length > 0
                          ? <span className="rv-lines">{x.paidTo.map(l => <span key={l.staffId}>{nameOf(l.staffId)}: {fmt(l.amount)}</span>)}</span>
                          : x.costEdited ? rvNote(x, 'cost', x.autoCost)
                          : <span className="rv-lines"><span>Not entered yet — Enter paid</span></span>)}
                        {!x.costEdited && x.people.length > 0 && (
                          <span className="rv-lines">
                            {x.people.map(l => (
                              <span key={l.staffId} className={l.pay > 0 ? '' : 'rv-warn'}>
                                {nameOf(l.staffId)}: {l.pay > 0
                                  ? `${fmt(l.pay)}${rateUnit(x.p)} · ${round2(l.days)}d worked = ${fmt(l.cost)}`
                                  : 'pay not set'}
                              </span>
                            ))}
                          </span>
                        )}
                      </td>
                      <td>
                        <div className={x.revenue >= 0 ? 'rv-pos' : 'rv-neg'}>{!x.loaded ? '…' : fmt(x.revenue)}</div>
                        {x.people.length > 1 && (
                          <span className="rv-lines">{x.people.map(l => <span key={l.staffId}>{nameOf(l.staffId)}: {fmt(round2(l.billed - l.cost))}</span>)}</span>
                        )}
                      </td>
                      <td className="center">
                        {pct === null ? <span className="c-muted">—</span> : <span className={`rv-margin ${pct >= 0 ? 'pos' : 'neg'}`}>{pct}%</span>}
                      </td>
                    </tr>
                  );
                })}
                <tr className="pt-total">
                  <td className="pt-name">Total ({revenue.rows.length})</td>
                  <td>{fmt(revenue.billed)}</td>
                  <td>{revenue.cost ? `− ${fmt(revenue.cost)}` : '—'}</td>
                  <td className={revenue.revenue >= 0 ? 'rv-pos' : 'rv-neg'}>{fmt(revenue.revenue)}</td>
                  <td className="center">
                    {marginPct(revenue.revenue, revenue.billed) === null ? '—'
                      : <span className={`rv-margin ${revenue.revenue >= 0 ? 'pos' : 'neg'}`}>{marginPct(revenue.revenue, revenue.billed)}%</span>}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          )}
        </div>
      )}

      {/* ─── Yearly (month-wise) ─── */}
      {section === 'yearly' && (
        <div className="pt-card">
          <div className="pt-card-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span className="pt-period-pill">{Ico.cal} {yearlySelected ? yearlySelected.projectName : 'All projects'} • {yearlyTitle}</span>
              <span className="pt-card-sub">
                {yearlySelected ? `${(yearlySelected.projectType || 'monthly').toLowerCase()} project` : `${yearlyList.length} project${yearlyList.length !== 1 ? 's' : ''} added up`}
                {yearlyLoading && ' · Loading attendance…'}
              </span>
            </div>
            {!yearlySelected && (
              <div className="pt-filters">
              <div className="pt-search">
                <span className="ico">⌕</span>
                <input value={nameQuery} onChange={e => setNameQuery(e.target.value)} placeholder="Search project name…" aria-label="Search projects by name" />
                {nameQuery && <button type="button" className="clr" onClick={() => setNameQuery('')} aria-label="Clear search">×</button>}
              </div>
              <div className="pt-select-wrap">
                <select className="pt-select small" value={typeFilter} onChange={e => setTypeFilter(e.target.value)} aria-label="Filter by project type">
                  <option value="all">All Projects</option>
                  <option value="monthly">Monthly only</option>
                <option value="milestone">Milestone only</option>
                  <option value="daily">Daily only</option>
                  <option value="hourly">Hourly only</option>
                </select>
                <span className="pt-select-caret">{Ico.down}</span>
              </div>
              </div>
            )}
          </div>
          {yearlyList.length === 0 ? (
            <div className="pt-empty">
              {projects.length === 0 ? 'No projects yet. Add your first project to see it here.'
                : `No ${typeFilter === 'all' ? '' : `${typeFilter} `}projects ${nameQ ? `matching “${nameQuery.trim()}” ` : ''}running in ${yearlyTitle}.`}
            </div>
          ) : (
          <div className="pt-scroll">
            <table className="pt-table">
              <thead>
                <tr>
                  <th className="yr-month">Month</th>
                  <th title="From the Attendance Tracker">{yearly.unitType === 'hours' ? 'Hours Raised' : 'Days Worked'}</th>
                  <th title="Gross ÷ hours (or days)">{yearly.single ? `Rate (₹/${yearly.unitType === 'hours' ? 'hr' : 'day'})` : 'Rate'}</th>
                  <th title="Before GST">Gross</th>
                  <th title="18% of gross">GST</th>
                  <th title="Gross + GST">Net</th>
                  <th title="Gross × TDS %">TDS</th>
                  <th className="brand" title="Net − TDS">Expected Amount</th>
                  <th className="center" title={yearlySelected ? 'Enter the amount received' : 'Added up across projects'}>Received</th>
                  <th className="center" title="Expected − received">Variance</th>
                </tr>
              </thead>
              <tbody>
                {yearly.months.map(m => {
                  const label = `${MONTH_FULL[m.month]} ${m.year}`;
                  if (!m.active) return (
                    <tr key={`${m.year}-${m.month}`} className="pt-row yr-off" title="Project not running this month">
                      <td className="yr-month">{label}</td>
                      {Array.from({ length: 9 }).map((_, i) => <td key={i} className={i >= 7 ? 'center' : ''}>—</td>)}
                    </tr>
                  );
                  const dash = <span className="c-muted">—</span>;
                  const wait = m.loaded ? null : '…';
                  const saving = yearlySelected && savingRow === `${yearlySelected._id}|${m.month}|${m.year}`;
                  return (
                    <tr key={`${m.year}-${m.month}`} className={`pt-row${saving ? ' saving' : ''}`}>
                      <td className="yr-month">{label}{m.attError && <span className="yr-err" title="Couldn't load attendance"> !</span>}</td>
                      <td>{wait ?? fmtUnits(m.units)}</td>
                      <td>{wait ?? (m.rate === null ? dash : fmt(m.rate))}</td>
                      <td className="pt-gross">{wait ?? (m.needsRate ? <span style={{ color: '#d97706' }}>Set rate</span> : fmt(m.gross))}</td>
                      <td className="c-gst">{wait ?? fmt(m.gst)}</td>
                      <td className="c-inv">{wait ?? fmt(m.net)}</td>
                      <td className="c-tds">{wait ?? (m.tds ? `− ${fmt(m.tds)}` : dash)}</td>
                      <td className="c-rec">{wait ?? fmt(m.expected)}</td>
                      <td className="center">
                        {yearlySelected
                          ? cellInput(yearlySelected, m.month, m.year, 'paid', m.received || '', { wide: true, placeholder: '0', label: `Received ${label}` })
                          : (m.received > 0 ? fmt(m.received) : dash)}
                      </td>
                      <td className={`center ${varClass(m.variance)}`} title={m.variance !== null && m.variance < 0 ? 'Received more than expected' : undefined}>{fmtVar(m.variance)}</td>
                    </tr>
                  );
                })}
                <tr className="pt-total">
                  <td className="yr-month">Total</td>
                  <td>{fmtUnits(yearly.totals.units)}</td>
                  <td>{yearly.totals.rate === null ? '—' : fmt(yearly.totals.rate)}</td>
                  <td className="pt-gross">{fmt(yearly.totals.gross)}</td>
                  <td className="c-gst">{fmt(yearly.totals.gst)}</td>
                  <td className="c-inv">{fmt(yearly.totals.net)}</td>
                  <td className="c-tds">{yearly.totals.tds ? `− ${fmt(yearly.totals.tds)}` : '—'}</td>
                  <td className="c-rec">{fmt(yearly.totals.expected)}</td>
                  <td className="center"><span className="pt-rec-chip">{fmt(yearly.totals.received)}</span></td>
                  <td className={`center ${varClass(yearly.totals.variance)}`}>{fmtVar(yearly.totals.variance)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          )}
        </div>
      )}

      {section === 'yearly' ? (
        <p className="pt-legend">
          One row per month · Hours = days worked (Attendance Tracker) × {HOURS_PER_DAY}h for hourly projects and when all projects are added up; daily / monthly projects show days ·
          Rate = gross ÷ hours (or days) · Net = gross + GST · Expected = net − TDS · Variance = expected − received (only months with a received amount)
        </p>
      ) : section === 'billing' ? (
        <p className="pt-legend">
          Days = project attendance (Present / Late = 1, Half Day = ½) · Gross is added up person by person from each staff member's rate:
          monthly = rate × days ÷ working days · daily = rate × days · hourly = rate × {HOURS_PER_DAY}h × days ·
          International: amount in its currency × the month's rate (₹) ·
          Invoice = gross + GST · To be received = gross + GST − TDS · Deduction = to be received − received
        </p>
      ) : (
        <p className="pt-legend">
          Billed = gross amount before GST (the same as Monthly billing) · Paid to staff = each person's pay (⋯ → Team) worked out from the days they worked,
          like their rate: monthly = pay × days ÷ working days · daily = pay × days · hourly = pay × {HOURS_PER_DAY}h × days ·
          Revenue = billed − paid to staff · Margin = revenue ÷ billed
        </p>
      )}

      {/* ─── ⋯ MENU ─── */}
      {menu && (() => {
        const msMode = isMilestoneProject(menu.p);
        const inv = msMode ? null : invoiceByMonth[`${menu.p._id}|${menu.month}|${menu.year}`];
        const period = `${CAL_MONTHS[menu.month]} ${menu.year}`;
        return (
          <div className="pt-menu" role="menu" style={{ left: menu.x, top: menu.y }} onMouseDown={e => e.stopPropagation()}>
            <div className="pt-menu-head">{menu.p.projectName} · {period}</div>
            {msMode ? milestonesIn(menu.p, menu.month, menu.year).map(ms => {
              const mi = invoiceByMilestone[String(ms._id)];
              return (
                <button key={String(ms._id)} role="menuitem" className="pt-menu-item"
                  onClick={() => { const m = menu; setMenu(null); setInvoiceFor({ p: m.p, month: m.month, year: m.year, r: m.r, invoice: mi || null, milestone: ms }); }}>
                  <span>🧾</span>{mi ? `Open invoice ${mi.invoiceNumber} · ${ms.name}` : `Raise invoice · ${ms.name || 'Milestone'}`}
                </button>
              );
            }) : (
            <button role="menuitem" className="pt-menu-item" onClick={() => { const m = menu; setMenu(null); setInvoiceFor({ p: m.p, month: m.month, year: m.year, r: m.r, invoice: inv || null }); }}>
              <span>🧾</span>{inv ? `Open invoice ${inv.invoiceNumber}` : `Raise invoice for ${period}`}
            </button>
            )}
            <button role="menuitem" className="pt-menu-item" onClick={() => { const m = menu; setMenu(null); openTeam(m.p); }}>
              <span>👥</span>Team &amp; login time
            </button>
            {!isDomestic(menu.p) && (
              <button role="menuitem" className="pt-menu-item" onClick={() => { const m = menu; setMenu(null); openPay(m.p, m.month, m.year); }}>
                <span>₹</span>Pay received in ₹
              </button>
            )}
            <button role="menuitem" className="pt-menu-item" onClick={() => { setMenu(null); navigate('/invoices'); }}>
              <span>📄</span>All invoices
            </button>
          </div>
        );
      })()}

      {/* ─── RAISE / OPEN INVOICE ─── */}
      {invoiceFor && (
        <RaiseInvoiceModal
          project={invoiceFor.p}
          month={invoiceFor.month}
          year={invoiceFor.year}
          row={invoiceFor.r}
          invoice={invoiceFor.invoice || null}
          milestone={invoiceFor.milestone || null}
          onClose={() => setInvoiceFor(null)}
          onSaved={onInvoiceSaved}
        />
      )}

      {/* ─── TEAM MODAL (⋯) ─── */}
      {teamProject && (() => {
        const selectedStaff = teamSelected
          .map(id => staffList.find(s => String(s._id) === id) || { _id: id, firstName: 'Removed staff' });
        const q = teamSearch.trim().toLowerCase();
        const shown = staffList.filter(s =>
          !q || `${staffName(s)} ${s.employeeId || ''} ${s.designation || ''}`.toLowerCase().includes(q));
        const lateMins = teamLateWindow === '' ? 30 : (Number(teamLateWindow) || 0);
        return (
          <div className="proj-modal-overlay" onClick={() => !teamSaving && setTeamProject(null)}>
            <div className="team-modal-box" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true">
              <div className="team-modal-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <ProjectAvatar name={teamProject.projectName || '?'} />
                  <div>
                    <div style={{ fontSize: 15, fontWeight: 600, color: '#18181b' }}>{teamProject.projectName} · Team</div>
                    <div style={{ fontSize: 11.5, color: '#6b7280', marginTop: 2 }}>
                      {teamSelected.length} staff assigned
                    </div>
                  </div>
                </div>
              </div>

              <div className="team-modal-body">
                <div className="team-row2">
                  <div className="proj-modal-field" style={{ marginBottom: 8 }}>
                    <label>Daily login time</label>
                    <input type="time" value={teamLoginTime} onChange={e => setTeamLoginTime(e.target.value)} disabled={teamSaving} />
                  </div>
                  <div className="proj-modal-field" style={{ marginBottom: 8 }}>
                    <label>Login window (minutes, 0 = all day)</label>
                    <input type="number" min="0" max="240" value={teamLateWindow} onChange={e => setTeamLateWindow(e.target.value)} disabled={teamSaving} />
                  </div>
                </div>
                {teamLoginTime && teamLateWindow !== '' && Number(teamLateWindow) === 0 ? (
                  <div className="team-rule">
                    Window is <b>0</b> → staff can log in <b>any time</b> during the day and are marked <span style={{ color: '#16a34a', fontWeight: 600 }}>Present</span>.
                  </div>
                ) : teamLoginTime ? (
                  <div className="team-rule">
                    Staff can log in from <b>{fmtTime12(teamLoginTime)}</b> to <b>{fmtTime12(addMinutes(teamLoginTime, lateMins))}</b> = <span style={{ color: '#16a34a', fontWeight: 600 }}>Present</span>
                    {' '}· closed after that (you can still mark it from the Attendance Tracker)
                  </div>
                ) : (
                  <div className="team-rule">Set a login time so assigned staff can log in to this project each day.</div>
                )}

                <div style={{ fontSize: 12, fontWeight: 500, color: '#4b5563', marginBottom: 8 }}>
                  Assigned staff &amp; rates ({teamSelected.length}) · {rateSymbol(teamProject)} {rateUnit(teamProject)}, before GST
                </div>
                {selectedStaff.length > 0 ? (
                  <div className="team-rates">
                    {selectedStaff.map(s => {
                      const id = String(s._id);
                      const savedRate = savedRateOf(teamProject, id);
                      const rateChanged = savedRate !== null && teamRates[id] !== undefined && teamRates[id] !== '' && round2(savedRate) !== round2(Number(teamRates[id]) || 0);
                      const hist = rateHistoryText(teamProject, id, rateSymbol(teamProject));
                      return (
                        <div key={id} className="team-rate-row">
                          <span className="team-rate-name">
                            {staffName(s)}
                            {hist && <span style={{ display: 'block', fontSize: 11, color: '#64748b', fontWeight: 400, whiteSpace: 'normal' }}>{hist}</span>}
                          </span>
                          <span className="team-rate-input" title="Billing rate (what the customer pays for this person)">
                            <span>Bill {rateSymbol(teamProject)}</span>
                            <input
                              type="number" min="0" step="any" placeholder="0"
                              value={teamRates[id] ?? ''}
                              onChange={e => setTeamRates(r => ({ ...r, [id]: e.target.value }))}
                              disabled={teamSaving}
                              aria-label={`Rate for ${staffName(s)}`}
                            />
                            <span className="unit">{rateUnit(teamProject)}</span>
                          </span>
                          <span className="team-rate-input pay" title="What you pay this person for the project (₹). Used for the Project revenue table.">
                            <span>Pay ₹</span>
                            <input
                              type="number" min="0" step="any" placeholder="0"
                              value={teamCosts[id] ?? ''}
                              onChange={e => setTeamCosts(c => ({ ...c, [id]: e.target.value }))}
                              disabled={teamSaving}
                              aria-label={`Pay for ${staffName(s)}`}
                            />
                            <span className="unit">{rateUnit(teamProject)}</span>
                          </span>
                          <span className="team-rate-input from" title="Billed from this date (empty = since the project started). Invoices and the tracker leave out the days before it.">
                            <span>From</span>
                            <input
                              type="date"
                              min={isoDay(teamProject.startDate) || undefined}
                              max={isoDay(teamProject.endDate) || undefined}
                              value={teamFrom[id] || ''}
                              onChange={e => setTeamFrom(f => ({ ...f, [id]: e.target.value }))}
                              disabled={teamSaving}
                              aria-label={`Billed from, ${staffName(s)}`}
                            />
                          </span>
                          <button type="button" className="team-rate-x" aria-label={`Remove ${staffName(s)}`} onClick={() => toggleTeamStaff(id)} disabled={teamSaving}>×</button>
                          {rateChanged && (
                            <div className="team-rate-change">
                              New rate {rateSymbol(teamProject)}{round2(Number(teamRates[id]) || 0).toLocaleString('en-IN')} from
                              <input
                                type="month"
                                min={isoDay(teamProject.startDate).slice(0, 7) || undefined}
                                value={teamRateFrom[id] || thisMonthKey()}
                                onChange={e => setTeamRateFrom(f => ({ ...f, [id]: e.target.value }))}
                                disabled={teamSaving}
                                aria-label={`New rate starts from, ${staffName(s)}`}
                              />
                              <span>— months before keep {rateSymbol(teamProject)}{round2(savedRate).toLocaleString('en-IN')}</span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                    <div className="team-rate-total">
                      <span>{(teamProject.projectType || 'monthly') === 'monthly' ? 'Expected amount' : 'Team rate'}</span>
                      <b>{rateSymbol(teamProject)}{round2(teamSelected.reduce((t, id) => t + (Number(teamRates[id]) || 0), 0)).toLocaleString('en-IN')}{rateUnit(teamProject)}</b>
                    </div>
                    {(() => {
                      const billed = round2(teamSelected.reduce((t, id) => t + (Number(teamRates[id]) || 0), 0));
                      const pay = round2(teamSelected.reduce((t, id) => t + (Number(teamCosts[id]) || 0), 0));
                      const inr = rateSymbol(teamProject) === '₹';
                      const margin = round2(billed - pay);
                      return (
                        <div className="team-rate-margin">
                          <span>You pay ₹{pay.toLocaleString('en-IN')}{rateUnit(teamProject)}</span>
                          {inr
                            ? <span>You earn <b style={{ color: margin >= 0 ? '#047857' : '#dc2626' }}>{margin < 0 ? '−' : ''}₹{Math.abs(margin).toLocaleString('en-IN')}{rateUnit(teamProject)}</b></span>
                            : <span style={{ color: '#94a3b8' }}>Revenue in ₹ shows in the Project revenue table</span>}
                        </div>
                      );
                    })()}
                  </div>
                ) : (
                  <div style={{ fontSize: 12, color: '#9ca3af', marginBottom: 12 }}>No one assigned yet. Pick staff below.</div>
                )}

                {/* ─── Shadows ─── */}
                <div className="team-sh">
                  <div className="team-sh-title">Shadows ({teamShadows.length})</div>
                  <div className="team-sh-help">
                    A shadow works on this project for a team member. Both of them can mark attendance here, and both rows show the same day:
                    if <b>either</b> is <b style={{ color: '#16a34a' }}>Present</b>, the person is Present on {teamProject.projectName}.
                    The person's other projects don't change, and the shadow isn't billed.
                  </div>
                  {teamShadows.map(x => {
                    const n = (id) => { const st = staffList.find(s => String(s._id) === id); return st ? staffName(st) : 'Staff'; };
                    return (
                      <div key={x.staffId} className="team-sh-row">
                        <span><b>{n(x.staffId)}</b> shadows <b>{n(x.forStaffId)}</b> · from {fmtDay(x.from)}</span>
                        <button type="button" className="team-rate-x" aria-label={`Stop ${n(x.staffId)} shadowing`} title="Stop shadowing (months already worked stay as they are)"
                          onClick={() => setTeamShadows(list => list.filter(y => y.staffId !== x.staffId))} disabled={teamSaving}>×</button>
                      </div>
                    );
                  })}
                  {teamSelected.length > 0 ? (
                    <div className="team-sh-add">
                      <select value={shadowPick.staffId} onChange={e => setShadowPick(v => ({ ...v, staffId: e.target.value }))} disabled={teamSaving} aria-label="Shadow">
                        <option value="">Shadow…</option>
                        {staffList.filter(st => !teamSelected.includes(String(st._id))).map(st => (
                          <option key={st._id} value={String(st._id)}>{staffName(st)}</option>
                        ))}
                      </select>
                      <span className="team-sh-word">shadows</span>
                      <select value={shadowPick.forStaffId} onChange={e => setShadowPick(v => ({ ...v, forStaffId: e.target.value }))} disabled={teamSaving} aria-label="Person covered">
                        <option value="">Team member…</option>
                        {selectedStaff.map(st => <option key={st._id} value={String(st._id)}>{staffName(st)}</option>)}
                      </select>
                      <input type="date" value={shadowPick.from} onChange={e => setShadowPick(v => ({ ...v, from: e.target.value }))} disabled={teamSaving} aria-label="From" title="Shadowing starts on" />
                      <button type="button" className="team-sh-btn" onClick={addShadow} disabled={teamSaving}>Add</button>
                    </div>
                  ) : (
                    <div style={{ fontSize: 12, color: '#9ca3af' }}>Assign a team member first, then add who shadows them.</div>
                  )}
                </div>

                <input
                  className="team-search"
                  placeholder="Search staff…"
                  value={teamSearch}
                  onChange={e => setTeamSearch(e.target.value)}
                />
                <div className="team-list">
                  {staffList.length === 0 ? (
                    <div style={{ padding: 14, fontSize: 12, color: '#9ca3af', textAlign: 'center' }}>No staff added yet.</div>
                  ) : shown.length === 0 ? (
                    <div style={{ padding: 14, fontSize: 12, color: '#9ca3af', textAlign: 'center' }}>No match.</div>
                  ) : shown.map(s => {
                    const id = String(s._id);
                    return (
                      <label key={id} className="team-item">
                        <input type="checkbox" checked={teamSelected.includes(id)} onChange={() => toggleTeamStaff(id)} disabled={teamSaving} />
                        <div style={{ minWidth: 0 }}>
                          <div>{staffName(s)}</div>
                          <div className="meta">{[s.employeeId, s.designation, teamShadows.some(x => x.staffId === id) && 'shadow (not billed)'].filter(Boolean).join(' · ')}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
                {teamError && <div className="team-err">{teamError}</div>}
              </div>

              <div className="team-modal-foot">
                <button
                  onClick={() => setTeamProject(null)}
                  disabled={teamSaving}
                  style={{ padding: '9px 16px', background: '#fff', border: '1px solid #ececec', borderRadius: 10, fontSize: 12, cursor: 'pointer', fontWeight: 500, color: '#4b5563', fontFamily: "'Inter', sans-serif" }}
                >
                  Cancel
                </button>
                <button
                  onClick={saveTeam}
                  disabled={teamSaving}
                  style={{ padding: '9px 18px', background: '#18181b', border: 'none', borderRadius: 10, fontSize: 12, cursor: teamSaving ? 'not-allowed' : 'pointer', fontWeight: 500, color: '#fff', fontFamily: "'Inter', sans-serif", opacity: teamSaving ? 0.6 : 1 }}
                >
                  {teamSaving ? 'Saving…' : 'Save Team'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ─── PAY RECEIVED IN ₹ (⋯) ─── */}
      {payEdit && (() => {
        const x = payEdit;
        const pp = x.p;
        const cur = pp.currency || 'USD';
        const unit = rateUnit(pp);
        const word = { '/hr': 'Hourly rate', '/day': 'Daily rate' }[unit] || 'Monthly pay';
        // Rate for a month: that month's rate in the tracker, else the project's starting rate
        const fxFor = (ym) => {
          const [y, m] = ym.split('-').map(Number);
          return Number((findBreakdown(pp, m - 1, y) || {}).fxRate) || Number(pp.defaultFxRate) || 0;
        };
        const inCur = (amount, ym) => { const fx = fxFor(ym); return fx > 0 ? fmtCur(amount / fx, cur) : null; };
        const typed = Number(x.amount) || 0;
        return (
          <div className="proj-modal-overlay" onClick={() => !x.saving && setPayEdit(null)}>
            <div className="team-modal-box" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" style={{ width: 560 }}>
              <div className="team-modal-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <ProjectAvatar name={pp.projectName || '?'} />
                  <div>
                    <div style={{ fontSize: 15, fontWeight: 600, color: '#18181b' }}>{pp.projectName} · Pay received in ₹</div>
                    <div style={{ fontSize: 11.5, color: '#6b7280', marginTop: 2 }}>International · {cur} · {word.toLowerCase()} you receive in ₹, before GST</div>
                  </div>
                </div>
              </div>
              <div className="team-modal-body">
                <label className="team-item" style={{ border: '1px solid #e2e8f0', borderRadius: 12, marginBottom: 14 }}>
                  <input type="checkbox" checked={x.on} onChange={e => setPayEdit({ ...x, on: e.target.checked, error: '' })} disabled={x.saving} />
                  <div>
                    <div style={{ fontWeight: 600 }}>The client pays me in ₹</div>
                    <div className="meta">Bill the ₹ amounts below (shown in {cur} too). Untick to bill from the {cur} staff rates again.</div>
                  </div>
                </label>

                <div style={{ fontSize: 12, fontWeight: 600, color: '#4b5563', marginBottom: 8 }}>{word} by month</div>
                {x.list.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: '#9ca3af', marginBottom: 12 }}>No amount yet — add the ₹ you receive and the month it starts below.</div>
                ) : (
                  <div className="team-rates">
                    {x.list.map((e, i) => {
                      const next = x.list[i + 1];
                      const conv = inCur(e.amount, e.from);
                      return (
                        <div key={e.from} className="team-rate-row">
                          <span className="team-rate-name">
                            <b>{ymLabel(e.from)}</b>{next ? ` – ${ymLabel(ymPrev(next.from))}` : ' onward'}
                          </span>
                          <span style={{ fontSize: 13.5, fontWeight: 700, color: '#0f172a' }}>{fmt(e.amount)}{unit}</span>
                          <span style={{ fontSize: 12, color: '#64748b', minWidth: 90, textAlign: 'right' }}>{conv ? `≈ ${conv}` : 'set a rate'}</span>
                          <button type="button" className="team-rate-x" aria-label={`Remove ${ymLabel(e.from)}`} title="Remove this change"
                            onClick={() => setPayEdit({ ...x, list: x.list.filter(y => y.from !== e.from) })} disabled={x.saving}>×</button>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="team-sh" style={{ background: '#f8fafc', borderColor: '#e2e8f0' }}>
                  <div className="team-sh-title" style={{ color: '#3730a3' }}>Set or change the pay</div>
                  <div className="team-sh-help">From the month you pick it stays until the next change — earlier months keep their amount.
                    E.g. ₹1,00,000 from April, then ₹1,50,000 from June → April–May ₹1,00,000, June onward ₹1,50,000.</div>
                  <div className="team-sh-add">
                    <input type="month" value={x.from} onChange={e => setPayEdit({ ...x, from: e.target.value, error: '' })} disabled={x.saving} aria-label="From month" style={{ flex: '0 0 150px' }} />
                    <span className="team-sh-word">₹</span>
                    <input type="number" min="0" step="any" placeholder={word === 'Monthly pay' ? 'e.g. 100000' : 'e.g. 5000'} value={x.amount}
                      onChange={e => setPayEdit({ ...x, amount: e.target.value, error: '' })} onKeyDown={e => { if (e.key === 'Enter') addPayChange(); }}
                      disabled={x.saving} aria-label="Pay received in ₹" style={{ flex: '1 1 120px' }} />
                    <button type="button" className="team-sh-btn" style={{ background: '#4338ca' }} onClick={addPayChange} disabled={x.saving}>
                      {x.list.some(e => e.from === x.from) ? 'Update' : 'Add'}
                    </button>
                  </div>
                  {typed > 0 && /^\d{4}-\d{2}$/.test(x.from) && (
                    <div style={{ fontSize: 12, color: '#64748b', marginTop: 8 }}>
                      {fmt(typed)}{unit} from {ymLabel(x.from)}{inCur(typed, x.from) ? ` ≈ ${inCur(typed, x.from)} at ₹${fxFor(x.from)} / ${cur}` : ` — set the ${cur} rate for this month in the tracker to see it in ${cur}`}
                    </div>
                  )}
                </div>
                {x.error && <div className="team-err">{x.error}</div>}
              </div>
              <div className="team-modal-foot">
                <button onClick={() => setPayEdit(null)} disabled={x.saving}
                  style={{ padding: '9px 16px', background: '#fff', border: '1px solid #ececec', borderRadius: 10, fontSize: 12, cursor: 'pointer', fontWeight: 500, color: '#4b5563', fontFamily: "'Inter', sans-serif" }}>
                  Cancel
                </button>
                <button onClick={savePay} disabled={x.saving}
                  style={{ padding: '9px 18px', background: '#18181b', border: 'none', borderRadius: 10, fontSize: 12, cursor: x.saving ? 'not-allowed' : 'pointer', fontWeight: 500, color: '#fff', fontFamily: "'Inter', sans-serif", opacity: x.saving ? 0.6 : 1 }}>
                  {x.saving ? 'Saving…' : 'Save'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ─── DELETE CONFIRMATION MODAL ─── */}
      {deleteConfirm && (
        <div className="proj-modal-overlay" onClick={() => !deleting && setDeleteConfirm(null)}>
          <div className="delete-modal-box" onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 18 }}>
              <div style={{
                width: 40, height: 40, borderRadius: 12, flexShrink: 0,
                background: '#fef2f2', border: '1px solid #fecaca',
                display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 18,
              }}>
                🗑️
              </div>
              <div>
                <div style={{ fontSize: 15, fontWeight: 600, color: '#18181b', letterSpacing: '-0.2px' }}>
                  Delete Project
                </div>
                <div style={{ fontSize: 11, color: '#6b7280', marginTop: 2, fontFamily: "'Inter', sans-serif" }}>
                  This action cannot be undone
                </div>
              </div>
            </div>

            {/* Project preview */}
            <div style={{
              display: 'flex', alignItems: 'center', gap: 10,
              background: '#fafafa', border: '1px solid #ececec',
              borderRadius: 10, padding: '10px 14px', marginBottom: 18,
            }}>
              <ProjectAvatar name={deleteConfirm.project.projectName || '?'} />
              <div>
                <div style={{ fontSize: 13, fontWeight: 500, color: '#18181b', fontFamily: "'Inter', sans-serif" }}>
                  {deleteConfirm.project.projectName}
                </div>
                <div style={{ fontSize: 10, color: '#9ca3af', marginTop: 2, fontFamily: "'Inter', sans-serif" }}>
                  <span style={{
                    background: '#eef2ff', border: '1px solid #e0e7ff',
                    color: '#4338ca', borderRadius: 4, padding: '1px 5px',
                    fontSize: 9, fontWeight: 600,
                    textTransform: 'uppercase', display: 'inline-block',
                  }}>
                    {deleteConfirm.project.projectType || 'monthly'}
                  </span>
                  {deleteConfirm.project.expectedAmount > 0 && (
                    <span style={{ marginLeft: 6 }}>
                      {fmt(deleteConfirm.project.expectedAmount)} total
                    </span>
                  )}
                </div>
              </div>
            </div>

            <p style={{
              fontSize: 12.5, color: '#6b7280', margin: '0 0 20px',
              fontFamily: "'Inter', sans-serif", lineHeight: 1.6,
            }}>
              All monthly breakdowns and payment records for this project will be permanently removed.
            </p>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button
                onClick={() => setDeleteConfirm(null)}
                disabled={deleting}
                style={{
                  padding: '9px 16px', background: '#fff',
                  border: '1px solid #ececec', borderRadius: 10,
                  fontSize: 12, cursor: deleting ? 'not-allowed' : 'pointer',
                  fontWeight: 500, color: '#4b5563',
                  fontFamily: "'Inter', sans-serif",
                  opacity: deleting ? 0.6 : 1,
                }}
              >
                Cancel
              </button>
              <button
                onClick={confirmDelete}
                disabled={deleting}
                style={{
                  padding: '9px 18px',
                  background: deleting ? '#f87171' : '#dc2626',
                  border: 'none', borderRadius: 10,
                  fontSize: 12, cursor: deleting ? 'not-allowed' : 'pointer',
                  fontWeight: 600, color: '#fff',
                  fontFamily: "'Inter', sans-serif",
                  boxShadow: deleting ? 'none' : '0 2px 8px rgba(220,38,38,0.25)',
                  display: 'flex', alignItems: 'center', gap: 6,
                  transition: 'background 0.15s',
                }}
              >
                {deleting ? (
                  <>
                    <div style={{ width: 12, height: 12, border: '2px solid #fff6', borderTopColor: '#fff', borderRadius: '50%', animation: 'spin 0.7s linear infinite' }} />
                    Deleting…
                  </>
                ) : (
                  <>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="3 6 5 6 21 6"/>
                      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
                      <path d="M10 11v6M14 11v6"/>
                      <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>
                    </svg>
                    Delete Project
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className={`pt-toast ${toast.type}`}>{toast.msg}</div>}
    </div>
  );
};

export default ProjectTable;