const mongoose = require('mongoose');

// "HH:MM" in 24-hour time, e.g. "09:00" or "13:30" (empty = no login time)
const LOGIN_TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

const projectSchema = new mongoose.Schema({
  userId: { type: String, required: true, index: true },

  projectName: { type: String, required: true, trim: true },
  // milestone = a fixed project amount (expectedAmount) paid in parts: see `milestones` below
  projectType: { type: String, required: true, enum: ['hourly', 'daily', 'monthly', 'milestone'] },
  startDate:   { type: Date, required: true },
  endDate:     { type: Date, required: true },
  expectedAmount:    { type: Number, default: 0 }, // monthly: per month · milestone: the whole project amount
  defaultHourlyRate: { type: Number, default: 0 }, // used by hourly (stored in INR)
  defaultDailyRate:  { type: Number, default: 0 }, // used by daily (stored in INR)
  currency:          { type: String, default: 'INR' },
  // International projects added from now on keep their rate / amount in the
  // project's currency (e.g. 50 USD per day). Each month's exchange rate is set
  // in the Project Tracker (monthlyBreakdowns.fxRate). Older international
  // projects were converted to ₹ when added, so they keep this false.
  amountsInForeignCurrency: { type: Boolean, default: false },
  defaultFxRate:     { type: Number, min: 0 },   // ₹ per 1 unit of currency, pre-fills new months
  projectScope:      { type: String, enum: ['domestic', 'international'], default: 'domestic' },

  // ─── International projects paid in ₹ ───
  // receiveInInr = the client's payment arrives in ₹. You enter the ₹ amount you receive
  // (per month / day / hour, before GST); it is billed in ₹ and shown in the project's currency
  // with the exchange rate. inrPay keeps every change: each amount applies from its month
  // ("YYYY-MM") until the next change, e.g. [{ from: '2026-04', amount: 100000 }, { from: '2026-06', amount: 150000 }]
  // → Apr–May ₹1,00,000, June onward ₹1,50,000.
  receiveInInr: { type: Boolean, default: false },
  inrPay: [{
    _id: false,
    from:   { type: String, required: true },          // "YYYY-MM"
    amount: { type: Number, default: 0, min: 0 },      // ₹
  }],

  // Billing period length in days (e.g. 30 = bill every 30 days).
  daysCycle: { type: Number, default: 30 },

  // ─── Exceptional monthly projects ───
  // fullPayDays = days that count as a full month (e.g. 20). Each person, each month:
  //   days worked ≥ fullPayDays → the full monthly rate (21 or 22 days still = full rate)
  //   fewer → rate × days ÷ fullPayDays   (₹20,000/month, 18 days → ₹18,000)
  // 0 / not set = a normal monthly project (rate × days ÷ working days).
  fullPayDays: { type: Number, default: 0, min: 0, max: 31 },

  // ─── Tax (domestic and international projects) ───
  // The rate / amount above is the base amount BEFORE GST.
  //   GST      = base × 18%            (when gstApplicable)
  //   Invoice  = base + GST
  //   TDS      = base × tdsPercent%    (deducted by the client on the base)
  //   To be received = Invoice − TDS
  // Older projects keep gstApplicable = false and tdsPercent = 0, so their numbers don't change.
  gstApplicable: { type: Boolean, default: false },
  tdsPercent:    { type: Number, default: 0, min: 0, max: 100 },

  // ─── Team & project attendance ───
  // Daily login time for this project (India time), e.g. "09:00".
  // Staff can log in from this time until lateWindowMinutes after it (Present).
  // 0 = any time that day. After the window only the admin can mark the day.
  loginTime: {
    type: String,
    trim: true,
    default: '',
    validate: {
      validator: (v) => v === '' || LOGIN_TIME_REGEX.test(v),
      message: 'Login time must be in HH:MM format, e.g. 09:00',
    },
  },
  lateWindowMinutes: { type: Number, default: 30, min: 0, max: 240 },

  // Staff members working on this project (kept in step with the active staffRates below)
  assignedStaff: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Staff' }],

  // ─── Each person's rate on this project ───
  // In the project's currency, before GST:
  //   monthly → per month · daily → per day · hourly → per hour (× 8 hours a day)
  // The project's expectedAmount / defaultDailyRate / defaultHourlyRate is the total
  // of the active team's rates. Each month is billed person by person from attendance:
  //   monthly → rate × days worked ÷ working days
  //   daily   → rate × days worked
  //   hourly  → rate × 8 × days worked
  // active = false keeps the rate of someone taken off the project, so months they
  // already worked are still billed correctly.
  // Older projects have no staffRates and keep using the single amount above.
  // cost = what you pay this person for the project, in ₹, per the same unit as the rate
  //   (per month / per day / per hour). Worked out from attendance the same way as the rate,
  //   and taken off the billing to give the project revenue (Project Tracker → Project revenue).
  staffRates: [{
    _id: false,
    staffId: { type: mongoose.Schema.Types.ObjectId, ref: 'Staff', required: true },
    rate:    { type: Number, default: 0, min: 0 },
    cost:    { type: Number, default: 0, min: 0 },
    // Name printed on this project's invoices for this person, e.g. "Deepak – Consultant"
    // ('' = their name and designation from the staff details)
    billName: { type: String, trim: true, default: '', maxlength: 120 },
    active:  { type: Boolean, default: true },
    // Billed from / to (UTC midnight). from = null → since the project started; to = null → still on it.
    // Someone added on 1 July is billed only from July (days before `from` are never billed).
    from:    { type: Date, default: null },
    to:      { type: Date, default: null },
    // Rate changes by month: each rate applies from its month ("YYYY-MM") until the next change;
    // from '' = since the start. Empty = the one `rate` above for every month.
    // E.g. [{ from: '', rate: 100 }, { from: '2026-12', rate: 200 }] → Nov $100, Dec onward $200.
    // `rate` above is always the latest rate.
    rates: [{
      _id: false,
      from: { type: String, default: '' },
      rate: { type: Number, default: 0, min: 0 },
    }],
  }],
  // ─── Shadows ───
  // Someone who works on a project on behalf of a billed team member, e.g. Indra shadows Deepak on BV.
  // From `from` (to `to`, if ended), the person covered (forStaffId) and the shadow can both mark
  // attendance on THIS project, and both of them show the better of the two marks each day
  // (either of them Present → both Present here). Only the covered person is billed.
  // Only this project changes — the covered person's other projects and office attendance stay their own.
  // The shadow is not billed (not in staffRates) but is in assignedStaff so they can log in to the project.
  shadows: [{
    _id: false,
    staffId:     { type: mongoose.Schema.Types.ObjectId, ref: 'Staff', required: true }, // the shadow (Indra)
    forStaffId:  { type: mongoose.Schema.Types.ObjectId, ref: 'Staff', required: true }, // the person covered (Deepak)
    from:        { type: Date, required: true },
    to:          { type: Date, default: null }, // null = still shadowing
  }],

  // ─── Milestone projects ───
  // The project amount (expectedAmount, before GST, in the project's currency) is paid in parts.
  // Each milestone is a share of it with its own due date, e.g. ₹1,00,000:
  //   [{ name: 'Design', percent: 10, amount: 10000, dueDate: '2026-12-10' }, { name: 'Build', percent: 20, amount: 20000, … }]
  // The milestone shows in the Project Tracker in its due date's month, where its invoice is raised
  // (the invoice keeps milestoneId). Its _id stays the same when the project is edited.
  milestones: [{
    name:    { type: String, trim: true, default: '' },
    percent: { type: Number, default: 0, min: 0, max: 100 },
    amount:  { type: Number, default: 0, min: 0 },      // expectedAmount × percent ÷ 100
    dueDate: { type: String, required: true },           // "YYYY-MM-DD"
    note:    { type: String, trim: true, default: '' },
  }],

  // ─── Invoicing ───
  // Remembered from the last invoice raised for this project, so the next one is pre-filled
  customerId:       { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', default: null },
  billingCompanyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', default: null },

  monthlyBreakdowns: [{
    month: { type: String, required: true },
    year:  { type: Number, required: true },
    amt:   { type: Number, default: 0 },
    paid:  { type: Number, default: 0 },
    hourlyRate:        { type: Number },
    hoursWorked:       { type: Number },
    dailyRate:         { type: Number },
    daysWorked:        { type: Number },   // from the Attendance Tracker (person-days)
    totalMonthDays:    { type: Number },
    daysWorkedMonthly: { type: Number },
    hoursPerDay:       { type: Number },   // hourly projects: hours per working day (8)
    workingDays:       { type: Number },   // Mon–Fri minus holidays in the month (monthly proration)
    // Tax breakdown for the month (amt above = to be received, paid = received)
    tdsPercent:        { type: Number },   // TDS % entered for this month
    fxRate:            { type: Number },   // international: ₹ per 1 unit of currency for this month
    grossForeign:      { type: Number },   // international: gross in the project's currency
    baseAmount:        { type: Number },   // gross amount
    gstAmount:         { type: Number },
    tdsAmount:         { type: Number },
    invoiceAmount:     { type: Number },
    // Project revenue: amounts typed in the Project Tracker → Revenue table (₹, before GST).
    // null / not set = worked out from rates × attendance. Only the Revenue table uses them.
    billedOverride:    { type: Number, default: null },
    staffCostOverride: { type: Number, default: null },
    // Milestone projects: what you paid each employee this month (₹), typed in the Revenue table.
    // staffCostOverride above is their total.
    staffPaid: [{
      _id: false,
      staffId: { type: mongoose.Schema.Types.ObjectId, ref: 'Staff', required: true },
      amount:  { type: Number, default: 0, min: 0 },
    }],
    // Working days typed in the Project Tracker for this month (e.g. 22 instead of 21).
    // null = Mon–Fri minus holidays. Monthly rates are divided by this in the tracker and on invoices.
    workingDaysOverride: { type: Number, default: null, min: 1, max: 31 },
  }]
}, { timestamps: true });

// Fast lookup of "which projects is this staff member on?"
projectSchema.index({ userId: 1, assignedStaff: 1 });

// ─── Shadows applied to a month of project attendance ───
// sheets: [{ projectId, staffId, year, month, days: { "5": { status, ... } } }] (plain objects)
// Returns a copy where, for every shadow running in that month, each day on that project shows the
// better of the two marks on BOTH people's sheets (marking either one updates both):
//   Present > Late > Half Day > Leave > Absent > nothing  (a tie keeps each person's own mark).
// A day taken from the shadow gets shadowBy (on the covered person's sheet); a day taken from the
// covered person gets shadowOf (on the shadow's sheet). The covered person's sheet gets shadowedBy,
// and the shadow's sheet gets shadowFor — it is NOT billed (the covered person is).
const SHADOW_RANK = { present: 5, late: 4, halfday: 3, leave: 2, absent: 1 };
const statusOf = (v) => (v && typeof v === 'object' ? v.status : v);
const utcDay = (v) => {
  if (!v) return null;
  const d = new Date(v);
  return isNaN(d) ? null : Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};
const applyShadows = (projects, sheets, year, month) => {
  const out = (sheets || []).map(s => ({ ...s, days: { ...(s.days || {}) } }));
  const find = (pid, sid) => out.find(s => String(s.projectId) === pid && String(s.staffId) === sid);
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  (projects || []).forEach(p => {
    const pid = String(p._id);
    (p.shadows || []).forEach(sh => {
      const from = utcDay(sh.from);
      const to = utcDay(sh.to);
      if (from === null) return;
      const shadowId = String(sh.staffId);
      const forId = String(sh.forStaffId);
      const src = find(pid, shadowId);
      let dst = find(pid, forId);
      let touched = false;
      let srcSheet = src;
      for (let d = 1; d <= last; d++) {
        const k = Date.UTC(year, month, d);
        if (k < from || (to !== null && k > to)) continue;
        touched = true;
        const key = String(d);
        const shadowMark = srcSheet ? srcSheet.days[key] : undefined; // the shadow's own mark
        const ownMark = dst ? dst.days[key] : undefined;              // the covered person's own mark
        const rs = SHADOW_RANK[statusOf(shadowMark)] || 0;
        const ro = SHADOW_RANK[statusOf(ownMark)] || 0;
        if (rs > ro) {        // shadow's mark is better → covered person shows it too
          if (!dst) { dst = { projectId: p._id, staffId: sh.forStaffId, year, month, days: {} }; out.push(dst); }
          dst.days[key] = typeof shadowMark === 'object' ? { ...shadowMark, shadowBy: shadowId } : shadowMark;
        } else if (ro > rs) { // covered person's mark is better → shadow shows it too
          if (!srcSheet) { srcSheet = { projectId: p._id, staffId: sh.staffId, year, month, days: {} }; out.push(srcSheet); }
          srcSheet.days[key] = typeof ownMark === 'object' ? { ...ownMark, shadowOf: forId } : ownMark;
        }
      }
      if (touched) {
        if (dst) dst.shadowedBy = shadowId;
        if (srcSheet) srcSheet.shadowFor = forId;
      }
    });
  });
  return out;
};

module.exports = mongoose.model('Project', projectSchema);
module.exports.LOGIN_TIME_REGEX = LOGIN_TIME_REGEX;
module.exports.applyShadows = applyShadows;