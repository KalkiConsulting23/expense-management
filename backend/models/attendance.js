const mongoose = require('mongoose')

// Allowed day statuses (stored as plain words):
//   'present' = in office            (1 payable day)
//   'wfh'     = work from home        (1 payable day)
//   'halfday' = half day              (0.5 payable day)
//   'leave'   = on leave
//   'absent'  = absent                (0)
const ATTENDANCE_STATUSES = ['present', 'absent', 'wfh', 'leave', 'halfday']

const ATTENDANCE_LABELS = {
  present: 'Present',
  absent: 'Absent',
  wfh: 'Work From Home',
  leave: 'Leave',
  halfday: 'Half Day',
}

// Older records stored numbers. These map them to the new words.
const LEGACY_STATUS_MAP = {
  1: 'present',
  2: 'wfh',
  0.5: 'halfday',
  0: 'absent',
  3: 'leave',
}

// Turns any stored/incoming value (old number, "1", "Present", "WFH" …) into
// one of ATTENDANCE_STATUSES, or null if it is not a valid status.
const normalizeStatus = (value) => {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'string') {
    const word = value.trim().toLowerCase().replace(/[\s_-]+/g, '')
    if (ATTENDANCE_STATUSES.includes(word)) return word
    if (word === 'workfromhome') return 'wfh'
    if (word === 'half') return 'halfday'
    const asNumber = Number(value)
    if (!Number.isNaN(asNumber) && LEGACY_STATUS_MAP[asNumber]) return LEGACY_STATUS_MAP[asNumber]
    return null
  }
  if (typeof value === 'number') return LEGACY_STATUS_MAP[value] || null
  return null
}

// One document per staff member per (year, month).
// `days` is a Map of dayNumber (1–31 as string) → status word (see above).
// Weekends (Sat/Sun) and company holidays are NOT stored here — they are
// derived at display time (weekends from the calendar, holidays from the
// separate Holiday collection).
const attendanceSchema = new mongoose.Schema(
  {
    userId: {
      type: String,
      required: true,
      index: true,
    },
    staffId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Staff',
      required: true,
      index: true,
    },
    year: {
      type: Number,
      required: true, // calendar year, e.g. 2026
    },
    month: {
      type: Number,
      required: true, // 0 = Jan … 11 = Dec
    },
    // dayNumber (string) → 'present' | 'absent' | 'wfh' | 'leave' | 'halfday'
    days: {
      type: Map,
      of: {
        type: String,
        enum: ATTENDANCE_STATUSES,
      },
      default: {},
    },
  },
  { timestamps: true }
)

// One attendance sheet per staff member per month per user.
attendanceSchema.index({ userId: 1, staffId: 1, year: 1, month: 1 }, { unique: true })

const Attendance = mongoose.model('Attendance', attendanceSchema)

// ─────────────────────────────────────────────────────────────
// Backdate access: the admin lets one staff member mark past days.
//
//   scope 'week'  → today and the 6 days before it   (31 Dec → 25–31 Dec)
//   scope 'month' → from the 1st of the current month (31 Dec → 1–31 Dec)
//
// The date range is fixed when the access is given. The access ends at
// `expiresAt` (MongoDB deletes the record automatically) or when the admin
// revokes it. One active grant per staff member; giving a new one replaces it.
// All dates are India dates ("YYYY-MM-DD", Asia/Kolkata).
// ─────────────────────────────────────────────────────────────

const ACCESS_SCOPES = ['week', 'month']
const MAX_VALID_DAYS = 31

const attendanceAccessSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, index: true }, // admin / company owner
    staffId: { type: mongoose.Schema.Types.ObjectId, ref: 'Staff', required: true },
    scope: { type: String, enum: ACCESS_SCOPES, required: true },
    fromDate: { type: String, required: true }, // 'YYYY-MM-DD' (first day they may mark)
    toDate: { type: String, required: true },   // 'YYYY-MM-DD' (the day access was given)
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
)

attendanceAccessSchema.index({ userId: 1, staffId: 1 }, { unique: true })
// TTL: MongoDB removes the grant once expiresAt has passed (checked about once a minute)
attendanceAccessSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

const AttendanceAccess = mongoose.model('AttendanceAccess', attendanceAccessSchema)

// ── Date helpers (India time) ──
const istToday = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now) // → 'YYYY-MM-DD'

const addDays = (ymdStr, n) => {
  const [y, m, d] = ymdStr.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

// month is 0-based (same as the Attendance sheets)
const toYmd = (year, month, day) =>
  `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`

const endOfIstDay = (ymdStr) => new Date(`${ymdStr}T23:59:59.999+05:30`)

// Range a scope opens up, counted back from `today`
const accessWindow = (scope, today = istToday()) => ({
  fromDate: scope === 'week' ? addDays(today, -6) : `${today.slice(0, 8)}01`,
  toDate: today,
})

// Active grant for a staff member (or null)
const getActiveAccess = (userId, staffId) =>
  AttendanceAccess.findOne({ userId, staffId, expiresAt: { $gt: new Date() } })

// ── Use this in the route where STAFF mark their own attendance ──
// Returns { allowed, backdated, reason }.
//   today  → allowed (same as before)
//   future → never allowed
//   past   → allowed only inside an active grant's range
const canStaffMarkDay = async ({ userId, staffId, year, month, day }) => {
  const target = toYmd(Number(year), Number(month), Number(day))
  const today = istToday()
  if (target === today) return { allowed: true, backdated: false }
  if (target > today) return { allowed: false, reason: 'Future dates cannot be marked' }

  const grant = await getActiveAccess(userId, staffId)
  if (grant && target >= grant.fromDate && target <= grant.toDate) {
    return { allowed: true, backdated: true, grant }
  }
  return {
    allowed: false,
    reason: grant
      ? `You can only mark attendance from ${grant.fromDate} to ${grant.toDate}`
      : 'You can only mark today\'s attendance. Ask your admin for access to past days.',
  }
}

// ─────────────────────────────────────────────────────────────
// Leave requests: a staff member asks for leave, their manager (or the admin) approves it.
// On approval each working day in the range (weekends and company holidays skipped) is
// marked 'leave' — or 'halfday' for a half-day request — on the office attendance sheet.
// Those dates are kept in `markedDays` so a later cancel can take the marks off again.
// ─────────────────────────────────────────────────────────────
const LEAVE_STATUSES = ['pending', 'approved', 'rejected', 'cancelled']
const LEAVE_TYPES = ['casual', 'sick', 'earned', 'unpaid', 'other']

const leaveRequestSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, index: true },        // admin / company owner
    staffId: { type: mongoose.Schema.Types.ObjectId, ref: 'Staff', required: true, index: true },
    managerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Staff', default: null, index: true }, // who approves (null → admin)
    fromDate: { type: String, required: true },                   // 'YYYY-MM-DD'
    toDate: { type: String, required: true },                     // 'YYYY-MM-DD'
    halfDay: { type: Boolean, default: false },                   // only for a single day
    leaveType: { type: String, enum: LEAVE_TYPES, default: 'casual' },
    reason: { type: String, trim: true, default: '' },
    days: { type: Number, default: 0 },                           // working days asked for (0.5 for a half day)
    status: { type: String, enum: LEAVE_STATUSES, default: 'pending', index: true },
    decidedBy: { type: String, enum: ['manager', 'admin', 'employee', ''], default: '' },
    decidedByName: { type: String, trim: true, default: '' },
    decisionNote: { type: String, trim: true, default: '' },
    decidedAt: { type: Date, default: null },
    markedDays: { type: [String], default: [] },                  // 'YYYY-MM-DD' marked on approval
  },
  { timestamps: true }
)
leaveRequestSchema.index({ userId: 1, staffId: 1, fromDate: -1 })

const LeaveRequest = mongoose.model('LeaveRequest', leaveRequestSchema)

module.exports = Attendance
module.exports.LeaveRequest = LeaveRequest
module.exports.LEAVE_STATUSES = LEAVE_STATUSES
module.exports.LEAVE_TYPES = LEAVE_TYPES
module.exports.ATTENDANCE_STATUSES = ATTENDANCE_STATUSES
module.exports.ATTENDANCE_LABELS = ATTENDANCE_LABELS
module.exports.LEGACY_STATUS_MAP = LEGACY_STATUS_MAP
module.exports.normalizeStatus = normalizeStatus
// Backdate access
module.exports.AttendanceAccess = AttendanceAccess
module.exports.ACCESS_SCOPES = ACCESS_SCOPES
module.exports.MAX_VALID_DAYS = MAX_VALID_DAYS
module.exports.istToday = istToday
module.exports.addDays = addDays
module.exports.endOfIstDay = endOfIstDay
module.exports.accessWindow = accessWindow
module.exports.getActiveAccess = getActiveAccess
module.exports.canStaffMarkDay = canStaffMarkDay