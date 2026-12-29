const mongoose = require("mongoose");

// ─── One month of salary for a staff member (kept on the staff record) ───
// Salary is worked out on calendar days:
//   pay for days = salary × paid days ÷ days in the month
//   paid days    = days on the payroll that month (joined / left mid-month) − unpaid leave days
//   net pay      = pay for days + bonus − deductions
const payrollSchema = new mongoose.Schema(
  {
    year: { type: Number, required: true },
    month: { type: Number, required: true, min: 0, max: 11 }, // 0 = January
    salary: { type: Number, default: 0 },        // monthly salary used for this month
    daysInMonth: { type: Number, default: 30 },
    eligibleDays: { type: Number, default: 30 }, // days on the payroll (after joining / before exit)
    lopDays: { type: Number, default: 0 },       // unpaid leave (loss of pay) days
    paidDays: { type: Number, default: 30 },
    earned: { type: Number, default: 0 },        // salary × paid days ÷ days in month
    bonus: { type: Number, default: 0 },         // bonus / allowances / overtime
    deductions: { type: Number, default: 0 },    // PF / TDS / advance etc.
    deductionNote: { type: String, trim: true, default: "" },
    netPay: { type: Number, default: 0 },
    status: { type: String, enum: ["pending", "paid"], default: "pending" },
    paidDate: { type: String, default: "" },     // "YYYY-MM-DD"
    paymentMode: { type: String, trim: true, default: "" },
    note: { type: String, trim: true, default: "" },
  },
  { _id: false, timestamps: true }
);

// ─── Salary history ───
// Each revision: the monthly salary and the day it starts. The first one can have no date
// (= from joining). The salary in force on a day is the latest revision that has started by then,
// e.g. ₹10,000 from 18 May 2026 and ₹35,000 from 1 Jan 2027.
const salaryRevisionSchema = new mongoose.Schema(
  {
    amount: { type: Number, required: true, min: 0 },
    from: { type: Date, default: null }, // null = from the date of joining
    note: { type: String, trim: true, default: "" },
  },
  { _id: false }
);

const staffSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, index: true },

    // Auto-generated on the backend (e.g. "DEEP1033"); client does not send it.
    employeeId: { type: String, trim: true, index: true },
    salary: { type: Number },        // current monthly salary (kept in step with salaryHistory)
    salaryHistory: { type: [salaryRevisionSchema], default: [] },
    firstName: { type: String, required: true, trim: true },
    lastName: { type: String, required: true, trim: true },
    department: { type: String, trim: true },
    email: { type: String, trim: true },
    designation: { type: String, trim: true },
    workPhoneNumber: { type: String, trim: true },
    dateOfJoining: { type: Date },
    reportingManager: { type: String, trim: true },   // manager's name (shown on the staff list)
    // The staff member's manager (another staff record) — leave requests go to them for approval
    managerId: { type: mongoose.Schema.Types.ObjectId, ref: "Staff", default: null, index: true },
    dateOfBirth: { type: Date },
    personalMobileNumber: { type: String, trim: true },
    personalEmailAddress: { type: String, trim: true },
    dateOfExit: { type: Date, default: null },
    gender: { type: String, trim: true },
    maritalStatus: { type: String, trim: true },
    sourceOfHire: { type: String, trim: true },
    employeeStatus: { type: String, trim: true },
    employmentType: { type: String, trim: true },
    // Contractors: take leave / absent days and half days off their project pay (Monthly Payroll)
    deductLeave: { type: Boolean, default: false },
    age: { type: Number },
    currentExperience: { type: Number },
    totalExperience: { type: Number },
    permanentAddress: { type: String, trim: true },
    aadhaar: { type: String, trim: true },
    pan: { type: String, trim: true },
    fatherName: { type: String, trim: true },
    paymentMode: { type: String, trim: true },
    bankHolderName: { type: String, trim: true },
    bankName: { type: String, trim: true },
    accountNumber: { type: String, trim: true },
    ifscCode: { type: String, trim: true },
    bankAccountType: { type: String, trim: true },

    // Monthly payroll history — one entry per month (see payrollSchema above)
    payroll: { type: [payrollSchema], default: [] },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Staff", staffSchema);