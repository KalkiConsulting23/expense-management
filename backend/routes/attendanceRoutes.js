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
  LeaveRequest, LEAVE_TYPES,
} = require('../models/attendance')

const isValidId = (id) => /^[0-9a-fA-F]{24}$/.test(id)

// Every admin route needs a signed-in user: without one, stop before touching the database
router.use((req, res, next) => {
  const { userId } = getAuth(req)
  if (!userId) return res.status(401).json({ error: 'Please sign in again' })
  next()
})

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
    if (!Number.isInteger(year) || !Number.isInteger(month) || month < 0 || month > 11) {
      return res.status(400).json({ error: 'year and month are required' })
    }

    const [attendance, holidays, projects, projectAttendance, access] = await Promise.all([
      Attendance.find({ userId, year, month }).lean(),   // .lean() = plain objects, much faster to read
      Holiday.find({ userId, year, month }).lean(),
      projectsForMonth(userId, year, month).lean(),
      ProjectAttendance.find({ userId, year, month }),
      AttendanceAccess.find({ userId, expiresAt: { $gt: new Date() } }).lean(),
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

// ─── GET several months at once: /api/attendance/months?list=2026-3,2026-4,… (month 0–11, up to 24) ───
// Returns { months: [{ year, month, attendance, holidays, projects, projectAttendance, access }] } — each month
// is exactly what /month returns. One request and 5 queries in all, instead of one request (5 queries) per month:
// the Project Tracker's financial-year and yearly views load 12 months.
router.get('/months', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    const list = []
    for (const part of String(req.query.list || '').split(',').filter(Boolean).slice(0, 24)) {
      const [y, m] = part.split('-').map(Number)
      if (!Number.isInteger(y) || y < 2000 || y > 2100 || !Number.isInteger(m) || m < 0 || m > 11) {
        return res.status(400).json({ error: 'list must be year-month pairs, e.g. 2026-3,2026-4 (month 0–11)' })
      }
      if (!list.some(x => x.y === y && x.m === m)) list.push({ y, m })
    }
    if (!list.length) return res.status(400).json({ error: 'list is required' })
    const or = list.map(({ y, m }) => ({ year: y, month: m }))
    const keys = list.map(({ y, m }) => y * 12 + m)
    const first = Math.min(...keys), last = Math.max(...keys)
    const rangeStart = new Date(Date.UTC(Math.floor(first / 12), first % 12, 1))
    const rangeEnd = new Date(Date.UTC(Math.floor(last / 12), last % 12 + 1, 0, 23, 59, 59))
    const [attendance, holidays, projects, projectAttendance, access] = await Promise.all([
      Attendance.find({ userId, $or: or }).lean(),
      Holiday.find({ userId, $or: or }).lean(),
      Project.find({ userId, startDate: { $lte: rangeEnd }, endDate: { $gte: rangeStart } })
        .select('projectName loginTime lateWindowMinutes assignedStaff startDate endDate shadows').lean(),
      ProjectAttendance.find({ userId, $or: or }),
      AttendanceAccess.find({ userId, expiresAt: { $gt: new Date() } }).lean(),
    ])
    const months = list.map(({ y, m }) => {
      const monthStart = new Date(Date.UTC(y, m, 1)), monthEnd = new Date(Date.UTC(y, m + 1, 0, 23, 59, 59))
      const inMonth = (x) => Number(x.year) === y && Number(x.month) === m
      // Same rule as /month: the project runs during the month
      const prj = projects.filter(p => p.startDate && p.endDate && new Date(p.startDate) <= monthEnd && new Date(p.endDate) >= monthStart)
      return {
        year: y, month: m,
        attendance: attendance.filter(inMonth).map(toClient),
        holidays: holidays.filter(inMonth),
        projects: prj,
        projectAttendance: applyShadows(prj, projectAttendance.filter(inMonth).map(projectToClient), y, m),
        access,
      }
    })
    res.json({ months })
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
      { $set: { label: String(label || 'Holiday').trim().slice(0, 100) || 'Holiday' } },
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
    const access = await AttendanceAccess.find({ userId, expiresAt: { $gt: new Date() } }).lean()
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

// ═════════════════════════════════════════════════════════════
//  LEAVE REQUESTS
//  Staff:    GET  /api/my-leaves                 → { mine, team, manager, isManager }
//            POST /api/my-leaves                 → ask for leave { fromDate, toDate, halfDay, leaveType, reason }
//            PATCH /api/my-leaves/:id/cancel     → withdraw a request (an approved one only before it starts)
//  Manager:  PATCH /api/team-leaves/:id          → { decision: 'approved' | 'rejected', note }
//  Admin:    GET  /api/attendance/leaves         → every request (?status=pending)
//            PATCH /api/attendance/leaves/:id    → approve / reject / cancel any request
//  Approving marks each working day 'leave' ('halfday' for a half day) on the office sheet.
// ═════════════════════════════════════════════════════════════
const YMD = /^\d{4}-\d{2}-\d{2}$/
const ymdParts = (s) => { const [y, m, d] = s.split('-').map(Number); return { y, m: m - 1, d } }
const validYmd = (s) => {
  if (!YMD.test(String(s || ''))) return false
  const { y, m, d } = ymdParts(s)
  const dt = new Date(Date.UTC(y, m, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m && dt.getUTCDate() === d
}
const MAX_LEAVE_SPAN = 62 // calendar days in one request
const fullName = (s) => (s ? `${s.firstName || ''} ${s.lastName || ''}`.trim() : '')

// Working days (Mon–Fri, not a company holiday) between two dates, as 'YYYY-MM-DD'
const workingDatesBetween = async (ownerId, fromDate, toDate) => {
  const out = []
  const holidayCache = {}
  for (let cur = fromDate; cur <= toDate; cur = addDays(cur, 1)) {
    const { y, m, d } = ymdParts(cur)
    const wd = new Date(Date.UTC(y, m, d)).getUTCDay()
    if (wd === 0 || wd === 6) continue
    const key = `${y}-${m}`
    if (!holidayCache[key]) {
      holidayCache[key] = new Set((await Holiday.find({ userId: ownerId, year: y, month: m }).select('day').lean()).map(h => Number(h.day)))
    }
    if (!holidayCache[key].has(d)) out.push(cur)
  }
  return out
}

// Mark (or unmark) office attendance for a list of dates, one write per month
const markOfficeDays = async (ownerId, staffId, dates, status, { onlyIf = null } = {}) => {
  const byMonth = {}
  dates.forEach(s => { const { y, m, d } = ymdParts(s); (byMonth[`${y}-${m}`] = byMonth[`${y}-${m}`] || { y, m, days: [] }).days.push(d) })
  for (const { y, m, days } of Object.values(byMonth)) {
    const record = await Attendance.findOne({ userId: ownerId, staffId, year: y, month: m })
      || new Attendance({ userId: ownerId, staffId, year: y, month: m, days: {} })
    const current = normalizedDays(record.days)
    days.forEach(d => {
      if (status === null) { if (!onlyIf || onlyIf.includes(current[String(d)])) delete current[String(d)] }
      else current[String(d)] = status
    })
    record.days = new Map(Object.entries(current))
    await record.save()
  }
}

// Approve: mark the days. Undo: take off the marks this request made (if nobody changed them since).
const approveLeave = async (leave) => {
  const dates = await workingDatesBetween(leave.userId, leave.fromDate, leave.toDate)
  await markOfficeDays(leave.userId, leave.staffId, dates, leave.halfDay ? 'halfday' : 'leave')
  return dates
}
const undoLeave = async (leave) => {
  if (!leave.markedDays || !leave.markedDays.length) return
  await markOfficeDays(leave.userId, leave.staffId, leave.markedDays, null, { onlyIf: [leave.halfDay ? 'halfday' : 'leave'] })
}

// The decision itself (shared by managers and the admin)
const decideLeave = async (leave, decision, { by, byName, note }) => {
  if (decision === 'approved') {
    leave.markedDays = await approveLeave(leave)
  } else if (leave.status === 'approved') {
    await undoLeave(leave) // rejecting / cancelling something already approved
    leave.markedDays = []
  }
  leave.status = decision
  leave.decidedBy = by
  leave.decidedByName = byName || ''
  leave.decisionNote = String(note || '').trim().slice(0, 500)
  leave.decidedAt = new Date()
  return leave.save()
}

const leaveToClient = (l, names = {}) => {
  const o = typeof l.toObject === 'function' ? l.toObject() : { ...l }
  return { ...o, staffName: names[String(o.staffId)] || '', managerName: names[String(o.managerId)] || '' }
}
const namesFor = async (ownerId) => {
  const Staff = mongoose.model('Staff')
  const list = await Staff.find({ userId: ownerId }).select('firstName lastName').lean()
  return Object.fromEntries(list.map(s => [String(s._id), fullName(s)]))
}

// ─── GET my leave requests (+ my team's, if I'm a manager) ───
staffRouter.get('/my-leaves', requireStaff, async (req, res) => {
  try {
    const me = req.staff
    const Staff = mongoose.model('Staff')
    const [mine, team, reports, names] = await Promise.all([
      LeaveRequest.find({ userId: me.userId, staffId: me._id }).sort({ fromDate: -1 }).limit(100),
      LeaveRequest.find({ userId: me.userId, managerId: me._id }).sort({ status: 1, fromDate: -1 }).limit(200),
      Staff.countDocuments({ userId: me.userId, managerId: me._id }),
      namesFor(me.userId),
    ])
    res.json({
      mine: mine.map(l => leaveToClient(l, names)),
      team: team.map(l => leaveToClient(l, names)),
      isManager: reports > 0 || team.length > 0,
      manager: me.managerId ? { id: me.managerId, name: names[String(me.managerId)] || me.reportingManager || '' } : null,
      types: LEAVE_TYPES,
    })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ─── ASK for leave ───
// Body: { fromDate: 'YYYY-MM-DD', toDate: 'YYYY-MM-DD', halfDay?: boolean, leaveType?: string, reason?: string }
staffRouter.post('/my-leaves', requireStaff, async (req, res) => {
  try {
    const me = req.staff
    const fromDate = String(req.body.fromDate || '')
    const toDate = String(req.body.toDate || fromDate)
    if (!validYmd(fromDate) || !validYmd(toDate)) return res.status(400).json({ error: 'Choose valid dates' })
    if (toDate < fromDate) return res.status(400).json({ error: 'The end date is before the start date' })
    const { y: fy, m: fm, d: fd } = ymdParts(fromDate), { y: ty, m: tm, d: td } = ymdParts(toDate)
    const span = Math.round((Date.UTC(ty, tm, td) - Date.UTC(fy, fm, fd)) / 86400000) + 1
    if (span > MAX_LEAVE_SPAN) return res.status(400).json({ error: `One request can cover up to ${MAX_LEAVE_SPAN} days` })
    const halfDay = Boolean(req.body.halfDay)
    if (halfDay && fromDate !== toDate) return res.status(400).json({ error: 'A half day is for one date only' })
    const leaveType = LEAVE_TYPES.includes(req.body.leaveType) ? req.body.leaveType : 'casual'
    const reason = String(req.body.reason || '').trim().slice(0, 1000)
    if (!reason) return res.status(400).json({ error: 'Add a reason for your manager' })

    const dates = await workingDatesBetween(me.userId, fromDate, toDate)
    if (!dates.length) return res.status(400).json({ error: 'There are no working days in those dates (weekends and holidays are off anyway)' })

    // No two open requests for the same days
    const clash = await LeaveRequest.findOne({
      userId: me.userId, staffId: me._id, status: { $in: ['pending', 'approved'] },
      fromDate: { $lte: toDate }, toDate: { $gte: fromDate },
    })
    if (clash) return res.status(409).json({ error: `You already have a ${clash.status} request for ${clash.fromDate === clash.toDate ? clash.fromDate : `${clash.fromDate} – ${clash.toDate}`}` })

    const leave = await LeaveRequest.create({
      userId: me.userId, staffId: me._id, managerId: me.managerId || null,
      fromDate, toDate, halfDay, leaveType, reason, days: halfDay ? 0.5 : dates.length,
    })
    const names = await namesFor(me.userId)
    res.status(201).json(leaveToClient(leave, names))
  } catch (err) {
    res.status(400).json({ error: err.message })
  }
})

// ─── WITHDRAW my request ───
// Pending → cancelled. Approved → cancelled and the Leave marks are taken off, but only before it starts.
staffRouter.patch('/my-leaves/:id/cancel', requireStaff, async (req, res) => {
  try {
    const me = req.staff
    if (!isValidId(req.params.id)) return res.status(400).json({ error: 'Invalid request' })
    const leave = await LeaveRequest.findOne({ _id: req.params.id, userId: me.userId, staffId: me._id })
    if (!leave) return res.status(404).json({ error: 'Request not found' })
    if (!['pending', 'approved'].includes(leave.status)) return res.status(400).json({ error: `This request is already ${leave.status}` })
    if (leave.status === 'approved' && leave.fromDate <= istToday()) {
      return res.status(403).json({ error: 'This leave has already started — ask your admin to change it' })
    }
    const saved = await decideLeave(leave, 'cancelled', { by: 'employee', byName: fullName(me), note: 'Withdrawn' })
    res.json(leaveToClient(saved, await namesFor(me.userId)))
  } catch (err) {
    res.status(400).json({ error: err.message })
  }
})

// ─── MANAGER approves / rejects a team member's request ───
// Body: { decision: 'approved' | 'rejected', note? }
staffRouter.patch('/team-leaves/:id', requireStaff, async (req, res) => {
  try {
    const me = req.staff
    if (!isValidId(req.params.id)) return res.status(400).json({ error: 'Invalid request' })
    const decision = req.body.decision
    if (!['approved', 'rejected'].includes(decision)) return res.status(400).json({ error: 'decision must be approved or rejected' })
    const leave = await LeaveRequest.findOne({ _id: req.params.id, userId: me.userId, managerId: me._id })
    if (!leave) return res.status(404).json({ error: 'Request not found' })
    if (String(leave.staffId) === String(me._id)) return res.status(403).json({ error: "You can't decide your own leave" })
    if (leave.status !== 'pending') return res.status(400).json({ error: `This request is already ${leave.status}` })
    if (decision === 'rejected' && !String(req.body.note || '').trim()) {
      return res.status(400).json({ error: 'Add a short note saying why it is rejected' })
    }
    const saved = await decideLeave(leave, decision, { by: 'manager', byName: fullName(me), note: req.body.note })
    res.json(leaveToClient(saved, await namesFor(me.userId)))
  } catch (err) {
    res.status(400).json({ error: err.message })
  }
})

// ─── ADMIN: every request ───
router.get('/leaves', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    const filter = { userId }
    if (['pending', 'approved', 'rejected', 'cancelled'].includes(req.query.status)) filter.status = req.query.status
    const [list, names] = await Promise.all([
      LeaveRequest.find(filter).sort({ createdAt: -1 }).limit(300),
      namesFor(userId),
    ])
    res.json(list.map(l => leaveToClient(l, names)))
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ─── ADMIN: approve / reject a pending request, or cancel an approved one ───
// Body: { decision: 'approved' | 'rejected' | 'cancelled', note? }
router.patch('/leaves/:id', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    if (!isValidId(req.params.id)) return res.status(400).json({ error: 'Invalid request' })
    const decision = req.body.decision
    if (!['approved', 'rejected', 'cancelled'].includes(decision)) {
      return res.status(400).json({ error: 'decision must be approved, rejected or cancelled' })
    }
    const leave = await LeaveRequest.findOne({ _id: req.params.id, userId })
    if (!leave) return res.status(404).json({ error: 'Request not found' })
    if (decision === 'cancelled' ? leave.status !== 'approved' && leave.status !== 'pending' : leave.status !== 'pending') {
      return res.status(400).json({ error: `This request is already ${leave.status}` })
    }
    const saved = await decideLeave(leave, decision, { by: 'admin', byName: 'Admin', note: req.body.note })
    res.json(leaveToClient(saved, await namesFor(userId)))
  } catch (err) {
    res.status(400).json({ error: err.message })
  }
})

module.exports = router
module.exports.staffRouter = staffRouter