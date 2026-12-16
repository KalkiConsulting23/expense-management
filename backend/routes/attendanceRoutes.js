const express = require('express')
const mongoose = require('mongoose')
const router = express.Router()      // admin routes      → mounted at /api/attendance (admin only)
const staffRouter = express.Router() // staff's own routes → mounted at /api (any signed-in staff member)
const Attendance = require('../models/attendance')
const Holiday = require('../models/holiday')
const Project = require('../models/project')
const { applyShadows } = require('../models/project')
const ProjectAttendance = require('../models/projectAttendance')
const { PROJECT_STATUSES, projectDaysToObject } = require('../models/projectAttendance')
const { getAuth, clerkClient } = require('@clerk/express')
const {
  ATTENDANCE_STATUSES, normalizeStatus,
  AttendanceAccess, ACCESS_SCOPES, MAX_VALID_DAYS, istToday, addDays, endOfIstDay, accessWindow,
  getActiveAccess, canStaffMarkDay,
} = require('../models/attendance')

const isValidId = (id) => /^[0-9a-fA-F]{24}$/.test(id)

// Plain object of days with every value converted to a status word
// (old numeric records are converted on the fly).
const normalizedDays = (days) => {
  const out = {}
  const entries = days instanceof Map ? days.entries() : Object.entries(days || {})
  for (const [day, value] of entries) {
    const status = normalizeStatus(value)
    if (status) out[day] = status
  }
  return out
}

const toClient = (doc) => {
  const obj = doc.toObject ? doc.toObject({ flattenMaps: true }) : { ...doc }
  return { ...obj, days: normalizedDays(doc.days) }
}

// Project attendance doc → { _id, staffId, projectId, year, month, days: { day: { status, at, by } } }
const projectToClient = (doc) => ({
  _id: doc._id,
  staffId: doc.staffId,
  projectId: doc.projectId,
  year: doc.year,
  month: doc.month,
  days: projectDaysToObject(doc.days),
})

// Projects running during the given month. The frontend shows a project row for
// each assigned staff member (and for anyone who still has attendance on it).
const projectsForMonth = (userId, year, month) => {
  const monthStart = new Date(Date.UTC(year, month, 1))
  const monthEnd = new Date(Date.UTC(year, month + 1, 0, 23, 59, 59))
  return Project.find({
    userId,
    startDate: { $lte: monthEnd },
    endDate: { $gte: monthStart },
  }).select('projectName loginTime lateWindowMinutes assignedStaff startDate endDate shadows')
}

// ─── GET attendance for a whole month (all staff) ───
// Returns { attendance, holidays, projects, projectAttendance } for the given year/month.
//   projects          → projects with assigned staff active in this month
//   projectAttendance → project sheets ({ staffId, projectId, days: { day: { status, at, by } } })
//   Shadows: while Indra shadows Deepak on a project, Deepak's days on THAT project are Indra's days.
router.get('/month', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    const year = Number(req.query.year)
    const month = Number(req.query.month)
    if (isNaN(year) || isNaN(month)) {
      return res.status(400).json({ error: 'year and month are required' })
    }

    const [attendance, holidays, projects, projectAttendance, access] = await Promise.all([
      Attendance.find({ userId, year, month }),
      Holiday.find({ userId, year, month }),
      projectsForMonth(userId, year, month),
      ProjectAttendance.find({ userId, year, month }),
      AttendanceAccess.find({ userId, expiresAt: { $gt: new Date() } }),
    ])
    res.json({
      attendance: attendance.map(toClient),
      holidays,
      projects,
      // Shadows: the person covered gets the shadow's days on that project (see models/project.js)
      projectAttendance: applyShadows(projects, projectAttendance.map(projectToClient), year, month),
      access, // active backdate-access grants (not tied to the month shown)
    })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ─── SET one day's status for one staff member (upsert) ───
// Body: { staffId, year, month, day, status }
//   status ∈ 'present' | 'absent' | 'wfh' | 'leave' | 'halfday'
//   status === null clears that day.
router.patch('/mark', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    const { staffId, year, month, day, status } = req.body
    const y = Number(year), m = Number(month), d = Number(day)

    if (!isValidId(staffId)) return res.status(400).json({ error: 'Invalid staffId' })
    if (isNaN(y) || isNaN(m) || isNaN(d)) {
      return res.status(400).json({ error: 'year, month and day are required' })
    }
    const clearing = status === null || status === undefined || status === ''
    const nextStatus = clearing ? null : normalizeStatus(status)
    if (!clearing && !nextStatus) {
      return res.status(400).json({ error: `status must be one of: ${ATTENDANCE_STATUSES.join(', ')}` })
    }

    const record = await Attendance.findOne({ userId, staffId, year: y, month: m })
      || new Attendance({ userId, staffId, year: y, month: m, days: {} })

    // Convert any old numeric values in this sheet so the whole document saves cleanly
    const current = normalizedDays(record.days)
    record.days = new Map(Object.entries(current))

    if (clearing) record.days.delete(String(d))
    else record.days.set(String(d), nextStatus)

    const saved = await record.save()
    res.json(toClient(saved))
  } catch (err) {
    res.status(400).json({ error: err.message })
  }
})

// ─── SET one project day for one staff member (admin) ───
// Body: { staffId, projectId, year, month, day, status }
//   status ∈ 'present' | 'late' | 'absent' | 'leave' | 'halfday'
//   status === null clears that day.
router.patch('/project-mark', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    const { staffId, projectId, year, month, day, status } = req.body
    const y = Number(year), m = Number(month), d = Number(day)

    if (!isValidId(staffId)) return res.status(400).json({ error: 'Invalid staffId' })
    if (!isValidId(projectId)) return res.status(400).json({ error: 'Invalid projectId' })
    if (isNaN(y) || isNaN(m) || !Number.isInteger(d) || d < 1 || d > 31) {
      return res.status(400).json({ error: 'year, month and day are required' })
    }
    const clearing = status === null || status === undefined || status === ''
    if (!clearing && !PROJECT_STATUSES.includes(status)) {
      return res.status(400).json({ error: `status must be one of: ${PROJECT_STATUSES.join(', ')}` })
    }

    const project = await Project.exists({ _id: projectId, userId })
    if (!project) return res.status(404).json({ error: 'Project not found' })

    const filter = { userId, staffId, projectId, year: y, month: m }
    const path = `days.${d}`
    let saved
    if (clearing) {
      saved = await ProjectAttendance.findOneAndUpdate(filter, { $unset: { [path]: '' } }, { new: true })
    } else {
      // Keep the staff member's own login time if the admin only changes the status
      const existing = await ProjectAttendance.findOne(filter).select(path)
      const prev = existing && existing.days && existing.days.get(String(d))
      const at = prev && prev.at && ['present', 'late'].includes(status) ? prev.at : null
      saved = await ProjectAttendance.findOneAndUpdate(
        filter,
        { $set: { [path]: { status, at, by: 'admin' } } },
        { new: true, upsert: true, setDefaultsOnInsert: true, runValidators: true }
      )
    }
    res.json(saved ? projectToClient(saved) : { ...filter, days: {} })
  } catch (err) {
    res.status(400).json({ error: err.message })
  }
})

// Validate a list of day numbers for a bulk update → sorted unique integers 1–31, or null if invalid
const parseDayList = (days) => {
  if (!Array.isArray(days) || days.length === 0 || days.length > 31) return null
  const list = [...new Set(days.map(Number))]
  if (list.some(d => !Number.isInteger(d) || d < 1 || d > 31)) return null
  return list.sort((a, b) => a - b)
}

// ─── SET many days at once for one staff member (office) ───
// Body: { staffId, year, month, days: [1, 2, 5, ...], status }
//   Same statuses as /mark; status === null clears those days.
//   One read + one write, however many days are sent.
router.patch('/mark-month', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    const { staffId, year, month, days, status } = req.body
    const y = Number(year), m = Number(month)

    if (!isValidId(staffId)) return res.status(400).json({ error: 'Invalid staffId' })
    if (isNaN(y) || isNaN(m)) return res.status(400).json({ error: 'year and month are required' })
    const dayList = parseDayList(days)
    if (!dayList) return res.status(400).json({ error: 'days must be a list of day numbers (1–31)' })

    const clearing = status === null || status === undefined || status === ''
    const nextStatus = clearing ? null : normalizeStatus(status)
    if (!clearing && !nextStatus) {
      return res.status(400).json({ error: `status must be one of: ${ATTENDANCE_STATUSES.join(', ')}` })
    }

    const record = await Attendance.findOne({ userId, staffId, year: y, month: m })
      || new Attendance({ userId, staffId, year: y, month: m, days: {} })

    // Convert any old numeric values so the whole document saves cleanly
    const current = normalizedDays(record.days)
    dayList.forEach(d => {
      if (clearing) delete current[String(d)]
      else current[String(d)] = nextStatus
    })
    record.days = new Map(Object.entries(current))

    const saved = await record.save()
    res.json(toClient(saved))
  } catch (err) {
    res.status(400).json({ error: err.message })
  }
})

// ─── SET many project days at once for one staff member (admin) ───
// Body: { staffId, projectId, year, month, days: [1, 2, 5, ...], status }
//   Same statuses as /project-mark; status === null clears those days.
//   A staff member's own login time is kept when the day stays present/late.
router.patch('/project-mark-month', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    const { staffId, projectId, year, month, days, status } = req.body
    const y = Number(year), m = Number(month)

    if (!isValidId(staffId)) return res.status(400).json({ error: 'Invalid staffId' })
    if (!isValidId(projectId)) return res.status(400).json({ error: 'Invalid projectId' })
    if (isNaN(y) || isNaN(m)) return res.status(400).json({ error: 'year and month are required' })
    const dayList = parseDayList(days)
    if (!dayList) return res.status(400).json({ error: 'days must be a list of day numbers (1–31)' })

    const clearing = status === null || status === undefined || status === ''
    if (!clearing && !PROJECT_STATUSES.includes(status)) {
      return res.status(400).json({ error: `status must be one of: ${PROJECT_STATUSES.join(', ')}` })
    }

    const project = await Project.exists({ _id: projectId, userId })
    if (!project) return res.status(404).json({ error: 'Project not found' })

    const filter = { userId, staffId, projectId, year: y, month: m }
    let saved
    if (clearing) {
      const unset = {}
      dayList.forEach(d => { unset[`days.${d}`] = '' })
      saved = await ProjectAttendance.findOneAndUpdate(filter, { $unset: unset }, { new: true })
    } else {
      const existing = await ProjectAttendance.findOne(filter).select('days')
      const keepTime = ['present', 'late'].includes(status)
      const set = {}
      dayList.forEach(d => {
        const prev = existing && existing.days && existing.days.get(String(d))
        set[`days.${d}`] = { status, at: keepTime && prev && prev.at ? prev.at : null, by: 'admin' }
      })
      saved = await ProjectAttendance.findOneAndUpdate(
        filter,
        { $set: set },
        { new: true, upsert: true, setDefaultsOnInsert: true, runValidators: true }
      )
    }
    res.json(saved ? projectToClient(saved) : { ...filter, days: {} })
  } catch (err) {
    res.status(400).json({ error: err.message })
  }
})

// ─── ADD a company-wide holiday for one date ───
// Body: { year, month, day, label? }
router.post('/holiday', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    const { year, month, day, label } = req.body
    const y = Number(year), m = Number(month), d = Number(day)
    if (isNaN(y) || isNaN(m) || isNaN(d)) {
      return res.status(400).json({ error: 'year, month and day are required' })
    }

    const holiday = await Holiday.findOneAndUpdate(
      { userId, year: y, month: m, day: d },
      { $set: { label: (label || 'Holiday').trim() } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    )
    res.status(201).json(holiday)
  } catch (err) {
    res.status(400).json({ error: err.message })
  }
})

// ─── REMOVE a company-wide holiday for one date ───
// Body: { year, month, day }
router.delete('/holiday', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    const { year, month, day } = req.body
    const y = Number(year), m = Number(month), d = Number(day)
    if (isNaN(y) || isNaN(m) || isNaN(d)) {
      return res.status(400).json({ error: 'year, month and day are required' })
    }

    const deleted = await Holiday.findOneAndDelete({ userId, year: y, month: m, day: d })
    if (!deleted) return res.status(404).json({ error: 'Holiday not found' })
    res.json({ message: 'Holiday removed', year: y, month: m, day: d })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ═══════════════════ Backdate access (admin) ═══════════════════

// ─── LIST active grants ───
router.get('/access', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    const access = await AttendanceAccess.find({ userId, expiresAt: { $gt: new Date() } })
    res.json(access)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ─── GIVE a staff member access to mark past days ───
// Body: { staffId, scope: 'week' | 'month', validDays?: number (default 3) }
//   week  → today and the 6 days before (31 Dec → 25–31 Dec)
//   month → 1st of this month to today  (31 Dec → 1–31 Dec)
//   validDays → how many days (counting today) the staff member has to use it.
// Replaces any grant the person already has.
router.post('/access', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    const { staffId, scope } = req.body
    const validDays = req.body.validDays === undefined ? 3 : Number(req.body.validDays)

    if (!isValidId(staffId)) return res.status(400).json({ error: 'Invalid staffId' })
    if (!ACCESS_SCOPES.includes(scope)) {
      return res.status(400).json({ error: `scope must be one of: ${ACCESS_SCOPES.join(', ')}` })
    }
    if (!Number.isInteger(validDays) || validDays < 1 || validDays > MAX_VALID_DAYS) {
      return res.status(400).json({ error: `validDays must be a whole number from 1 to ${MAX_VALID_DAYS}` })
    }

    const today = istToday()
    const { fromDate, toDate } = accessWindow(scope, today)
    const expiresAt = endOfIstDay(addDays(today, validDays - 1))

    const grant = await AttendanceAccess.findOneAndUpdate(
      { userId, staffId },
      { $set: { scope, fromDate, toDate, expiresAt } },
      { new: true, upsert: true, setDefaultsOnInsert: true, runValidators: true }
    )
    res.status(201).json(grant)
  } catch (err) {
    res.status(400).json({ error: err.message })
  }
})

// ─── REVOKE a staff member's access ───
router.delete('/access/:staffId', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    const { staffId } = req.params
    if (!isValidId(staffId)) return res.status(400).json({ error: 'Invalid staffId' })
    const deleted = await AttendanceAccess.findOneAndDelete({ userId, staffId })
    if (!deleted) return res.status(404).json({ error: 'No access to revoke' })
    res.json({ message: 'Access revoked', staffId })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ═══════════════════ Backdate access (staff side) ═══════════════════
// These are on `staffRouter`, mounted in server.js at /api WITHOUT requireAdmin
// (the admin routes above are blocked for staff):
//   GET   /api/my-attendance/access     → { access }  the signed-in staff member's active access (or null)
//   PATCH /api/my-attendance/mark-past  → mark a past day inside that access
// Marking today is unchanged and still goes through /api/my-attendance/mark.

// Same rule as marking today: staff can choose only these; Leave/Absent are set by the admin
const EMPLOYEE_CHOICES = ['present', 'halfday', 'wfh']
const LOCKED = ['leave', 'absent']

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Clerk user → email addresses (cached for 5 minutes to avoid calling Clerk on every request)
const emailCache = new Map()
const emailsFor = async (userId) => {
  const hit = emailCache.get(userId)
  if (hit && hit.until > Date.now()) return hit.emails
  const user = await clerkClient.users.getUser(userId)
  const emails = (user.emailAddresses || []).map(e => String(e.emailAddress || '').trim().toLowerCase()).filter(Boolean)
  emailCache.set(userId, { emails, until: Date.now() + 5 * 60 * 1000 })
  return emails
}

// The signed-in person's Staff record (staff are found by their email, same as the rest of the app)
const findMyStaff = async (userId) => {
  const Staff = mongoose.model('Staff') // registered by your Staff model
  const emails = await emailsFor(userId)
  if (!emails.length) return null
  return Staff.findOne({
    $or: emails.map(e => ({ email: new RegExp(`^${escapeRegex(e)}$`, 'i') })),
  })
}

// Signed in + is a staff member → req.staff
const requireStaff = async (req, res, next) => {
  try {
    const { userId } = getAuth(req)
    if (!userId) return res.status(401).json({ error: 'Please sign in' })
    const staff = await findMyStaff(userId)
    if (!staff) return res.status(403).json({ error: 'Only staff members can do this' })
    req.staff = staff
    next()
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

// ─── GET my active past-day access ───
staffRouter.get('/my-attendance/access', requireStaff, async (req, res) => {
  try {
    const access = await getActiveAccess(req.staff.userId, req.staff._id)
    res.json({ access: access || null })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ─── MARK a past day (needs access from the admin) ───
// Body: { year, month (0–11), day, status: 'present' | 'halfday' | 'wfh' }
staffRouter.patch('/my-attendance/mark-past', requireStaff, async (req, res) => {
  try {
    const staff = req.staff
    const ownerId = staff.userId // the admin / company the staff member belongs to
    const y = Number(req.body.year), m = Number(req.body.month), d = Number(req.body.day)
    const status = normalizeStatus(req.body.status)

    if (!Number.isInteger(y) || !Number.isInteger(m) || m < 0 || m > 11 || !Number.isInteger(d)) {
      return res.status(400).json({ error: 'year, month and day are required' })
    }
    if (d < 1 || d > new Date(Date.UTC(y, m + 1, 0)).getUTCDate()) {
      return res.status(400).json({ error: 'That date does not exist' })
    }
    if (!EMPLOYEE_CHOICES.includes(status)) {
      return res.status(400).json({ error: 'You can mark Present, Half Day or WFH' })
    }

    // Inside the access range? (today is always allowed, future never)
    const check = await canStaffMarkDay({ userId: ownerId, staffId: staff._id, year: y, month: m, day: d })
    if (!check.allowed) return res.status(403).json({ error: check.reason })

    const weekday = new Date(Date.UTC(y, m, d)).getUTCDay()
    if (weekday === 0 || weekday === 6) {
      return res.status(400).json({ error: 'Weekends cannot be marked' })
    }
    const holiday = await Holiday.exists({ userId: ownerId, year: y, month: m, day: d })
    if (holiday) {
      return res.status(400).json({ error: 'That day is a company holiday. Contact your admin if you worked.' })
    }

    const record = await Attendance.findOne({ userId: ownerId, staffId: staff._id, year: y, month: m })
      || new Attendance({ userId: ownerId, staffId: staff._id, year: y, month: m, days: {} })
    const current = normalizedDays(record.days)

    if (LOCKED.includes(current[String(d)])) {
      return res.status(403).json({ error: 'Your admin has marked this day. Contact your admin to change it.' })
    }

    current[String(d)] = status
    record.days = new Map(Object.entries(current))
    const saved = await record.save()
    res.json({ year: y, month: m, days: normalizedDays(saved.days) })
  } catch (err) {
    res.status(400).json({ error: err.message })
  }
})

module.exports = router
module.exports.staffRouter = staffRouter