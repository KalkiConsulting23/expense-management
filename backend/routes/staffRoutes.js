const express = require('express');
const router = express.Router();
const Staff = require('../models/staff');
const Project = require('../models/project');
const ProjectAttendance = require('../models/projectAttendance');
let Holiday = null;
try { Holiday = require('../models/holiday'); } catch { Holiday = null; } // company holidays (optional)
const { getAuth } = require('@clerk/express');

const isValidId = (id) => /^[0-9a-fA-F]{24}$/.test(id);

// Every route here needs a signed-in user: without one, stop before touching the database
router.use((req, res, next) => {
  const { userId } = getAuth(req);
  if (!userId) return res.status(401).json({ message: 'Please sign in again', error: 'Unauthorized' });
  next();
});

// NOTE: employeeId is intentionally NOT in this list — it is set on the backend
// (1001, 1002, … by date of joining) and must not be overwritten by client input.
const STAFF_FIELDS = [
  'firstName', 'lastName', 'department', 'email', 'designation',
  'workPhoneNumber', 'dateOfJoining', 'reportingManager', 'managerId', 'dateOfBirth',
  'personalMobileNumber', 'personalEmailAddress', 'dateOfExit', 'gender',
  'maritalStatus', 'sourceOfHire', 'employeeStatus', 'employmentType', 'age',
  'salary',
  'currentExperience', 'totalExperience', 'permanentAddress', 'aadhaar', 'pan',
  'fatherName', 'paymentMode', 'bankHolderName', 'bankName', 'accountNumber',
  'ifscCode', 'bankAccountType',
  'deductLeave', // contractors: take leave / half days off their project pay
];

// Dates and numbers can't be saved as "" — an empty value means "clear it".
const BLANK_TO_NULL_FIELDS = new Set([
  'managerId',
  'dateOfJoining', 'dateOfBirth', 'dateOfExit',
  'age', 'salary', 'currentExperience', 'totalExperience',
]);

// Pick only the allowed fields from the request body and tidy their values.
// mode 'add'    → blank dates/numbers are left out
// mode 'update' → blank dates/numbers become null (clears the saved value)
const pickStaffFields = (body = {}, mode = 'add') => {
  const data = {};
  STAFF_FIELDS.forEach((field) => {
    if (body[field] === undefined) return;
    let value = body[field];
    if (typeof value === 'string') value = value.trim();
    if (field === 'deductLeave') value = value === true || value === 'true';
    if (BLANK_TO_NULL_FIELDS.has(field) && (value === '' || value === null)) {
      if (mode === 'update') data[field] = null;
      return;
    }
    data[field] = value;
  });
  return data;
};

// ─── Salary history ───
// [{ amount, from: "YYYY-MM-DD" | null, note }] sorted by date (an undated one = from joining, comes first)
const dayKey = (d) => {
  if (!d) return '';
  const x = new Date(d);
  return isNaN(x) ? '' : x.toISOString().slice(0, 10);
};
const sortRevisions = (list) => [...list].sort((a, b) => dayKey(a.from).localeCompare(dayKey(b.from)));

// The saved history, or one entry made from an older record's single salary
const historyOf = (s) => {
  const list = (s.salaryHistory || []).map(r => ({ amount: Number(r.amount) || 0, from: r.from || null, note: r.note || '' }));
  if (list.length) return sortRevisions(list);
  if (s.salary !== undefined && s.salary !== null && s.salary !== '') {
    return [{ amount: Number(s.salary) || 0, from: s.dateOfJoining || null, note: 'Starting salary' }];
  }
  return [];
};

// Salary in force on a day ("YYYY-MM-DD")
const salaryOn = (history, day) => {
  let amount = history.length ? history[0].amount : 0; // before the first dated revision → the first salary
  history.forEach(r => { if (!r.from || dayKey(r.from) <= day) amount = r.amount; });
  return amount;
};

// Check the history sent from the form. Returns { error } or { values }.
const readSalaryHistory = (list) => {
  if (!Array.isArray(list)) return { error: 'Salary history must be a list.' };
  const values = [];
  const seen = new Set();
  for (const item of list) {
    const amount = Number(item && item.amount);
    if (!Number.isFinite(amount) || amount < 0) return { error: 'Each salary must be a number of 0 or more.' };
    const raw = item.from ? String(item.from).slice(0, 10) : '';
    if (raw && !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return { error: 'Each salary needs a valid "from" date.' };
    if (seen.has(raw)) return { error: raw ? `Two salaries start on ${raw}.` : 'Only the first salary can be left without a date.' };
    seen.add(raw);
    values.push({ amount: Math.round(amount * 100) / 100, from: raw ? new Date(`${raw}T00:00:00.000Z`) : null, note: String(item.note || '').trim().slice(0, 200) });
  }
  return { values: sortRevisions(values) };
};

// Turn Mongoose errors into a clear message for the form.
const sendSaveError = (res, err, fallback) => {
  if (err && err.name === 'ValidationError') {
    const message = Object.values(err.errors).map((e) => e.message).join(', ');
    return res.status(400).json({ message: message || fallback, error: err.message });
  }
  if (err && err.name === 'CastError') {
    return res.status(400).json({ message: `Invalid value for ${err.path}.`, error: err.message });
  }
  if (err && err.code === 11000) {
    return res.status(409).json({ message: 'A staff member with these details already exists.', error: err.message });
  }
  return res.status(500).json({ message: fallback, error: err && err.message });
};

// ─── Employee IDs ───
// Everyone is numbered from 1001 in order of their date of joining (per admin),
// e.g. joined 1 Mar 2026 → 1001, joined 2 May 2026 → 1002.
// Same joining date → by name A→Z; same name too → by date of birth (earlier birth date first);
// still tied → whoever was added first. No joining date → after everyone with one.
// Re-run after every add, joining-date change and delete, so the numbers always follow joining order.
const FIRST_EMPLOYEE_ID = 1001;
const timeOr = (d, fallback) => {
  const t = d ? new Date(d).getTime() : NaN;
  return Number.isFinite(t) ? t : fallback;
};
// Joining is compared by day only, so two people joining the same day count as a tie
const joinDay = (s) => { const t = timeOr(s.dateOfJoining, NaN); return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : '9999-99-99'; };
const fullName = (s) => `${s.firstName || ''} ${s.lastName || ''}`.replace(/\s+/g, ' ').trim();
const byName = (a, b) => fullName(a).localeCompare(fullName(b), 'en', { sensitivity: 'base' });
// Renumbering runs one at a time per admin: two at once (e.g. adding someone while the list loads) could each
// write from a different snapshot and leave two people with the same ID. Each run waits for the one before it.
const renumberQueue = new Map(); // userId → promise of the last run
const idsChecked = new Set();     // admins whose IDs were checked since the server started
const renumberEmployeeIds = (userId) => {
  const prev = renumberQueue.get(userId) || Promise.resolve();
  const run = prev.catch(() => {}).then(() => renumberOnce(userId));
  renumberQueue.set(userId, run);
  run.finally(() => { if (renumberQueue.get(userId) === run) renumberQueue.delete(userId); }).catch(() => {});
  return run;
};
const renumberOnce = async (userId) => {
  const staff = await Staff.find({ userId }).select('_id firstName lastName dateOfJoining dateOfBirth createdAt employeeId').lean();
  staff.sort((a, b) =>
    joinDay(a).localeCompare(joinDay(b)) ||
    byName(a, b) ||
    (timeOr(a.dateOfBirth, Infinity) - timeOr(b.dateOfBirth, Infinity) || 0) ||
    (timeOr(a.createdAt, 0) - timeOr(b.createdAt, 0)) ||
    String(a._id).localeCompare(String(b._id)));
  const ops = [];
  staff.forEach((s, i) => {
    const id = String(FIRST_EMPLOYEE_ID + i);
    if (s.employeeId !== id) ops.push({ updateOne: { filter: { _id: s._id, userId }, update: { $set: { employeeId: id } } } });
  });
  if (ops.length) await Staff.bulkWrite(ops);
  // Safety check: if anything still shares an ID (e.g. a second server process wrote at the same time), go again
  const after = await Staff.find({ userId }).select('employeeId').lean();
  const seen = new Set();
  const dup = after.some(x => { const k = String(x.employeeId || ''); if (!k || seen.has(k)) return true; seen.add(k); return false; });
  if (dup && !renumberOnce.retrying) {
    renumberOnce.retrying = true;
    try { return ops.length + await renumberOnce(userId); } finally { renumberOnce.retrying = false; }
  }
  return ops.length;
};

// managerId must be another staff member of the same admin. Fills reportingManager with their name.
// Returns an error message, or null when it's fine.
const checkManager = async (userId, data, selfId = null) => {
  if (!('managerId' in data) || data.managerId === null) return null;
  const id = String(data.managerId);
  if (!isValidId(id)) return 'Invalid manager.';
  if (selfId && id === String(selfId)) return "A staff member can't be their own manager.";
  const manager = await Staff.findOne({ _id: id, userId }).select('firstName lastName');
  if (!manager) return 'Manager not found.';
  data.reportingManager = `${manager.firstName || ''} ${manager.lastName || ''}`.trim();
  return null;
};

// ─── ADD STAFF ───
router.post('/add', async (req, res) => {
  try {
    const { userId } = getAuth(req);

    const data = pickStaffFields(req.body, 'add');
    const managerError = await checkManager(userId, data);
    if (managerError) return res.status(400).json({ message: managerError });
    if (req.body.salaryHistory !== undefined) {
      const sh = readSalaryHistory(req.body.salaryHistory);
      if (sh.error) return res.status(400).json({ message: sh.error });
      data.salaryHistory = sh.values;
      data.salary = salaryOn(sh.values, todayIST());
    } else if (data.salary !== undefined && data.salary !== null) {
      // The salary typed when adding is the starting salary, from the date of joining
      data.salaryHistory = [{ amount: Number(data.salary) || 0, from: data.dateOfJoining ? new Date(data.dateOfJoining) : null, note: 'Starting salary' }];
    }
    const newStaff = new Staff({ userId, ...data });
    await newStaff.save();
    // Give everyone their number by joining date (the new person may slot in before others)
    await renumberEmployeeIds(userId);
    const saved = await Staff.findOne({ _id: newStaff._id, userId });
    res.status(201).json(saved || newStaff);
  } catch (err) {
    if (err && (err.name === 'ValidationError' || err.name === 'CastError' || err.code === 11000)) {
      return sendSaveError(res, err, 'Failed adding staff.');
    }
    res.status(400).json({ message: 'Failed adding staff.', error: err.message });
  }
});

// ─── GET ALL STAFF (scoped) ───
router.get('/all', async (req, res) => {
  try {
    const { userId } = getAuth(req);
    // Older records (e.g. "DEEP1033") switch to the joining-date numbers the first time the list loads.
    // Only checked once per server start: adding, editing and deleting staff renumber on their own.
    if (!idsChecked.has(userId)) { await renumberEmployeeIds(userId); idsChecked.add(userId); }
    const staff = await Staff.find({ userId }).lean(); // plain objects: same JSON, much faster
    // A revision that has started since → its amount becomes the current salary
    const today = todayIST();
    const fixes = [];
    staff.forEach(s => {
      if (!(s.salaryHistory || []).length) return;
      const now = salaryOn(historyOf(s), today);
      if (Number(s.salary) !== now) { s.salary = now; fixes.push(Staff.updateOne({ _id: s._id, userId }, { $set: { salary: now } })); }
    });
    if (fixes.length) await Promise.all(fixes);
    res.status(200).json(staff);
  } catch (err) {
    res.status(500).json({ message: 'Server error', error: err.message });
  }
});

// ═════════════════════════════════════════════════════════════
//  MONTHLY PAYROLL  (kept on each staff record → staff.payroll[])
//  Must stay above GET /:id so "/payroll/..." isn't read as a staff id.
// ═════════════════════════════════════════════════════════════
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const num = (v) => Math.max(0, Number(v) || 0);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const todayIST = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

// Day of the month a date falls on, if it is in this month: -1 before, 99 after, else 1–31
const dayIn = (date, y, m) => {
  if (!date) return null;
  const d = new Date(date);
  if (isNaN(d)) return null;
  const key = d.getUTCFullYear() * 12 + d.getUTCMonth();
  if (key < y * 12 + m) return -1;
  if (key > y * 12 + m) return 99;
  return d.getUTCDate();
};

// Days a person is on the payroll in a month (0 = not on the payroll that month)
const eligibleDaysFor = (staff, y, m) => {
  const daysInMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const join = dayIn(staff.dateOfJoining, y, m);
  const exit = dayIn(staff.dateOfExit, y, m);
  if (join === 99 || exit === -1) return { daysInMonth, eligibleDays: 0 };
  const first = join && join > 0 && join !== 99 ? join : 1;
  const last = exit && exit > 0 && exit !== 99 ? exit : daysInMonth;
  return { daysInMonth, eligibleDays: Math.max(0, last - first + 1) };
};

// Work out one month's pay from the inputs
const computePay = ({ salary, daysInMonth, eligibleDays, lopDays, bonus, deductions }) => {
  const lop = Math.min(num(lopDays), eligibleDays);
  const paidDays = round2(eligibleDays - lop);
  const earned = round2(daysInMonth > 0 ? num(salary) * paidDays / daysInMonth : 0);
  return { lopDays: round2(lop), paidDays, earned, netPay: round2(earned + num(bonus) - num(deductions)) };
};

const staffName = (s) => `${s.firstName || ''} ${s.lastName || ''}`.trim();

// Monthly salary for a payroll month, from the salary history.
// A raise part-way through the month counts day by day over the days on the payroll,
// e.g. ₹10,000 for 1–14 and ₹20,000 for 15–30 → ₹15,333.33 for the month.
const salaryForMonth = (s, y, m) => {
  const history = historyOf(s);
  if (!history.length) return num(s.salary);
  const daysInMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const join = dayIn(s.dateOfJoining, y, m);
  const exit = dayIn(s.dateOfExit, y, m);
  const first = join && join > 0 && join !== 99 ? join : 1;
  const last = exit && exit > 0 && exit !== 99 ? exit : daysInMonth;
  if (last < first) return salaryOn(history, `${y}-${String(m + 1).padStart(2, '0')}-01`);
  let total = 0;
  for (let d = first; d <= last; d++) {
    total += salaryOn(history, `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  }
  return round2(total / (last - first + 1));
};

// ─── Contractors: pay from their projects ───
// A contractor's month = the pay set for them on each monthly project they are on (Projects → team → Pay).
// With "Deduct leave & half days" on (deductLeave), each project takes off
//   pay ÷ the project's working days × (leave + absent days + ½ for each half day)
// e.g. ₹20,000 on a 20-working-day project, 3 leave + 1 half day → ₹1,000 × 3.5 = ₹3,500 off.
// Working days = the number set for that month in the Project Tracker, else the Exceptional full-pay days,
// else Mon–Fri minus company holidays.
const isContractor = (s) => /contract/i.test(String(s.employmentType || ''));
const CAL = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const OFF_DAYS = { leave: 1, absent: 1, halfday: 0.5 };
const isoDay = (v) => { if (!v) return ''; const d = new Date(v); return isNaN(d) ? '' : d.toISOString().slice(0, 10); };
const ymdKey = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

// Loads the month's projects, project attendance and holidays once per request
const payContext = (userId) => {
  let projects = null;
  const months = new Map();
  return {
    // .exec() turns the query into a promise, so every contractor can await the same result
    // (awaiting a stored query a second time runs it again → "Query was already executed")
    projects: () => projects || (projects = Project.find({ userId }).lean().exec()),
    month: (y, m) => {
      const k = `${y}-${m}`;
      if (!months.has(k)) {
        months.set(k, Promise.all([
          ProjectAttendance.find({ userId, year: y, month: m }).lean(),
          Holiday ? Holiday.find({ userId, year: y, month: m }).select('day').lean().catch(() => []) : Promise.resolve([]),
        ]).then(([sheets, holidays]) => ({ sheets, holidays: new Set((holidays || []).map(h => Number(h.day))) })));
      }
      return months.get(k);
    },
    // Load many months at once (one query each for attendance and holidays) instead of one month at a time
    prefetch: (list) => {
      const need = list.filter(({ y, m }) => !months.has(`${y}-${m}`));
      if (!need.length) return Promise.resolve();
      const or = need.map(({ y, m }) => ({ year: y, month: m }));
      const all = Promise.all([
        ProjectAttendance.find({ userId, $or: or }).lean(),
        Holiday ? Holiday.find({ userId, $or: or }).select('day year month').lean().catch(() => []) : Promise.resolve([]),
      ]);
      need.forEach(({ y, m }) => months.set(`${y}-${m}`, all.then(([sheets, holidays]) => ({
        sheets: sheets.filter(a => Number(a.year) === y && Number(a.month) === m),
        holidays: new Set((holidays || []).filter(h => Number(h.year) === y && Number(h.month) === m).map(h => Number(h.day))),
      }))));
      return all.then(() => {});
    },
  };
};

const contractorPay = async (ctx, s, y, m) => {
  const projects = await ctx.projects();
  const { sheets, holidays } = await ctx.month(y, m);
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const first = ymdKey(y, m, 1), end = ymdKey(y, m, last);
  const lines = [];
  projects.forEach(p => {
    if (String(p.projectType || 'monthly').toLowerCase() !== 'monthly') return;
    const r = (p.staffRates || []).find(x => String(x.staffId) === String(s._id));
    const pay = Number(r && r.cost) || 0;
    if (!r || !(pay > 0)) return;
    // On the project this month (project dates and the person's from / to on it)
    const pFrom = isoDay(p.startDate), pTo = isoDay(p.endDate), from = isoDay(r.from), to = isoDay(r.to);
    if ((pFrom && pFrom > end) || (pTo && pTo < first) || (from && from > end) || (to && to < first)) return;
    if (r.active === false && !to) return;
    const bd = (p.monthlyBreakdowns || []).find(b => b.month === CAL[m] && Number(b.year) === y) || {};
    let working = Number(bd.workingDaysOverride) > 0 ? Number(bd.workingDaysOverride)
      : Number(p.fullPayDays) > 0 ? Number(p.fullPayDays) : 0;
    if (!working) for (let d = 1; d <= last; d++) { const w = new Date(Date.UTC(y, m, d)).getUTCDay(); if (w !== 0 && w !== 6 && !holidays.has(d)) working++; }
    const sheet = sheets.find(a => String(a.projectId) === String(p._id) && String(a.staffId) === String(s._id));
    let leave = 0, half = 0;
    const days = sheet && sheet.days ? (sheet.days instanceof Map ? Object.fromEntries(sheet.days) : sheet.days) : {};
    Object.entries(days).forEach(([, v]) => {
      const st = typeof v === 'string' ? v : v && v.status;
      if (st === 'halfday') half++; else if (OFF_DAYS[st]) leave++;
    });
    const perDay = working > 0 ? pay / working : 0;
    const off = leave + half * 0.5;
    lines.push({ projectId: String(p._id), projectName: p.projectName || 'Project', pay, working, perDay: round2(perDay), leave, half, deduction: round2(Math.min(pay, perDay * off)) });
  });
  const total = round2(lines.reduce((t, l) => t + l.pay, 0));
  const deduction = s.deductLeave ? round2(lines.reduce((t, l) => t + l.deduction, 0)) : 0;
  const note = s.deductLeave
    ? lines.filter(l => l.deduction > 0).map(l => `${l.projectName}: ${l.leave ? `${l.leave} leave` : ''}${l.leave && l.half ? ' + ' : ''}${l.half ? `${l.half} half day` : ''} × ₹${l.perDay} (₹${l.pay} ÷ ${l.working} days) = ₹${l.deduction}`).join('; ')
    : '';
  return { total, deduction, note, lines, deductLeave: Boolean(s.deductLeave) };
};

// payrollRow with a contractor's project pay worked out (everyone else: their salary)
// If the project pay can't be worked out, the row still loads from the salary (with the reason),
// so one contractor never stops the whole payroll from loading
const rowFor = async (ctx, s, y, m) => {
  if (!isContractor(s)) return payrollRow(s, y, m);
  try {
    const extra = await contractorPay(ctx, s, y, m);
    return payrollRow(s, y, m, extra);
  } catch (err) {
    console.error(`Contractor pay for ${staffName(s)} (${y}-${m + 1}) could not be worked out:`, err);
    return { ...payrollRow(s, y, m), contractor: true, projectPayError: err.message };
  }
};

// The month's row for one person: what is saved, or a fresh (unsaved) row from their salary
const payrollRow = (s, y, m, contract = null) => {
  const saved = (s.payroll || []).find(p => p.year === y && p.month === m);
  const base = {
    staffId: String(s._id), employeeId: s.employeeId || '', name: staffName(s),
    designation: s.designation || '', department: s.department || '',
    dateOfJoining: s.dateOfJoining || null, // lets payroll sort by joining date
    employeeStatus: s.employeeStatus || '', bankName: s.bankName || '', accountNumber: s.accountNumber || '', ifscCode: s.ifscCode || '',
    defaultPaymentMode: s.paymentMode || '',
  };
  const contractInfo = contract ? { contractor: true, projectPay: contract.lines, deductLeave: contract.deductLeave, autoDeduction: contract.deduction } : {};
  if (saved) {
    const p = typeof saved.toObject === 'function' ? saved.toObject() : saved;
    return { ...base, ...p, ...contractInfo, saved: true };
  }
  const { daysInMonth, eligibleDays } = eligibleDaysFor(s, y, m);
  // Contractors on projects: their project pay for the month (and the leave taken off, if switched on)
  const fromProjects = contract && contract.total > 0;
  const salary = fromProjects ? contract.total : salaryForMonth(s, y, m);
  const deductions = fromProjects ? contract.deduction : 0;
  const pay = computePay({ salary, daysInMonth, eligibleDays, lopDays: 0, bonus: 0, deductions });
  // Never more off than the pay
  if (pay.netPay < 0) pay.netPay = 0;
  return {
    ...base, ...contractInfo, saved: false, year: y, month: m, salary, daysInMonth, eligibleDays,
    bonus: 0, deductions, deductionNote: fromProjects && deductions > 0 ? `Leave: ${contract.note}` : '',
    status: 'pending', paidDate: '', paymentMode: s.paymentMode || '', note: '',
    ...pay,
  };
};

const readMonth = (q) => {
  const y = Number(q.year), m = Number(q.month);
  if (!Number.isInteger(y) || y < 2000 || y > 2100 || !Number.isInteger(m) || m < 0 || m > 11) return null;
  return { y, m };
};

// Everyone on the payroll in one month (joined by then, not left before it, not Inactive) + anyone with a saved row
const onPayroll = (s, y, m) => {
  if ((s.payroll || []).some(p => p.year === y && p.month === m)) return true;
  if (String(s.employeeStatus || '').trim().toLowerCase() === 'inactive' && !s.dateOfExit) return false;
  return eligibleDaysFor(s, y, m).eligibleDays > 0;
};
const monthRows = async (ctx, staff, y, m) =>
  (await Promise.all(staff.filter(s => onPayroll(s, y, m)).map(s => rowFor(ctx, s, y, m))))
    .sort((a, b) => a.name.localeCompare(b.name));

// ─── GET /api/staff/payroll/months?list=2026-3,2026-4,… (month 0–11, up to 24 months) ───
// The Yearly payroll in ONE request: staff, projects, attendance and holidays are each read once
// for all the months, instead of 12 separate requests that each read everything again.
router.get('/payroll/months', async (req, res) => {
  try {
    const { userId } = getAuth(req);
    const list = String(req.query.list || '').split(',').filter(Boolean).slice(0, 24)
      .map(x => { const [y, m] = x.split('-').map(Number); return readMonth({ year: y, month: m }); });
    if (!list.length || list.some(x => !x)) return res.status(400).json({ message: 'list of year-month (month 0–11) is required.' });
    const staff = await Staff.find({ userId }).lean();
    const ctx = payContext(userId);
    if (staff.some(isContractor)) await Promise.all([ctx.projects(), ctx.prefetch(list)]);
    const months = await Promise.all(list.map(async ({ y, m }) => {
      try { return { year: y, month: m, rows: await monthRows(ctx, staff, y, m) }; }
      catch (err) { return { year: y, month: m, rows: [], error: err.message }; }
    }));
    res.status(200).json({ months });
  } catch (err) {
    console.error('Could not load payroll months:', err);
    res.status(500).json({ message: `Could not load payroll: ${err.message}`, error: err.message });
  }
});

// ─── GET /api/staff/payroll/month?year=2026&month=11 ───
// Everyone on the payroll that month (joined by then, not left before it, not Inactive),
// plus anyone who already has a saved row for the month.
router.get('/payroll/month', async (req, res) => {
  try {
    const { userId } = getAuth(req);
    const when = readMonth(req.query);
    if (!when) return res.status(400).json({ message: 'year and month (0–11) are required.' });
    const { y, m } = when;
    const staff = await Staff.find({ userId }).lean(); // plain objects: much faster than full documents
    const ctx = payContext(userId);
    const rows = await monthRows(ctx, staff, y, m);
    res.status(200).json({ year: y, month: m, rows });
  } catch (err) {
    console.error('Could not load payroll:', err);
    res.status(500).json({ message: `Could not load payroll: ${err.message}`, error: err.message });
  }
});

// ─── GET /api/staff/payroll/carried?year=2026&month=11 ───
// Salary still not paid from earlier months, to show in this month: every person's month before this one
// (up to 12 months back) that is pending with something to pay. It starts from the first month you used payroll
// (the earliest saved month), so months from before you started using it don't all show as unpaid.
router.get('/payroll/carried', async (req, res) => {
  try {
    const { userId } = getAuth(req);
    const when = readMonth(req.query);
    if (!when) return res.status(400).json({ message: 'year and month (0–11) are required.' });
    const { y, m } = when;
    const staff = await Staff.find({ userId }).lean();
    let first = null;
    staff.forEach(s => (s.payroll || []).forEach(p => { const k = p.year * 12 + p.month; if (first === null || k < first) first = k; }));
    const here = y * 12 + m;
    if (first === null || first >= here) return res.status(200).json({ year: y, month: m, rows: [] });
    const from = Math.max(first, here - 12);
    const ctx = payContext(userId);
    const span = [];
    for (let k = from; k < here; k++) span.push({ y: Math.floor(k / 12), m: k % 12 });
    // Everything the months need is read in one go, then all rows are worked out together (not one by one)
    if (staff.some(isContractor)) await Promise.all([ctx.projects(), ctx.prefetch(span)]);
    const jobs = [];
    span.forEach(({ y: yy, m: mm }) => staff.forEach(s => { if (onPayroll(s, yy, mm)) jobs.push(rowFor(ctx, s, yy, mm)); }));
    const rows = (await Promise.all(jobs)).filter(row => row.status !== 'paid' && Number(row.netPay) > 0);
    rows.sort((a, b) => (a.year * 12 + a.month) - (b.year * 12 + b.month) || a.name.localeCompare(b.name));
    res.status(200).json({ year: y, month: m, rows });
  } catch (err) {
    res.status(500).json({ message: 'Could not load earlier months.', error: err.message });
  }
});

// ─── PATCH /api/staff/payroll/:id   { year, month, salary?, lopDays, bonus, deductions, deductionNote, status, paidDate, paymentMode, note } ───
// Saves (or replaces) that month's row for the staff member.
router.patch('/payroll/:id', async (req, res) => {
  try {
    const { userId } = getAuth(req);
    const { id } = req.params;
    if (!isValidId(id)) return res.status(400).json({ message: 'Invalid staff ID.' });
    const when = readMonth(req.body || {});
    if (!when) return res.status(400).json({ message: 'year and month (0–11) are required.' });
    const { y, m } = when;
    const staff = await Staff.findOne({ _id: id, userId });
    if (!staff) return res.status(404).json({ message: 'Staff not found.' });

    const b = req.body;
    const ctx = payContext(userId);
    const current = await rowFor(ctx, staff, y, m);
    const salary = b.salary !== undefined && b.salary !== '' ? num(b.salary) : current.salary;
    const { daysInMonth, eligibleDays } = current.saved ? current : eligibleDaysFor(staff, y, m);
    const bonus = b.bonus !== undefined ? num(b.bonus) : num(current.bonus);
    const deductions = b.deductions !== undefined ? num(b.deductions) : num(current.deductions);
    const lopDays = b.lopDays !== undefined ? num(b.lopDays) : num(current.lopDays);
    const status = ['pending', 'paid'].includes(b.status) ? b.status : current.status;
    let paidDate = b.paidDate !== undefined ? String(b.paidDate || '') : current.paidDate;
    if (status === 'paid' && !ISO_DATE.test(paidDate)) paidDate = todayIST();
    if (status !== 'paid') paidDate = '';
    const pay = computePay({ salary, daysInMonth, eligibleDays, lopDays, bonus, deductions });
    if (pay.netPay < 0) return res.status(400).json({ message: 'Deductions are more than the pay for the month.' });

    const entry = {
      year: y, month: m, salary, daysInMonth, eligibleDays, bonus, deductions, ...pay,
      deductionNote: String(b.deductionNote ?? current.deductionNote ?? '').trim(),
      status, paidDate,
      paymentMode: String(b.paymentMode ?? current.paymentMode ?? '').trim(),
      note: String(b.note ?? current.note ?? '').trim(),
    };
    // Replace the month's row (updateOne keeps older records without every required field saving fine)
    await Staff.updateOne({ _id: id, userId }, { $pull: { payroll: { year: y, month: m } } });
    await Staff.updateOne({ _id: id, userId }, { $push: { payroll: entry } }, { runValidators: true });
    const fresh = await Staff.findOne({ _id: id, userId });
    res.status(200).json({ message: 'Payroll saved.', row: await rowFor(ctx, fresh, y, m) });
  } catch (err) {
    sendSaveError(res, err, 'Failed saving payroll.');
  }
});

// ─── PATCH /api/staff/payroll-month/pay   { year, month, paidDate, ids: [...] } — mark several as paid ───
router.patch('/payroll-month/pay', async (req, res) => {
  try {
    const { userId } = getAuth(req);
    const when = readMonth(req.body || {});
    if (!when) return res.status(400).json({ message: 'year and month (0–11) are required.' });
    const { y, m } = when;
    const ids = (Array.isArray(req.body.ids) ? req.body.ids : []).filter(isValidId);
    if (!ids.length) return res.status(400).json({ message: 'Choose who to mark as paid.' });
    const paidDate = ISO_DATE.test(String(req.body.paidDate || '')) ? req.body.paidDate : todayIST();
    const staff = await Staff.find({ _id: { $in: ids }, userId });
    const rows = [];
    const ctx = payContext(userId);
    for (const s of staff) {
      const row = await rowFor(ctx, s, y, m);
      if (row.status === 'paid') { rows.push(row); continue; }
      const { staffId, employeeId, name, designation, department, employeeStatus, bankName, accountNumber, ifscCode, defaultPaymentMode, saved, createdAt, updatedAt, contractor, projectPay, deductLeave, autoDeduction, ...entry } = row;
      await Staff.updateOne({ _id: s._id, userId }, { $pull: { payroll: { year: y, month: m } } });
      await Staff.updateOne({ _id: s._id, userId }, { $push: { payroll: { ...entry, status: 'paid', paidDate } } });
      rows.push({ ...row, status: 'paid', paidDate, saved: true });
    }
    res.status(200).json({ message: 'Marked as paid.', rows });
  } catch (err) {
    sendSaveError(res, err, 'Failed marking payroll as paid.');
  }
});

// ─── DELETE /api/staff/payroll/:id?year=&month= — clear the month's saved row (back to the default) ───
router.delete('/payroll/:id', async (req, res) => {
  try {
    const { userId } = getAuth(req);
    const { id } = req.params;
    if (!isValidId(id)) return res.status(400).json({ message: 'Invalid staff ID.' });
    const when = readMonth(req.query);
    if (!when) return res.status(400).json({ message: 'year and month (0–11) are required.' });
    await Staff.updateOne({ _id: id, userId }, { $pull: { payroll: { year: when.y, month: when.m } } });
    const fresh = await Staff.findOne({ _id: id, userId });
    if (!fresh) return res.status(404).json({ message: 'Staff not found.' });
    res.status(200).json({ message: 'Payroll reset.', row: await rowFor(payContext(userId), fresh, when.y, when.m) });
  } catch (err) {
    res.status(500).json({ message: 'Failed resetting payroll.', error: err.message });
  }
});

// ─── GET SINGLE STAFF ───
router.get('/:id', async (req, res) => {
  try {
    const { userId } = getAuth(req);
    const { id } = req.params;
    if (!isValidId(id)) return res.status(400).json({ message: 'Invalid staff ID.' });

    const staff = await Staff.findOne({ _id: id, userId }).lean();
    if (!staff) return res.status(404).json({ message: 'Staff not found.' });

    res.status(200).json(staff);
  } catch (err) {
    res.status(500).json({ message: 'Server error', error: err.message });
  }
});

// ─── UPDATE STAFF ───
// Send only the fields that changed. employeeId and userId can never be changed.
// PATCH and PUT both work, so either style from the frontend is fine.
const updateStaff = async (req, res) => {
  try {
    const { userId } = getAuth(req);
    const { id } = req.params;
    if (!isValidId(id)) return res.status(400).json({ message: 'Invalid staff ID.' });

    const setFields = pickStaffFields(req.body, 'update');
    // Salary history (from the Edit popup) — the current salary follows it
    if (req.body.salaryHistory !== undefined) {
      const sh = readSalaryHistory(req.body.salaryHistory);
      if (sh.error) return res.status(400).json({ message: sh.error });
      setFields.salaryHistory = sh.values;
      setFields.salary = sh.values.length ? salaryOn(sh.values, todayIST()) : null;
    }
    if (Object.keys(setFields).length === 0) {
      return res.status(400).json({ message: 'No fields to update.' });
    }
    if ('firstName' in setFields && !setFields.firstName) {
      return res.status(400).json({ message: 'First name cannot be empty.' });
    }
    const managerError = await checkManager(userId, setFields, id);
    if (managerError) return res.status(400).json({ message: managerError });

    const updated = await Staff.findOneAndUpdate(
      { _id: id, userId },
      { $set: setFields },
      { new: true, runValidators: true, context: 'query' }
    );
    if (!updated) return res.status(404).json({ message: 'Staff not found.' });

    // A changed joining date (or name / birth date, for same-day joiners) can move people in the numbering
    const ordering = ['dateOfJoining', 'firstName', 'lastName', 'dateOfBirth'].some(f => f in setFields);
    if (ordering && await renumberEmployeeIds(userId)) {
      const fresh = await Staff.findOne({ _id: id, userId });
      return res.status(200).json({ message: 'Staff updated. Employee IDs follow the joining dates.', staff: fresh || updated, idsChanged: true });
    }
    res.status(200).json({ message: 'Staff updated.', staff: updated });
  } catch (err) {
    sendSaveError(res, err, 'Failed updating staff.');
  }
};

router.patch('/update/:id', updateStaff);
router.put('/update/:id', updateStaff);

// ─── DELETE STAFF ───
router.delete('/delete/:id', async (req, res) => {
  try {
    const { userId } = getAuth(req);
    const { id } = req.params;
    if (!isValidId(id)) return res.status(400).json({ message: 'Invalid staff ID.' });

    const deleted = await Staff.findOneAndDelete({ _id: id, userId });
    if (!deleted) return res.status(404).json({ message: 'Staff not found.' });

    // Take them off every project and remove their project attendance
    await Promise.all([
      Project.updateMany({ userId, assignedStaff: deleted._id }, { $pull: { assignedStaff: deleted._id } }),
      ProjectAttendance.deleteMany({ userId, staffId: deleted._id }),
    ]);
    // Close the gap so the numbers stay 1001, 1002, … in joining order
    await renumberEmployeeIds(userId);

    res.status(200).json({ message: 'Staff deleted successfully.', id });
  } catch (err) {
    res.status(500).json({ message: 'Failed to delete staff.', error: err.message });
  }
});

module.exports = router;