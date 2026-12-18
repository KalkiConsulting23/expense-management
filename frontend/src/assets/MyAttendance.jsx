import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useAuth, useClerk } from '@clerk/clerk-react'

const API_BASE = import.meta.env.VITE_API_BASE || 'http://localhost:5000/api'

const MONTH_FULL = ['January','February','March','April','May','June','July','August','September','October','November','December']
const WEEKDAY_SHORT = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat']

const STATUS_META = {
  present: { label: 'P', color: '#16a34a', bg: '#f0fdf4', border: '#bbf7d0', name: 'Present' },
  absent:  { label: 'A', color: '#dc2626', bg: '#fef2f2', border: '#fecaca', name: 'Absent' },
  wfh:     { label: 'W', color: '#0284c7', bg: '#f0f9ff', border: '#bae6fd', name: 'WFH' },
  leave:   { label: 'L', color: '#7c3aed', bg: '#f5f3ff', border: '#ddd6fe', name: 'Leave' },
  halfday: { label: 'H', color: '#d97706', bg: '#fffbeb', border: '#fde68a', name: 'Half Day' },
}

// What an employee can choose (the server enforces the same rule)
const EMPLOYEE_CHOICES = ['present', 'halfday', 'wfh']
const LOCKED = ['leave', 'absent'] // set by the admin, employee can't change

// Project login statuses
const PROJECT_STATUS_META = {
  present: { name: 'Present', color: '#16a34a', bg: '#f0fdf4', border: '#bbf7d0' },
  late:    { name: 'Late',    color: '#ea580c', bg: '#fff7ed', border: '#fed7aa' },
  absent:  { name: 'Absent',  color: '#dc2626', bg: '#fef2f2', border: '#fecaca' },
  leave:   { name: 'Leave',   color: '#7c3aed', bg: '#f5f3ff', border: '#ddd6fe' },
  halfday: { name: 'Half Day', color: '#d97706', bg: '#fffbeb', border: '#fde68a'},
}

// "09:00" → 540
const toMinutes = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''))
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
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
// Same rule as the server: notOpen → onTime (Present, login time to login time + window) → closed
const windowState = (win, nowMin) => {
  if (!win || win.state === 'noTime') return 'noTime'
  if (win.anyTime) return 'onTime' // no late marking: any time today counts as Present
  const opens = toMinutes(win.opensAt), closes = toMinutes(win.closesAt)
  if (nowMin < opens) return 'notOpen'
  if (nowMin <= closes) return 'onTime'
  return 'closed'
}

// ── Past-day access helpers (dates as "YYYY-MM-DD", month is 0-based) ──
const ymd = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
const parseYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return { year: y, month: m - 1, day: d } }
const fmtYmd = (s) => { const { month, day } = parseYmd(s); return `${day} ${MONTH_FULL[month].slice(0, 3)}` }
const fmtExpiry = (iso) => {
  const d = new Date(iso)
  return isNaN(d) ? '' : d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' })
}

// ── Leave requests ──
const LEAVE_TYPE_NAMES = { casual: 'Casual leave', sick: 'Sick leave', earned: 'Earned leave', unpaid: 'Unpaid leave', other: 'Other' }
const LEAVE_STATUS_META = {
  pending:   { name: 'Pending',   color: '#b45309', bg: '#fffbeb', border: '#fde68a' },
  approved:  { name: 'Approved',  color: '#15803d', bg: '#f0fdf4', border: '#bbf7d0' },
  rejected:  { name: 'Rejected',  color: '#b91c1c', bg: '#fef2f2', border: '#fecaca' },
  cancelled: { name: 'Withdrawn', color: '#6b7280', bg: '#f4f4f5', border: '#e4e4e7' },
}
const fmtDayYmd = (s) => { const [y, m, d] = String(s || '').split('-').map(Number); return y ? `${WEEKDAY_SHORT[new Date(y, m - 1, d).getDay()]} ${d} ${MONTH_FULL[m - 1].slice(0, 3)}` : '' }
const fmtLeaveRange = (l) => (l.fromDate === l.toDate ? fmtDayYmd(l.fromDate) : `${fmtDayYmd(l.fromDate)} – ${fmtDayYmd(l.toDate)}`)
// Mon–Fri between two dates (company holidays are left out by the server)
const weekdaysBetween = (from, to) => {
  if (!from || !to || to < from) return 0
  let n = 0
  const [y, m, d] = from.split('-').map(Number)
  for (let dt = new Date(y, m - 1, d); ymd(dt.getFullYear(), dt.getMonth(), dt.getDate()) <= to; dt.setDate(dt.getDate() + 1)) {
    const wd = dt.getDay(); if (wd !== 0 && wd !== 6) n++
  }
  return n
}

const daysInMonth = (year, month) => new Date(year, month + 1, 0).getDate()
const weekdayOf = (year, month, day) => new Date(year, month, day).getDay()
const isWeekend = (year, month, day) => {
  const wd = weekdayOf(year, month, day)
  return wd === 0 || wd === 6
}

const MyAttendance = ({ me }) => {
  const { getToken } = useAuth()
  const { signOut } = useClerk()

  // "Today" comes from the server (India time), so it matches what the server allows
  const today = me?.rules?.today || {
    year: new Date().getFullYear(), month: new Date().getMonth(), day: new Date().getDate(),
  }

  const [view, setView] = useState({ year: today.year, month: today.month })
  const [data, setData] = useState(null)   // month being viewed: { days, holidays, staff }
  const [current, setCurrent] = useState(null) // always the current month (for the "Today" card)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(null) // status being saved
  const [toast, setToast] = useState(null)

  // ── Past-day access (given by the admin) ──
  const [access, setAccess] = useState(me?.access || null) // { fromDate, toDate, expiresAt, scope }
  const [selected, setSelected] = useState(null)          // { year, month, day } chosen in the calendar
  const [pastSaving, setPastSaving] = useState(null)      // status being saved for the selected day

  // ── Project logins ──
  const [proj, setProj] = useState(null)         // { now, blocked, projects } from the server
  const [projFetchedAt, setProjFetchedAt] = useState(0)
  const [projLoggingIn, setProjLoggingIn] = useState(null) // projectId being saved
  const [, setTick] = useState(0)                 // re-render so Present → Late → Closed updates live

  // ── Leave requests (mine, and my team's when I'm a manager) ──
  const [leaves, setLeaves] = useState(null)       // { mine, team, isManager, manager }
  const [leaveForm, setLeaveForm] = useState(null)  // the open request form, or null
  const [leaveSaving, setLeaveSaving] = useState(false)
  const [leaveBusy, setLeaveBusy] = useState(null)  // request id being withdrawn / decided
  const [teamFilter, setTeamFilter] = useState('pending')

  const loadLeaves = useCallback(async () => {
    try {
      const token = await getToken()
      const res = await fetch(`${API_BASE}/my-leaves`, { headers: { Authorization: `Bearer ${token}` } })
      const body = await res.json().catch(() => ({}))
      if (res.ok) setLeaves(body)
    } catch { /* keep what we have */ }
  }, [getToken])

  useEffect(() => {
    loadLeaves()
    const t = setInterval(loadLeaves, 2 * 60 * 1000) // new requests / decisions show up without a reload
    return () => clearInterval(t)
  }, [loadLeaves])

  const loadProjects = useCallback(async () => {
    try {
      const token = await getToken()
      const res = await fetch(`${API_BASE}/my-projects/today`, { headers: { Authorization: `Bearer ${token}` } })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error || 'Could not load projects')
      setProj(body)
      setProjFetchedAt(Date.now())
    } catch (err) {
      setProj(p => p || { projects: [], blocked: null, error: err.message })
    }
  }, [getToken])

  useEffect(() => {
    loadProjects()
    const refresh = setInterval(loadProjects, 5 * 60 * 1000) // re-sync with the server every 5 minutes
    const tick = setInterval(() => setTick(t => t + 1), 20 * 1000)
    return () => { clearInterval(refresh); clearInterval(tick) }
  }, [loadProjects])

  // India time now, in minutes, based on the server's clock
  const projNowMin = proj?.now
    ? proj.now.minutes + Math.floor((Date.now() - projFetchedAt) / 60000)
    : null

  const showToast = (type, msg) => {
    setToast({ type, msg })
    setTimeout(() => setToast(null), 2600)
  }

  // silent: reload without the spinner · todayOnly: refresh only the "Today" card
  const load = useCallback(async (year, month, { silent = false, todayOnly = false } = {}) => {
    if (!silent) setLoading(true)
    setError('')
    try {
      const token = await getToken()
      const res = await fetch(`${API_BASE}/my-attendance?year=${year}&month=${month}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error || `Could not load attendance (${res.status})`)
      if (!todayOnly) setData(body)
      if (year === today.year && month === today.month) setCurrent(body)
    } catch (err) {
      if (!silent) setError(err.message)
    } finally {
      if (!silent) setLoading(false)
    }
  }, [getToken, today.year, today.month])

  useEffect(() => { load(view.year, view.month) }, [view, load])

  // Past-day access given by the admin (re-checked every 5 minutes)
  const loadAccess = useCallback(async () => {
    try {
      const token = await getToken()
      const res = await fetch(`${API_BASE}/my-attendance/access`, { headers: { Authorization: `Bearer ${token}` } })
      const body = await res.json().catch(() => ({}))
      if (res.ok) setAccess(body.access || null)
    } catch { /* keep what we have */ }
  }, [getToken])

  useEffect(() => {
    loadAccess()
    const t = setInterval(loadAccess, 5 * 60 * 1000)
    return () => clearInterval(t)
  }, [loadAccess])

  // Clear the picked day when moving to another month (unless it belongs to that month)
  useEffect(() => {
    setSelected(sel => (sel && sel.year === view.year && sel.month === view.month ? sel : null))
  }, [view])

  const isCurrentMonth = view.year === today.year && view.month === today.month
  const days = data?.days || {}
  const holidaySet = useMemo(() => new Set((data?.holidays || []).map(h => h.day)), [data])

  // Today's state always comes from the current month, whatever month is being viewed
  const todayStatus = current?.days?.[String(today.day)]
  const todayIsWeekend = isWeekend(today.year, today.month, today.day)
  const todayIsHoliday = (current?.holidays || []).some(h => h.day === today.day)
  const todayLocked = LOCKED.includes(todayStatus)

  // ── Save one day (today, or a past day inside the access range) ──
  // Returns true when saved.
  const saveDay = async (year, month, day, status) => {
    const token = await getToken()
    const isTodayDay = year === today.year && month === today.month && day === today.day
    // Today → the usual route. A past day → the past-day route (checks the admin's access).
    const res = await fetch(`${API_BASE}/my-attendance/${isTodayDay ? 'mark' : 'mark-past'}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(isTodayDay ? { day, status } : { year, month, day, status }),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) {
      if (res.status === 403 && !isTodayDay) loadAccess() // access may have ended — refresh it
      throw new Error(body.error || 'Could not save')
    }
    if (year === today.year && month === today.month) setCurrent(c => ({ ...(c || {}), days: body.days }))
    if (year === view.year && month === view.month) setData(d => ({ ...(d || {}), days: body.days }))
    return true
  }

  const markToday = async (status) => {
    if (saving || status === todayStatus) return
    setSaving(status)
    try {
      await saveDay(today.year, today.month, today.day, status)
      showToast('success', `Marked ${STATUS_META[status].name} for today`)
    } catch (err) {
      showToast('error', err.message)
    } finally {
      setSaving(null)
    }
  }

  // ── Past-day access ──
  const todayYmd = ymd(today.year, today.month, today.day)
  const accessActive = Boolean(access && access.fromDate && access.toDate && new Date(access.expiresAt) > new Date())

  // A past weekday inside the access range (today is marked from the "Today" card)
  const canMarkPast = (year, month, day) => {
    if (!accessActive) return false
    const s = ymd(year, month, day)
    return s >= access.fromDate && s <= access.toDate && s < todayYmd && !isWeekend(year, month, day)
  }

  // Company holiday? (known for the viewed month and the current month)
  const knownHoliday = (year, month, day) => {
    if (year === view.year && month === view.month) return holidaySet.has(day)
    if (year === today.year && month === today.month) return (current?.holidays || []).some(h => h.day === day)
    return false
  }

  // Every past working day in the range — shown as quick links (they may be in last month)
  const accessDays = (() => {
    if (!accessActive) return []
    const out = []
    const { year, month, day } = parseYmd(access.fromDate)
    for (let d = new Date(year, month, day); ; d.setDate(d.getDate() + 1)) {
      const y = d.getFullYear(), m = d.getMonth(), dd = d.getDate()
      const s = ymd(y, m, dd)
      if (s >= todayYmd || s > access.toDate) break
      if (!isWeekend(y, m, dd) && !knownHoliday(y, m, dd)) out.push({ year: y, month: m, day: dd, key: s })
    }
    return out
  })()

  // Status of a day if its month is loaded (viewed month or current month)
  const knownStatus = (year, month, day) => {
    if (year === view.year && month === view.month) return days[String(day)]
    if (year === today.year && month === today.month) return current?.days?.[String(day)]
    return undefined
  }

  const pickPastDay = (d) => {
    if (d.year !== view.year || d.month !== view.month) setView({ year: d.year, month: d.month })
    setSelected({ year: d.year, month: d.month, day: d.day })
  }

  const markPast = async (status) => {
    if (!selected || pastSaving) return
    const { year, month, day } = selected
    if (knownStatus(year, month, day) === status) return
    setPastSaving(status)
    try {
      await saveDay(year, month, day, status)
      showToast('success', `Marked ${STATUS_META[status].name} for ${day} ${MONTH_FULL[month].slice(0, 3)}`)
    } catch (err) {
      showToast('error', err.message)
    } finally {
      setPastSaving(null)
    }
  }

  const loginToProject = async (p) => {
    if (projLoggingIn) return
    setProjLoggingIn(p.projectId)
    try {
      const token = await getToken()
      const res = await fetch(`${API_BASE}/my-projects/login`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ projectId: p.projectId }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error || 'Could not log in')
      setProj(cur => ({
        ...cur,
        projects: (cur?.projects || []).map(x => (x.projectId === p.projectId ? { ...x, today: body.today } : x)),
      }))
      showToast('success', body.status === 'late'
        ? `Logged in to ${p.projectName} — marked Late`
        : `Logged in to ${p.projectName} — marked Present`)
    } catch (err) {
      showToast('error', err.message)
      loadProjects() // the window may have changed — refresh it
    } finally {
      setProjLoggingIn(null)
    }
  }

  const todayStr = ymd(today.year, today.month, today.day)
  const openLeaveForm = () => setLeaveForm({ fromDate: todayStr, toDate: todayStr, halfDay: false, leaveType: 'casual', reason: '' })
  const setLF = (k, v) => setLeaveForm(f => {
    const next = { ...f, [k]: v }
    if (k === 'fromDate' && (!next.toDate || next.toDate < v)) next.toDate = v
    if (next.fromDate !== next.toDate) next.halfDay = false
    return next
  })

  const submitLeave = async (e) => {
    e.preventDefault()
    if (leaveSaving) return
    if (!leaveForm.reason.trim()) { showToast('error', 'Add a reason for your manager'); return }
    setLeaveSaving(true)
    try {
      const token = await getToken()
      const res = await fetch(`${API_BASE}/my-leaves`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(leaveForm),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error || 'Could not send the request')
      setLeaves(l => ({ ...(l || {}), mine: [body, ...((l && l.mine) || [])] }))
      setLeaveForm(null)
      showToast('success', `Leave request sent to ${body.managerName || 'your admin'}`)
    } catch (err) {
      showToast('error', err.message)
    } finally {
      setLeaveSaving(false)
    }
  }

  const withdrawLeave = async (l) => {
    if (leaveBusy) return
    if (!window.confirm(`Withdraw your leave request for ${fmtLeaveRange(l)}?`)) return
    setLeaveBusy(l._id)
    try {
      const token = await getToken()
      const res = await fetch(`${API_BASE}/my-leaves/${l._id}/cancel`, { method: 'PATCH', headers: { Authorization: `Bearer ${token}` } })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error || 'Could not withdraw')
      setLeaves(cur => ({ ...cur, mine: cur.mine.map(x => (x._id === body._id ? body : x)) }))
      if (l.status === 'approved') { load(view.year, view.month, { silent: true }); load(today.year, today.month, { silent: true, todayOnly: true }) } // Leave marks come off
      showToast('success', 'Request withdrawn')
    } catch (err) {
      showToast('error', err.message)
    } finally {
      setLeaveBusy(null)
    }
  }

  // Manager: approve or reject a team member's request
  const decideLeave = async (l, decision) => {
    if (leaveBusy) return
    let note = ''
    if (decision === 'rejected') {
      note = window.prompt(`Why are you rejecting ${l.staffName}'s leave for ${fmtLeaveRange(l)}?`) || ''
      if (!note.trim()) return
    } else if (!window.confirm(`Approve ${l.staffName}'s ${LEAVE_TYPE_NAMES[l.leaveType] || 'leave'} for ${fmtLeaveRange(l)}${l.halfDay ? ' (half day)' : ''}?\n\nThose days will be marked as ${l.halfDay ? 'Half Day' : 'Leave'} in their attendance.`)) return
    setLeaveBusy(l._id)
    try {
      const token = await getToken()
      const res = await fetch(`${API_BASE}/team-leaves/${l._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ decision, note }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error || 'Could not save')
      setLeaves(cur => ({ ...cur, team: cur.team.map(x => (x._id === body._id ? body : x)) }))
      showToast('success', `${decision === 'approved' ? 'Approved' : 'Rejected'} ${l.staffName}'s leave`)
    } catch (err) {
      showToast('error', err.message)
      loadLeaves()
    } finally {
      setLeaveBusy(null)
    }
  }

  // Counts for the month being viewed (weekends & holidays excluded)
  const counts = useMemo(() => {
    const c = { present: 0, absent: 0, wfh: 0, leave: 0, halfday: 0 }
    Object.keys(days).forEach(dStr => {
      const d = Number(dStr)
      if (isWeekend(view.year, view.month, d)) return // a holiday counts only if the admin marked you as working
      if (c[days[dStr]] !== undefined) c[days[dStr]] += 1
    })
    return c
  }, [days, holidaySet, view])

  const goPrev = () => setView(v => (v.month === 0 ? { year: v.year - 1, month: 11 } : { ...v, month: v.month - 1 }))
  const goNext = () => {
    if (isCurrentMonth) return // no future months
    setView(v => (v.month === 11 ? { year: v.year + 1, month: 0 } : { ...v, month: v.month + 1 }))
  }

  const staff = data?.staff || me?.staff || {}
  const dim = daysInMonth(view.year, view.month)
  const leadingBlanks = weekdayOf(view.year, view.month, 1)

  return (
    <div className="ma-page">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap');
        * { box-sizing: border-box; }
        .ma-page { font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif; background: #f7f7f8; min-height: 100vh; padding: 24px 16px 60px; color: #18181b; }
        .ma-wrap { max-width: 760px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
        .ma-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
        .ma-eyebrow { font-size: 11px; font-weight: 500; letter-spacing: 0.4px; text-transform: uppercase; color: #9ca3af; margin-bottom: 4px; }
        .ma-title { font-size: 22px; font-weight: 600; margin: 0; letter-spacing: -0.3px; }
        .ma-meta { font-size: 12.5px; color: #6b7280; margin-top: 3px; }
        .ma-signout { padding: 8px 14px; border-radius: 9px; border: 1px solid #e4e4e7; background: #fff; font: inherit; font-size: 12.5px; font-weight: 600; color: #3f3f46; cursor: pointer; }
        .ma-signout:hover { background: #f4f4f5; }

        .ma-card { background: #fff; border: 1px solid #ececec; border-radius: 16px; box-shadow: 0 1px 3px rgba(16,24,40,0.04); padding: 20px; }
        .ma-card h3 { margin: 0 0 4px; font-size: 15px; font-weight: 600; }
        .ma-card .ma-hint { margin: 0 0 16px; font-size: 12.5px; color: #6b7280; }
        .ma-choices { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
        .ma-choice {
          display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 16px 8px;
          border-radius: 14px; border: 1.5px solid #e4e4e7; background: #fff; cursor: pointer;
          font: inherit; font-size: 13.5px; font-weight: 600; color: #3f3f46; transition: all 0.15s;
        }
        .ma-choice:hover:not(:disabled) { border-color: #a5b4fc; background: #fafaff; }
        .ma-choice:disabled { cursor: not-allowed; opacity: 0.55; }
        .ma-choice.active { border-width: 2px; }
        .ma-choice .ma-chip { width: 34px; height: 34px; border-radius: 10px; font-size: 14px; }
        .ma-chip { display: inline-flex; align-items: center; justify-content: center; font-weight: 700; border: 1px solid transparent; border-radius: 6px; width: 22px; height: 22px; font-size: 11px; flex-shrink: 0; }
        .ma-note { margin-top: 14px; padding: 10px 12px; border-radius: 10px; font-size: 12.5px; }
        .ma-note.info { background: #f4f4f5; color: #52525b; }
        .ma-note.ok { background: #f0fdf4; color: #166534; }
        .ma-note.lock { background: #f5f3ff; color: #5b21b6; }

        .ma-cal-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 14px; }
        .ma-nav { display: inline-flex; align-items: center; gap: 8px; }
        .ma-nav button { width: 32px; height: 32px; border-radius: 9px; border: 1px solid #ececec; background: #fff; cursor: pointer; font-size: 15px; color: #374151; }
        .ma-nav button:disabled { opacity: 0.35; cursor: default; }
        .ma-month { font-size: 14px; font-weight: 600; min-width: 130px; text-align: center; }
        .ma-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 6px; }
        .ma-wd { font-size: 10px; font-weight: 600; color: #9ca3af; text-transform: uppercase; text-align: center; padding-bottom: 2px; }
        .ma-day { height: 58px; border-radius: 10px; border: 1px solid #f0f0f1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; font-size: 12px; font-weight: 600; color: #3f3f46; background: #fff; min-height: 42px; }
        .ma-day.weekend { background: #f4f4f5; color: #a1a1aa; }
        .ma-day.holiday { background: #eef2ff; color: #4338ca; }
        .ma-day.today { box-shadow: 0 0 0 2px #6366f1; }
        .ma-day .ma-chip { width: 20px; height: 20px; font-size: 10px; }
        .ma-day .ma-tag { font-size: 9px; font-weight: 600; }
        button.ma-day { font: inherit; padding: 0; width: 100%; }
        .ma-day.can-mark { cursor: pointer; border: 1.5px dashed #f59e0b; background: #fffdf5; transition: background 0.12s, box-shadow 0.12s; }
        .ma-day.can-mark:hover { background: #fef3c7; }
        .ma-day.selected { box-shadow: 0 0 0 2px #d97706; background: #fef3c7; }

        /* Past-day access */
        .ma-access { border-color: #fde68a; background: linear-gradient(180deg, #fffbeb 0%, #fff 70%); }
        .ma-access-range { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; font-weight: 600; color: #92400e; background: #fef3c7; border: 1px solid #fde68a; border-radius: 999px; padding: 4px 11px; margin-bottom: 12px; }
        .ma-access-days { display: flex; flex-wrap: wrap; gap: 6px; }
        .ma-access-day {
          display: inline-flex; align-items: center; gap: 6px; padding: 5px 9px 5px 10px; border-radius: 9px;
          border: 1px solid #e4e4e7; background: #fff; font: inherit; font-size: 12.5px; font-weight: 600; color: #3f3f46; cursor: pointer;
        }
        .ma-access-day:hover { border-color: #f59e0b; background: #fffbeb; }
        .ma-access-day.on { border-color: #d97706; background: #fef3c7; color: #92400e; }
        .ma-access-day .ma-chip { width: 18px; height: 18px; font-size: 9.5px; }
        .ma-access-day .ma-dot { width: 7px; height: 7px; border-radius: 50%; background: #f59e0b; }
        .ma-pick { margin-top: 14px; padding: 14px; border-radius: 12px; border: 1px solid #fde68a; background: #fffbeb; }
        .ma-pick-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; font-size: 13.5px; font-weight: 600; }
        .ma-pick-close { border: none; background: transparent; font-size: 18px; line-height: 1; color: #9ca3af; cursor: pointer; padding: 2px 6px; }
        .ma-pick .ma-choice { padding: 12px 6px; }

        .ma-counts { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; padding-top: 14px; border-top: 1px solid #f4f4f5; }
        .ma-count { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; color: #52525b; padding: 5px 10px 5px 6px; border-radius: 999px; background: #fafafa; border: 1px solid #f0f0f1; }
        .ma-count b { color: #18181b; }

        .ma-projects { display: flex; flex-direction: column; gap: 10px; }
        .ma-proj { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px; border: 1px solid #ececec; border-radius: 12px; background: #fff; }
        .ma-proj-name { font-size: 14px; font-weight: 600; color: #18181b; }
        .ma-proj-sub { font-size: 12px; color: #6b7280; margin-top: 3px; }
        .ma-proj-sub b { color: #3f3f46; }
        .ma-proj-btn { padding: 9px 14px; border-radius: 10px; border: none; font: inherit; font-size: 13px; font-weight: 600; color: #fff; cursor: pointer; white-space: nowrap; }
        .ma-proj-btn.on { background: #16a34a; }
        .ma-proj-btn.on:hover { background: #15803d; }
        .ma-proj-btn.late { background: #ea580c; }
        .ma-proj-btn.late:hover { background: #c2410c; }
        .ma-proj-btn:disabled { opacity: 0.6; cursor: wait; }
        .ma-proj-pill { display: inline-flex; align-items: center; gap: 5px; padding: 6px 11px; border-radius: 999px; font-size: 12.5px; font-weight: 600; border: 1px solid; white-space: nowrap; }
        .ma-proj-muted { font-size: 12.5px; color: #9ca3af; white-space: nowrap; text-align: right; }

        /* Leave */
        .ma-leave-new { padding: 8px 13px; border-radius: 9px; border: none; background: #18181b; color: #fff; font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; white-space: nowrap; }
        .ma-leave-new:hover { background: #000; }
        .ma-leave-form { border: 1px solid #ddd6fe; background: #faf8ff; border-radius: 12px; padding: 14px; margin-bottom: 14px; display: flex; flex-direction: column; gap: 10px; }
        .ma-leave-grid { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 10px; }
        .ma-leave-form label { display: flex; flex-direction: column; gap: 5px; font-size: 12px; font-weight: 600; color: #52525b; }
        .ma-leave-form input[type=date], .ma-leave-form select, .ma-leave-form textarea { font: inherit; font-size: 13.5px; font-weight: 400; color: #18181b; border: 1px solid #e4e4e7; border-radius: 9px; padding: 8px 10px; background: #fff; outline: none; width: 100%; }
        .ma-leave-form input:focus, .ma-leave-form select:focus, .ma-leave-form textarea:focus { border-color: #8b5cf6; box-shadow: 0 0 0 3px rgba(139,92,246,0.14); }
        .ma-leave-form textarea { resize: vertical; min-height: 56px; }
        label.ma-leave-half { flex-direction: row; align-items: center; gap: 7px; font-weight: 500; }
        .ma-leave-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; font-size: 12px; color: #6b7280; }
        .ma-leave-foot > div { display: flex; gap: 8px; }
        .ma-leave-send { padding: 8px 14px; border-radius: 9px; border: none; background: #7c3aed; color: #fff; font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; }
        .ma-leave-send:disabled { opacity: 0.6; cursor: wait; }
        .ma-leaves { display: flex; flex-direction: column; gap: 8px; }
        .ma-leave { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 11px 13px; border: 1px solid #ececec; border-radius: 11px; }
        .ma-leave-when { font-size: 13.5px; font-weight: 600; color: #18181b; }
        .ma-leave-sub { font-size: 12px; color: #6b7280; margin-top: 2px; }
        .ma-leave-note { font-size: 12px; color: #52525b; margin-top: 4px; font-style: italic; overflow-wrap: anywhere; }
        .ma-leave-right { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
        .ma-leave-link { border: none; background: none; font: inherit; font-size: 12.5px; font-weight: 600; color: #6b7280; cursor: pointer; padding: 4px; }
        .ma-leave-link:hover { color: #dc2626; text-decoration: underline; }
        .ma-leave-ok, .ma-leave-no { padding: 7px 12px; border-radius: 9px; font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; border: 1px solid; }
        .ma-leave-ok { background: #16a34a; border-color: #16a34a; color: #fff; }
        .ma-leave-ok:hover { background: #15803d; }
        .ma-leave-no { background: #fff; border-color: #fecaca; color: #b91c1c; }
        .ma-leave-no:hover { background: #fef2f2; }
        .ma-leave-ok:disabled, .ma-leave-no:disabled { opacity: 0.6; cursor: wait; }
        .ma-team { border-color: #c7d2fe; }
        .ma-badge { display: inline-flex; align-items: center; justify-content: center; min-width: 20px; height: 20px; padding: 0 6px; margin-left: 6px; border-radius: 999px; background: #dc2626; color: #fff; font-size: 11px; font-weight: 700; vertical-align: 2px; }
        .ma-seg { display: inline-flex; padding: 3px; gap: 2px; background: #f4f4f5; border-radius: 9px; }
        .ma-seg button { border: none; background: transparent; font: inherit; font-size: 12px; font-weight: 600; color: #6b7280; padding: 5px 10px; border-radius: 7px; cursor: pointer; }
        .ma-seg button.on { background: #fff; color: #18181b; box-shadow: 0 1px 2px rgba(0,0,0,0.08); }

        .ma-state { text-align: center; padding: 36px 16px; color: #9ca3af; font-size: 14px; }
        .ma-state.err { color: #dc2626; }
        .ma-toast { position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%); padding: 11px 16px; border-radius: 12px; font-size: 13px; font-weight: 500; background: #fff; box-shadow: 0 8px 28px rgba(16,24,40,0.16); z-index: 9999; white-space: nowrap; }
        .ma-toast.success { color: #16a34a; border: 1px solid #bbf7d0; }
        .ma-toast.error { color: #dc2626; border: 1px solid #fecaca; }

        @media (max-width: 480px) {
          .ma-title { font-size: 19px; }
          .ma-choice { padding: 12px 4px; font-size: 12.5px; }
          .ma-grid { gap: 4px; }
          .ma-day { height: auto; aspect-ratio: 1 / 1; min-height: 38px; border-radius: 8px; }
          .ma-proj { flex-direction: column; align-items: stretch; }
          .ma-proj-btn, .ma-proj-pill { width: 100%; justify-content: center; text-align: center; }
          .ma-proj-muted { text-align: left; white-space: normal; }
          .ma-leave-grid { grid-template-columns: 1fr 1fr; }
          .ma-leave-grid label:last-child { grid-column: 1 / -1; }
          .ma-leave { flex-direction: column; align-items: stretch; }
          .ma-leave-right { justify-content: flex-end; }
        }
      `}</style>

      <div className="ma-wrap">
        <div className="ma-top">
          <div>
            <div className="ma-eyebrow">My Attendance</div>
            <h2 className="ma-title">Hi, {staff.firstName || 'there'}</h2>
            <div className="ma-meta">
              {[staff.employeeId, staff.designation].filter(Boolean).join(' · ') || me?.email}
            </div>
          </div>
          <button className="ma-signout" onClick={() => signOut()}>Sign out</button>
        </div>

        {/* ── Mark today ── */}
        <div className="ma-card">
          <h3>Today · {today.day} {MONTH_FULL[today.month]}</h3>
          <p className="ma-hint">Choose how you are working today.</p>

          {todayIsWeekend ? (
            <div className="ma-note info">Today is a weekend, so there is nothing to mark.</div>
          ) : todayIsHoliday ? (
            <div className="ma-note info">Today is a company holiday, so there is nothing to mark.</div>
          ) : todayLocked ? (
            <div className="ma-note lock">
              Your admin has marked today as <b>{STATUS_META[todayStatus].name}</b>. Contact your admin if this is wrong.
            </div>
          ) : (
            <>
              <div className="ma-choices">
                {EMPLOYEE_CHOICES.map(key => {
                  const meta = STATUS_META[key]
                  const active = todayStatus === key
                  return (
                    <button
                      key={key}
                      type="button"
                      className={`ma-choice${active ? ' active' : ''}`}
                      style={active ? { borderColor: meta.color, background: meta.bg, color: meta.color } : undefined}
                      disabled={Boolean(saving) || !current}
                      onClick={() => markToday(key)}
                    >
                      <span className="ma-chip" style={{ background: meta.bg, color: meta.color, borderColor: meta.border }}>
                        {saving === key ? '…' : meta.label}
                      </span>
                      {meta.name}
                    </button>
                  )
                })}
              </div>
              {todayStatus && STATUS_META[todayStatus] && (
                <div className="ma-note ok">
                  You're marked as <b>{STATUS_META[todayStatus].name}</b> today. You can change it until the end of the day.
                </div>
              )}
            </>
          )}
        </div>

        {/* ── Past-day access (only when the admin has given it) ── */}
        {accessActive && (
          <div className="ma-card ma-access">
            <h3>Mark past days</h3>
            <p className="ma-hint">
              Your admin has allowed you to mark attendance for these days. Access ends on <b>{fmtExpiry(access.expiresAt)}</b>.
            </p>
            <div className="ma-access-range">⏱ {fmtYmd(access.fromDate)} – {fmtYmd(access.toDate)}</div>
            {accessDays.length === 0 ? (
              <div className="ma-note info">There are no past working days in this range — use the Today card above.</div>
            ) : (
              <>
                <div className="ma-access-days">
                  {accessDays.map(d => {
                    const st = knownStatus(d.year, d.month, d.day)
                    const meta = st ? STATUS_META[st] : null
                    const on = selected && selected.year === d.year && selected.month === d.month && selected.day === d.day
                    return (
                      <button
                        key={d.key}
                        type="button"
                        className={`ma-access-day${on ? ' on' : ''}`}
                        onClick={() => pickPastDay(d)}
                        title={meta ? `${meta.name} — tap to change` : 'Not marked — tap to mark'}
                      >
                        {WEEKDAY_SHORT[weekdayOf(d.year, d.month, d.day)]} {d.day} {MONTH_FULL[d.month].slice(0, 3)}
                        {meta
                          ? <span className="ma-chip" style={{ background: meta.bg, color: meta.color, borderColor: meta.border }}>{meta.label}</span>
                          : <span className="ma-dot" />}
                      </button>
                    )
                  })}
                </div>
                <div className="ma-note info">Tap a day here or a highlighted day in the calendar to mark it.</div>
              </>
            )}
          </div>
        )}

        {/* ── Project logins (only for staff on a project) ── */}
        {proj && proj.projects && proj.projects.length > 0 && (
          <div className="ma-card">
            <h3>My projects today</h3>
            <p className="ma-hint">
              Log in to each project once a day during its login window to be marked <b style={{ color: '#16a34a' }}>Present</b>.
              After the window closes, contact your admin.
            </p>
            {proj.blocked ? (
              <div className="ma-note info">{proj.blocked} No project login needed.</div>
            ) : (
              <div className="ma-projects">
                {proj.projects.map(p => {
                  const win = p.window || {}
                  const state = projNowMin === null ? win.state : windowState(win, projNowMin)
                  const done = p.today && PROJECT_STATUS_META[p.today.status]
                  const busy = projLoggingIn === p.projectId
                  let right
                  if (done) {
                    const meta = PROJECT_STATUS_META[p.today.status]
                    right = (
                      <span className="ma-proj-pill" style={{ color: meta.color, background: meta.bg, borderColor: meta.border }}>
                        ✓ {meta.name}{p.today.at ? ` · ${fmtClock(p.today.at)}` : p.today.by === 'admin' ? ' · by admin' : ''}
                      </span>
                    )
                  } else if (state === 'onTime') {
                    right = <button className="ma-proj-btn on" disabled={busy} onClick={() => loginToProject(p)}>{busy ? 'Saving…' : 'Log in'}</button>
                  } else if (state === 'late') {
                    right = <button className="ma-proj-btn late" disabled={busy} onClick={() => loginToProject(p)}>{busy ? 'Saving…' : 'Log in (Late)'}</button>
                  } else if (state === 'notOpen') {
                    right = <span className="ma-proj-muted">Opens at {fmtTime12(win.opensAt)}</span>
                  } else if (state === 'closed') {
                    right = <span className="ma-proj-muted" style={{ color: '#dc2626' }}>Closed at {fmtTime12(win.closesAt)} · contact your admin</span>
                  } else {
                    right = <span className="ma-proj-muted">No login time set</span>
                  }
                  return (
                    <div key={p.projectId} className="ma-proj">
                      <div style={{ minWidth: 0 }}>
                        <div className="ma-proj-name">{p.projectName}</div>
                        <div className="ma-proj-sub">
                          {!win.loginTime
                            ? 'No login time set'
                            : win.anyTime
                              ? <>Log in <b>any time today</b></>
                              : <>Login <b>{fmtTime12(win.opensAt)} – {fmtTime12(win.closesAt)}</b></>}
                        </div>
                      </div>
                      {right}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {/* ── My leave ── */}
        <div className="ma-card">
          <div className="ma-cal-head" style={{ marginBottom: 6 }}>
            <h3 style={{ margin: 0 }}>My leave</h3>
            {!leaveForm && <button type="button" className="ma-leave-new" onClick={openLeaveForm}>+ Request leave</button>}
          </div>
          <p className="ma-hint">
            {leaves?.manager
              ? <>Requests go to your manager <b>{leaves.manager.name}</b>. Once approved, those days are marked <b style={{ color: STATUS_META.leave.color }}>Leave</b>.</>
              : <>Requests go to your admin. Once approved, those days are marked <b style={{ color: STATUS_META.leave.color }}>Leave</b>.</>}
          </p>

          {leaveForm && (
            <form className="ma-leave-form" onSubmit={submitLeave}>
              <div className="ma-leave-grid">
                <label>From<input type="date" value={leaveForm.fromDate} onChange={e => setLF('fromDate', e.target.value)} required /></label>
                <label>To<input type="date" value={leaveForm.toDate} min={leaveForm.fromDate} onChange={e => setLF('toDate', e.target.value)} required /></label>
                <label>Type
                  <select value={leaveForm.leaveType} onChange={e => setLF('leaveType', e.target.value)}>
                    {Object.entries(LEAVE_TYPE_NAMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </label>
              </div>
              {leaveForm.fromDate && leaveForm.fromDate === leaveForm.toDate && (
                <label className="ma-leave-half">
                  <input type="checkbox" checked={leaveForm.halfDay} onChange={e => setLF('halfDay', e.target.checked)} /> Half day only
                </label>
              )}
              <label className="ma-leave-reason">Reason
                <textarea rows={2} maxLength={1000} value={leaveForm.reason} onChange={e => setLF('reason', e.target.value)} placeholder="e.g. Family function, doctor's appointment…" required />
              </label>
              <div className="ma-leave-foot">
                <span>
                  {leaveForm.halfDay ? 'Half a day' : (() => { const n = weekdaysBetween(leaveForm.fromDate, leaveForm.toDate); return `${n} working day${n === 1 ? '' : 's'} (weekends and holidays don't count)` })()}
                </span>
                <div>
                  <button type="button" className="ma-signout" onClick={() => setLeaveForm(null)} disabled={leaveSaving}>Cancel</button>
                  <button type="submit" className="ma-leave-send" disabled={leaveSaving}>{leaveSaving ? 'Sending…' : 'Send request'}</button>
                </div>
              </div>
            </form>
          )}

          {!leaves ? (
            <div className="ma-state" style={{ padding: 16 }}>Loading…</div>
          ) : leaves.mine.length === 0 ? (
            !leaveForm && <div className="ma-note info">You haven't asked for any leave yet.</div>
          ) : (
            <div className="ma-leaves">
              {leaves.mine.slice(0, 12).map(l => {
                const sm = LEAVE_STATUS_META[l.status] || LEAVE_STATUS_META.pending
                const canWithdraw = l.status === 'pending' || (l.status === 'approved' && l.fromDate > todayStr)
                return (
                  <div key={l._id} className="ma-leave">
                    <div style={{ minWidth: 0 }}>
                      <div className="ma-leave-when">{fmtLeaveRange(l)}{l.halfDay ? ' · half day' : ''}</div>
                      <div className="ma-leave-sub">
                        {LEAVE_TYPE_NAMES[l.leaveType] || 'Leave'} · {l.days} day{l.days === 1 ? '' : 's'}
                        {l.status !== 'pending' && l.decidedByName && l.status !== 'cancelled' ? ` · by ${l.decidedByName}` : ''}
                      </div>
                      {l.decisionNote && l.status === 'rejected' && <div className="ma-leave-note">“{l.decisionNote}”</div>}
                    </div>
                    <div className="ma-leave-right">
                      <span className="ma-proj-pill" style={{ color: sm.color, background: sm.bg, borderColor: sm.border }}>{sm.name}</span>
                      {canWithdraw && (
                        <button type="button" className="ma-leave-link" onClick={() => withdrawLeave(l)} disabled={leaveBusy === l._id}>
                          {leaveBusy === l._id ? '…' : 'Withdraw'}
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* ── Team leave requests (managers only) ── */}
        {leaves?.isManager && (() => {
          const pending = leaves.team.filter(l => l.status === 'pending')
          const shown = teamFilter === 'pending' ? pending : leaves.team
          return (
            <div className="ma-card ma-team">
              <div className="ma-cal-head" style={{ marginBottom: 6 }}>
                <h3 style={{ margin: 0 }}>Team leave requests {pending.length > 0 && <span className="ma-badge">{pending.length}</span>}</h3>
                <div className="ma-seg">
                  <button type="button" className={teamFilter === 'pending' ? 'on' : ''} onClick={() => setTeamFilter('pending')}>Waiting</button>
                  <button type="button" className={teamFilter === 'all' ? 'on' : ''} onClick={() => setTeamFilter('all')}>All</button>
                </div>
              </div>
              <p className="ma-hint">You're the manager for these people. Approving marks the days as Leave in their attendance.</p>
              {shown.length === 0 ? (
                <div className="ma-note info">{teamFilter === 'pending' ? 'Nothing waiting for you.' : 'No requests from your team yet.'}</div>
              ) : (
                <div className="ma-leaves">
                  {shown.map(l => {
                    const sm = LEAVE_STATUS_META[l.status] || LEAVE_STATUS_META.pending
                    return (
                      <div key={l._id} className="ma-leave">
                        <div style={{ minWidth: 0 }}>
                          <div className="ma-leave-when"><b>{l.staffName}</b> · {fmtLeaveRange(l)}{l.halfDay ? ' · half day' : ''}</div>
                          <div className="ma-leave-sub">{LEAVE_TYPE_NAMES[l.leaveType] || 'Leave'} · {l.days} day{l.days === 1 ? '' : 's'}</div>
                          {l.reason && <div className="ma-leave-note">“{l.reason}”</div>}
                        </div>
                        <div className="ma-leave-right">
                          {l.status === 'pending' ? (
                            <>
                              <button type="button" className="ma-leave-ok" onClick={() => decideLeave(l, 'approved')} disabled={leaveBusy === l._id}>{leaveBusy === l._id ? '…' : 'Approve'}</button>
                              <button type="button" className="ma-leave-no" onClick={() => decideLeave(l, 'rejected')} disabled={leaveBusy === l._id}>Reject</button>
                            </>
                          ) : (
                            <span className="ma-proj-pill" style={{ color: sm.color, background: sm.bg, borderColor: sm.border }}>{sm.name}</span>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })()}

        {/* ── Month calendar (past days in the access range can be tapped) ── */}
        <div className="ma-card">
          <div className="ma-cal-head">
            <h3 style={{ margin: 0 }}>My month</h3>
            <div className="ma-nav">
              <button onClick={goPrev} aria-label="Previous month">‹</button>
              <div className="ma-month">{MONTH_FULL[view.month]} {view.year}</div>
              <button onClick={goNext} disabled={isCurrentMonth} aria-label="Next month">›</button>
            </div>
          </div>

          {loading ? (
            <div className="ma-state">Loading…</div>
          ) : error ? (
            <div className="ma-state err">{error}</div>
          ) : (
            <>
              <div className="ma-grid">
                {WEEKDAY_SHORT.map(w => <div key={w} className="ma-wd">{w}</div>)}
                {Array.from({ length: leadingBlanks }, (_, i) => <div key={`b${i}`} />)}
                {Array.from({ length: dim }, (_, i) => i + 1).map(day => {
                  const wknd = isWeekend(view.year, view.month, day)
                  const hol = holidaySet.has(day)
                  const status = days[String(day)]
                  const meta = status ? STATUS_META[status] : null
                  const isToday = isCurrentMonth && day === today.day
                  const editable = !hol && canMarkPast(view.year, view.month, day)
                  const isSel = editable && selected && selected.year === view.year && selected.month === view.month && selected.day === day
                  const Tag = editable ? 'button' : 'div'
                  return (
                    <Tag
                      key={day}
                      type={editable ? 'button' : undefined}
                      onClick={editable ? () => setSelected(isSel ? null : { year: view.year, month: view.month, day }) : undefined}
                      className={`ma-day${wknd ? ' weekend' : ''}${hol ? ' holiday' : ''}${isToday ? ' today' : ''}${editable ? ' can-mark' : ''}${isSel ? ' selected' : ''}`}
                      title={editable
                        ? (meta ? `${meta.name} — tap to change` : 'Not marked — tap to mark')
                        : hol ? (meta ? `Holiday · worked (${meta.name})` : 'Holiday') : meta ? meta.name : wknd ? 'Weekend' : 'Not marked'}
                    >
                      <span>{day}</span>
                      {hol && meta ? (
                        <span className="ma-chip" title={`Worked on the holiday: ${meta.name}`} style={{ background: meta.bg, color: meta.color, borderColor: meta.border }}>{meta.label}</span>
                      ) : hol ? (
                        <span className="ma-tag">★</span>
                      ) : meta && !wknd ? (
                        <span className="ma-chip" style={{ background: meta.bg, color: meta.color, borderColor: meta.border }}>{meta.label}</span>
                      ) : null}
                    </Tag>
                  )
                })}
              </div>

              {/* Mark the picked past day */}
              {selected && selected.year === view.year && selected.month === view.month && (() => {
                const st = days[String(selected.day)]
                const locked = LOCKED.includes(st)
                const isHol = holidaySet.has(selected.day)
                return (
                  <div className="ma-pick">
                    <div className="ma-pick-head">
                      <span>
                        {WEEKDAY_SHORT[weekdayOf(selected.year, selected.month, selected.day)]}, {selected.day} {MONTH_FULL[selected.month]}
                      </span>
                      <button type="button" className="ma-pick-close" onClick={() => setSelected(null)} aria-label="Close">×</button>
                    </div>
                    {isHol ? (
                      <div className="ma-note info">This day is a company holiday. Contact your admin if you worked.</div>
                    ) : locked ? (
                      <div className="ma-note lock">
                        Your admin has marked this day as <b>{STATUS_META[st].name}</b>. Contact your admin if this is wrong.
                      </div>
                    ) : (
                      <div className="ma-choices">
                        {EMPLOYEE_CHOICES.map(key => {
                          const meta = STATUS_META[key]
                          const active = st === key
                          return (
                            <button
                              key={key}
                              type="button"
                              className={`ma-choice${active ? ' active' : ''}`}
                              style={active ? { borderColor: meta.color, background: meta.bg, color: meta.color } : undefined}
                              disabled={Boolean(pastSaving)}
                              onClick={() => markPast(key)}
                            >
                              <span className="ma-chip" style={{ background: meta.bg, color: meta.color, borderColor: meta.border }}>
                                {pastSaving === key ? '…' : meta.label}
                              </span>
                              {meta.name}
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              })()}

              <div className="ma-counts">
                {Object.keys(STATUS_META).map(key => {
                  const meta = STATUS_META[key]
                  return (
                    <span key={key} className="ma-count">
                      <span className="ma-chip" style={{ background: meta.bg, color: meta.color, borderColor: meta.border }}>{meta.label}</span>
                      {meta.name} <b>{counts[key]}</b>
                    </span>
                  )
                })}
              </div>
            </>
          )}
        </div>
      </div>

      {toast && <div className={`ma-toast ${toast.type}`}>{toast.msg}</div>}
    </div>
  )
}

export default MyAttendance