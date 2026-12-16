const express = require('express');
const router = express.Router();
const Staff = require('../models/staff');
const Project = require('../models/project');
const ProjectAttendance = require('../models/projectAttendance');
const { getAuth } = require('@clerk/express');

const isValidId = (id) => /^[0-9a-fA-F]{24}$/.test(id);

// NOTE: employeeId is intentionally NOT in this list — it is generated on the
// backend at creation time and must not be overwritten by client input.
const STAFF_FIELDS = [
  'firstName', 'lastName', 'department', 'email', 'designation',
  'workPhoneNumber', 'dateOfJoining', 'reportingManager', 'dateOfBirth',
  'personalMobileNumber', 'personalEmailAddress', 'dateOfExit', 'gender',
  'maritalStatus', 'sourceOfHire', 'employeeStatus', 'employmentType', 'age',
  'salary',
  'currentExperience', 'totalExperience', 'permanentAddress', 'aadhaar', 'pan',
  'fatherName', 'paymentMode', 'bankHolderName', 'bankName', 'accountNumber',
  'ifscCode', 'bankAccountType',
];

// Dates and numbers can't be saved as "" — an empty value means "clear it".
const BLANK_TO_NULL_FIELDS = new Set([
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
    if (BLANK_TO_NULL_FIELDS.has(field) && (value === '' || value === null)) {
      if (mode === 'update') data[field] = null;
      return;
    }
    data[field] = value;
  });
  return data;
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

// Build an employee ID like "DEEP1033": a 4-letter name prefix + a unique
// 4-digit number, scoped per user so two admins can't clash.
const generateEmployeeId = async (userId, firstName) => {
  const clean = String(firstName || 'EMP').replace(/[^a-zA-Z]/g, '').toUpperCase();
  const prefix = (clean + 'XXXX').slice(0, 4); // pad short names, e.g. "JO" -> "JOXX"
  for (let attempt = 0; attempt < 20; attempt++) {
    const num = Math.floor(1000 + Math.random() * 9000); // 1000–9999
    const candidate = `${prefix}${num}`;
    const exists = await Staff.exists({ userId, employeeId: candidate });
    if (!exists) return candidate;
  }
  // Fallback guarantees uniqueness if we somehow collide 20 times in a row.
  return `${prefix}${Date.now().toString().slice(-4)}`;
};

// ─── ADD STAFF ───
router.post('/add', async (req, res) => {
  try {
    const { userId } = getAuth(req);

    const data = pickStaffFields(req.body, 'add');
    const employeeId = await generateEmployeeId(userId, data.firstName);

    const newStaff = new Staff({ userId, employeeId, ...data });
    await newStaff.save();
    res.status(201).json(newStaff);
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
    const staff = await Staff.find({ userId });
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

// The month's row for one person: what is saved, or a fresh (unsaved) row from their salary
const payrollRow = (s, y, m) => {
  const saved = (s.payroll || []).find(p => p.year === y && p.month === m);
  const base = {
    staffId: String(s._id), employeeId: s.employeeId || '', name: staffName(s),
    designation: s.designation || '', department: s.department || '',
    employeeStatus: s.employeeStatus || '', bankName: s.bankName || '', accountNumber: s.accountNumber || '', ifscCode: s.ifscCode || '',
    defaultPaymentMode: s.paymentMode || '',
  };
  if (saved) {
    const p = typeof saved.toObject === 'function' ? saved.toObject() : saved;
    return { ...base, ...p, saved: true };
  }
  const { daysInMonth, eligibleDays } = eligibleDaysFor(s, y, m);
  const salary = num(s.salary);
  return {
    ...base, saved: false, year: y, month: m, salary, daysInMonth, eligibleDays,
    bonus: 0, deductions: 0, deductionNote: '', status: 'pending', paidDate: '', paymentMode: s.paymentMode || '', note: '',
    ...computePay({ salary, daysInMonth, eligibleDays, lopDays: 0, bonus: 0, deductions: 0 }),
  };
};

const readMonth = (q) => {
  const y = Number(q.year), m = Number(q.month);
  if (!Number.isInteger(y) || y < 2000 || y > 2100 || !Number.isInteger(m) || m < 0 || m > 11) return null;
  return { y, m };
};

// ─── GET /api/staff/payroll/month?year=2026&month=11 ───
// Everyone on the payroll that month (joined by then, not left before it, not Inactive),
// plus anyone who already has a saved row for the month.
router.get('/payroll/month', async (req, res) => {
  try {
    const { userId } = getAuth(req);
    const when = readMonth(req.query);
    if (!when) return res.status(400).json({ message: 'year and month (0–11) are required.' });
    const { y, m } = when;
    const staff = await Staff.find({ userId });
    const rows = staff
      .filter(s => {
        const hasRow = (s.payroll || []).some(p => p.year === y && p.month === m);
        if (hasRow) return true;
        if (String(s.employeeStatus || '').trim().toLowerCase() === 'inactive' && !s.dateOfExit) return false;
        return eligibleDaysFor(s, y, m).eligibleDays > 0;
      })
      .map(s => payrollRow(s, y, m))
      .sort((a, b) => a.name.localeCompare(b.name));
    res.status(200).json({ year: y, month: m, rows });
  } catch (err) {
    res.status(500).json({ message: 'Could not load payroll.', error: err.message });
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
    const current = payrollRow(staff, y, m);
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
    res.status(200).json({ message: 'Payroll saved.', row: payrollRow(fresh, y, m) });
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
    for (const s of staff) {
      const row = payrollRow(s, y, m);
      if (row.status === 'paid') { rows.push(row); continue; }
      const { staffId, employeeId, name, designation, department, employeeStatus, bankName, accountNumber, ifscCode, defaultPaymentMode, saved, createdAt, updatedAt, ...entry } = row;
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
    res.status(200).json({ message: 'Payroll reset.', row: payrollRow(fresh, when.y, when.m) });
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

    const staff = await Staff.findOne({ _id: id, userId });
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
    if (Object.keys(setFields).length === 0) {
      return res.status(400).json({ message: 'No fields to update.' });
    }
    if ('firstName' in setFields && !setFields.firstName) {
      return res.status(400).json({ message: 'First name cannot be empty.' });
    }

    const updated = await Staff.findOneAndUpdate(
      { _id: id, userId },
      { $set: setFields },
      { new: true, runValidators: true, context: 'query' }
    );
    if (!updated) return res.status(404).json({ message: 'Staff not found.' });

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

    res.status(200).json({ message: 'Staff deleted successfully.', id });
  } catch (err) {
    res.status(500).json({ message: 'Failed to delete staff.', error: err.message });
  }
});

module.exports = router;