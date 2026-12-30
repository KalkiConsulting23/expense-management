const express = require('express');
const router = express.Router();
const Project = require('../models/project');
const { LOGIN_TIME_REGEX } = require('../models/project');
const Staff = require('../models/staff');
const ProjectAttendance = require('../models/projectAttendance');
const Customer = require('../models/customer');
const { getAuth } = require('@clerk/express');

const isValidId = (id) => /^[0-9a-fA-F]{24}$/.test(String(id));

// Every route here needs a signed-in user: without one, stop before touching the database
router.use((req, res, next) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ message: 'Please sign in again', error: 'Unauthorized' });
  next();
});

// Keep only staff IDs that are valid, unique and belong to this admin.
const cleanStaffIds = async (userId, ids) => {
  if (!Array.isArray(ids)) return [];
  const unique = [...new Set(ids.map(String).filter(isValidId))];
  if (unique.length === 0) return [];
  const found = await Staff.find({ _id: { $in: unique }, userId }).select('_id');
  const allowed = new Set(found.map(s => String(s._id)));
  return unique.filter(id => allowed.has(id)); // keep the order they were picked in
};

// Check and tidy the login time / late window sent from the frontend.
// Returns { error } or { values } with only the fields that were sent.
const readTeamFields = (body) => {
  const values = {};
  if (body.loginTime !== undefined) {
    const t = String(body.loginTime || '').trim();
    if (t !== '' && !LOGIN_TIME_REGEX.test(t)) {
      return { error: 'Login time must be in HH:MM format, e.g. 09:00' };
    }
    values.loginTime = t;
  }
  if (body.lateWindowMinutes !== undefined && body.lateWindowMinutes !== '') {
    const n = Number(body.lateWindowMinutes);
    if (!Number.isFinite(n) || n < 0 || n > 240) {
      return { error: 'Late window must be between 0 and 240 minutes' };
    }
    values.lateWindowMinutes = Math.round(n);
  }
  return { values };
};

// Check and tidy the tax and currency fields (GST / TDS apply to domestic AND international).
// Returns { error } or { values } with only the fields that were sent.
const readTaxFields = (body) => {
  const values = {};
  if (body.gstApplicable !== undefined) values.gstApplicable = Boolean(body.gstApplicable);
  // International projects added from now on keep amounts in their own currency
  if (body.amountsInForeignCurrency !== undefined) values.amountsInForeignCurrency = Boolean(body.amountsInForeignCurrency);
  // Starting exchange rate (₹ for 1 unit), pre-fills each month in the Project Tracker
  if (body.defaultFxRate !== undefined) {
    if (body.defaultFxRate === '' || body.defaultFxRate === null) {
      values.defaultFxRate = null;
    } else {
      const r = Number(body.defaultFxRate);
      if (!Number.isFinite(r) || r <= 0) return { error: 'Exchange rate must be more than 0' };
      values.defaultFxRate = Math.round(r * 10000) / 10000;
    }
  }
  if (body.tdsPercent !== undefined) {
    const n = body.tdsPercent === '' || body.tdsPercent === null ? 0 : Number(body.tdsPercent);
    if (!Number.isFinite(n) || n < 0 || n > 100) return { error: 'TDS must be between 0 and 100%' };
    values.tdsPercent = Math.round(n * 100) / 100;
  }
  return { values };
};

// The customer billed for this project (optional). '' / null clears it.
// Returns { error } or { value } (an id of one of this admin's customers, or null), or {} when not sent.
const readCustomer = async (userId, body) => {
  if (body.customerId === undefined) return {};
  if (body.customerId === '' || body.customerId === null) return { value: null };
  const id = String(body.customerId);
  if (!isValidId(id)) return { error: 'Invalid customer.' };
  const found = await Customer.exists({ _id: id, userId });
  if (!found) return { error: 'Customer not found.' };
  return { value: id };
};

// ─── Staff rates ───
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// ─── International projects paid in ₹ ───
// receiveInInr (true / false) and inrPay [{ from: "YYYY-MM", amount }] — each ₹ amount applies from
// its month until the next change. One amount per month (the last one sent wins), oldest first.
// Returns { error } or { values } with only the fields that were sent.
const YEAR_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const readInrPay = (body) => {
  const values = {};
  if (body.receiveInInr !== undefined) values.receiveInInr = Boolean(body.receiveInInr);
  if (body.inrPay !== undefined) {
    if (!Array.isArray(body.inrPay)) return { error: 'inrPay must be a list.' };
    const byMonth = new Map();
    for (const e of body.inrPay) {
      const from = String((e && e.from) || '').slice(0, 7);
      if (!YEAR_MONTH.test(from)) return { error: 'Each pay change needs a month (YYYY-MM).' };
      const amount = Number(e.amount);
      if (!Number.isFinite(amount) || amount <= 0) return { error: 'Pay received must be more than 0.' };
      byMonth.set(from, round2(amount));
    }
    values.inrPay = [...byMonth.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([from, amount]) => ({ from, amount }));
  }
  if (values.receiveInInr && values.inrPay && values.inrPay.length === 0) {
    return { error: 'Enter the pay you receive in ₹.' };
  }
  return { values };
};

// Exceptional monthly projects: fullPayDays (days that count as a full month), '' / 0 = normal monthly.
// Returns { error } or { values } with only the field that was sent.
const readFullPayDays = (body) => {
  if (body.fullPayDays === undefined) return { values: {} };
  if (body.fullPayDays === '' || body.fullPayDays === null) return { values: { fullPayDays: 0 } };
  const n = Number(body.fullPayDays);
  if (!Number.isInteger(n) || n < 0 || n > 31) return { error: 'Days for full pay must be a whole number from 1 to 31.' };
  return { values: { fullPayDays: n } };
};

// Body staffRates [{ staffId, rate, cost? }] → valid, unique staff of this admin with a rate ≥ 0.
// cost = what you pay them on this project (₹, same unit as the rate). Left out → their saved cost is kept.
// Returns { error } or { values: [{ staffId, rate, cost? }] } in the order they were picked.
const readStaffRates = async (userId, list) => {
  if (!Array.isArray(list)) return { error: 'staffRates must be a list.' };
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const id = String((item && item.staffId) || '');
    if (!isValidId(id) || seen.has(id)) continue;
    const raw = item.rate;
    const rate = raw === '' || raw === null || raw === undefined ? 0 : Number(raw);
    if (!Number.isFinite(rate) || rate < 0) return { error: 'Staff rates must be 0 or more.' };
    const entry = { staffId: id, rate: round2(rate) };
    // Rate applies from this month ("YYYY-MM"); earlier months keep the rate they had
    if (item.rateFrom !== undefined && item.rateFrom !== null && item.rateFrom !== '') {
      const rf = String(item.rateFrom).slice(0, 7);
      if (!YEAR_MONTH.test(rf)) return { error: 'Pick the month the new rate starts from.' };
      entry.rateFrom = rf;
    }
    // Billed from (optional): "YYYY-MM-DD", or '' / null = since the project started
    if (item.from !== undefined) {
      if (item.from === '' || item.from === null) entry.from = null;
      else if (/^\d{4}-\d{2}-\d{2}$/.test(String(item.from)) && dayStart(item.from)) entry.from = dayStart(item.from);
      else return { error: 'Enter a valid "billed from" date for each staff member.' };
      entry.fromSent = true;
    }
    // Name on this project's invoices ('' = their name — designation from the staff details)
    if (item.billName !== undefined) entry.billName = String(item.billName || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (item.cost !== undefined) {
      const cost = item.cost === '' || item.cost === null ? 0 : Number(item.cost);
      if (!Number.isFinite(cost) || cost < 0) return { error: 'Staff pay must be 0 or more.' };
      entry.cost = round2(cost);
    }
    seen.add(id);
    out.push(entry);
  }
  const allowed = new Set(await cleanStaffIds(userId, out.map(r => r.staffId)));
  return { values: out.filter(r => allowed.has(r.staffId)) };
};

// The list sent is the whole current team. Anyone on the old list who isn't sent
// stays as inactive with their rate (and pay) kept, so months they already worked bill correctly.
// A person sent without a cost keeps the pay saved for them before.
// Billed from: a date sent wins; otherwise someone already on the list keeps theirs, and someone new
// joining a project that has already started is billed from today (a new project: from its start).
// A date on or before the project's start is saved as null (= from the start).
// Someone taken off is billed up to yesterday (to), so later months never bill them.
// ─── Rate history ───
// rates: [{ from: 'YYYY-MM' ('' = since the start), rate }] — the rate in a month = the latest change on or before it
const sortRates = (list) => [...(list || [])].map(e => ({ from: String(e.from || ''), rate: round2(e.rate) }))
  .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
const rateAt = (list, key) => { let hit = null; sortRates(list).forEach(e => { if (e.from <= key) hit = e; }); return hit ? hit.rate : null; };
const thisMonthIST = () => { const t = new Date(Date.now() + 5.5 * 3600 * 1000); return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}`; };
// A changed rate: from `rateFrom` (default: this month) onward; earlier months keep the old one
const nextRates = (old, rate, rateFrom) => {
  const hist = old && Array.isArray(old.rates) && old.rates.length ? sortRates(old.rates) : [];
  if (!old) return { rate, rates: [] };
  const base = hist.length ? hist : [{ from: '', rate: round2(old.rate) }];
  const from = rateFrom || thisMonthIST();
  const before = rateAt(base, from);
  if (before !== null && round2(before) === round2(rate)) {
    if (!rateFrom && round2(old.rate) === round2(rate)) return { rate: round2(old.rate), rates: hist }; // unchanged
    if (rateFrom) return { rate: round2(sortRates(base).slice(-1)[0].rate), rates: hist };          // already that rate
  }
  const list = [...base.filter(e => e.from < from), { from, rate: round2(rate) }];
  // Only one rate left from the start → no history needed
  const clean = list.length === 1 && list[0].from === '' ? [] : list;
  return { rate: round2(list[list.length - 1].rate), rates: clean };
};

const mergeStaffRates = (existing, incoming, opts = {}) => {
  const sent = new Set(incoming.map(r => r.staffId));
  const saved = new Map((existing || []).map(r => [String(r.staffId), r]));
  const start = dayStart(opts.startDate);
  const today = todayIST();
  const fromStart = (d) => (d && start && d <= start ? null : d || null);
  const merged = incoming.map(r => {
    const old = saved.get(r.staffId);
    const from = r.fromSent ? r.from
      : old ? (old.from || null)
      : opts.isNew || !start || today <= start ? null : today;
    const rr = nextRates(old, r.rate, r.rateFrom);
    return {
      staffId: r.staffId, rate: rr.rate, rates: rr.rates,
      cost: r.cost !== undefined ? r.cost : (old ? Number(old.cost) || 0 : 0),
      // Not sent (e.g. the Project Tracker's team popup) → the saved name stays
      billName: r.billName !== undefined ? r.billName : (old ? old.billName || '' : ''),
      active: true,
      from: fromStart(dayStart(from)),
      to: null,
    };
  });
  (existing || []).forEach(r => {
    const id = String(r.staffId);
    if (sent.has(id)) return;
    const to = r.to ? dayStart(r.to) : r.active !== false ? new Date(today.getTime() - DAY) : null;
    merged.push({ staffId: id, rate: Number(r.rate) || 0, rates: sortRates(r.rates), cost: Number(r.cost) || 0, billName: r.billName || '', active: false, from: r.from ? dayStart(r.from) : null, to });
  });
  return merged;
};

const activeStaffIds = (rates) => rates.filter(r => r.active !== false).map(r => String(r.staffId));

// Total of the active team's rates → the project's expected amount / default rate
// (milestone projects: the amount is typed, not the team total)
const teamTotals = (rates, projectType) => {
  if (projectType === 'milestone') return {};
  const total = round2(rates.filter(r => r.active !== false).reduce((s, r) => s + (Number(r.rate) || 0), 0));
  return {
    expectedAmount:    projectType === 'monthly' ? total : 0,
    defaultDailyRate:  projectType === 'daily' ? total : 0,
    defaultHourlyRate: projectType === 'hourly' ? total : 0,
  };
};

// Plain copy of a project's saved rates
const savedRates = (project) => (project.staffRates || []).map(r => ({
  staffId: String(r.staffId), rate: Number(r.rate) || 0, cost: Number(r.cost) || 0, active: r.active !== false,
  from: r.from || null, to: r.to || null, rates: sortRates(r.rates), billName: r.billName || '',
}));

// ─── Names on invoices ───
// Every save of the team puts each person's "Name on invoice" on this project's invoices (earlier ones too);
// someone whose name was taken off goes back to "Name — Designation". See applyInvoiceNames in invoiceRoutes.js.
const renameOnInvoices = async (userId, projectId, beforeRates, afterRates) => {
  const after = new Map((afterRates || []).map(r => [String(r.staffId), String(r.billName || '').trim()]));
  const cleared = (beforeRates || [])
    .filter(r => String(r.billName || '').trim() && !after.get(String(r.staffId)))
    .map(r => ({ projectId: String(projectId), staffId: String(r.staffId), was: String(r.billName).trim() }));
  const { applyInvoiceNames } = require('./invoiceRoutes');
  return applyInvoiceNames(userId, { projectId, cleared });
};

// Work out the new team from a request body (staffRates, or the older assignedStaff list).
// Returns { error }, or { rates, assignedStaff } when the team was sent, or {} when it wasn't.
const readTeam = async (userId, body, current) => {
  const before = current ? savedRates(current) : [];
  // Project start (a new start date sent in the same request wins)
  const opts = { isNew: !current, startDate: body.startDate || (current && current.startDate) };
  if (body.staffRates !== undefined) {
    const sr = await readStaffRates(userId, body.staffRates);
    if (sr.error) return { error: sr.error };
    const rates = mergeStaffRates(before, sr.values, opts);
    return { rates, assignedStaff: activeStaffIds(rates) };
  }
  if (body.assignedStaff !== undefined) {
    const ids = await cleanStaffIds(userId, body.assignedStaff);
    if (before.length === 0) return { rates: null, assignedStaff: ids }; // older project without rates
    // Keep each person's saved rate; anyone new starts at 0
    const rateOf = new Map(before.map(r => [r.staffId, r.rate]));
    const rates = mergeStaffRates(before, ids.map(id => ({ staffId: id, rate: rateOf.get(id) || 0 })), opts);
    return { rates, assignedStaff: ids };
  }
  return {};
};

// ─── Shadows (someone working on behalf of a billed team member) ───
const DAY = 24 * 60 * 60 * 1000;
const dayStart = (v) => {
  if (!v) return null;
  const d = new Date(v);
  return isNaN(d) ? null : new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
};
const todayIST = () => {
  const t = new Date(Date.now() + 5.5 * 3600 * 1000);
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()));
};
const savedShadows = (project) => ((project && project.shadows) || []).map(s => ({
  staffId: String(s.staffId), forStaffId: String(s.forStaffId), from: s.from, to: s.to || null,
}));
const isRunning = (s) => !s.to || new Date(s.to) >= todayIST();

// Body shadows = the whole list of current shadows [{ staffId, forStaffId, from: "YYYY-MM-DD" }].
// billedIds = the active team with rates. Returns { error } or { values } (the full list to save), or {} when not sent.
// A current shadow that isn't sent any more is ended yesterday (so months already billed don't change),
// or dropped if it hadn't started yet. Shadows that already ended are kept as they are.
const readShadows = async (userId, list, current, billedIds) => {
  if (list === undefined) return {};
  if (!Array.isArray(list)) return { error: 'shadows must be a list.' };
  const today = todayIST();
  const incoming = [];
  const seen = new Set();
  for (const item of list) {
    const sid = String((item && item.staffId) || '');
    const fid = String((item && item.forStaffId) || '');
    if (!isValidId(sid) || !isValidId(fid)) return { error: 'Pick both the shadow and the person they cover.' };
    if (sid === fid) return { error: "Someone can't shadow themselves." };
    if (seen.has(sid)) return { error: 'A person can shadow only one team member on a project.' };
    if (!billedIds.has(fid)) return { error: 'The person being shadowed must be on the team with a rate.' };
    if (billedIds.has(sid)) return { error: 'A shadow is not billed — take them off the team rates first.' };
    seen.add(sid);
    incoming.push({ staffId: sid, forStaffId: fid, from: dayStart(item.from) || today, to: null });
  }
  const allowed = new Set(await cleanStaffIds(userId, incoming.map(s => s.staffId)));
  if (incoming.some(s => !allowed.has(s.staffId))) return { error: 'Shadow staff not found.' };

  const yesterday = new Date(today.getTime() - DAY);
  const kept = [];
  savedShadows(current).forEach(b => {
    if (!isRunning(b)) { kept.push(b); return; }                                   // already ended
    if (incoming.some(s => s.staffId === b.staffId && s.forStaffId === b.forStaffId)) return; // sent again
    if (new Date(b.from) > yesterday) return;                                      // never started
    kept.push({ ...b, to: yesterday });                                             // ended now
  });
  return { values: [...kept, ...incoming] };
};

// assignedStaff = the active billed team + anyone currently shadowing (they log in to the project too)
const withShadowStaff = (teamIds, shadows) => {
  const ids = [...(teamIds || []).map(String)];
  (shadows || []).filter(isRunning).forEach(s => { if (!ids.includes(String(s.staffId))) ids.push(String(s.staffId)); });
  return ids;
};

// ─── Milestones (milestone projects) ───
// Body milestones: [{ _id?, name, percent, dueDate: "YYYY-MM-DD", note }] — the whole list.
// amount = project amount × percent ÷ 100. Percentages can add up to 100% at most.
// A milestone sent with its saved _id keeps it (its invoice stays linked).
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const readMilestones = (list, expectedAmount, current = null) => {
  if (list === undefined) return {};
  if (!Array.isArray(list)) return { error: 'Milestones must be a list.' };
  const savedIds = new Set(((current && current.milestones) || []).map(m => String(m._id)));
  const total = Number(expectedAmount) || 0;
  const values = [];
  let pct = 0;
  for (const [i, item] of list.entries()) {
    const n = i + 1;
    const percent = Number(item && item.percent);
    if (!Number.isFinite(percent) || percent <= 0 || percent > 100) return { error: `Milestone ${n}: enter a percentage above 0 and up to 100.` };
    const dueDate = String((item && item.dueDate) || '').slice(0, 10);
    if (!ISO_DAY.test(dueDate) || isNaN(new Date(dueDate))) return { error: `Milestone ${n}: pick a due date.` };
    pct += percent;
    const entry = {
      name: String((item && item.name) || '').trim().slice(0, 120) || `Milestone ${n}`,
      percent: round2(percent),
      amount: round2(total * percent / 100),
      dueDate,
      note: String((item && item.note) || '').trim().slice(0, 300),
    };
    if (item && item._id && isValidId(item._id) && savedIds.has(String(item._id))) entry._id = String(item._id);
    values.push(entry);
  }
  if (pct > 100.0001) return { error: `The milestones add up to ${round2(pct)}% — they can't be more than 100%.` };
  values.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  return { values };
};
// Saved milestones with their amounts worked out again (after the project amount changes)
const rescaleMilestones = (current, expectedAmount) => ((current && current.milestones) || []).map(m => ({
  _id: m._id, name: m.name, percent: Number(m.percent) || 0, dueDate: m.dueDate, note: m.note || '',
  amount: round2((Number(expectedAmount) || 0) * (Number(m.percent) || 0) / 100),
}));

// ─── ADD PROJECT ───
// Team fields: loginTime ("09:00"), lateWindowMinutes (30),
//   staffRates ([{ staffId, rate }]) — the project amount is the total of these rates.
//   (assignedStaff + expectedAmount / default rates are still accepted from older screens.)
router.post('/add', async (req, res) => {
  try {
    const { userId } = getAuth(req);
    const {
      projectName,
      projectType,
      startDate,
      endDate,
      expectedAmount,
      currency,
      defaultHourlyRate,
      defaultDailyRate,
      projectScope,
      daysCycle,
    } = req.body;

    const team = readTeamFields(req.body);
    if (team.error) return res.status(400).json({ message: team.error });
    const tax = readTaxFields(req.body);
    if (tax.error) return res.status(400).json({ message: tax.error });
    const inr = readInrPay(req.body);
    if (inr.error) return res.status(400).json({ message: inr.error });
    const fpd = readFullPayDays(req.body);
    if (fpd.error) return res.status(400).json({ message: fpd.error });
    // Only monthly projects can be exceptional
    if (projectType !== 'monthly') fpd.values.fullPayDays = 0;
    // Paid in ₹ only for international projects
    if ((projectScope || 'domestic') !== 'international') { delete inr.values.receiveInInr; delete inr.values.inrPay; }

    // Milestone project: the project amount and its milestones
    let milestoneFields = {};
    if (projectType === 'milestone') {
      if (!(Number(expectedAmount) > 0)) return res.status(400).json({ message: "Enter the project amount." });
      const ms = readMilestones(req.body.milestones || [], expectedAmount);
      if (ms.error) return res.status(400).json({ message: ms.error });
      if (!ms.values.length) return res.status(400).json({ message: "Add at least one milestone." });
      milestoneFields = { milestones: ms.values };
    }

    const teamSent = await readTeam(userId, req.body, null);
    if (teamSent.error) return res.status(400).json({ message: teamSent.error });
    const cust = await readCustomer(userId, req.body);
    if (cust.error) return res.status(400).json({ message: cust.error });
    const staffIds = teamSent.assignedStaff || [];
    if (staffIds.length > 0 && !team.values.loginTime) {
      return res.status(400).json({ message: "Set a login time for the assigned staff." });
    }
    // With staff rates, the amounts are the team totals (not typed in)
    const rateFields = teamSent.rates && teamSent.rates.length
      ? { staffRates: teamSent.rates, ...teamTotals(teamSent.rates, projectType) }
      : {};

    const newProject = new Project({
      userId,
      projectName,
      projectType,
      startDate,
      endDate,
      expectedAmount: expectedAmount || 0,
      defaultHourlyRate: defaultHourlyRate || 0,
      defaultDailyRate: defaultDailyRate || 0,
      currency: currency || 'INR',
      projectScope: projectScope || 'domestic',
      daysCycle: (daysCycle !== undefined && daysCycle !== null && daysCycle !== '')
        ? Number(daysCycle)
        : 30,
      ...team.values,
      ...tax.values,
      ...inr.values,
      ...fpd.values,
      assignedStaff: staffIds,
      ...rateFields,
      ...milestoneFields,
      // Customer to invoice (pre-selected when raising an invoice for this project)
      customerId: cust.value || null,
      monthlyBreakdowns: []
    });

    await newProject.save();
    res.status(201).json(newProject);
  } catch (err) {
    res.status(400).json({ message: "Failed adding project.", error: err.message });
  }
});

// ─── GET ALL PROJECTS (scoped) ───
router.get('/all', async (req, res) => {
  try {
    const { userId } = getAuth(req);
    // .lean() = plain objects (no Mongoose documents to build) — same JSON, much faster
    const projects = await Project.find({ userId }).lean();
    res.status(200).json(projects);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// ─── UPDATE PROJECT (edit any field) ───
// Body: send only the fields that changed, any of:
//   projectName, projectType, projectScope, currency, startDate, endDate, daysCycle,
//   expectedAmount, defaultHourlyRate, defaultDailyRate
//     (₹ for domestic; the project's currency for new international projects)
//   loginTime, lateWindowMinutes, assignedStaff
//   gstApplicable, tdsPercent, amountsInForeignCurrency, defaultFxRate
// Monthly breakdowns (amounts already entered / received) are kept as they are.
const PROJECT_TYPES = ['hourly', 'daily', 'monthly', 'milestone'];
const PROJECT_SCOPES = ['domestic', 'international'];
const AMOUNT_FIELDS = ['expectedAmount', 'defaultHourlyRate', 'defaultDailyRate'];

const updateProject = async (req, res) => {
  try {
    const { userId } = getAuth(req);
    const { id } = req.params;
    if (!isValidId(id)) return res.status(400).json({ message: "Invalid project ID." });

    const current = await Project.findOne({ _id: id, userId });
    if (!current) return res.status(404).json({ message: "Project not found." });

    const body = req.body || {};
    const setFields = {};

    if (body.projectName !== undefined) {
      const name = String(body.projectName || '').trim();
      if (!name) return res.status(400).json({ message: "Project name cannot be empty." });
      setFields.projectName = name;
    }
    if (body.projectType !== undefined) {
      if (!PROJECT_TYPES.includes(body.projectType)) {
        return res.status(400).json({ message: "Billing type must be hourly, daily, monthly or milestone." });
      }
      setFields.projectType = body.projectType;
    }
    if (body.projectScope !== undefined) {
      if (!PROJECT_SCOPES.includes(body.projectScope)) {
        return res.status(400).json({ message: "Scope must be domestic or international." });
      }
      setFields.projectScope = body.projectScope;
    }
    if (body.currency !== undefined) {
      const cur = String(body.currency || 'INR').trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(cur)) return res.status(400).json({ message: "Invalid currency." });
      setFields.currency = cur;
    }
    for (const field of ['startDate', 'endDate']) {
      if (body[field] !== undefined) {
        const d = new Date(body[field]);
        if (!body[field] || isNaN(d)) {
          return res.status(400).json({ message: `${field === 'startDate' ? 'Start' : 'End'} date is required.` });
        }
        setFields[field] = d;
      }
    }
    const finalStart = setFields.startDate || current.startDate;
    const finalEnd = setFields.endDate || current.endDate;
    if (finalStart && finalEnd && finalEnd < finalStart) {
      return res.status(400).json({ message: "End date must be after start date." });
    }
    if (body.daysCycle !== undefined) {
      const n = Number(body.daysCycle);
      if (!Number.isFinite(n) || n <= 0) return res.status(400).json({ message: "Enter a valid days cycle." });
      setFields.daysCycle = Math.round(n);
    }
    for (const field of AMOUNT_FIELDS) {
      if (body[field] !== undefined) {
        const n = body[field] === '' || body[field] === null ? 0 : Number(body[field]);
        if (!Number.isFinite(n) || n < 0) return res.status(400).json({ message: `Invalid amount for ${field}.` });
        setFields[field] = n;
      }
    }

    // Milestones: sent as the whole list; a new project amount works out each milestone's amount again
    const finalTypeM = setFields.projectType || current.projectType;
    const finalExpected = setFields.expectedAmount !== undefined ? setFields.expectedAmount : current.expectedAmount;
    if (finalTypeM === 'milestone') {
      if (!(Number(finalExpected) > 0)) return res.status(400).json({ message: "Enter the project amount." });
      if (body.milestones !== undefined) {
        const ms = readMilestones(body.milestones, finalExpected, current);
        if (ms.error) return res.status(400).json({ message: ms.error });
        if (!ms.values.length) return res.status(400).json({ message: "Add at least one milestone." });
        setFields.milestones = ms.values;
      } else if (setFields.expectedAmount !== undefined) {
        setFields.milestones = rescaleMilestones(current, finalExpected);
      }
    }

    // Customer to invoice
    const cust = await readCustomer(userId, body);
    if (cust.error) return res.status(400).json({ message: cust.error });
    if (cust.value !== undefined) setFields.customerId = cust.value;

    // GST / TDS / currency
    const tax = readTaxFields(body);
    if (tax.error) return res.status(400).json({ message: tax.error });
    Object.assign(setFields, tax.values);

    // Paid in ₹ (international projects)
    const inr = readInrPay(body);
    if (inr.error) return res.status(400).json({ message: inr.error });
    Object.assign(setFields, inr.values);

    // Exceptional monthly project: days that count as a full month
    const fpd = readFullPayDays(body);
    if (fpd.error) return res.status(400).json({ message: fpd.error });
    Object.assign(setFields, fpd.values);
    if ((setFields.projectType || current.projectType) !== 'monthly' && (Number(current.fullPayDays) > 0 || setFields.fullPayDays)) setFields.fullPayDays = 0;

    // Login time / late window / staff (same rules as the team popup)
    const team = readTeamFields(body);
    if (team.error) return res.status(400).json({ message: team.error });
    Object.assign(setFields, team.values);

    // Staff and their rates
    const teamSent = await readTeam(userId, body, current);
    if (teamSent.error) return res.status(400).json({ message: teamSent.error });
    if (teamSent.assignedStaff) setFields.assignedStaff = teamSent.assignedStaff;
    const finalRates = teamSent.rates || savedRates(current);
    if (teamSent.rates) setFields.staffRates = teamSent.rates;
    // Projects billed by staff rates: the amounts are always the team totals
    if (finalRates.length > 0) {
      const finalType = setFields.projectType || current.projectType;
      Object.assign(setFields, teamTotals(finalRates, finalType));
    }

    // Shadows (sent as the whole list) — the shadows stay on assignedStaff so they can log in
    const sh = await readShadows(userId, body.shadows, current, new Set(activeStaffIds(finalRates)));
    if (sh.error) return res.status(400).json({ message: sh.error });
    if (sh.values) setFields.shadows = sh.values;
    if (sh.values || setFields.assignedStaff) {
      const oldShadowIds = new Set(savedShadows(current).map(s => s.staffId));
      const team = setFields.assignedStaff
        || (finalRates.length ? activeStaffIds(finalRates) : (current.assignedStaff || []).map(String).filter(id => !oldShadowIds.has(id)));
      setFields.assignedStaff = withShadowStaff(team, sh.values || savedShadows(current));
    }

    const finalStaff = setFields.assignedStaff || current.assignedStaff || [];
    const finalTime = setFields.loginTime !== undefined ? setFields.loginTime : current.loginTime;
    if (finalStaff.length > 0 && !finalTime) {
      return res.status(400).json({ message: "Set a login time for the assigned staff." });
    }

    if (Object.keys(setFields).length === 0) {
      return res.status(400).json({ message: "Nothing to update." });
    }

    const updated = await Project.findOneAndUpdate(
      { _id: id, userId },
      { $set: setFields },
      { new: true, runValidators: true }
    );
    if (!updated) return res.status(404).json({ message: "Project not found." });

    // A changed "name on invoice" → this project's invoices show the new name (earlier ones too)
    let invoicesRenamed = 0;
    if (teamSent.rates) {
      try { invoicesRenamed = await renameOnInvoices(userId, id, savedRates(current), teamSent.rates); }
      catch (e) { console.error('Could not rename staff on invoices:', e.message); }
    }
    res.status(200).json(invoicesRenamed ? { ...updated.toObject(), invoicesRenamed } : updated);
  } catch (err) {
    if (err && (err.name === 'ValidationError' || err.name === 'CastError')) {
      return res.status(400).json({ message: err.message });
    }
    res.status(500).json({ message: "Failed updating project.", error: err.message });
  }
};

router.patch('/update/:id', updateProject);
router.put('/update/:id', updateProject);

// ─── UPDATE TEAM (staff + rates, login time, late window) ───
// Body (send any of): { staffRates: [{ staffId, rate, cost }], loginTime: "09:00", lateWindowMinutes: 30 }
//   cost = what you pay that person on this project (₹ per month / day / hour)
//   (assignedStaff: [staffId] still works; it keeps each person's saved rate)
//   shadows: [{ staffId, forStaffId, from: "YYYY-MM-DD" }] — the whole list of current shadows
router.patch('/team/:id', async (req, res) => {
  try {
    const { userId } = getAuth(req);
    const { id } = req.params;
    if (!isValidId(id)) return res.status(400).json({ message: "Invalid project ID." });

    const team = readTeamFields(req.body);
    if (team.error) return res.status(400).json({ message: team.error });

    const current = await Project.findOne({ _id: id, userId }).select('loginTime projectType staffRates assignedStaff shadows startDate');
    if (!current) return res.status(404).json({ message: "Project not found." });

    const setFields = { ...team.values };
    const teamSent = await readTeam(userId, req.body, current);
    if (teamSent.error) return res.status(400).json({ message: teamSent.error });
    if (teamSent.assignedStaff) setFields.assignedStaff = teamSent.assignedStaff;
    if (teamSent.rates) {
      setFields.staffRates = teamSent.rates;
      Object.assign(setFields, teamTotals(teamSent.rates, current.projectType));
    }
    // Shadows — kept on assignedStaff so they can log in to the project
    const finalRates = teamSent.rates || savedRates(current);
    const sh = await readShadows(userId, req.body.shadows, current, new Set(activeStaffIds(finalRates)));
    if (sh.error) return res.status(400).json({ message: sh.error });
    if (sh.values) setFields.shadows = sh.values;
    if (sh.values || setFields.assignedStaff) {
      const oldShadowIds = new Set(savedShadows(current).map(s => s.staffId));
      const team = setFields.assignedStaff
        || (finalRates.length ? activeStaffIds(finalRates) : (current.assignedStaff || []).map(String).filter(id => !oldShadowIds.has(id)));
      setFields.assignedStaff = withShadowStaff(team, sh.values || savedShadows(current));
    }
    if (Object.keys(setFields).length === 0) {
      return res.status(400).json({ message: "Nothing to update." });
    }
    if (setFields.assignedStaff && setFields.assignedStaff.length > 0) {
      // Staff need a login time to log in to a project
      const finalTime = setFields.loginTime !== undefined ? setFields.loginTime : current.loginTime;
      if (!finalTime) {
        return res.status(400).json({ message: "Set a login time before assigning staff." });
      }
    }

    const updated = await Project.findOneAndUpdate(
      { _id: id, userId },
      { $set: setFields },
      { new: true, runValidators: true }
    );
    if (!updated) return res.status(404).json({ message: "Project not found." });

    let invoicesRenamed = 0;
    if (teamSent.rates) {
      try { invoicesRenamed = await renameOnInvoices(userId, id, savedRates(current), teamSent.rates); }
      catch (e) { console.error('Could not rename staff on invoices:', e.message); }
    }
    res.status(200).json(invoicesRenamed ? { ...updated.toObject(), invoicesRenamed } : updated);
  } catch (err) {
    res.status(500).json({ message: "Failed updating project team.", error: err.message });
  }
});

// ─── PAY RECEIVED IN ₹ (international projects) ───
// Body: { receiveInInr: true | false, inrPay: [{ from: "YYYY-MM", amount }] } — inrPay is the whole list.
// Each amount applies from its month until the next change; earlier months keep their amount.
router.patch('/inr-pay/:id', async (req, res) => {
  try {
    const { userId } = getAuth(req);
    const { id } = req.params;
    if (!isValidId(id)) return res.status(400).json({ message: "Invalid project ID." });
    const inr = readInrPay(req.body || {});
    if (inr.error) return res.status(400).json({ message: inr.error });
    if (Object.keys(inr.values).length === 0) return res.status(400).json({ message: "Nothing to update." });

    const current = await Project.findOne({ _id: id, userId }).select('projectScope receiveInInr inrPay');
    if (!current) return res.status(404).json({ message: "Project not found." });
    if (current.projectScope !== 'international') {
      return res.status(400).json({ message: "Only international projects can be set as paid in ₹." });
    }
    const on = inr.values.receiveInInr !== undefined ? inr.values.receiveInInr : current.receiveInInr;
    const pay = inr.values.inrPay || current.inrPay || [];
    if (on && pay.length === 0) return res.status(400).json({ message: "Enter the pay you receive in ₹." });

    const updated = await Project.findOneAndUpdate(
      { _id: id, userId },
      { $set: inr.values },
      { new: true, runValidators: true }
    );
    res.status(200).json(updated);
  } catch (err) {
    res.status(500).json({ message: "Failed saving the pay received in ₹.", error: err.message });
  }
});

// ─── REMOVE ONE PERSON FROM A PROJECT ───
// Body: { staffId, fromYear, fromMonth }  (month 0 = Jan)
// Takes them off the team (their rate is kept for months already worked) and deletes
// their attendance on this project from that month onward. Earlier months stay as billed.
router.patch('/remove-staff/:id', async (req, res) => {
  try {
    const { userId } = getAuth(req);
    const { id } = req.params;
    const { staffId } = req.body || {};
    if (!isValidId(id)) return res.status(400).json({ message: "Invalid project ID." });
    if (!isValidId(staffId)) return res.status(400).json({ message: "Invalid staff ID." });
    const fromYear = Number(req.body.fromYear);
    const fromMonth = Number(req.body.fromMonth);
    if (!Number.isInteger(fromYear) || !Number.isInteger(fromMonth) || fromMonth < 0 || fromMonth > 11) {
      return res.status(400).json({ message: "fromYear and fromMonth are required." });
    }

    const project = await Project.findOne({ _id: id, userId });
    if (!project) return res.status(404).json({ message: "Project not found." });

    const sid = String(staffId);
    const setFields = {
      assignedStaff: (project.assignedStaff || []).map(String).filter(x => x !== sid),
    };
    const rates = savedRates(project);
    if (rates.length > 0) {
      // Billed up to the day before that month
      const lastDay = new Date(Date.UTC(fromYear, fromMonth, 1) - DAY);
      setFields.staffRates = rates.map(r => (r.staffId === sid
        ? { ...r, active: false, to: r.to && new Date(r.to) < lastDay ? r.to : lastDay }
        : r));
      Object.assign(setFields, teamTotals(setFields.staffRates, project.projectType));
    }
    // Shadows they were in (as the shadow or the person covered) end the day before that month
    const shadows = savedShadows(project);
    if (shadows.some(s => s.staffId === sid || s.forStaffId === sid)) {
      const endDay = new Date(Date.UTC(fromYear, fromMonth, 1) - DAY);
      setFields.shadows = shadows
        .map(s => {
          if ((s.staffId !== sid && s.forStaffId !== sid) || !isRunning(s)) return s;
          if (new Date(s.from) > endDay) return null; // hadn't started by then
          return { ...s, to: s.to && new Date(s.to) < endDay ? s.to : endDay };
        })
        .filter(Boolean);
      // Their shadows (or the shadow being removed) come off the login list too
      const endedShadowIds = new Set(shadows.filter(s => s.staffId === sid || s.forStaffId === sid).map(s => s.staffId));
      setFields.assignedStaff = setFields.assignedStaff.filter(x => !endedShadowIds.has(x) || rates.some(r => r.staffId === x && r.active !== false));
    }

    const updated = await Project.findOneAndUpdate(
      { _id: id, userId },
      { $set: setFields },
      { new: true, runValidators: true }
    );

    const removed = await ProjectAttendance.deleteMany({
      userId,
      projectId: id,
      staffId: sid,
      $or: [
        { year: { $gt: fromYear } },
        { year: fromYear, month: { $gte: fromMonth } },
      ],
    });

    res.status(200).json({ project: updated, attendanceRemoved: removed.deletedCount || 0 });
  } catch (err) {
    res.status(500).json({ message: "Failed removing staff from project.", error: err.message });
  }
});

// ─── SYNC MONTH ───
const SYNC_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const METRIC_KEY = /^[A-Za-z][A-Za-z0-9]{0,40}$/;
router.patch('/sync-month/:id', async (req, res) => {
  try {
    const { userId } = getAuth(req);
    const { id } = req.params;
    const { month, amt, paid, metrics } = req.body || {};
    const year = Number(req.body && req.body.year);
    if (!isValidId(id)) return res.status(400).json({ message: "Invalid project ID." });
    if (!SYNC_MONTHS.includes(month) || !Number.isInteger(year) || year < 2000 || year > 2100) {
      return res.status(400).json({ message: "A valid month (Jan–Dec) and year are required." });
    }
    for (const [k, v] of [['amt', amt], ['paid', paid]]) {
      if (v !== undefined && v !== null && !Number.isFinite(Number(v))) return res.status(400).json({ message: `${k} must be a number.` });
    }
    // metrics: only plain field names (no "$…", dots or _id), so a request can't write outside this month's entry
    if (metrics !== undefined && (metrics === null || typeof metrics !== 'object' || Array.isArray(metrics))) {
      return res.status(400).json({ message: "metrics must be an object." });
    }
    const badKey = Object.keys(metrics || {}).find(k => !METRIC_KEY.test(k) || ['_id', 'month', 'year'].includes(k));
    if (badKey) return res.status(400).json({ message: `Invalid field: ${badKey}` });

    const project = await Project.findOne({ _id: id, userId }).select('monthlyBreakdowns.month monthlyBreakdowns.year').lean();
    if (!project) return res.status(404).json({ message: "Project not found" });

    const existingIndex = (project.monthlyBreakdowns || []).findIndex(
      b => b.month === month && b.year === Number(year)
    );

    let updateQuery = {};
    if (existingIndex > -1) {
      const setFields = {};
      if (amt !== undefined) setFields[`monthlyBreakdowns.${existingIndex}.amt`] = amt;
      if (paid !== undefined) setFields[`monthlyBreakdowns.${existingIndex}.paid`] = paid;
      if (metrics) {
        Object.keys(metrics).forEach(key => {
          setFields[`monthlyBreakdowns.${existingIndex}.${key}`] = metrics[key];
        });
      }
      updateQuery = { $set: setFields };
    } else {
      const newBreakdown = {
        month,
        year: Number(year),
        amt: amt || 0,
        paid: paid || 0,
        ...metrics
      };
      updateQuery = { $push: { monthlyBreakdowns: newBreakdown } };
    }

    const updatedProject = await Project.findOneAndUpdate(
      { _id: id, userId },
      updateQuery,
      { new: true }
    );
    res.status(200).json(updatedProject);
  } catch (err) {
    res.status(500).json({ message: "Failed updating breakdown.", error: err.message });
  }
});

// ─── DELETE PROJECT ───
router.delete('/delete/:id', async (req, res) => {
  try {
    const { userId } = getAuth(req);
    const { id } = req.params;

    if (!isValidId(id)) {
      return res.status(400).json({ message: "Invalid project ID." });
    }

    const deleted = await Project.findOneAndDelete({ _id: id, userId });

    if (!deleted) {
      return res.status(404).json({ message: "Project not found." });
    }

    // Its project attendance goes with it
    await ProjectAttendance.deleteMany({ userId, projectId: id });

    res.status(200).json({ message: "Project deleted successfully.", id });
  } catch (err) {
    res.status(500).json({ message: "Failed to delete project.", error: err.message });
  }
});

module.exports = router;