import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '@clerk/clerk-react'

const API_BASE = import.meta.env.VITE_API_BASE || 'http://localhost:5000/api'

const MONTH_FULL = ['January','February','March','April','May','June','July','August','September','October','November','December']
const WEEKDAY = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat']

// status → display (statuses are saved as words, no numbers)
// This order is used for the dropdown and for the total columns on the right.
const STATUS_ORDER = ['present', 'absent', 'wfh', 'leave', 'halfday']
const STATUS_META = {
  present: { label: 'P', color: '#16a34a', bg: '#f0fdf4', border: '#bbf7d0', name: 'Present' },
  absent:  { label: 'A', color: '#dc2626', bg: '#fef2f2', border: '#fecaca', name: 'Absent' },
  wfh:     { label: 'W', color: '#0284c7', bg: '#f0f9ff', border: '#bae6fd', name: 'WFH' },
  leave:   { label: 'L', color: '#7c3aed', bg: '#f5f3ff', border: '#ddd6fe', name: 'Leave' },
  halfday: { label: 'H', color: '#d97706', bg: '#fffbeb', border: '#fde68a', name: 'Half Day' },
}

// Project rows: login-based statuses ('late' replaces 'wfh')
const PROJECT_ORDER = ['present', 'late', 'absent', 'leave', 'halfday']
const PROJECT_META = {
  ...STATUS_META,
  late: { label: 'LT', color: '#ea580c', bg: '#fff7ed', border: '#fed7aa', name: 'Late' },
}

// "09:00" → "9:00 AM"
const fmtTime12 = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''))
  if (!m) return ''
  const h = Number(m[1])
  return `${((h + 11) % 12) + 1}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`
}
// Saved login timestamp → "9:12 AM" (India time)
const fmtClock = (iso) => {
  if (!iso) return ''
  const d = new Date(iso)
  return isNaN(d) ? '' : d.toLocaleTimeString('en-US', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' })
}
// Project dates are calendar dates saved at UTC midnight → "YYYY-MM-DD"
const dateOnly = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '')
const ymd = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
// The dates a person works on a project: the project's dates narrowed to their billed from / to
// (staffRates[].from / .to) — someone added on 1 July has no project days before July.
const memberRange = (p, staffId) => {
  const r = (p.staffRates || []).find(x => String(x.staffId) === String(staffId))
  let start = dateOnly(p.startDate)
  let end = dateOnly(p.endDate)
  const from = r && r.from ? dateOnly(r.from) : ''
  const to = r && r.to ? dateOnly(r.to) : ''
  if (from && (!start || from > start)) start = from
  if (to && (!end || to < end)) end = to
  return { start, end, joined: from }
}

// Width of each total column on the right (the whole month fits on screen, no sideways scrolling)
const TOTAL_COL_WIDTH = 42

// Older records may still hold numbers — read them as words
const LEGACY_STATUS = { 1: 'present', 2: 'wfh', 0.5: 'halfday', 0: 'absent', 3: 'leave' }
const normalizeStatus = (v) => {
  if (v === null || v === undefined || v === '') return undefined
  if (typeof v === 'number') return LEGACY_STATUS[v]
  const word = String(v).trim().toLowerCase()
  if (STATUS_META[word]) return word
  const n = Number(word)
  return Number.isNaN(n) ? undefined : LEGACY_STATUS[n]
}

const daysInMonth = (year, month) => new Date(year, month + 1, 0).getDate()
const isWeekend = (year, month, day) => {
  const wd = new Date(year, month, day).getDay()
  return wd === 0 || wd === 6 // Sun or Sat
}

const MENU_WIDTH = 190
const MENU_HEIGHT = 290
const BULK_MENU_WIDTH = 230
const BULK_MENU_HEIGHT = 230
const ACCESS_MENU_WIDTH = 260
const ACCESS_MENU_HEIGHT = 300

// ── Backdate access helpers (India dates, "YYYY-MM-DD") ──
const istToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const addDaysYmd = (s, n) => {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}
// Same rules as the server: week = today + 6 days before, month = 1st of this month → today
const accessRange = (scope) => {
  const t = istToday()
  return { fromDate: scope === 'week' ? addDaysYmd(t, -6) : `${t.slice(0, 8)}01`, toDate: t }
}
const fmtYmd = (s) => {
  if (!s) return ''
  const [, m, d] = s.split('-').map(Number)
  return `${d} ${MONTH_FULL[m - 1].slice(0, 3)}`
}
const fmtExpiry = (iso) => {
  const d = new Date(iso)
  return isNaN(d) ? '' : d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' })
}
const ACCESS_VALIDITY = [1, 3, 7]

// Leave requests (asked by staff, approved by their manager or here)
const LEAVE_TYPE_NAMES = { casual: 'Casual', sick: 'Sick', earned: 'Earned', unpaid: 'Unpaid', other: 'Other' }
const fmtLeaveDay = (s) => { const [y, m, d] = String(s || '').split('-').map(Number); return y ? `${WEEKDAY[new Date(y, m - 1, d).getDay()]} ${d} ${MONTH_FULL[m - 1].slice(0, 3)}` : '' }
const fmtLeaveRange = (l) => (l.fromDate === l.toDate ? fmtLeaveDay(l.fromDate) : `${fmtLeaveDay(l.fromDate)} – ${fmtLeaveDay(l.toDate)}`)

const Attendance = () => {
  const navigate = useNavigate()
  const { getToken } = useAuth()
  const today = new Date()

  const [staff, setStaff] = useState([])
  const [attendance, setAttendance] = useState([]) // raw docs for the month
  const [holidays, setHolidays] = useState([])      // holiday docs for the month
  const [year, setYear] = useState(today.getFullYear())
  const [month, setMonth] = useState(today.getMonth())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [savingKey, setSavingKey] = useState(null) // `${staffId}-${day}`
  const [bulkSaving, setBulkSaving] = useState(null) // staffId whose whole month is being saved
  const [toast, setToast] = useState(null)
  const [menu, setMenu] = useState(null) // { staffId, projectId?, day, top, left } — the open status dropdown
  const [projects, setProjects] = useState([])         // projects running this month
  const [projectAtt, setProjectAtt] = useState([])     // project sheets for the month
  const [view, setView] = useState('all')              // 'all' | 'office' | projectId
  const [access, setAccess] = useState([])             // active backdate-access grants
  const [accessSaving, setAccessSaving] = useState(null) // staffId being granted/revoked
  const [accessDays, setAccessDays] = useState(3)      // how long a new grant lasts
  const menuRef = useRef(null)
  const [leaveReqs, setLeaveReqs] = useState([])   // pending leave requests
  const [leaveOpen, setLeaveOpen] = useState(true)
  const [leaveBusy, setLeaveBusy] = useState(null)

  // staffId → active grant
  const accessMap = useMemo(() => {
    const map = {}
    const now = Date.now()
    access.forEach(g => { if (new Date(g.expiresAt).getTime() > now) map[String(g.staffId)] = g })
    return map
  }, [access])

  const showToast = (type, msg) => {
    setToast({ type, msg })
    setTimeout(() => setToast(null), 2600)
  }

  const dim = daysInMonth(year, month)
  const dayList = useMemo(() => Array.from({ length: dim }, (_, i) => i + 1), [dim])

  // Fast lookup: staffId → { day → status }
  const attMap = useMemo(() => {
    const map = {}
    attendance.forEach(rec => {
      const days = {}
      const src = rec.days || {}
      Object.keys(src).forEach(k => {
        const status = normalizeStatus(src[k])
        if (status) days[k] = status
      })
      map[rec.staffId] = days
    })
    return map
  }, [attendance])

  // Fast lookup: `${staffId}_${projectId}` → { day → { status, at, by } }
  const projMap = useMemo(() => {
    const map = {}
    projectAtt.forEach(rec => { map[`${rec.staffId}_${rec.projectId}`] = rec.days || {} })
    return map
  }, [projectAtt])

  // Project rows per staff member: projects they're assigned to, plus any project
  // they still have attendance on this month (e.g. removed from the team later)
  const projectsByStaff = useMemo(() => {
    const out = {}
    projects.forEach(p => {
      // Assigned staff, unless they join after this month or left before it
      const first = ymd(year, month, 1)
      const last = ymd(year, month, new Date(year, month + 1, 0).getDate())
      const ids = new Set((p.assignedStaff || []).map(String).filter(id => {
        const r = memberRange(p, id)
        return (!r.start || r.start <= last) && (!r.end || r.end >= first)
      }))
      projectAtt.forEach(rec => {
        if (String(rec.projectId) === String(p._id) && Object.keys(rec.days || {}).length) ids.add(String(rec.staffId))
      })
      ids.forEach(id => { (out[id] = out[id] || []).push(p) })
    })
    Object.values(out).forEach(list => list.sort((a, b) => String(a.loginTime || '99').localeCompare(String(b.loginTime || '99'))))
    return out
  }, [projects, projectAtt, year, month])

  const holidaySet = useMemo(() => {
    const s = new Set()
    holidays.forEach(h => s.add(h.day))
    return s
  }, [holidays])

  // Working days of the month = not a weekend and not a holiday
  const workingDays = useMemo(
    () => dayList.filter(d => !isWeekend(year, month, d) && !holidaySet.has(d)),
    [dayList, year, month, holidaySet]
  )

  // True when every working day is Present on the office row AND on every project the person is on
  const isFullMonthPresent = (staffId) => {
    const days = attMap[staffId] || {}
    const officeFull = workingDays.length > 0 && workingDays.every(d => days[String(d)] === 'present')
    if (!officeFull) return false
    return (projectsByStaff[String(staffId)] || []).every(p =>
      projectWorkingDays(p, staffId).length === 0 || isProjectFullMonth(staffId, p))
  }

  // Working days for a project row = office working days that fall inside the project's dates
  // (and inside the person's billed from / to, when staffId is given)
  const projectWorkingDays = (p, staffId) => {
    const { start, end } = staffId !== undefined ? memberRange(p, staffId) : { start: dateOnly(p.startDate), end: dateOnly(p.endDate) }
    return workingDays.filter(d => {
      const dstr = ymd(year, month, d)
      return (!start || dstr >= start) && (!end || dstr <= end)
    })
  }

  // True when every project working day is Present or Late (a late login still counts as attended)
  const isProjectFullMonth = (staffId, p) => {
    const days = projMap[`${staffId}_${p._id}`] || {}
    const wd = projectWorkingDays(p, staffId)
    return wd.length > 0 && wd.every(d => ['present', 'late'].includes(days[String(d)]?.status))
  }

  const fetchStaff = useCallback(async () => {
    const token = await getToken()
    const res = await fetch(`${API_BASE}/staff/all`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    })
    if (!res.ok) throw new Error(`Failed to fetch staff (${res.status})`)
    const data = await res.json()
    if (Array.isArray(data)) return data
    if (Array.isArray(data.staff)) return data.staff
    if (Array.isArray(data.data)) return data.data
    return []
  }, [getToken])

  const fetchMonth = useCallback(async (y, m) => {
    const token = await getToken()
    const res = await fetch(`${API_BASE}/attendance/month?year=${y}&month=${m}`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    })
    if (!res.ok) throw new Error(`Failed to fetch attendance (${res.status})`)
    return res.json()
  }, [getToken])

  const staffLoaded = useRef(false)
  useEffect(() => {
    let cancelled = false
    const load = async () => {
      setLoading(true)
      setError('')
      setMenu(null)
      try {
        // The staff list is loaded once; changing month only loads that month's attendance
        const [staffData, monthData] = await Promise.all([staffLoaded.current ? null : fetchStaff(), fetchMonth(year, month)])
        if (cancelled) return
        if (staffData) { setStaff(staffData); staffLoaded.current = true }
        setAttendance(monthData.attendance || [])
        setHolidays(monthData.holidays || [])
        setProjects(monthData.projects || [])
        setProjectAtt(monthData.projectAttendance || [])
        setAccess(monthData.access || [])
      } catch (err) {
        if (!cancelled) setError(err.message)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    load()
    return () => { cancelled = true }
  }, [year, month, fetchStaff, fetchMonth])

  // ── Leave requests waiting for a decision ──
  const loadLeaveReqs = useCallback(async () => {
    try {
      const token = await getToken()
      const res = await fetch(`${API_BASE}/attendance/leaves?status=pending`, { headers: { Authorization: `Bearer ${token}` } })
      if (!res.ok) return
      const data = await res.json()
      setLeaveReqs(Array.isArray(data) ? data : [])
    } catch { /* the panel just stays empty */ }
  }, [getToken])
  useEffect(() => { loadLeaveReqs() }, [loadLeaveReqs, year, month])

  const decideLeaveReq = async (l, decision) => {
    if (leaveBusy) return
    let note = ''
    if (decision === 'rejected') {
      note = window.prompt(`Why are you rejecting ${l.staffName}'s leave for ${fmtLeaveRange(l)}?`)
      if (note === null) return
    } else if (!window.confirm(`Approve ${l.staffName}'s ${LEAVE_TYPE_NAMES[l.leaveType] || ''} leave for ${fmtLeaveRange(l)}${l.halfDay ? ' (half day)' : ''}?\n\nThose working days will be marked ${l.halfDay ? 'Half Day' : 'Leave'}.`)) return
    setLeaveBusy(l._id)
    try {
      const token = await getToken()
      const res = await fetch(`${API_BASE}/attendance/leaves/${l._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ decision, note }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not save')
      setLeaveReqs(list => list.filter(x => x._id !== l._id))
      if (decision === 'approved') {
        const monthData = await fetchMonth(year, month) // show the new Leave marks
        setAttendance(monthData.attendance || [])
      }
      showToast('success', `${decision === 'approved' ? 'Approved' : 'Rejected'} ${l.staffName}'s leave`)
    } catch (err) {
      showToast('error', err.message || 'Something went wrong')
      loadLeaveReqs()
    } finally {
      setLeaveBusy(null)
    }
  }

  // ── Shadows ──
  // While Deepak shadows Simrat on a project, both can mark that project and BOTH rows show the better
  // of the two marks each day (the server works this out). So saving one row can change the other —
  // after a project save the month's project attendance is reloaded so both rows are up to date.
  const hasShadows = projects.some(p => (p.shadows || []).length > 0)
  const reloadProjectAtt = async () => {
    if (!hasShadows) return
    try {
      const monthData = await fetchMonth(year, month)
      setProjectAtt(monthData.projectAttendance || [])
    } catch { /* keep current view */ }
  }

  // ── Close the dropdown on outside click, Escape, scroll or resize ──
  useEffect(() => {
    if (!menu) return
    const onMouseDown = (e) => {
      if (e.target.closest?.('[data-bulk-trigger]')) return // the ⋯ button toggles itself
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenu(null)
    }
    const onKey = (e) => { if (e.key === 'Escape') setMenu(null) }
    const close = () => setMenu(null)
    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('keydown', onKey)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [menu])

  // ── Open the status dropdown under the clicked cell ──
  // Holidays and weekends can be clicked too — to mark someone who worked that day
  const openMenu = (e, staffId, day, projectId = null) => {
    if (bulkSaving === staffId || (projectId && bulkSaving === `${staffId}_${projectId}`)) return
    const rect = e.currentTarget.getBoundingClientRect()
    const left = Math.min(
      Math.max(8, rect.left + rect.width / 2 - MENU_WIDTH / 2),
      window.innerWidth - MENU_WIDTH - 8
    )
    const fitsBelow = rect.bottom + 6 + MENU_HEIGHT < window.innerHeight
    const top = fitsBelow ? rect.bottom + 6 : Math.max(8, rect.top - 6 - MENU_HEIGHT)
    setMenu({ staffId, projectId, day, top, left })
  }

  // ── Open the ⋯ menu on a project row ──
  const openBulkMenu = (e, staffId, projectId) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const left = Math.min(Math.max(8, rect.left), window.innerWidth - BULK_MENU_WIDTH - 8)
    const fitsBelow = rect.bottom + 6 + BULK_MENU_HEIGHT < window.innerHeight
    const top = fitsBelow ? rect.bottom + 6 : Math.max(8, rect.top - 6 - BULK_MENU_HEIGHT)
    setMenu({ kind: 'bulk', staffId, projectId, top, left })
  }

  // ── Open the past-day access menu under a staff name ──
  const openAccessMenu = (e, staffId) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const left = Math.min(Math.max(8, rect.left), window.innerWidth - ACCESS_MENU_WIDTH - 8)
    const fitsBelow = rect.bottom + 6 + ACCESS_MENU_HEIGHT < window.innerHeight
    const top = fitsBelow ? rect.bottom + 6 : Math.max(8, rect.top - 6 - ACCESS_MENU_HEIGHT)
    setMenu({ kind: 'access', staffId, top, left })
  }

  const staffName = (staffId) => {
    const s = staff.find(x => x._id === staffId)
    return s ? `${s.firstName} ${s.lastName}` : 'this staff member'
  }

  // ── Let a staff member mark past days (last week or this month) ──
  const grantAccess = async (staffId, scope) => {
    setMenu(null)
    setAccessSaving(staffId)
    try {
      const token = await getToken()
      const res = await fetch(`${API_BASE}/attendance/access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ staffId, scope, validDays: accessDays }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not give access')
      setAccess(list => [...list.filter(g => String(g.staffId) !== String(staffId)), data])
      showToast('success', `${staffName(staffId)} can mark ${fmtYmd(data.fromDate)} – ${fmtYmd(data.toDate)} until ${fmtExpiry(data.expiresAt)}`)
    } catch (err) {
      showToast('error', err.message || 'Something went wrong')
    } finally {
      setAccessSaving(null)
    }
  }

  // ── Take the access away ──
  const revokeAccess = async (staffId) => {
    setMenu(null)
    setAccessSaving(staffId)
    try {
      const token = await getToken()
      const res = await fetch(`${API_BASE}/attendance/access/${staffId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok && res.status !== 404) throw new Error(data.error || 'Could not revoke access')
      setAccess(list => list.filter(g => String(g.staffId) !== String(staffId)))
      showToast('success', `Past-day access removed for ${staffName(staffId)}`)
    } catch (err) {
      showToast('error', err.message || 'Something went wrong')
    } finally {
      setAccessSaving(null)
    }
  }

  // ── Save one day's status (status = null clears the day) ──
  const setDayStatus = async (staffId, day, next) => {
    setMenu(null)
    const cur = attMap[staffId]?.[String(day)]
    if ((cur || null) === next) return
    const key = `${staffId}-${day}`
    setSavingKey(key)

    // optimistic update
    const prev = attendance
    setAttendance(recs => {
      const idx = recs.findIndex(r => r.staffId === staffId)
      if (idx > -1) {
        const copy = [...recs]
        const days = { ...(copy[idx].days || {}) }
        if (next === null) delete days[String(day)]
        else days[String(day)] = next
        copy[idx] = { ...copy[idx], days }
        return copy
      }
      return [...recs, { staffId, year, month, days: next === null ? {} : { [String(day)]: next } }]
    })

    try {
      const token = await getToken()
      const res = await fetch(`${API_BASE}/attendance/mark`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ staffId, year, month, day, status: next }),
      })
      if (!res.ok) throw new Error('Failed to save')
      const saved = await res.json()
      setAttendance(recs => {
        const idx = recs.findIndex(r => r.staffId === staffId)
        if (idx > -1) { const copy = [...recs]; copy[idx] = saved; return copy }
        return [...recs, saved]
      })
    } catch (err) {
      setAttendance(prev)
      showToast('error', err.message || 'Something went wrong')
    } finally {
      setSavingKey(null)
    }
  }

  // ── Mark (or clear) Present for the whole month: office row + every project the person is on ──
  // checked = true  → every working day becomes Present (office and all assigned projects)
  // checked = false → every Present day is cleared (office and all assigned projects; Late logins are kept)
  const markWholeMonth = async (staffId, checked) => {
    if (bulkSaving) return
    const days = attMap[staffId] || {}
    const s = staff.find(x => x._id === staffId)
    const name = s ? `${s.firstName} ${s.lastName}` : 'this staff member'
    const monthName = `${MONTH_FULL[month]} ${year}`
    const next = checked ? 'present' : null
    const staffProjects = projectsByStaff[String(staffId)] || []

    // What changes on the office row
    const officeTargets = checked
      ? workingDays.filter(d => days[String(d)] !== 'present')
      : workingDays.filter(d => days[String(d)] === 'present')
    const officeOthers = checked ? officeTargets.filter(d => days[String(d)]).length : 0

    // What changes on each project row (only days the project is running)
    let projectOthers = 0
    const projectJobs = staffProjects.map(p => {
      const pdays = projMap[`${staffId}_${p._id}`] || {}
      const statusOf = (d) => pdays[String(d)]?.status
      const pDays = projectWorkingDays(p, staffId)
      const targets = checked
        ? pDays.filter(d => !['present', 'late'].includes(statusOf(d)))
        : pDays.filter(d => statusOf(d) === 'present')
      if (checked) projectOthers += targets.filter(d => statusOf(d)).length
      return { project: p, targets }
    }).filter(j => j.targets.length > 0)

    if (!officeTargets.length && !projectJobs.length) return

    const projectNote = staffProjects.length
      ? ` and ${staffProjects.length === 1 ? `the project ${staffProjects[0].projectName}` : `all ${staffProjects.length} assigned projects`}`
      : ''
    if (checked) {
      const others = officeOthers + projectOthers
      if (others > 0 && !window.confirm(
        `${others} day(s) for ${name} already have another status (Absent, Leave, WFH or Half Day).\n\nOverwrite them with Present for all of ${monthName} (office${projectNote})?`
      )) return
    } else {
      if (!window.confirm(`Clear Present for ${name} in ${monthName} (office${projectNote})?\n\nLate logins on projects are kept.`)) return
    }

    setMenu(null)
    setBulkSaving(staffId)

    // optimistic update — office
    if (officeTargets.length) {
      setAttendance(recs => {
        const idx = recs.findIndex(r => String(r.staffId) === String(staffId))
        const base = idx > -1 ? recs[idx] : { staffId, year, month, days: {} }
        const nextDays = { ...(base.days || {}) }
        officeTargets.forEach(d => {
          if (next === null) delete nextDays[String(d)]
          else nextDays[String(d)] = next
        })
        const updated = { ...base, days: nextDays }
        if (idx > -1) { const copy = [...recs]; copy[idx] = updated; return copy }
        return [...recs, updated]
      })
    }
    // optimistic update — projects
    if (projectJobs.length) {
      setProjectAtt(recs => {
        let copy = [...recs]
        projectJobs.forEach(({ project, targets }) => {
          const idx = copy.findIndex(r => String(r.staffId) === String(staffId) && String(r.projectId) === String(project._id))
          const base = idx > -1 ? copy[idx] : { staffId, projectId: project._id, year, month, days: {} }
          const nextDays = { ...(base.days || {}) }
          targets.forEach(d => {
            if (next === null) delete nextDays[String(d)]
            else nextDays[String(d)] = { ...(nextDays[String(d)] || {}), status: next, by: 'admin' }
          })
          const updated = { ...base, days: nextDays }
          if (idx > -1) copy[idx] = updated
          else copy = [...copy, updated]
        })
        return copy
      })
    }

    const send = async (url, body, token) => {
      const res = await fetch(`${API_BASE}${url}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      })
      const saved = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(saved.error || 'Failed to save')
      return saved
    }

    try {
      const token = await getToken()
      // Office and every project are separate records, so they can save at the same time
      const [officeResult, ...projectResults] = await Promise.allSettled([
        officeTargets.length
          ? send('/attendance/mark-month', { staffId, year, month, days: officeTargets, status: next }, token)
          : Promise.resolve(null),
        ...projectJobs.map(({ project, targets }) =>
          send('/attendance/project-mark-month', { staffId, projectId: project._id, year, month, days: targets, status: next }, token)),
      ])

      const failedParts = []
      if (officeResult.status === 'fulfilled' && officeResult.value) {
        const saved = officeResult.value
        setAttendance(recs => {
          const idx = recs.findIndex(r => String(r.staffId) === String(staffId))
          if (idx > -1) { const copy = [...recs]; copy[idx] = saved; return copy }
          return [...recs, saved]
        })
      } else if (officeResult.status === 'rejected') {
        failedParts.push('office')
      }

      const savedProjects = []
      projectResults.forEach((r, i) => {
        if (r.status === 'fulfilled') savedProjects.push(r.value)
        else failedParts.push(projectJobs[i].project.projectName)
      })
      if (savedProjects.length) {
        setProjectAtt(recs => {
          let copy = [...recs]
          savedProjects.forEach(saved => {
            const idx = copy.findIndex(r => String(r.staffId) === String(saved.staffId) && String(r.projectId) === String(saved.projectId))
            if (idx > -1) copy[idx] = saved
            else copy = [...copy, saved]
          })
          return copy
        })
        await reloadProjectAtt() // the people they shadow change too
      }

      if (failedParts.length) {
        // Reload so the grid matches what the server actually saved
        try {
          const monthData = await fetchMonth(year, month)
          setAttendance(monthData.attendance || [])
          setProjectAtt(monthData.projectAttendance || [])
        } catch { /* keep current view */ }
        showToast('error', `Could not save: ${failedParts.join(', ')} — please try again`)
      } else {
        showToast('success', checked
          ? `${name} marked Present for all of ${monthName}${projectJobs.length ? ' (office + projects)' : ''}`
          : `Cleared Present for ${name} in ${monthName}`)
      }
    } catch (err) {
      try {
        const monthData = await fetchMonth(year, month)
        setAttendance(monthData.attendance || [])
        setProjectAtt(monthData.projectAttendance || [])
      } catch { /* keep current view */ }
      showToast('error', `${err.message || 'Could not save'} — please try again`)
    } finally {
      setBulkSaving(null)
    }
  }

  // ── Mark (or clear) Present on a project for every working day of the month ──
  // checked = true  → every project working day without Present/Late becomes Present
  // checked = false → every Present day is cleared (Late logins are kept)
  const markProjectMonth = async (staffId, project, checked) => {
    if (bulkSaving) return
    const projectId = project._id
    const bulkKey = `${staffId}_${projectId}`
    const days = projMap[bulkKey] || {}
    const s = staff.find(x => x._id === staffId)
    const name = s ? `${s.firstName} ${s.lastName}` : 'this staff member'
    const monthName = `${MONTH_FULL[month]} ${year}`
    const statusOf = (d) => days[String(d)]?.status
    const pDays = projectWorkingDays(project, staffId)

    let targets
    let next
    if (checked) {
      next = 'present'
      targets = pDays.filter(d => !['present', 'late'].includes(statusOf(d)))
      if (!targets.length) { setMenu(null); return }
      const others = targets.filter(d => statusOf(d)).length
      if (others > 0 && !window.confirm(
        `${others} day(s) for ${name} on ${project.projectName} already have another status (Absent, Leave or Half Day).\n\nOverwrite them with Present for ${monthName}?`
      )) return
    } else {
      next = null
      targets = pDays.filter(d => statusOf(d) === 'present')
      if (!targets.length) { setMenu(null); return }
      if (!window.confirm(
        `Clear Present from ${targets.length} day(s) for ${name} on ${project.projectName} in ${monthName}?\n\nLate logins are kept.`
      )) return
    }

    setMenu(null)
    setBulkSaving(bulkKey)

    // optimistic update
    setProjectAtt(recs => {
      const idx = recs.findIndex(r => String(r.staffId) === String(staffId) && String(r.projectId) === String(projectId))
      const base = idx > -1 ? recs[idx] : { staffId, projectId, year, month, days: {} }
      const nextDays = { ...(base.days || {}) }
      targets.forEach(d => {
        if (next === null) delete nextDays[String(d)]
        else nextDays[String(d)] = { ...(nextDays[String(d)] || {}), status: next, by: 'admin' }
      })
      const updated = { ...base, days: nextDays }
      if (idx > -1) { const copy = [...recs]; copy[idx] = updated; return copy }
      return [...recs, updated]
    })

    try {
      const token = await getToken()
      // All days in one request
      const res = await fetch(`${API_BASE}/attendance/project-mark-month`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ staffId, projectId, year, month, days: targets, status: next }),
      })
      const saved = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(saved.error || 'Failed to save')
      setProjectAtt(recs => {
        const idx = recs.findIndex(r => String(r.staffId) === String(staffId) && String(r.projectId) === String(projectId))
        if (idx > -1) { const copy = [...recs]; copy[idx] = saved; return copy }
        return [...recs, saved]
      })
      await reloadProjectAtt() // the person they shadow changes too
      showToast('success', checked
        ? `${name} marked Present on ${project.projectName} for ${monthName}`
        : `Cleared Present for ${name} on ${project.projectName}`)
    } catch (err) {
      // Nothing was saved — reload so the grid matches the server again
      try {
        const monthData = await fetchMonth(year, month)
        setProjectAtt(monthData.projectAttendance || [])
      } catch { /* keep current view */ }
      showToast('error', `${err.message || 'Could not save'} — please try again`)
    } finally {
      setBulkSaving(null)
    }
  }

  // ── Take a person off a project ──
  // They leave the project's team, and their attendance on it from this month onward
  // is deleted. Earlier months stay as they were (already billed).
  const removeFromProject = async (staffId, project) => {
    if (bulkSaving) return
    const s = staff.find(x => x._id === staffId)
    const name = s ? `${s.firstName} ${s.lastName}` : 'this staff member'
    const monthName = `${MONTH_FULL[month]} ${year}`
    if (!window.confirm(
      `Remove ${name} from ${project.projectName}?\n\n` +
      `• They will no longer be on this project's team.\n` +
      `• Their attendance on ${project.projectName} from ${monthName} onward will be deleted.\n` +
      `• Earlier months are kept as they are.`
    )) return

    const projectId = project._id
    const bulkKey = `${staffId}_${projectId}`
    setMenu(null)
    setBulkSaving(bulkKey)
    try {
      const token = await getToken()
      const res = await fetch(`${API_BASE}/project/remove-staff/${projectId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ staffId, fromYear: year, fromMonth: month }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || data.error || 'Could not remove from project')
      const updated = data.project || {}
      setProjects(list => list.map(p => (String(p._id) === String(projectId)
        ? { ...p, assignedStaff: updated.assignedStaff || (p.assignedStaff || []).filter(id => String(id) !== String(staffId)) }
        : p)))
      setProjectAtt(recs => recs.filter(r => !(String(r.staffId) === String(staffId) && String(r.projectId) === String(projectId))))
      // The Project Tracker caches projects in this tab — make it reload fresh data
      try { sessionStorage.removeItem('local_project_data_cache') } catch { /* ignore */ }
      showToast('success', `${name} removed from ${project.projectName}`)
    } catch (err) {
      showToast('error', err.message || 'Something went wrong')
    } finally {
      setBulkSaving(null)
    }
  }

  // ── Save one project day (status = null clears the day) ──
  const setProjectDayStatus = async (staffId, projectId, day, next) => {
    setMenu(null)
    const k = `${staffId}_${projectId}`
    const cur = projMap[k]?.[String(day)]?.status
    if ((cur || null) === next) return
    const key = `${staffId}-${projectId}-${day}`
    setSavingKey(key)

    const prev = projectAtt
    setProjectAtt(recs => {
      const idx = recs.findIndex(r => String(r.staffId) === String(staffId) && String(r.projectId) === String(projectId))
      const base = idx > -1 ? recs[idx] : { staffId, projectId, year, month, days: {} }
      const days = { ...(base.days || {}) }
      if (next === null) delete days[String(day)]
      else days[String(day)] = { ...(days[String(day)] || {}), status: next, by: 'admin' }
      const updated = { ...base, days }
      if (idx > -1) { const copy = [...recs]; copy[idx] = updated; return copy }
      return [...recs, updated]
    })

    try {
      const token = await getToken()
      const res = await fetch(`${API_BASE}/attendance/project-mark`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ staffId, projectId, year, month, day, status: next }),
      })
      const saved = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(saved.error || 'Failed to save')
      setProjectAtt(recs => {
        const idx = recs.findIndex(r => String(r.staffId) === String(staffId) && String(r.projectId) === String(projectId))
        if (idx > -1) { const copy = [...recs]; copy[idx] = saved; return copy }
        return [...recs, saved]
      })
      await reloadProjectAtt() // the person they shadow changes too
    } catch (err) {
      setProjectAtt(prev)
      showToast('error', err.message || 'Something went wrong')
    } finally {
      setSavingKey(null)
    }
  }

  // ── Toggle a company-wide holiday for a day ──
  const handleToggleHoliday = async (day) => {
    if (isWeekend(year, month, day)) return
    const isHol = holidaySet.has(day)
    const prev = holidays
    // optimistic update
    if (isHol) setHolidays(hs => hs.filter(h => h.day !== day))
    else setHolidays(hs => [...hs, { year, month, day, label: 'Holiday' }])

    try {
      const token = await getToken()
      const res = await fetch(`${API_BASE}/attendance/holiday`, {
        method: isHol ? 'DELETE' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ year, month, day }),
      })
      if (!res.ok) throw new Error('Failed to update holiday')
      const data = await res.json()
      if (!isHol && data?._id) {
        setHolidays(hs => hs.map(h => (h.day === day && !h._id ? data : h)))
      }
      showToast('success', isHol ? `Removed holiday on ${day}` : `Marked ${day} as holiday for all`)
    } catch (err) {
      setHolidays(prev)
      showToast('error', err.message || 'Something went wrong')
    }
  }

  // ── Per-staff count of each status this month (weekends & holidays excluded) ──
  const countsFor = (staffId) => {
    const counts = { present: 0, absent: 0, wfh: 0, leave: 0, halfday: 0 }
    const days = attMap[staffId] || {}
    Object.keys(days).forEach(dStr => {
      const d = Number(dStr)
      // Weekends and holidays count only when someone was marked on them (they worked)
      if (counts[days[dStr]] !== undefined) counts[days[dStr]] += 1
    })
    return counts
  }

  // Project row totals. Present counts on-time and late logins; the WFH column shows "—".
  const projectCountsFor = (staffId, projectId) => {
    const counts = { present: 0, late: 0, absent: 0, leave: 0, halfday: 0 }
    const days = projMap[`${staffId}_${projectId}`] || {}
    Object.keys(days).forEach(dStr => {
      const d = Number(dStr)
      // Weekends and holidays count only when someone was marked on them (they worked)
      const st = days[dStr]?.status
      if (counts[st] !== undefined) counts[st] += 1
    })
    return counts
  }

  // Sticky position of each total column from the right edge
  const totalColStyle = (idx) => ({
    right: (STATUS_ORDER.length - 1 - idx) * TOTAL_COL_WIDTH,
    width: TOTAL_COL_WIDTH,
    minWidth: TOTAL_COL_WIDTH,
    maxWidth: TOTAL_COL_WIDTH,
  })

  // Banner figures for the month (office + project rows; weekends left out)
  const monthKpi = useMemo(() => {
    let workingDays = 0
    for (let d = 1; d <= dim; d++) if (!isWeekend(year, month, d) && !holidaySet.has(d)) workingDays++
    let present = 0, leave = 0, absent = 0
    const tally = (status) => {
      if (status === 'present' || status === 'late' || status === 'wfh') present++
      else if (status === 'leave') leave++
      else if (status === 'absent') absent++
    }
    // Marked weekends count too (someone worked on a Saturday / Sunday)
    Object.values(attMap).forEach(days => Object.values(days).forEach(st => tally(st)))
    projectAtt.forEach(rec => Object.values(rec.days || {}).forEach(v => tally(v && v.status)))
    return { workingDays, present, leave, absent }
  }, [dim, year, month, holidaySet, attMap, projectAtt])
  const isToday = (day) => year === today.getFullYear() && month === today.getMonth() && day === today.getDate()

const goPrev = () => { if (bulkSaving) return; if (month === 0) { setMonth(11); setYear(y => y - 1) } else setMonth(m => m - 1) }
const goNext = () => { if (bulkSaving) return; if (month === 11) { setMonth(0); setYear(y => y + 1) } else setMonth(m => m + 1) }

  const menuProject = menu?.projectId ? projects.find(p => String(p._id) === String(menu.projectId)) : null
  const menuCurrent = menu
    ? (menu.projectId
        ? projMap[`${menu.staffId}_${menu.projectId}`]?.[String(menu.day)]?.status
        : attMap[menu.staffId]?.[String(menu.day)])
    : undefined
  const menuStaff = menu ? staff.find(s => s._id === menu.staffId) : null
  const menuOrder = menu?.projectId ? PROJECT_ORDER : STATUS_ORDER
  const menuMeta = menu?.projectId ? PROJECT_META : STATUS_META
  const pickStatus = (key) => (menu.projectId
    ? setProjectDayStatus(menu.staffId, menu.projectId, menu.day, key)
    : setDayStatus(menu.staffId, menu.day, key))

  // Which staff / rows to show for the selected view
  const viewProject = view !== 'all' && view !== 'office' ? projects.find(p => String(p._id) === view) : null
  const visibleStaff = viewProject
    ? staff.filter(s => (projectsByStaff[s._id] || []).some(p => String(p._id) === view))
    : staff

  return (
    <div className="att-page">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
        * { box-sizing: border-box; }
        .att-page {
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif; color: #0f172a;
          width: 100%; min-height: 100vh; background: #f8fafc;
          padding: clamp(16px, 2.2vw, 32px) clamp(14px, 2.4vw, 36px) 60px;
        }
        .att-head {
          display: flex; align-items: flex-end; justify-content: space-between;
          gap: 18px; margin-bottom: 22px; flex-wrap: wrap;
        }
        .att-eyebrow { font-size: 12px; font-weight: 700; letter-spacing: 1.4px; text-transform: uppercase; color: #4f46e5; margin-bottom: 6px; }
        .att-title { font-size: clamp(26px, 2.4vw, 34px); font-weight: 800; color: #0f172a; margin: 0 0 8px; letter-spacing: -0.8px; }
        .att-sub { font-size: 14px; color: #64748b; margin: 0; line-height: 1.7; max-width: 900px; }
        .att-sub b { color: #475569; }

        .att-nav { display: inline-flex; align-items: center; gap: 12px; flex-wrap: wrap; }
        .att-month-box {
          display: inline-flex; align-items: center; height: 46px; background: #fff;
          border: 1px solid #cbd5e1; border-radius: 12px; box-shadow: 0 1px 2px rgba(15,23,42,0.05); overflow: hidden;
        }
        .att-nav-btn {
          width: 44px; height: 100%; border: none; background: transparent; color: #64748b;
          font-size: 18px; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; transition: background 0.15s, color 0.15s;
        }
        .att-nav-btn:hover { background: #f4f4f5; }
        .att-nav-btn:disabled { opacity: 0.4; cursor: not-allowed; }
        .att-month-label {
          font-size: 16px; font-weight: 700; color: #0f172a; min-width: 172px; text-align: center; padding: 0 12px;
          border-left: 1px solid #e2e8f0; border-right: 1px solid #e2e8f0; height: 100%; display: flex; align-items: center; justify-content: center;
        }
        .att-view-wrap { position: relative; display: inline-flex; }
        .att-view {
          appearance: none; -webkit-appearance: none; height: 46px; border-radius: 12px; border: 1px solid #cbd5e1; background: #fff;
          font: inherit; font-size: 15px; font-weight: 500; color: #334155; padding: 0 42px 0 16px; cursor: pointer; max-width: 260px;
          box-shadow: 0 1px 2px rgba(15,23,42,0.05); outline: none;
        }
        .att-view:focus { border-color: #4f46e5; box-shadow: 0 0 0 3px rgba(79,70,229,0.14); }
        .att-view-wrap svg { position: absolute; right: 15px; top: 50%; transform: translateY(-50%); pointer-events: none; color: #64748b; }

        /* KPI banner */
        .att-kpi {
          display: flex; align-items: center; justify-content: space-between; gap: 18px; flex-wrap: wrap;
          border-radius: 18px; padding: clamp(18px, 1.8vw, 24px) clamp(20px, 2.2vw, 30px); margin-bottom: 24px; color: #fff;
          background: linear-gradient(90deg, #1e1b4b 0%, #312e81 55%, #3730a3 100%);
          box-shadow: 0 12px 28px rgba(30,27,75,0.2);
        }
        .att-kpi-figs { display: flex; align-items: center; flex-wrap: wrap; gap: clamp(18px, 3vw, 48px); }
        .att-kpi-sep { width: 1px; height: 40px; background: rgba(99,102,241,0.55); }
        .att-kpi-label { font-size: 12px; font-weight: 600; letter-spacing: 1.4px; text-transform: uppercase; color: #c7d2fe; }
        .att-kpi-val { font-size: clamp(22px, 2vw, 28px); font-weight: 800; letter-spacing: -0.5px; margin-top: 4px; font-variant-numeric: tabular-nums; }
        .att-kpi-val.green { color: #6ee7b7; }
        .att-kpi-val.violet { color: #c4b5fd; }
        .att-kpi-val.rose { color: #fda4af; }
        .att-kpi-pill { padding: 7px 16px; border-radius: 999px; font-size: 13.5px; font-weight: 700; letter-spacing: 1px; text-transform: uppercase; background: rgba(255,255,255,0.14); border: 1px solid rgba(255,255,255,0.2); color: #e0e7ff; white-space: nowrap; }

        .att-chip { width: 22px; height: 22px; border-radius: 7px; display: inline-flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 700; border: 1px solid transparent; flex-shrink: 0; }

        .att-card {
          border-radius: 18px; border: 1px solid #e2e8f0; overflow: hidden;
          box-shadow: 0 1px 3px rgba(15,23,42,0.04); background: #fff;
        }
        /* The whole month fits the screen: columns share the width (no sideways scrolling).
           Only on small screens (phones) does the grid scroll, since 31 days can't fit there. */
        .att-scroll { overflow-x: visible; }
        .att-scroll::-webkit-scrollbar { height: 8px; }
        .att-scroll::-webkit-scrollbar-track { background: #f1f5f9; }
        .att-scroll::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 4px; }
        table.att-grid { border-collapse: separate; border-spacing: 0; white-space: nowrap; width: 100%; table-layout: fixed; }

        .name-cell {
          position: sticky; left: 0; z-index: 2; background: #fff;
          width: 172px; border-right: 1px solid #e2e8f0; border-bottom: 1px solid #f1f5f9;
          padding: 9px 10px 9px 12px; text-align: left; vertical-align: middle; overflow: hidden;
        }
        .name-cell.head { background: #f8fafc; z-index: 4; font-size: 14px; font-weight: 700; color: #1e293b; border-bottom: 1px solid #e2e8f0; }
        .name-main { font-size: 13.5px; font-weight: 700; color: #0f172a; overflow: hidden; text-overflow: ellipsis; }
        .name-meta { font-size: 11.5px; color: #94a3b8; margin-top: 2px; overflow: hidden; text-overflow: ellipsis; }

        /* "Full month present" checkbox under the staff name */
        .month-toggle {
          display: inline-flex; align-items: center; gap: 5px; margin-top: 5px;
          font-size: 10.5px; font-weight: 600; color: #6b7280; cursor: pointer;
          padding: 2px 6px 2px 3px; border-radius: 6px; user-select: none; transition: background 0.12s;
        }
        .month-toggle:hover { background: #f0fdf4; color: #16a34a; }
        .month-toggle.on { color: #16a34a; }
        .month-toggle.busy { color: #9ca3af; cursor: progress; }
        .month-toggle.disabled { cursor: not-allowed; opacity: 0.5; }
        .month-toggle input { width: 13px; height: 13px; margin: 0; accent-color: #16a34a; cursor: inherit; }

        /* Date columns share the space left after the name and total columns */
        .day-head {
          background: #fff; text-align: center; min-width: 0;
          padding: 8px 0 6px; border-bottom: 1px solid #e2e8f0; vertical-align: middle; overflow: hidden;
        }
        .day-head.weekend { background: #f1f5f9; }
        .day-head.holiday { background: #eef2ff; box-shadow: inset 1px 0 0 #e0e7ff, inset -1px 0 0 #e0e7ff; }
        .day-head.today .day-num { background: #4f46e5; color: #fff; border-radius: 6px; padding: 1px 5px; }
        .day-num { font-size: 12px; font-weight: 700; color: #1e293b; display: inline-block; }
        .day-head.weekend .day-num { color: #64748b; }
        .day-head.holiday .day-num { color: #3730a3; }
        .day-wd  { font-size: 9.5px; font-weight: 500; color: #64748b; text-transform: uppercase; margin-top: 1px; }
        .day-head.weekend .day-wd { color: #94a3b8; }
        .day-head.holiday .day-wd { color: #4f46e5; }
        .hol-btn {
          margin-top: 2px; font-size: 11px; font-weight: 600; border: none; background: transparent;
          color: #a5b4fc; cursor: pointer; padding: 0 3px; border-radius: 4px; line-height: 1.3; font-family: inherit;
        }
        .hol-btn:hover { background: #e0e7ff; color: #4338ca; text-decoration: underline; }
        .hol-btn.on { color: #4338ca; font-weight: 700; }

        .att-cell {
          text-align: center; padding: 7px 1px; min-width: 0; border-bottom: 1px solid #f1f5f9;
          font-size: 11px; font-weight: 700; vertical-align: middle; overflow: hidden;
        }
        .att-cell.weekend { background: #f8fafc; color: #cbd5e1; font-weight: 400; }
        .att-cell.holiday { background: rgba(238,242,255,0.7); box-shadow: inset 1px 0 0 #e0e7ff, inset -1px 0 0 #e0e7ff; color: #a5b4fc; }
        /* Holiday cells are clickable: ★ = holiday (nobody marked), chip with a ★ corner = worked on the holiday */
        .att-cell .box.hol-box { background: #fff; border: 1.5px dashed #a5b4fc; color: #4f46e5; position: relative; font-size: 12px; }
        .att-cell .box.hol-box:hover { background: #e0e7ff; color: #4338ca; }
        .att-cell .box.wk-box { background: #f8fafc; border: 1.5px dashed #cbd5e1; color: #cbd5e1; font-size: 12px; }
        .att-cell .box.wk-box:hover { background: #fff; border-color: #94a3b8; color: #64748b; }
        .att-cell .box.wk-box.worked { border-style: solid; font-size: 11px; }
        .att-cell .box.hol-box.worked { border-style: solid; font-size: 11px; }
        .att-cell .box.hol-box.worked::after {
          content: '★'; position: absolute; top: -6px; right: -5px; font-size: 8px; line-height: 1;
          color: #4338ca; background: #eef2ff; border-radius: 50%; padding: 1px;
        }
        .att-menu-hol { font-size: 12px; color: #4338ca; background: #eef2ff; border-radius: 8px; padding: 6px 9px; margin: 0 2px 4px; }
        .att-cell .box {
          width: calc(100% - 4px); max-width: 30px; height: 28px; border-radius: 7px; display: inline-flex;
          align-items: center; justify-content: center; border: 1px solid transparent;
          font: inherit; font-weight: 700; cursor: pointer; padding: 0; transition: box-shadow 0.12s, transform 0.12s;
        }
        .att-cell .box:hover { box-shadow: 0 0 0 2px #c7d2fe; }
        .att-cell .box:focus { outline: none; }
        .att-cell .box.open, .att-cell .box:focus-visible { box-shadow: 0 0 0 2px #818cf8; }
        .att-cell.saving { opacity: 0.4; }

        /* Total columns, fixed on the right */
        .total-cell {
          position: sticky; z-index: 2; background: #f8fafc;
          text-align: center; font-weight: 800; font-size: 13.5px; vertical-align: middle;
          padding: 8px 2px; border-bottom: 1px solid #f1f5f9;
        }
        .total-cell.first { border-left: 1px solid #e2e8f0; box-shadow: -8px 0 12px -8px rgba(15,23,42,0.15); }
        .total-cell.head { z-index: 4; padding: 8px 2px; border-bottom: 1px solid #e2e8f0; background: #f8fafc; }
        .total-head-inner { display: flex; flex-direction: column; align-items: center; gap: 3px; }
        .total-head-name { font-size: 8.5px; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.2px; white-space: normal; line-height: 1.1; text-align: center; }
        .total-zero { color: #cbd5e1; font-weight: 600; }

        /* Project rows under each staff member */
        tr.proj-row td { background: #fcfcff; }
        tr.proj-row .name-cell { background: #fcfcff; padding-left: 16px; }
        tr.proj-row .name-main { font-size: 13px; font-weight: 600; color: #3730a3; display: flex; align-items: center; gap: 6px; }
        tr.proj-row .name-main::before { content: '↳'; color: #a5b4fc; font-weight: 400; }
        tr.proj-row .name-meta { padding-left: 18px; }
        tr.proj-row .total-cell { background: #f5f5fd; font-size: 13px; }
        tr.proj-row td.att-cell.weekend { background: #f8fafc; }
        tr.has-proj > td { border-bottom-color: transparent; }
        tbody tr:hover > td.att-cell:not(.weekend):not(.holiday), tbody tr:hover > td.name-cell { background: #f8fafc; }
        .att-cell.outside { background: #fafafa; color: #e2e8f0; }
        .late-note { color: #ea580c; font-weight: 600; }

        /* ⋯ button on project rows */
        tr.proj-row .name-cell { padding-right: 32px; }
        .proj-more {
          position: absolute; right: 6px; top: 50%; transform: translateY(-50%);
          width: 26px; height: 26px; border-radius: 7px; border: 1px solid transparent;
          background: transparent; color: #6b7280; font-size: 16px; line-height: 1; font-weight: 700;
          cursor: pointer; display: inline-flex; align-items: center; justify-content: center; transition: all 0.12s;
        }
        .proj-more:hover, .proj-more.open { background: #eef2ff; border-color: #c7d2fe; color: #4338ca; }
        .proj-more:disabled { opacity: 0.35; cursor: not-allowed; }
        .proj-full { font-size: 10px; font-weight: 600; color: #16a34a; margin-top: 3px; }
        .proj-full.busy { color: #9ca3af; }

        /* Past-day access button under the staff name */
        .access-btn {
          display: flex; align-items: center; gap: 5px; margin-top: 4px; width: fit-content; max-width: 100%;
          font: inherit; font-size: 10.5px; font-weight: 600; color: #6b7280; background: transparent;
          border: 1px dashed #d1d5db; border-radius: 6px; padding: 2px 7px; cursor: pointer;
          white-space: nowrap; overflow: hidden; text-overflow: ellipsis; transition: all 0.12s;
        }
        .access-btn:hover, .access-btn.open { color: #4338ca; border-color: #a5b4fc; background: #eef2ff; }
        .access-btn.on { color: #b45309; background: #fffbeb; border: 1px solid #fde68a; }
        .access-btn.on:hover, .access-btn.on.open { background: #fef3c7; border-color: #fcd34d; color: #92400e; }
        .access-btn:disabled { opacity: 0.5; cursor: progress; }
        .access-current { font-size: 12px; color: #92400e; background: #fffbeb; border: 1px solid #fde68a; border-radius: 8px; padding: 7px 9px; margin: 0 2px 6px; line-height: 1.45; white-space: normal; }
        .access-valid { display: flex; align-items: center; gap: 6px; padding: 4px 9px 8px; font-size: 11.5px; color: #64748b; }
        .access-valid button {
          font: inherit; font-size: 11.5px; font-weight: 600; border: 1px solid #e2e8f0; background: #fff; color: #475569;
          border-radius: 999px; padding: 2px 9px; cursor: pointer;
        }
        .access-valid button.on { background: #4f46e5; border-color: #4f46e5; color: #fff; }
        .att-menu-sub { display: block; font-size: 11px; color: #94a3b8; font-weight: 500; margin-top: 1px; }

        .att-menu-item:disabled { opacity: 0.45; cursor: not-allowed; background: transparent; }
        .att-menu-note { font-size: 10.5px; color: #9ca3af; padding: 6px 8px 2px; line-height: 1.45; white-space: normal; }
        .att-view {
          height: 34px; border-radius: 9px; border: 1px solid #ececec; background: #fff;
          font: inherit; font-size: 12.5px; color: #374151; padding: 0 10px; cursor: pointer; max-width: 220px;
        }

        /* Leave requests panel */
        .lv-panel { border: 1px solid #ddd6fe; background: #faf8ff; border-radius: 16px; margin-bottom: 20px; overflow: hidden; }
        .lv-head { width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 13px 18px; border: none; background: #f5f3ff; font: inherit; font-size: 14px; color: #4c1d95; cursor: pointer; text-align: left; }
        .lv-count { display: inline-block; margin-left: 6px; padding: 2px 9px; border-radius: 999px; background: #7c3aed; color: #fff; font-size: 12px; font-weight: 700; }
        .lv-head-note { font-size: 12.5px; color: #7c3aed; }
        .lv-row { display: flex; align-items: center; gap: 16px; padding: 12px 18px; border-top: 1px solid #ede9fe; flex-wrap: wrap; }
        .lv-who { flex: 0 0 200px; min-width: 0; }
        .lv-name { font-size: 14px; font-weight: 700; color: #0f172a; }
        .lv-sub { font-size: 12px; color: #64748b; margin-top: 2px; }
        .lv-what { flex: 1 1 260px; font-size: 13.5px; color: #334155; min-width: 0; }
        .lv-reason { font-size: 12.5px; color: #64748b; font-style: italic; margin-top: 3px; overflow-wrap: anywhere; }
        .lv-acts { display: flex; gap: 8px; }
        .lv-ok, .lv-no { height: 34px; padding: 0 14px; border-radius: 9px; font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; border: 1px solid; }
        .lv-ok { background: #16a34a; border-color: #16a34a; color: #fff; }
        .lv-ok:hover { background: #15803d; }
        .lv-no { background: #fff; border-color: #fecaca; color: #b91c1c; }
        .lv-no:hover { background: #fef2f2; }
        .lv-ok:disabled, .lv-no:disabled { opacity: 0.6; cursor: wait; }

        .state, .empty {
          text-align: center; padding: 56px 20px; color: #94a3b8; font-size: 14.5px;
          background: #fff; border: 1px solid #e2e8f0; border-radius: 18px;
        }
        .err { color: #dc2626; }

        /* Status dropdown */
        .att-menu {
          position: fixed; z-index: 10000; width: ${MENU_WIDTH}px; background: #fff;
          border: 1px solid #e2e8f0; border-radius: 14px; padding: 6px;
          box-shadow: 0 16px 40px rgba(15,23,42,0.18); animation: attMenuIn 0.12s ease;
        }
        @keyframes attMenuIn { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }
        .att-menu-title { font-size: 11.5px; font-weight: 600; color: #94a3b8; padding: 5px 9px 7px; border-bottom: 1px solid #f1f5f9; margin-bottom: 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .att-menu-item {
          width: 100%; display: flex; align-items: center; gap: 10px; padding: 7px 9px;
          border: none; background: transparent; border-radius: 9px; cursor: pointer;
          font: inherit; font-size: 13.5px; color: #1e293b; text-align: left;
        }
        .att-menu-item:hover, .att-menu-item:focus-visible { background: #f8fafc; outline: none; }
        .att-menu-item.active { background: #eef2ff; color: #3730a3; font-weight: 600; }
        .att-menu-check { margin-left: auto; color: #4338ca; font-size: 12px; }
        .att-menu-clear { color: #6b7280; border-top: 1px solid #f4f4f5; margin-top: 4px; padding-top: 8px; border-radius: 0 0 8px 8px; }
        .att-menu-danger { color: #dc2626; border-top: 1px solid #f4f4f5; margin-top: 6px; padding-top: 8px; border-radius: 0 0 8px 8px; }
        .att-menu-danger:hover, .att-menu-danger:focus-visible { background: #fef2f2; }

        .att-toast {
          position: fixed; bottom: 26px; left: 50%; transform: translateX(-50%); padding: 12px 18px; border-radius: 12px;
          font-size: 13.5px; font-weight: 500; z-index: 9999; background: #0f172a; color: #fff;
          box-shadow: 0 10px 30px rgba(15,23,42,0.25); display: flex; align-items: center; gap: 8px;
        }
        .att-toast.success span { color: #6ee7b7; }
        .att-toast.error { background: #fff; color: #dc2626; border: 1px solid #fecaca; }

        @media (max-width: 720px) {
          .att-nav { width: 100%; }
          .att-month-box { flex: 1; }
          .att-month-label { flex: 1; min-width: 0; }
          .name-cell { width: 150px; }
        }
        /* Phones / narrow windows: 31 days can't fit, so the grid scrolls sideways there only */
        @media (max-width: 900px) {
          .att-scroll { overflow-x: auto; }
          table.att-grid { min-width: 980px; }
        }
      `}</style>

      <div className="att-head">
        <div>
          <div className="att-eyebrow">Attendance / {MONTH_FULL[month]} {year}</div>
          <h2 className="att-title">Staff Attendance</h2>
        </div>

        <div className="att-nav">
          {projects.length > 0 && (
            <div className="att-view-wrap">
              <select className="att-view" value={view} onChange={e => { setView(e.target.value); setMenu(null) }} aria-label="Show">
                <option value="all">Office + projects</option>
                <option value="office">Office only</option>
                {projects.map(p => (
                  <option key={p._id} value={String(p._id)}>Project: {p.projectName}</option>
                ))}
              </select>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 9l-7 7-7-7" /></svg>
            </div>
          )}
          <div className="att-month-box">
            <button className="att-nav-btn" onClick={goPrev} disabled={Boolean(bulkSaving)} aria-label="Previous month">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 19l-7-7 7-7" /></svg>
            </button>
            <div className="att-month-label">{MONTH_FULL[month]} {year}</div>
            <button className="att-nav-btn" onClick={goNext} disabled={Boolean(bulkSaving)} aria-label="Next month">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 5l7 7-7 7" /></svg>
            </button>
          </div>
        </div>
      </div>

      {!loading && !error && staff.length > 0 && (
        <div className="att-kpi">
          <div className="att-kpi-figs">
            <div>
              <div className="att-kpi-label">Total Staff</div>
              <div className="att-kpi-val">{staff.length} Member{staff.length !== 1 ? 's' : ''}</div>
            </div>
            <div className="att-kpi-sep" />
            <div>
              <div className="att-kpi-label">Working Days</div>
              <div className="att-kpi-val">{monthKpi.workingDays} Day{monthKpi.workingDays !== 1 ? 's' : ''}</div>
            </div>
            <div className="att-kpi-sep" />
            <div>
              <div className="att-kpi-label">Total Present</div>
              <div className="att-kpi-val green">{monthKpi.present} Shift{monthKpi.present !== 1 ? 's' : ''}</div>
            </div>
            {monthKpi.leave > 0 && <>
              <div className="att-kpi-sep" />
              <div>
                <div className="att-kpi-label">On Leave</div>
                <div className="att-kpi-val violet">{monthKpi.leave} Day{monthKpi.leave !== 1 ? 's' : ''}</div>
              </div>
            </>}
            {monthKpi.absent > 0 && <>
              <div className="att-kpi-sep" />
              <div>
                <div className="att-kpi-label">Absent</div>
                <div className="att-kpi-val rose">{monthKpi.absent} Day{monthKpi.absent !== 1 ? 's' : ''}</div>
              </div>
            </>}
          </div>
          <span className="att-kpi-pill">{MONTH_FULL[month]} {year}</span>
        </div>
      )}

      {/* ─── Leave requests waiting for a decision ─── */}
      {leaveReqs.length > 0 && (
        <div className="lv-panel">
          <button type="button" className="lv-head" onClick={() => setLeaveOpen(o => !o)} aria-expanded={leaveOpen}>
            <span><b>Leave requests</b> <span className="lv-count">{leaveReqs.length} waiting</span></span>
            <span className="lv-head-note">Managers can approve their team's from their own login · you can decide any of them here {leaveOpen ? '▴' : '▾'}</span>
          </button>
          {leaveOpen && leaveReqs.map(l => (
            <div key={l._id} className="lv-row">
              <div className="lv-who">
                <div className="lv-name">{l.staffName || 'Staff'}</div>
                <div className="lv-sub">{l.managerName ? `Manager: ${l.managerName}` : 'No manager — needs you'}</div>
              </div>
              <div className="lv-what">
                <div><b>{fmtLeaveRange(l)}</b>{l.halfDay ? ' · half day' : ''} · {LEAVE_TYPE_NAMES[l.leaveType] || 'Leave'} · {l.days} day{l.days === 1 ? '' : 's'}</div>
                {l.reason && <div className="lv-reason">“{l.reason}”</div>}
              </div>
              <div className="lv-acts">
                <button type="button" className="lv-ok" onClick={() => decideLeaveReq(l, 'approved')} disabled={leaveBusy === l._id}>{leaveBusy === l._id ? '…' : 'Approve'}</button>
                <button type="button" className="lv-no" onClick={() => decideLeaveReq(l, 'rejected')} disabled={leaveBusy === l._id}>Reject</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {loading ? (
        <div className="state">Loading…</div>
      ) : error ? (
        <div className="state err">{error}</div>
      ) : staff.length === 0 ? (
        <div className="empty">No staff added yet. Add staff before marking attendance.</div>
      ) : (
        <div className="att-card">
          <div className="att-scroll">
            <table className="att-grid">
              <thead>
                <tr>
                  <th className="name-cell head">Staff</th>
                  {dayList.map(day => {
                    const wknd = isWeekend(year, month, day)
                    const hol = holidaySet.has(day)
                    const wd = new Date(year, month, day).getDay()
                    return (
                      <th key={day} className={`day-head${wknd ? ' weekend' : ''}${hol ? ' holiday' : ''}${isToday(day) ? ' today' : ''}`} title={isToday(day) ? 'Today' : undefined}>
                        <div className="day-num">{day}</div>
                        <div className="day-wd">{WEEKDAY[wd].slice(0, 2)}</div>
                        {!wknd && (
                          <button
                            className={`hol-btn${hol ? ' on' : ''}`}
                            onClick={() => handleToggleHoliday(day)}
                            title={hol ? 'Holiday — click to remove it for all' : 'Mark this day as a holiday for all'}
                            aria-label={hol ? `Remove holiday on ${day}` : `Mark ${day} as holiday`}
                          >
                            {hol ? '★' : '+'}
                          </button>
                        )}
                      </th>
                    )
                  })}
                  {STATUS_ORDER.map((key, idx) => {
                    const meta = STATUS_META[key]
                    return (
                      <th
                        key={key}
                        className={`total-cell head${idx === 0 ? ' first' : ''}`}
                        style={totalColStyle(idx)}
                      >
                        <div className="total-head-inner">
                          <span className="att-chip" style={{ background: meta.bg, color: meta.color, borderColor: meta.border }}>{meta.label}</span>
                          <span className="total-head-name">{meta.name}</span>
                        </div>
                      </th>
                    )
                  })}
                </tr>
              </thead>
              <tbody>
                {visibleStaff.length === 0 && (
                  <tr>
                    <td colSpan={dayList.length + 1 + STATUS_ORDER.length} style={{ padding: '22px 16px', color: '#9ca3af', fontSize: 12.5 }}>
                      No staff on this project yet. Assign staff from the ⋯ button in the Project Tracker.
                    </td>
                  </tr>
                )}
                {visibleStaff.map(s => {
                  const days = attMap[s._id] || {}
                  const counts = countsFor(s._id)
                  const staffProjects = view === 'office'
                    ? []
                    : (projectsByStaff[s._id] || []).filter(p => !viewProject || String(p._id) === view)
                  const showOffice = !viewProject
                  const fullMonth = isFullMonthPresent(s._id)
                  const isBulk = bulkSaving === s._id
                  const toggleDisabled = Boolean(bulkSaving) || workingDays.length === 0
                  return (
                    <React.Fragment key={s._id}>
                      {showOffice && (
                        <tr className={staffProjects.length ? 'has-proj' : ''}>
                          <td className="name-cell">
                            <div className="name-main">{s.firstName} {s.lastName}</div>
                            <div className="name-meta">
                              {s.employeeId}{s.designation ? ` · ${s.designation}` : ''}
                              {staffProjects.length > 0 ? ' · Office' : ''}
                            </div>
                            <label
                              className={`month-toggle${fullMonth ? ' on' : ''}${isBulk ? ' busy' : ''}${toggleDisabled && !isBulk ? ' disabled' : ''}`}
                              title={fullMonth
                                ? `Untick to clear Present from every working day in ${MONTH_FULL[month]}`
                                : `Mark Present on every working day in ${MONTH_FULL[month]} — office and all assigned projects (weekends and holidays skipped)`}
                            >
                              <input
                                type="checkbox"
                                checked={fullMonth}
                                disabled={toggleDisabled}
                                onChange={(e) => markWholeMonth(s._id, e.target.checked)}
                              />
                              {isBulk ? 'Saving…' : 'Full month present'}
                            </label>
                            {(() => {
                              const grant = accessMap[String(s._id)]
                              const open = menu?.kind === 'access' && menu.staffId === s._id
                              const busy = accessSaving === s._id
                              return (
                                <button
                                  type="button"
                                  data-bulk-trigger
                                  className={`access-btn${grant ? ' on' : ''}${open ? ' open' : ''}`}
                                  onClick={(e) => (open ? setMenu(null) : openAccessMenu(e, s._id))}
                                  disabled={busy}
                                  title={grant
                                    ? `Can mark ${fmtYmd(grant.fromDate)} – ${fmtYmd(grant.toDate)} · access ends ${fmtExpiry(grant.expiresAt)}`
                                    : 'Let this person mark past days (last week or this month)'}
                                  aria-haspopup="menu"
                                  aria-expanded={open}
                                >
                                  ⏱ {busy ? 'Saving…' : grant ? `Can mark ${fmtYmd(grant.fromDate)} – ${fmtYmd(grant.toDate)}` : 'Past-day access'}
                                </button>
                              )
                            })()}
                          </td>
                          {dayList.map(day => {
                            const wknd = isWeekend(year, month, day)
                            const hol = holidaySet.has(day)
                            const key = `${s._id}-${day}`
                            const status = days[String(day)]
                            const meta = status ? STATUS_META[status] : null
                            const isOpen = menu && !menu.projectId && menu.staffId === s._id && menu.day === day
                            // Saturday / Sunday: click to mark if they worked (counts only when marked)
                            const off = hol || wknd
                            const offName = wknd ? (new Date(year, month, day).getDay() === 6 ? 'Saturday' : 'Sunday') : 'Holiday'
                            return (
                              <td key={day} className={`att-cell${hol ? ' holiday' : ''}${wknd && !hol ? ' weekend' : ''}${savingKey === key || isBulk ? ' saving' : ''}`}>
                                <button
                                  type="button"
                                  className={`box${isOpen ? ' open' : ''}${hol ? ' hol-box' : ''}${wknd && !hol ? ' wk-box' : ''}${off && meta ? ' worked' : ''}`}
                                  onClick={(e) => (isOpen ? setMenu(null) : openMenu(e, s._id, day))}
                                  disabled={isBulk}
                                  title={off
                                    ? (meta ? `${offName} — worked: ${meta.name} — click to change` : `${offName} — click to mark if they worked`)
                                    : (meta ? `${meta.name} — click to change` : 'Not marked — click to choose')}
                                  aria-haspopup="menu"
                                  aria-expanded={Boolean(isOpen)}
                                  style={meta ? { background: meta.bg, color: meta.color, borderColor: meta.border } : off ? undefined : { background: '#fff', color: '#cbd5e1', borderColor: '#e2e8f0' }}
                                >
                                  {meta ? meta.label : hol ? '★' : wknd ? '—' : ''}
                                </button>
                              </td>
                            )
                          })}
                          {STATUS_ORDER.map((key, idx) => (
                            <td
                              key={key}
                              className={`total-cell${idx === 0 ? ' first' : ''}`}
                              style={{ ...totalColStyle(idx), color: STATUS_META[key].color }}
                            >
                              {counts[key] > 0 ? counts[key] : <span className="total-zero">0</span>}
                            </td>
                          ))}
                        </tr>
                      )}

                      {staffProjects.map(p => {
                        const pdays = projMap[`${s._id}_${p._id}`] || {}
                        const pc = projectCountsFor(s._id, p._id)
                        const { start, end, joined } = memberRange(p, s._id)
                        const presentTotal = pc.present + pc.late
                        const totals = { present: presentTotal, absent: pc.absent, wfh: null, leave: pc.leave, halfday: pc.halfday }
                        const isPBulk = bulkSaving === `${s._id}_${p._id}` || bulkSaving === s._id
                        const pFull = isProjectFullMonth(s._id, p)
                        const bulkOpen = menu?.kind === 'bulk' && menu.staffId === s._id && String(menu.projectId) === String(p._id)
                        return (
                          <tr key={`${s._id}-${p._id}`} className="proj-row">
                            <td className="name-cell">
                              <div className="name-main" title={p.projectName}>
                                {viewProject ? `${s.firstName} ${s.lastName}` : p.projectName}
                              </div>
                              <div className="name-meta">
                                {viewProject ? `${p.projectName} · ` : ''}
                                {!p.loginTime ? 'No login time' : Number(p.lateWindowMinutes) === 0 ? 'Login any time' : `Login ${fmtTime12(p.loginTime)}`}
                                {pc.late > 0 && <span className="late-note"> · {pc.late} late</span>}
                              </div>
                              {(pFull || isPBulk) && (
                                <div className={`proj-full${isPBulk ? ' busy' : ''}`}>
                                  {isPBulk ? 'Saving…' : '✓ Full month present'}
                                </div>
                              )}
                              <button
                                type="button"
                                data-bulk-trigger
                                className={`proj-more${bulkOpen ? ' open' : ''}`}
                                onClick={(e) => (bulkOpen ? setMenu(null) : openBulkMenu(e, s._id, p._id))}
                                disabled={Boolean(bulkSaving)}
                                title="More options"
                                aria-haspopup="menu"
                                aria-expanded={bulkOpen}
                              >
                                ⋯
                              </button>
                            </td>
                            {dayList.map(day => {
                              const wknd = isWeekend(year, month, day)
                              const hol = holidaySet.has(day)
                              const key = `${s._id}-${p._id}-${day}`
                              const off = hol || wknd
                              const offName = wknd ? (new Date(year, month, day).getDay() === 6 ? 'Saturday' : 'Sunday') : 'Holiday'
                              const dstr = ymd(year, month, day)
                              const entry = pdays[String(day)]
                              if (((start && dstr < start) || (end && dstr > end)) && !entry) {
                                return <td key={day} className="att-cell outside" title={joined && dstr < start ? `On this project from ${start}` : 'Not on this project on this day'}>·</td>
                              }
                              const meta = entry ? PROJECT_META[entry.status] : null
                              const isOpen = menu && String(menu.projectId) === String(p._id) && menu.staffId === s._id && menu.day === day
                              const loggedAt = entry?.at ? ` · logged in ${fmtClock(entry.at)}` : ''
                              // Shadow pairs share their marks on this project: show whose mark this day came from
                              const otherId = entry && (entry.shadowBy || entry.shadowOf)
                              const other = otherId ? staff.find(x => String(x._id) === String(otherId)) : null
                              const otherName = other ? `${other.firstName} ${other.lastName}`.trim() : ''
                              const byWho = entry
                                ? (entry.shadowBy ? ` (marked by shadow ${otherName})`
                                    : entry.shadowOf ? ` (marked by ${otherName}, whom they shadow)`
                                    : entry.by === 'employee' ? ' (self)' : ' (admin)')
                                : ''
                              return (
                                <td key={day} className={`att-cell${hol ? ' holiday' : ''}${wknd && !hol ? ' weekend' : ''}${savingKey === key || isPBulk ? ' saving' : ''}`}>
                                  <button
                                    type="button"
                                    className={`box${isOpen ? ' open' : ''}${hol ? ' hol-box' : ''}${wknd && !hol ? ' wk-box' : ''}${off && meta ? ' worked' : ''}`}
                                    onClick={(e) => (isOpen ? setMenu(null) : openMenu(e, s._id, day, p._id))}
                                    disabled={isPBulk}
                                    title={off
                                      ? (meta ? `${offName} — ${p.projectName}: worked (${meta.name})${loggedAt} — click to change` : `${offName} — ${p.projectName}: click to mark if they worked`)
                                      : (meta ? `${p.projectName}: ${meta.name}${loggedAt}${byWho} — click to change` : `${p.projectName}: not marked — click to choose`)}
                                    aria-haspopup="menu"
                                    aria-expanded={Boolean(isOpen)}
                                    style={meta ? { background: meta.bg, color: meta.color, borderColor: meta.border, fontSize: meta.label.length > 1 ? 8.5 : undefined } : off ? undefined : { background: '#fff', color: '#cbd5e1', borderColor: '#e2e8f0' }}
                                  >
                                    {meta ? meta.label : hol ? '★' : wknd ? '—' : ''}
                                  </button>
                                </td>
                              )
                            })}
                            {STATUS_ORDER.map((key, idx) => (
                              <td
                                key={key}
                                className={`total-cell${idx === 0 ? ' first' : ''}`}
                                style={{ ...totalColStyle(idx), color: STATUS_META[key].color }}
                                title={key === 'present' && pc.late ? `${pc.present} on time + ${pc.late} late` : key === 'wfh' ? 'Not used for projects' : undefined}
                              >
                                {totals[key] === null
                                  ? <span className="total-zero">—</span>
                                  : totals[key] > 0 ? totals[key] : <span className="total-zero">0</span>}
                              </td>
                            ))}
                          </tr>
                        )
                      })}
                    </React.Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Past-day access menu */}
      {menu?.kind === 'access' && (() => {
        const grant = accessMap[String(menu.staffId)]
        const week = accessRange('week')
        const mon = accessRange('month')
        const options = [
          { scope: 'week', label: 'Last week', range: week },
          { scope: 'month', label: 'This month', range: mon },
        ]
        return (
          <div
            ref={menuRef}
            className="att-menu"
            role="menu"
            style={{ top: menu.top, left: menu.left, width: ACCESS_MENU_WIDTH }}
          >
            <div className="att-menu-title">{staffName(menu.staffId)} · mark past days</div>
            {grant && (
              <div className="access-current">
                Can mark <b>{fmtYmd(grant.fromDate)} – {fmtYmd(grant.toDate)}</b><br />
                Access ends {fmtExpiry(grant.expiresAt)}
              </div>
            )}
            <div className="access-valid">
              Valid for
              {ACCESS_VALIDITY.map(n => (
                <button key={n} type="button" className={accessDays === n ? 'on' : ''} onClick={() => setAccessDays(n)}>
                  {n} day{n > 1 ? 's' : ''}
                </button>
              ))}
            </div>
            {options.map(o => {
              const active = grant && grant.scope === o.scope
              return (
                <button
                  key={o.scope}
                  type="button"
                  role="menuitem"
                  className={`att-menu-item${active ? ' active' : ''}`}
                  onClick={() => grantAccess(menu.staffId, o.scope)}
                >
                  <span className="att-chip" style={{ background: '#fffbeb', color: '#b45309', borderColor: '#fde68a' }}>
                    {o.scope === 'week' ? '7' : 'M'}
                  </span>
                  <span>
                    {grant ? (active ? `Renew: ${o.label}` : `Switch to ${o.label}`) : o.label}
                    <span className="att-menu-sub">{fmtYmd(o.range.fromDate)} – {fmtYmd(o.range.toDate)}</span>
                  </span>
                </button>
              )
            })}
            <div className="att-menu-note">
              They can mark any day in the range until the access ends. Future days can never be marked.
            </div>
            {grant && (
              <button
                type="button"
                role="menuitem"
                className="att-menu-item att-menu-danger"
                onClick={() => revokeAccess(menu.staffId)}
              >
                <span className="att-chip" style={{ background: '#fef2f2', color: '#dc2626', borderColor: '#fecaca' }}>✕</span>
                Revoke access
              </button>
            )}
          </div>
        )
      })()}

      {/* Status dropdown for the clicked day */}
      {menu && menu.kind !== 'bulk' && menu.kind !== 'access' && (
        <div
          ref={menuRef}
          className="att-menu"
          role="menu"
          style={{ top: menu.top, left: menu.left }}
        >
          <div className="att-menu-title">
            {menuStaff ? `${menuStaff.firstName} ${menuStaff.lastName}` : 'Staff'}
            {menuProject ? ` · ${menuProject.projectName}` : ''} · {menu.day} {MONTH_FULL[month].slice(0, 3)}
          </div>
          {holidaySet.has(menu.day) && (
            <div className="att-menu-hol">★ Holiday — mark only if they worked</div>
          )}
          {menuOrder.map(key => {
            const meta = menuMeta[key]
            const active = menuCurrent === key
            return (
              <button
                key={key}
                type="button"
                role="menuitem"
                className={`att-menu-item${active ? ' active' : ''}`}
                onClick={() => pickStatus(key)}
              >
                <span className="att-chip" style={{ background: meta.bg, color: meta.color, borderColor: meta.border }}>{meta.label}</span>
                {meta.name}
                {active && <span className="att-menu-check">✓</span>}
              </button>
            )
          })}
          {menuCurrent && (
            <button
              type="button"
              role="menuitem"
              className="att-menu-item att-menu-clear"
              onClick={() => pickStatus(null)}
            >
              <span className="att-chip" style={{ background: '#fff', color: '#9ca3af', borderColor: '#e4e4e7' }}>✕</span>
              Clear
            </button>
          )}
        </div>
      )}

      {/* ⋯ menu for a project row */}
      {menu?.kind === 'bulk' && (() => {
        const bp = projects.find(p => String(p._id) === String(menu.projectId))
        if (!bp) return null
        const bs = staff.find(x => x._id === menu.staffId)
        const pDays = projectWorkingDays(bp, menu.staffId)
        const bdays = projMap[`${menu.staffId}_${bp._id}`] || {}
        const full = isProjectFullMonth(menu.staffId, bp)
        const presentCount = pDays.filter(d => bdays[String(d)]?.status === 'present').length
        const pm = PROJECT_META.present
        return (
          <div
            ref={menuRef}
            className="att-menu"
            role="menu"
            style={{ top: menu.top, left: menu.left, width: BULK_MENU_WIDTH }}
          >
            <div className="att-menu-title">
              {bs ? `${bs.firstName} ${bs.lastName}` : 'Staff'} · {bp.projectName} · {MONTH_FULL[month].slice(0, 3)}
            </div>
            <button
              type="button"
              role="menuitem"
              className="att-menu-item"
              disabled={full || pDays.length === 0}
              onClick={() => markProjectMonth(menu.staffId, bp, true)}
            >
              <span className="att-chip" style={{ background: pm.bg, color: pm.color, borderColor: pm.border }}>{pm.label}</span>
              Mark present for full month
              {full && <span className="att-menu-check">✓</span>}
            </button>
            {presentCount > 0 && (
              <button
                type="button"
                role="menuitem"
                className="att-menu-item att-menu-clear"
                onClick={() => markProjectMonth(menu.staffId, bp, false)}
              >
                <span className="att-chip" style={{ background: '#fff', color: '#9ca3af', borderColor: '#e4e4e7' }}>✕</span>
                Clear full month
              </button>
            )}
            <div className="att-menu-note">
              {pDays.length} working day{pDays.length === 1 ? '' : 's'} · weekends, holidays and days outside the project are skipped. Late logins are kept.
            </div>
            <button
              type="button"
              role="menuitem"
              className="att-menu-item att-menu-danger"
              onClick={() => removeFromProject(menu.staffId, bp)}
            >
              <span className="att-chip" style={{ background: '#fef2f2', color: '#dc2626', borderColor: '#fecaca' }}>−</span>
              Remove from project
            </button>
          </div>
        )
      })()}

      {toast && (
        <div className={`att-toast ${toast.type}`}>
          <span>{toast.type === 'success' ? '✓' : '!'}</span>
          {toast.msg}
        </div>
      )}
    </div>
  )
}

export default Attendance