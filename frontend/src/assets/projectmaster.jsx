import React, { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'

const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
const MONTH_FULL = ['January','February','March','April','May','June','July','August','September','October','November','December']
const Q = { Q1:[0,1,2], Q2:[3,4,5], Q3:[6,7,8], Q4:[9,10,11] }
const H = { H1:[0,1,2,3,4,5], H2:[6,7,8,9,10,11], all:[0,1,2,3,4,5,6,7,8,9,10,11] }

const API_BASE = import.meta.env.VITE_API_BASE
const fmt = (n) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(n || 0)

// Parse a date string into a local (midnight) date, ignoring timezone drift
function parseUTCDate(dateStr) {
  if (!dateStr) return null
  const d = new Date(dateStr)
  if (isNaN(d)) return null
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
}

// "09:00" → "9:00 AM"
const fmtTime12 = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''))
  if (!m) return ''
  const h = Number(m[1])
  return `${((h + 11) % 12) + 1}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`
}

// Billing shown in the projects table, e.g. "₹1,00,000 / month"
// International projects added with the new form keep amounts in their own currency
const CUR_SYMBOL = { INR: '₹', USD: '$', EUR: '€', GBP: '£', AED: 'AED ', SGD: 'S$' }
const isForeign = (p) => (p.projectScope || 'domestic') === 'international' && Boolean(p.amountsInForeignCurrency)
const money = (n, p) => (isForeign(p)
  ? (CUR_SYMBOL[p.currency] || `${p.currency} `) + (Math.round((Number(n) || 0) * 100) / 100).toLocaleString('en-US')
  : fmt(n))

// International projects paid in ₹: the ₹ pay in effect this month (latest change on or before it)
const inrPayNow = (p) => {
  if ((p.projectScope || 'domestic') !== 'international' || !p.receiveInInr) return null
  const list = (p.inrPay || []).filter(e => e && e.from && Number(e.amount) > 0).sort((a, b) => (a.from < b.from ? -1 : 1))
  if (!list.length) return null
  const d = new Date()
  const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  let hit = list[0]
  list.forEach(e => { if (e.from <= key) hit = e })
  return hit
}

function billingText(p) {
  const type = (p.projectType || 'monthly').toLowerCase()
  if (type === 'milestone') {
    const n = (p.milestones || []).length
    return `${money(p.expectedAmount, p)} · ${n} milestone${n !== 1 ? 's' : ''}`
  }
  const inr = inrPayNow(p)
  if (inr) return `${fmt(inr.amount)} / ${type === 'hourly' ? 'hr' : type === 'daily' ? 'day' : 'month'} · paid in ₹`
  if (type === 'hourly') return `${money(p.defaultHourlyRate, p)} / hr`
  if (type === 'daily') return `${money(p.defaultDailyRate, p)} / day`
  return `${money(p.expectedAmount, p)} / month${Number(p.fullPayDays) > 0 ? ` · full at ${p.fullPayDays} days` : ''}`
}

function fmtDate(dateStr) {
  const d = parseUTCDate(dateStr)
  if (!d) return '\u2014'
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}

// A project is active if today falls within [startDate, endDate] inclusive.
function isProjectActive(p) {
  const today = new Date()
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const start = parseUTCDate(p.startDate)
  const end   = parseUTCDate(p.endDate)
  if (start && t < start) return false
  if (end && t > end) return false
  return true
}


// ═════════════════════════════════════════════════════════════
//  EDIT PROJECT FORM (popup) — edit every field of a project
//  Saves with PATCH /api/project/update/:id
// ═════════════════════════════════════════════════════════════
const PROJECT_CACHE_KEY = 'local_project_data_cache'

const TYPES = [
  { value: 'hourly', label: '⏱ Hourly' },
  { value: 'daily', label: '☀️ Daily' },
  { value: 'monthly', label: '📅 Monthly' },
  { value: 'milestone', label: '🎯 Milestone' },
]
const INTL_CURRENCIES = ['USD', 'EUR', 'GBP', 'AED', 'SGD']

// Saved date → "YYYY-MM-DD" for a date input
const toInputDate = (d) => {
  if (!d) return ''
  const dt = new Date(d)
  return isNaN(dt) ? '' : dt.toISOString().slice(0, 10)
}
// "09:00" + 30 → "09:30"
const addMinutes = (hhmm, mins) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''))
  if (!m) return ''
  const t = Math.min(24 * 60 - 1, Number(m[1]) * 60 + Number(m[2]) + Number(mins || 0))
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
}
const staffName = (s) => `${s.firstName || ''} ${s.lastName || ''}`.trim() || s.employeeId || 'Staff'
const numStr = (v) => (v === undefined || v === null ? '' : String(Math.round(Number(v) * 100) / 100))

// A project's current team as { staffId: "rate" }.
// Older projects without staff rates get their single amount split so the totals don't change:
//   monthly → expected amount ÷ staff · daily / hourly → the old rate for each person
const initialStaffRates = (p) => {
  const list = p.staffRates || []
  if (list.length > 0) {
    const out = {}
    list.filter(r => r.active !== false).forEach(r => { out[String(r.staffId)] = numStr(r.rate) })
    return out
  }
  const ids = (p.assignedStaff || []).map(String)
  const type = (p.projectType || 'monthly').toLowerCase()
  const each = type === 'monthly'
    ? (Number(p.expectedAmount) || 0) / (ids.length || 1)
    : type === 'daily' ? Number(p.defaultDailyRate) || 0 : Number(p.defaultHourlyRate) || 0
  const out = {}
  ids.forEach(id => { out[id] = each > 0 ? numStr(each) : '' })
  return out
}

// Shadows still running today (they log in to the project but aren't billed team members)
const runningShadowIds = (p) => {
  const today = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10)
  return new Set((p.shadows || []).filter(s => !s.to || toInputDate(s.to) >= today).map(s => String(s.staffId)))
}

// Project → form values (all strings, staff as an id array)
const projectToForm = (p) => ({
  projectName: p.projectName || '',
  customerId: p.customerId ? String(p.customerId) : '',
  projectScope: p.projectScope || 'domestic',
  currency: p.currency || 'INR',
  projectType: p.projectType || 'monthly',
  // Exceptional monthly project: days that count as a full month ('' = standard monthly)
  fullPayDays: Number(p.fullPayDays) > 0 ? String(p.fullPayDays) : '',
  startDate: toInputDate(p.startDate),
  endDate: toInputDate(p.endDate),
  daysCycle: numStr(p.daysCycle ?? 30),
  expectedAmount: numStr(p.expectedAmount ?? 0),
  defaultHourlyRate: numStr(p.defaultHourlyRate ?? 0),
  defaultDailyRate: numStr(p.defaultDailyRate ?? 0),
  loginTime: p.loginTime || '',
  lateWindowMinutes: numStr(p.lateWindowMinutes ?? 30),
  gstApplicable: Boolean(p.gstApplicable),
  tdsPercent: numStr(p.tdsPercent ?? 0),
  amountsInForeignCurrency: Boolean(p.amountsInForeignCurrency),
  defaultFxRate: p.defaultFxRate ? numStr(p.defaultFxRate) : '',
  // International projects paid in ₹: the ₹ pay by month (each amount applies from its month until the next change)
  receiveInInr: Boolean(p.receiveInInr),
  inrPay: (p.inrPay || []).filter(e => e && e.from && Number(e.amount) > 0)
    .map(e => ({ from: String(e.from).slice(0, 7), amount: Math.round(Number(e.amount) * 100) / 100 }))
    .sort((a, b) => (a.from < b.from ? -1 : 1)),
  // Billed team only — shadows stay on the project but are managed in the Project Tracker's Team popup
  assignedStaff: (p.assignedStaff || []).map(String).filter(id => !runningShadowIds(p).has(id)),
  staffRates: initialStaffRates(p),
  // Billed from, per person ("YYYY-MM-DD", '' = since the project started)
  staffFrom: Object.fromEntries((p.staffRates || []).filter(r => r.active !== false).map(r => [String(r.staffId), toInputDate(r.from)])),
  // Month a changed rate starts from, per person ("YYYY-MM"; empty = this month). Earlier months keep the old rate.
  staffRateFrom: {},
  // Name on this project's invoices, per person ('' = their name — designation from the staff details)
  staffBillName: Object.fromEntries((p.staffRates || []).map(r => [String(r.staffId), r.billName || ''])),
  // Milestone projects: % of the project amount + due date (the saved _id keeps its invoice linked)
  milestones: (p.milestones || []).map(m => ({ _id: String(m._id), name: m.name || '', percent: numStr(m.percent), dueDate: String(m.dueDate || '').slice(0, 10) })),
})

const NUMBER_FIELDS = ['daysCycle', 'expectedAmount', 'defaultHourlyRate', 'defaultDailyRate', 'lateWindowMinutes', 'tdsPercent']
// Number fields that may be left empty (sent as null = not set)
const OPTIONAL_NUMBER_FIELDS = ['defaultFxRate']
const sameValue = (a, b) => (a !== null && typeof a === 'object' ? JSON.stringify(a) === JSON.stringify(b) : (a ?? '') === (b ?? ''))
// Changing any of these sends the whole team with its rates
const TEAM_KEYS = ['assignedStaff', 'staffRates', 'staffFrom', 'staffRateFrom', 'staffBillName', 'projectType']
const thisMonthKey = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 7)
// The rate saved for someone now (null = not on the project yet)
const savedRateOf = (p, id) => {
  const r = ((p && p.staffRates) || []).find(x => String(x.staffId) === String(id) && x.active !== false)
  return r ? Number(r.rate) || 0 : null
}
// "$100 to Nov 2026 · $200 from Dec 2026" for someone whose rate changed
const rateHistoryText = (p, id, sym) => {
  const r = ((p && p.staffRates) || []).find(x => String(x.staffId) === String(id))
  const list = [...((r && r.rates) || [])].sort((a, b) => (String(a.from || '') < String(b.from || '') ? -1 : 1))
  if (list.length < 2) return ''
  const lab = (ym) => { const [y, m] = String(ym).split('-').map(Number); return `${MONTHS[m - 1]} ${y}` }
  const prev = (ym) => { const [y, m] = ym.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}` }
  return list.map((e, i) => {
    const next = list[i + 1]
    const amt = `${sym}${Math.round(Number(e.rate) * 100) / 100}`
    if (!e.from) return `${amt} to ${lab(prev(next.from))}`
    return next ? `${amt} ${lab(e.from)}–${lab(prev(next.from))}` : `${amt} from ${lab(e.from)}`
  }).join(' · ')
}
const todayIso = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10)

// "2026-06" → "Jun 2026" · the month before "2026-06" → "2026-05"
const ymLabel = (ym) => { const [y, m] = String(ym || '').split('-').map(Number); return y && m ? `${MONTHS[m - 1]} ${y}` : '' }
const ymPrev = (ym) => { const [y, m] = ym.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}` }

const EditProjectForm = ({ project, staffList: staffFromParent, onClose, onSaved }) => {
  const initial = useMemo(() => projectToForm(project), [project])
  const [form, setForm] = useState(initial)
  // "Add a pay change" inputs (not saved until added to the list)
  const [payFrom, setPayFrom] = useState(() => {
    const d = new Date()
    return (project.inrPay || []).length ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` : toInputDate(project.startDate).slice(0, 7)
  })
  const [payAmount, setPayAmount] = useState('')
  const [errors, setErrors] = useState({})
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [staffList, setStaffList] = useState(staffFromParent || [])
  const [staffSearch, setStaffSearch] = useState('')
  const [customers, setCustomers] = useState([])
  const [customersLoaded, setCustomersLoaded] = useState(false)

  // Customers to bill (refreshed when you come back to this tab, e.g. after adding one)
  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        const res = await fetch(`${API_BASE}/customers/all`)
        if (!res.ok) return
        const data = await res.json()
        const list = (Array.isArray(data) ? data : []).slice()
          .sort((a, b) => String(a.legalName || a.tradeName || '').localeCompare(String(b.legalName || b.tradeName || '')))
        if (!cancelled) setCustomers(list)
      } catch (e) { /* the picker just stays empty */ } finally {
        if (!cancelled) setCustomersLoaded(true)
      }
    }
    load()
    window.addEventListener('focus', load)
    return () => { cancelled = true; window.removeEventListener('focus', load) }
  }, [])
  const customerLabel = (c) => {
    const name = c.legalName || c.tradeName || 'Customer'
    const extra = c.type === 'international' ? (c.address?.country || 'International') : (c.gstin || c.address?.state || '')
    return extra ? `${name} · ${extra}` : name
  }

  // Load staff if the page didn't pass them in
  useEffect(() => {
    if (staffFromParent && staffFromParent.length) { setStaffList(staffFromParent); return }
    let cancelled = false
    ;(async () => {
      try {
        const res = await fetch(`${API_BASE}/staff/all`)
        if (!res.ok) return
        const data = await res.json()
        if (!cancelled) setStaffList(Array.isArray(data) ? data : [])
      } catch (e) { /* staff list stays empty */ }
    })()
    return () => { cancelled = true }
  }, [staffFromParent])

  // International project paid in ₹: billed from the ₹ pay by month, not the staff rates
  const inrMode = form.projectScope === 'international' && form.receiveInInr
  const latestPay = form.inrPay.length ? form.inrPay[form.inrPay.length - 1].amount : 0
  const addPayChange = () => {
    const amount = Number(payAmount)
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(payFrom)) { setErrors(e => ({ ...e, inrPay: 'Pick the month the pay starts from' })); return }
    if (!(amount > 0)) { setErrors(e => ({ ...e, inrPay: 'Enter the pay received in ₹' })); return }
    set('inrPay', [...form.inrPay.filter(x => x.from !== payFrom), { from: payFrom, amount: Math.round(amount * 100) / 100 }]
      .sort((a, b) => (a.from < b.from ? -1 : 1)))
    setPayAmount('')
  }
  const removePayChange = (from) => set('inrPay', form.inrPay.filter(x => x.from !== from))

  // Projects with staff are billed from each person's rate; the amount is their total
  const isMilestone = form.projectType === 'milestone'
  const staffMode = !isMilestone && form.assignedStaff.length > 0
  const msPercent = (form.milestones || []).reduce((t, m) => t + (Number(m.percent) || 0), 0)
  const setMilestone = (i, field, value) => {
    set('milestones', form.milestones.map((m, j) => (j === i ? { ...m, [field]: value } : m)))
    setErrors(e => ({ ...e, milestones: undefined }))
  }
  const addMilestone = () => set('milestones', [...form.milestones, { _id: '', name: '', percent: '', dueDate: '' }])
  const removeMilestone = (i) => set('milestones', form.milestones.filter((_, j) => j !== i))
  const teamTotal = Math.round(form.assignedStaff.reduce((t, id) => t + (Number(form.staffRates[id]) || 0), 0) * 100) / 100

  const changedKeys = Object.keys(form).filter(k => {
    if (k === 'staffRates' || k === 'staffFrom' || k === 'staffBillName') {
      // only the rates / dates of people on the team count
      const pick = (o) => form.assignedStaff.map(id => String(o[id] ?? '').trim())
      return JSON.stringify(pick(form[k])) !== JSON.stringify(pick(initial[k]))
    }
    return !sameValue(form[k], initial[k])
  })
  const isDirty = changedKeys.length > 0

  const close = () => {
    if (saving) return
    if (isDirty && !window.confirm('Discard your changes?')) return
    onClose()
  }

  // Esc closes; stop the page behind from scrolling
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') close() }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  })

  const set = (key, value) => {
    setForm(f => ({ ...f, [key]: value }))
    if (errors[key]) setErrors(e => ({ ...e, [key]: undefined }))
  }

  const setScope = (scope) => {
    setForm(f => ({
      ...f,
      projectScope: scope,
      currency: scope === 'international' ? (f.currency !== 'INR' ? f.currency : 'USD') : 'INR',
      // Domestic amounts are always in ₹
      amountsInForeignCurrency: scope === 'international' ? f.amountsInForeignCurrency : false,
      receiveInInr: scope === 'international' ? f.receiveInInr : false,
      // International projects have no GST and no TDS
      gstApplicable: scope === 'international' ? false : f.gstApplicable,
      tdsPercent: scope === 'international' ? '0' : f.tdsPercent,
    }))
  }

  const toggleStaff = (id) => {
    setForm(f => {
      const adding = !f.assignedStaff.includes(id)
      // Someone new on a project that has already started is billed from today (change the date if needed)
      const wasOn = (project.staffRates || []).some(r => String(r.staffId) === id && r.active !== false)
      const staffFrom = adding && !wasOn
        ? { ...f.staffFrom, [id]: f.startDate && todayIso() > f.startDate ? todayIso() : '' }
        : f.staffFrom
      return {
        ...f,
        staffFrom,
        assignedStaff: adding ? [...f.assignedStaff, id] : f.assignedStaff.filter(x => x !== id),
      }
    })
    setErrors(e => ({ ...e, loginTime: undefined, staffRates: undefined }))
  }

  const setStaffRate = (id, value) => {
    setForm(f => ({ ...f, staffRates: { ...f.staffRates, [id]: value } }))
    if (errors.staffRates) setErrors(e => ({ ...e, staffRates: undefined }))
  }

  const validate = () => {
    const e = {}
    if (!form.projectName.trim()) e.projectName = 'Project name is required'
    if (!form.startDate) e.startDate = 'Start date is required'
    if (!form.endDate) e.endDate = 'End date is required'
    if (form.startDate && form.endDate && form.endDate < form.startDate) e.endDate = 'End date must be after start date'
    if (!form.daysCycle || Number(form.daysCycle) <= 0) e.daysCycle = 'Enter a valid days cycle'
    if (isMilestone) {
      if (!(Number(form.expectedAmount) > 0)) e.expectedAmount = 'Project amount is required'
      if (!form.milestones.length) e.milestones = 'Add at least one milestone'
      else if (form.milestones.some(m => !(Number(m.percent) > 0) || Number(m.percent) > 100)) e.milestones = 'Give every milestone a percentage above 0'
      else if (form.milestones.some(m => !m.dueDate)) e.milestones = 'Pick a due date for every milestone'
      else if (msPercent > 100.0001) e.milestones = `The milestones add up to ${Math.round(msPercent * 100) / 100}% — they can't be more than 100%`
    } else if (inrMode) {
      // Paid in ₹: the ₹ pay is the amount; staff rates aren't needed
      if (form.inrPay.length === 0) e.inrPay = 'Add the pay you receive in ₹ (month + amount)'
      if (!(Number(form.defaultFxRate) > 0)) e.defaultFxRate = `Enter the rate to show your ₹ pay in ${form.currency}`
    } else if (staffMode) {
      if (form.assignedStaff.some(id => !(Number(form.staffRates[id]) > 0))) e.staffRates = 'Enter a rate above 0 for every staff member'
    } else {
      if (form.projectType === 'monthly' && !(Number(form.expectedAmount) > 0)) e.expectedAmount = 'Expected amount is required'
      if (form.projectType === 'hourly' && !(Number(form.defaultHourlyRate) > 0)) e.defaultHourlyRate = 'Hourly rate is required'
      if (form.projectType === 'daily' && !(Number(form.defaultDailyRate) > 0)) e.defaultDailyRate = 'Daily rate is required'
    }
    if (form.assignedStaff.some(id => form.staffFrom[id] && ((form.startDate && form.staffFrom[id] < form.startDate) || (form.endDate && form.staffFrom[id] > form.endDate)))) {
      e.staffRates = 'Each "billed from" date must be within the project dates (leave it empty to bill from the start)'
    }
    if (!isMilestone && form.assignedStaff.length > 0 && !form.loginTime) e.loginTime = 'Set a login time for the assigned staff'
    if (!inrMode && form.projectScope === 'international' && form.amountsInForeignCurrency &&
        form.defaultFxRate !== '' && !(Number(form.defaultFxRate) > 0)) e.defaultFxRate = 'Enter a rate above 0'
    if (form.projectType === 'monthly' && form.fullPayDays !== '') {
      const n = Number(form.fullPayDays)
      if (!Number.isInteger(n) || n < 1 || n > 31) e.fullPayDays = 'Enter the days for full pay (1–31)'
    }
    const tdsN = Number(form.tdsPercent)
    if (form.projectScope !== 'international' && form.tdsPercent !== '' && (!Number.isFinite(tdsN) || tdsN < 0 || tdsN > 100)) e.tdsPercent = 'Enter 0 to 100%'
    const lw = Number(form.lateWindowMinutes)
    if (form.lateWindowMinutes !== '' && (!Number.isFinite(lw) || lw < 0 || lw > 240)) e.lateWindowMinutes = 'Enter 0 to 240 minutes'
    return e
  }

  const handleSave = async (ev) => {
    ev.preventDefault()
    if (!isDirty) { onClose(); return }
    const errs = validate()
    if (Object.keys(errs).length) { setErrors(errs); return }

    // Send only what changed
    const payload = {}
    changedKeys.forEach(k => {
      if (k === 'staffRates' || k === 'assignedStaff' || k === 'staffFrom' || k === 'staffRateFrom' || k === 'staffBillName') return // sent together below
      const v = form[k]
      if (k === 'customerId') { payload.customerId = v || null; return }
      if (k === 'milestones') return // sent below
      if (OPTIONAL_NUMBER_FIELDS.includes(k)) payload[k] = v === '' ? null : Number(v)
      else if (NUMBER_FIELDS.includes(k)) payload[k] = v === '' ? (k === 'lateWindowMinutes' ? 30 : 0) : Number(v)
      else if (typeof v === 'string') payload[k] = v.trim()
      else payload[k] = v
    })
    // Milestone project: the whole list (the project amount is sent above when changed)
    if (isMilestone && (changedKeys.includes('milestones') || changedKeys.includes('projectType'))) {
      payload.milestones = form.milestones.map(m => ({ ...(m._id ? { _id: m._id } : {}), name: m.name.trim(), percent: Number(m.percent), dueDate: m.dueDate }))
      if (changedKeys.includes('projectType')) payload.expectedAmount = Number(form.expectedAmount) || 0
    }
    if (!isMilestone && changedKeys.some(k => TEAM_KEYS.includes(k)) && (staffMode || (project.staffRates || []).length > 0 || changedKeys.includes('assignedStaff'))) {
      // Paid in ₹: each person's rate is their share of the latest ₹ pay in the project's currency (billing uses the ₹ pay)
      const fxN = Number(form.defaultFxRate) || 0
      const share = inrMode && fxN > 0 && form.assignedStaff.length
        ? Math.max(0.01, Math.round((latestPay / fxN / form.assignedStaff.length) * 100) / 100) : 0
      payload.staffRates = form.assignedStaff.map(id => {
        const rate = inrMode ? share : Number(form.staffRates[id]) || 0
        const saved = savedRateOf(project, id)
        const changed = !inrMode && saved !== null && Math.round(saved * 100) !== Math.round(rate * 100)
        return {
          staffId: id, rate, from: form.staffFrom[id] || null,
          // Name on this project's invoices ('' = name — designation); changing it renames earlier invoices too
          billName: String(form.staffBillName[id] || '').replace(/\s+/g, ' ').trim(),
          // A changed rate applies from the month picked (this month if none) — earlier months keep the old rate
          ...(changed ? { rateFrom: form.staffRateFrom[id] || thisMonthKey() } : {}),
        }
      })
    }
    if (form.projectScope === 'international') {
      if (project.gstApplicable) payload.gstApplicable = false
      if (Number(project.tdsPercent) > 0) payload.tdsPercent = 0
    }
    // Turned on "paid in ₹" → amounts are kept in the project's currency for this project
    if (inrMode && !project.amountsInForeignCurrency) payload.amountsInForeignCurrency = true

    setSaving(true)
    setSaveError('')
    try {
      const res = await fetch(`${API_BASE}/project/update/${project._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || 'Failed to update project')
      // The Project Tracker caches projects in this tab — make it reload fresh data
      try { sessionStorage.removeItem(PROJECT_CACHE_KEY) } catch (e) { /* ignore */ }
      onSaved(data)
    } catch (err) {
      setSaveError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const rateUnit = form.projectType === 'hourly' ? '/hr' : form.projectType === 'daily' ? '/day' : form.projectType === 'milestone' ? '' : '/month'
  const amountField = form.projectType === 'monthly' || form.projectType === 'milestone' ? 'expectedAmount'
    : form.projectType === 'hourly' ? 'defaultHourlyRate' : 'defaultDailyRate'
  // Currency the amount is entered in
  const foreignForm = form.projectScope === 'international' && (form.amountsInForeignCurrency || form.receiveInInr)
  const amtCur = foreignForm ? form.currency : '₹'
  const amtSym = foreignForm ? (CUR_SYMBOL[form.currency] || `${form.currency} `).trim() : '₹'
  // Amount used for the GST / TDS preview: the team total, or the typed amount for projects without staff
  const billAmount = inrMode ? latestPay : staffMode ? teamTotal : (Number(form[amountField]) || 0)
  const amountLabel = form.projectType === 'milestone' ? 'Project Amount'
    : form.projectType === 'monthly' ? 'Expected Amount / month'
    : form.projectType === 'hourly' ? 'Default Hourly Rate' : 'Default Daily Rate'

  const q = staffSearch.trim().toLowerCase()
  const shownStaff = staffList.filter(s =>
    !q || `${staffName(s)} ${s.employeeId || ''} ${s.designation || ''}`.toLowerCase().includes(q))
  const cls = (key) => `epm-input${errors[key] ? ' err' : ''}${changedKeys.includes(key) ? ' changed' : ''}`

  return (
    <div className="epm-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}>
      <style>{`
        @keyframes epmFade { from { opacity: 0 } to { opacity: 1 } }
        @keyframes epmPop { from { opacity: 0; transform: translateY(8px) scale(0.98) } to { opacity: 1; transform: none } }
        .epm-overlay { position: fixed; inset: 0; background: rgba(15,23,42,0.45); backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); display: flex; align-items: center; justify-content: center; padding: clamp(10px, 3vw, 28px); z-index: 1000; font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif; animation: epmFade 0.15s ease-out; }
        .epm-overlay * { box-sizing: border-box; }
        .epm-box { background: #fff; border-radius: 20px; width: 100%; max-width: 680px; max-height: min(92vh, 940px); display: flex; flex-direction: column; box-shadow: 0 30px 80px rgba(15,23,42,0.28); border: 1px solid #e2e8f0; overflow: hidden; animation: epmPop 0.18s ease-out; }
        .epm-head { padding: 20px 26px; border-bottom: 1px solid #e2e8f0; display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-shrink: 0; background: linear-gradient(135deg, #f8fafc 0%, #eef2ff 100%); }
        .epm-eyebrow { font-size: 11.5px; font-weight: 700; letter-spacing: 1.2px; text-transform: uppercase; color: #4f46e5; margin-bottom: 3px; }
        .epm-title { font-size: 19px; font-weight: 700; color: #0f172a; letter-spacing: -0.3px; }
        .epm-sub { font-size: 13px; color: #64748b; margin-top: 2px; }
        .epm-x { width: 36px; height: 36px; flex-shrink: 0; border: 1px solid #e2e8f0; background: #fff; font-size: 20px; line-height: 1; color: #64748b; cursor: pointer; border-radius: 10px; }
        .epm-x:hover { background: #f8fafc; color: #0f172a; }
        .epm-body { padding: 4px 26px 20px; overflow-y: auto; flex: 1; min-height: 0; }
        .epm-section { display: flex; align-items: center; gap: 8px; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: #4338ca; margin: 22px 0 12px; }
        .epm-section::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: #4f46e5; }
        .epm-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px 16px; }
        .epm-field { display: flex; flex-direction: column; min-width: 0; }
        .epm-field.wide { grid-column: 1 / -1; }
        .epm-field label { font-size: 12.5px; font-weight: 600; color: #475569; margin-bottom: 6px; }
        .epm-req { color: #e11d48; }
        .epm-input { font-family: inherit; font-size: 14px; color: #0f172a; border: 1px solid #e2e8f0; border-radius: 10px; height: 42px; padding: 0 12px; background: #f8fafc; outline: none; width: 100%; transition: border-color 0.13s, box-shadow 0.13s, background 0.13s; }
        .epm-input:focus { border-color: #4f46e5; background: #fff; box-shadow: 0 0 0 3px rgba(79,70,229,0.14); }
        .epm-input.changed { border-color: #f59e0b; background: #fffbeb; }
        .epm-input.err { border-color: #e11d48; background: #fff1f2; }
        .epm-err { font-size: 12px; color: #e11d48; margin-top: 5px; }
        .epm-select-wrap { position: relative; }
        .epm-select-wrap select { appearance: none; -webkit-appearance: none; padding-right: 36px; cursor: pointer; }
        .epm-select-wrap svg { position: absolute; right: 12px; top: 50%; transform: translateY(-50%); pointer-events: none; color: #64748b; }
        .epm-hint { font-size: 12px; color: #64748b; margin-top: 6px; line-height: 1.5; }
        .epm-hint a { color: #4338ca; font-weight: 600; text-decoration: none; }
        .epm-hint a:hover { text-decoration: underline; }
        .epm-pills { display: flex; gap: 8px; flex-wrap: wrap; }
        .epm-pill { height: 40px; padding: 0 15px; border-radius: 10px; border: 1.5px solid #e2e8f0; background: #fff; color: #64748b; font: inherit; font-size: 13.5px; font-weight: 500; cursor: pointer; transition: all 0.13s; }
        .epm-pill:hover { border-color: #c7d2fe; color: #3730a3; }
        .epm-pill.active { border-color: #a5b4fc; background: #eef2ff; color: #3730a3; font-weight: 600; }
        .epm-pill.changed { box-shadow: 0 0 0 3px #fde68a; }
        .epm-prefix { position: relative; }
        .epm-prefix span { position: absolute; left: 11px; top: 50%; transform: translateY(-50%); color: #9ca3af; font-size: 13.5px; pointer-events: none; }
        .epm-prefix .epm-input { padding-left: 26px; }
        .epm-note { font-size: 11.5px; color: #6b7280; background: #fafafa; border: 1px dashed #d1d5db; border-radius: 9px; padding: 8px 11px; line-height: 1.55; margin-top: 10px; }
        .epm-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
        .epm-chip { display: inline-flex; align-items: center; gap: 5px; padding: 4px 6px 4px 10px; border-radius: 999px; background: #eef2ff; border: 1px solid #e0e7ff; color: #3730a3; font-size: 12px; font-weight: 500; }
        .epm-chip button { border: none; background: transparent; color: #6366f1; cursor: pointer; font-size: 14px; line-height: 1; padding: 0 2px; }
        .epm-list { border: 1px solid #ececec; border-radius: 10px; max-height: 190px; overflow-y: auto; }
        .epm-total-box { display: flex; flex-direction: column; gap: 2px; border: 1px dashed #d1d5db; border-radius: 9px; padding: 7px 10px; background: #fafafa; }
        .epm-total-box b { font-size: 14px; color: #18181b; font-variant-numeric: tabular-nums; }
        .epm-total-box span { font-size: 11px; color: #6b7280; }
        .epm-rates { border: 1px solid #ececec; border-radius: 10px; overflow: hidden; margin-bottom: 8px; }
        .epm-rates.changed { border-color: #f59e0b; }
        .epm-rate-row { display: flex; align-items: center; gap: 8px; padding: 7px 10px; border-bottom: 1px solid #f4f4f5; }
        .epm-rate-row:last-child { border-bottom: none; }
        .epm-rate-name { flex: 1; min-width: 0; font-size: 12.5px; font-weight: 500; color: #18181b; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .epm-rate-input { display: inline-flex; align-items: center; gap: 4px; border: 1px solid #e5e7eb; border-radius: 8px; padding: 0 8px; background: #fff; font-size: 12px; color: #9ca3af; }
        .epm-rate-input:focus-within { border-color: #18181b; }
        .epm-rate-input.err { border-color: #dc2626; background: #fef2f2; }
        .epm-rate-input input { width: 80px; border: none; outline: none; padding: 6px 0; font: inherit; font-size: 12.5px; color: #18181b; text-align: right; background: transparent; }
        .epm-rate-input .unit { font-size: 11px; }
        .epm-rate-input.from input { width: 118px; text-align: left; }
        .epm-rate-row { flex-wrap: wrap; }
        .epm-billname { flex-basis: 100%; display: flex; align-items: center; flex-wrap: wrap; gap: 8px; font-size: 11.5px; color: #71717a; }
        .epm-billname span { white-space: nowrap; }
        .epm-billname input { flex: 1; min-width: 180px; height: 30px; border: 1px solid #e4e4e7; border-radius: 8px; background: #fff; font: inherit; font-size: 12.5px; padding: 0 9px; color: #18181b; }
        .epm-billname input:focus { outline: none; border-color: #6366f1; box-shadow: 0 0 0 3px rgba(99,102,241,.12); }
        .epm-billname.changed input { border-color: #f59e0b; background: #fffbeb; }
        .epm-billname em { flex-basis: 100%; font-style: normal; color: #b45309; }
        .epm-rate-change { flex-basis: 100%; display: flex; align-items: center; flex-wrap: wrap; gap: 6px; padding: 6px 9px; border-radius: 8px; background: #fffbeb; border: 1px solid #fde68a; color: #92400e; font-size: 12px; }
        .epm-rate-change input { height: 28px; border: 1px solid #fcd34d; border-radius: 7px; background: #fff; font: inherit; font-size: 12px; padding: 0 6px; color: #18181b; }
        @media (max-width: 560px) { .epm-rate-row { flex-wrap: wrap; } .epm-rate-name { flex-basis: 100%; } }
        .epm-rate-x { border: none; background: transparent; color: #9ca3af; cursor: pointer; font-size: 16px; line-height: 1; padding: 2px 4px; border-radius: 6px; }
        .epm-rate-x:hover { color: #dc2626; background: #fef2f2; }
        .epm-item { display: flex; align-items: center; gap: 10px; padding: 8px 12px; cursor: pointer; border-bottom: 1px solid #f4f4f5; font-size: 12.5px; color: #18181b; }
        .epm-item:last-child { border-bottom: none; }
        .epm-item:hover { background: #f8fafc; }
        .epm-item input { width: 16px; height: 16px; accent-color: #4f46e5; cursor: pointer; flex-shrink: 0; }
        .epm-meta { font-size: 11.5px; color: #94a3b8; }
        .epm-empty { padding: 14px; font-size: 13px; color: #94a3b8; text-align: center; }
        .epm-save-err { margin-top: 16px; padding: 11px 14px; border-radius: 11px; background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; font-size: 13px; }
        .epm-foot { padding: 16px 26px; border-top: 1px solid #f1f5f9; display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-shrink: 0; background: #f8fafc; }
        .epm-changes { font-size: 13px; color: #64748b; }
        .epm-changes b { color: #b45309; }
        .epm-btn { font-family: inherit; font-size: 14px; font-weight: 600; border-radius: 10px; height: 42px; padding: 0 18px; cursor: pointer; }
        .epm-btn.ghost { background: #fff; border: 1px solid #e2e8f0; color: #334155; }
        .epm-btn.ghost:hover { background: #f8fafc; }
        .epm-btn.primary { background: #0f172a; border: 1px solid #0f172a; color: #fff; box-shadow: 0 2px 6px rgba(15,23,42,0.18); }
        .epm-btn.primary:hover:not(:disabled) { background: #000; }
        .epm-btn:disabled { opacity: 0.55; cursor: not-allowed; }
        @media (max-width: 560px) {
          .epm-grid { grid-template-columns: 1fr; }
          .epm-foot { flex-direction: column; align-items: stretch; }
          .epm-foot > div:last-child { display: flex; gap: 8px; }
          .epm-foot .epm-btn { flex: 1; }
        }
      `}</style>

      <form className="epm-box" onSubmit={handleSave} role="dialog" aria-modal="true" aria-labelledby="epm-title">
        <div className="epm-head">
          <div>
            <div className="epm-eyebrow">Edit Project</div>
            <div className="epm-title" id="epm-title">{project.projectName}</div>
            <div className="epm-sub">{(project.projectType || 'monthly').replace(/^./, c => c.toUpperCase())} billing · {(project.projectScope || 'domestic') === 'international' ? 'International' : 'Domestic'}</div>
          </div>
          <button type="button" className="epm-x" aria-label="Close" onClick={close}>×</button>
        </div>

        <div className="epm-body">
          <div className="epm-section">Project</div>
          <div className="epm-grid">
            <div className="epm-field wide">
              <label htmlFor="epm-name">Project Name <span className="epm-req">*</span></label>
              <input id="epm-name" className={cls('projectName')} value={form.projectName} onChange={e => set('projectName', e.target.value)} disabled={saving} />
              {errors.projectName && <div className="epm-err">{errors.projectName}</div>}
            </div>
            <div className="epm-field wide">
              <label htmlFor="epm-customer">Customer (bill to)</label>
              <div className="epm-select-wrap">
                <select id="epm-customer" className={cls('customerId')} value={form.customerId} onChange={e => set('customerId', e.target.value)} disabled={saving}>
                  <option value="">{customersLoaded && customers.length === 0 ? 'No customers yet' : 'No customer — choose when raising an invoice'}</option>
                  {form.customerId && !customers.some(c => String(c._id) === form.customerId) && customersLoaded && (
                    <option value={form.customerId}>Customer no longer exists</option>
                  )}
                  {customers.map(c => <option key={c._id} value={String(c._id)}>{customerLabel(c)}</option>)}
                </select>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 9l-7 7-7-7" /></svg>
              </div>
              <div className="epm-hint">
                Invoices for this project are billed to this customer (month-end invoices need one).{' '}
                <a href="/customers" target="_blank" rel="noreferrer">Add a customer ↗</a>
              </div>
            </div>
            <div className="epm-field wide">
              <label>Scope</label>
              <div className="epm-pills">
                {[['domestic', '🏠 Domestic'], ['international', '🌍 International']].map(([v, l]) => (
                  <button key={v} type="button" disabled={saving}
                    className={`epm-pill${form.projectScope === v ? ' active' : ''}${form.projectScope === v && changedKeys.includes('projectScope') ? ' changed' : ''}`}
                    onClick={() => setScope(v)}>{l}</button>
                ))}
              </div>
            </div>
            <div className="epm-field">
              <label htmlFor="epm-start">Start Date <span className="epm-req">*</span></label>
              <input id="epm-start" type="date" className={cls('startDate')} value={form.startDate} onChange={e => set('startDate', e.target.value)} disabled={saving} />
              {errors.startDate && <div className="epm-err">{errors.startDate}</div>}
            </div>
            <div className="epm-field">
              <label htmlFor="epm-end">End Date <span className="epm-req">*</span></label>
              <input id="epm-end" type="date" min={form.startDate} className={cls('endDate')} value={form.endDate} onChange={e => set('endDate', e.target.value)} disabled={saving} />
              {errors.endDate && <div className="epm-err">{errors.endDate}</div>}
            </div>
            <div className="epm-field">
              <label htmlFor="epm-cycle">Payment Days Cycle <span className="epm-req">*</span></label>
              <input id="epm-cycle" type="number" min="1" className={cls('daysCycle')} value={form.daysCycle} onChange={e => set('daysCycle', e.target.value)} disabled={saving} />
              {errors.daysCycle && <div className="epm-err">{errors.daysCycle}</div>}
            </div>
            {form.projectScope === 'international' && (
              <div className="epm-field">
                <label htmlFor="epm-cur">Billing Currency</label>
                <select id="epm-cur" className={cls('currency')} value={form.currency} onChange={e => set('currency', e.target.value)} disabled={saving}>
                  {INTL_CURRENCIES.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
            )}
          </div>

          <div className="epm-section">Billing</div>
          <div className="epm-grid">
            <div className="epm-field wide">
              <label>Billing Type</label>
              <div className="epm-pills">
                {TYPES.map(t => (
                  <button key={t.value} type="button" disabled={saving}
                    className={`epm-pill${form.projectType === t.value ? ' active' : ''}${form.projectType === t.value && changedKeys.includes('projectType') ? ' changed' : ''}`}
                    onClick={() => set('projectType', t.value)}>{t.label}</button>
                ))}
              </div>
            </div>
            {form.projectType === 'monthly' && (
              <div className="epm-field wide">
                <label>Project Category</label>
                <div className="epm-pills">
                  {[['', 'Standard · rate × days ÷ working days'], ['x', 'Exceptional · full pay after set days']].map(([v, l]) => {
                    const on = v === '' ? form.fullPayDays === '' : form.fullPayDays !== ''
                    return (
                      <button key={l} type="button" disabled={saving}
                        className={`epm-pill${on ? ' active' : ''}${on && changedKeys.includes('fullPayDays') ? ' changed' : ''}`}
                        onClick={() => { set('fullPayDays', v === '' ? '' : (form.fullPayDays || String(project.fullPayDays > 0 ? project.fullPayDays : 20))); setErrors(x => ({ ...x, fullPayDays: undefined })) }}>{l}</button>
                    )
                  })}
                </div>
                {form.fullPayDays !== '' && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                    <input type="number" min="1" max="31" step="1" className="epm-input" style={{ width: 110 }}
                      value={form.fullPayDays} onChange={e => { set('fullPayDays', e.target.value === '' ? '0' : e.target.value); setErrors(x => ({ ...x, fullPayDays: undefined })) }}
                      disabled={saving} aria-label="Days for full pay" />
                    <span className="epm-meta">days = full month · fewer → rate × days ÷ {Number(form.fullPayDays) || '…'}</span>
                  </div>
                )}
                {errors.fullPayDays && <div className="epm-err">{errors.fullPayDays}</div>}
              </div>
            )}
            {/* Payments in ₹ are recorded on the invoice now — this only shows for older projects set as "paid in ₹", so it can be switched off */}
            {form.projectScope === 'international' && project.receiveInInr && (
              <div className="epm-field wide">
                <label>Payment received in</label>
                <div className="epm-pills">
                  {[[false, `${form.currency} (rates in ${form.currency})`], [true, 'INR (₹ — the amount I receive)']].map(([v, l]) => (
                    <button key={String(v)} type="button" disabled={saving}
                      className={`epm-pill${form.receiveInInr === v ? ' active' : ''}${form.receiveInInr === v && changedKeys.includes('receiveInInr') ? ' changed' : ''}`}
                      onClick={() => { set('receiveInInr', v); setErrors(e => ({ ...e, inrPay: undefined, staffRates: undefined })) }}>{l}</button>
                  ))}
                </div>
              </div>
            )}
            {inrMode && (
              <div className="epm-field wide">
                <label>{form.projectType === 'hourly' ? 'Hourly rate' : form.projectType === 'daily' ? 'Daily rate' : 'Monthly pay'} received (₹, before GST) by month <span className="epm-req">*</span></label>
                {form.inrPay.length > 0 && (
                  <div className={`epm-rates${changedKeys.includes('inrPay') ? ' changed' : ''}`}>
                    {form.inrPay.map((e, i) => {
                      const next = form.inrPay[i + 1]
                      const fxN = Number(form.defaultFxRate) || 0
                      return (
                        <div key={e.from} className="epm-rate-row">
                          <span className="epm-rate-name"><b>{ymLabel(e.from)}</b>{next ? ` – ${ymLabel(ymPrev(next.from))}` : ' onward'}</span>
                          <span style={{ fontSize: 13, fontWeight: 700, color: '#0f172a' }}>{fmt(e.amount)}{rateUnit}</span>
                          <span className="epm-meta" style={{ minWidth: 90, textAlign: 'right' }}>
                            {fxN > 0 ? `≈ ${amtSym}${(Math.round((e.amount / fxN) * 100) / 100).toLocaleString('en-US')}` : 'set a rate'}
                          </span>
                          <button type="button" className="epm-rate-x" aria-label={`Remove ${ymLabel(e.from)}`} onClick={() => removePayChange(e.from)} disabled={saving}>×</button>
                        </div>
                      )
                    })}
                  </div>
                )}
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <input type="month" className="epm-input" style={{ flex: '0 0 170px' }} value={payFrom}
                    onChange={e => { setPayFrom(e.target.value); setErrors(x => ({ ...x, inrPay: undefined })) }} disabled={saving} aria-label="Pay from month" />
                  <div className="epm-prefix" style={{ flex: '1 1 150px' }}>
                    <span>₹</span>
                    <input type="number" min="0" step="any" className="epm-input" placeholder={form.projectType === 'monthly' ? 'e.g. 100000' : 'e.g. 5000'}
                      value={payAmount} onChange={e => { setPayAmount(e.target.value); setErrors(x => ({ ...x, inrPay: undefined })) }}
                      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addPayChange() } }} disabled={saving} aria-label="Pay received in ₹" />
                  </div>
                  <button type="button" className="epm-btn ghost" onClick={addPayChange} disabled={saving}>
                    {form.inrPay.some(x => x.from === payFrom) ? 'Update' : 'Add'}
                  </button>
                </div>
                {errors.inrPay && <div className="epm-err">{errors.inrPay}</div>}
                <div className="epm-hint">
                  Each amount applies from its month until the next change — earlier months keep their amount.
                  E.g. ₹1,00,000 from April and ₹1,50,000 from June → April–May ₹1,00,000, June onward ₹1,50,000.
                  {Number(payAmount) > 0 && Number(form.defaultFxRate) > 0 && <> Now: {fmt(Number(payAmount))} ÷ ₹{form.defaultFxRate} ≈ <b>{amtSym}{(Math.round((Number(payAmount) / Number(form.defaultFxRate)) * 100) / 100).toLocaleString('en-US')}</b>.</>}
                </div>
              </div>
            )}
            {form.projectScope === 'international' && !inrMode && (
              <div className="epm-field wide">
                <label>Amounts are in</label>
                <div className="epm-pills">
                  {[[true, `${form.currency} (rate set each month)`], [false, '₹ (already converted)']].map(([v, l]) => (
                    <button key={String(v)} type="button" disabled={saving}
                      className={`epm-pill${form.amountsInForeignCurrency === v ? ' active' : ''}${form.amountsInForeignCurrency === v && changedKeys.includes('amountsInForeignCurrency') ? ' changed' : ''}`}
                      onClick={() => set('amountsInForeignCurrency', v)}>{l}</button>
                  ))}
                </div>
              </div>
            )}
            {inrMode ? null : staffMode ? (
              <div className="epm-field">
                <label>{amountLabel} ({amtCur}, before GST)</label>
                <div className="epm-total-box">
                  <b>{amtSym}{teamTotal.toLocaleString('en-IN')}</b>
                  <span>total of {form.assignedStaff.length} staff rate{form.assignedStaff.length !== 1 ? 's' : ''} · set below</span>
                </div>
              </div>
            ) : (
              <div className="epm-field">
                <label htmlFor="epm-amt">{amountLabel} ({amtCur}, before GST) <span className="epm-req">*</span></label>
                <div className="epm-prefix">
                  <span>{amtSym}</span>
                  <input id="epm-amt" type="number" min="0" step="any" className={cls(amountField)} value={form[amountField]} onChange={e => set(amountField, e.target.value)} disabled={saving} style={amtSym.length > 1 ? { paddingLeft: 40 } : undefined} />
                </div>
                {errors[amountField] && <div className="epm-err">{errors[amountField]}</div>}
              </div>
            )}
            {isMilestone && (
              <div className="epm-field wide">
                <label>Milestones <span className="epm-req">*</span> <span style={{ color: '#94a3b8', fontWeight: 500 }}>(% of the project amount · due date)</span></label>
                {form.milestones.length > 0 && (
                  <div className={`epm-rates${changedKeys.includes('milestones') ? ' changed' : ''}`}>
                    {form.milestones.map((m, i) => {
                      const amt = Math.round((Number(form.expectedAmount) || 0) * (Number(m.percent) || 0)) / 100
                      return (
                        <div key={m._id || `new-${i}`} className="epm-rate-row">
                          <input className="epm-input" style={{ flex: '1 1 160px', minWidth: 120 }} value={m.name} placeholder={`Milestone ${i + 1}`}
                            onChange={e => setMilestone(i, 'name', e.target.value)} disabled={saving} aria-label={`Milestone ${i + 1} name`} />
                          <input type="number" min="0" max="100" step="any" className="epm-input" style={{ width: 80 }} value={m.percent} placeholder="%"
                            onChange={e => setMilestone(i, 'percent', e.target.value)} disabled={saving} aria-label={`Milestone ${i + 1} percent`} />
                          <span className="epm-meta" style={{ minWidth: 86, textAlign: 'right', fontWeight: 600, color: '#0f172a' }}>{amtSym}{amt.toLocaleString('en-IN')}</span>
                          <input type="date" className="epm-input" style={{ width: 150 }} value={m.dueDate}
                            onChange={e => setMilestone(i, 'dueDate', e.target.value)} disabled={saving} aria-label={`Milestone ${i + 1} due date`} />
                          <button type="button" className="epm-rate-x" aria-label={`Remove milestone ${i + 1}`} onClick={() => removeMilestone(i)} disabled={saving}>×</button>
                        </div>
                      )
                    })}
                  </div>
                )}
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <button type="button" className="epm-btn ghost" onClick={addMilestone} disabled={saving}>+ Add milestone</button>
                  <span className="epm-meta">{form.milestones.length} milestone{form.milestones.length !== 1 ? 's' : ''} · {Math.round(msPercent * 100) / 100}% of the project
                    {msPercent < 99.9999 && form.milestones.length > 0 ? ` · ${Math.round((100 - msPercent) * 100) / 100}% not in a milestone yet` : ''}</span>
                </div>
                {errors.milestones && <div className="epm-err">{errors.milestones}</div>}
                <div className="epm-hint">Each milestone shows in the Project Tracker in its due date's month, where you raise its invoice. Changing the project amount works out each milestone's amount again; invoices already raised don't change.</div>
              </div>
            )}
            {foreignForm && (
              <div className="epm-field">
                <label htmlFor="epm-fx">{inrMode ? <>Exchange rate (₹ for 1 {form.currency}) <span className="epm-req">*</span></> : <>Starting exchange rate (₹ for 1 {form.currency})</>}</label>
                <input id="epm-fx" type="number" min="0" step="any" placeholder="e.g. 83.50" className={cls('defaultFxRate')} value={form.defaultFxRate} onChange={e => set('defaultFxRate', e.target.value)} disabled={saving} />
                {errors.defaultFxRate && <div className="epm-err">{errors.defaultFxRate}</div>}
              </div>
            )}
            {form.projectScope !== 'international' && <div className="epm-field">
              <label htmlFor="epm-tds">TDS % (deducted by client)</label>
              <input id="epm-tds" type="number" min="0" max="100" step="any" className={cls('tdsPercent')} value={form.tdsPercent} onChange={e => set('tdsPercent', e.target.value)} disabled={saving} />
              {errors.tdsPercent && <div className="epm-err">{errors.tdsPercent}</div>}
            </div>}
            {form.projectScope !== 'international' && <div className="epm-field wide">
              <label>GST</label>
              <div className="epm-pills">
                {[[true, 'Add 18% GST on invoice'], [false, 'No GST']].map(([v, l]) => (
                  <button key={String(v)} type="button" disabled={saving}
                    className={`epm-pill${form.gstApplicable === v ? ' active' : ''}${form.gstApplicable === v && changedKeys.includes('gstApplicable') ? ' changed' : ''}`}
                    onClick={() => set('gstApplicable', v)}>{l}</button>
                ))}
              </div>
            </div>}
          </div>
          {form.projectScope === 'international' && <div className="epm-note">International project — no GST and no TDS.</div>}
          {form.projectScope !== 'international' && billAmount > 0 && (form.gstApplicable || Number(form.tdsPercent) > 0) && (() => {
            const fx = inrMode ? 1 : foreignForm ? Number(form.defaultFxRate) || 0 : 1
            if (foreignForm && !inrMode && !fx) {
              return <div className="epm-note">GST and TDS are worked out in ₹ using each month's exchange rate in the Project Tracker.</div>
            }
            const b = billAmount * fx
            const g = form.gstApplicable ? b * 0.18 : 0
            const t = b * (Number(form.tdsPercent) || 0) / 100
            const r = (n) => '₹' + (Math.round(n * 100) / 100).toLocaleString('en-IN')
            return (
              <div className="epm-note">
                For {r(b)}{inrMode && <> (latest ₹ pay)</>}{foreignForm && !inrMode && <> ({amtSym}{billAmount} × ₹{fx})</>}: {form.gstApplicable && <>+ GST {r(g)} </>}= Invoice <b>{r(b + g)}</b>
                {t > 0 && <> · − TDS {form.tdsPercent}% {r(t)}</>} → To be received <b>{r(b + g - t)}</b>
              </div>
            )
          })()}
          <div className="epm-note">
            {inrMode
              ? <>Billed in ₹ from the pay above; it is shown in {form.currency} with the exchange rate (each month's rate can be changed in the Project Tracker).</>
              : foreignForm
              ? <>Amounts are in {form.currency}; each month's exchange rate is set in the Project Tracker (the starting rate fills new months).</>
              : <>Amounts are saved in ₹{form.projectScope === 'international' ? ' (converted when the project was added)' : ''}.</>}
            {' '}Months you've already configured or marked as received in the Project Tracker keep their saved values.
            {(changedKeys.includes('projectType') || changedKeys.includes('gstApplicable') || changedKeys.includes('tdsPercent')) && <> Changing the billing type, GST or TDS only affects months you haven't configured yet (or configure them again).</>}
          </div>

          {!isMilestone && <>
          <div className="epm-section">Team &amp; Attendance</div>
          <div className="epm-grid">
            <div className="epm-field">
              <label htmlFor="epm-login">Daily Login Time {form.assignedStaff.length > 0 && <span className="epm-req">*</span>}</label>
              <input id="epm-login" type="time" className={cls('loginTime')} value={form.loginTime} onChange={e => set('loginTime', e.target.value)} disabled={saving} />
              {errors.loginTime && <div className="epm-err">{errors.loginTime}</div>}
            </div>
            <div className="epm-field">
              <label htmlFor="epm-late">Login Window (minutes, 0 = all day)</label>
              <input id="epm-late" type="number" min="0" max="240" className={cls('lateWindowMinutes')} value={form.lateWindowMinutes} onChange={e => set('lateWindowMinutes', e.target.value)} disabled={saving} />
              {errors.lateWindowMinutes && <div className="epm-err">{errors.lateWindowMinutes}</div>}
            </div>
          </div>
          {form.loginTime && form.lateWindowMinutes !== '' && Number(form.lateWindowMinutes) === 0 ? (
            <div className="epm-note">
              Window is <b>0</b> → staff can log in <b>any time</b> during the day and are marked Present.
            </div>
          ) : form.loginTime && (
            <div className="epm-note">
              Staff can log in from <b>{fmtTime12(form.loginTime)}</b> to <b>{fmtTime12(addMinutes(form.loginTime, form.lateWindowMinutes === '' ? 30 : (Number(form.lateWindowMinutes) || 0)))}</b> = Present · closed after that
            </div>
          )}

          <div className="epm-field" style={{ marginTop: 12 }}>
            <label>{inrMode ? <>Assigned Staff ({form.assignedStaff.length}) · attendance only — billing uses the ₹ pay</> : <>Assigned Staff &amp; Rates ({form.assignedStaff.length}) · {amtSym} {rateUnit}, before GST</>}</label>
            {form.assignedStaff.length > 0 && <div className="epm-hint" style={{ marginTop: 0, marginBottom: 8 }}>“From” = the date each person is billed from. Someone added on 1 Jul is invoiced only from July; empty = since the project started.</div>}
            {form.assignedStaff.length > 0 && (
              <div className={`epm-rates${changedKeys.includes('staffRates') || changedKeys.includes('assignedStaff') ? ' changed' : ''}`}>
                {form.assignedStaff.map(id => {
                  const s = staffList.find(x => String(x._id) === id) || { firstName: 'Staff' }
                  const missing = errors.staffRates && !(Number(form.staffRates[id]) > 0)
                  const savedRate = savedRateOf(project, id)
                  const rateChanged = !inrMode && savedRate !== null && form.staffRates[id] !== undefined && form.staffRates[id] !== ''
                    && Math.round(savedRate * 100) !== Math.round((Number(form.staffRates[id]) || 0) * 100)
                  const hist = rateHistoryText(project, id, amtSym)
                  return (
                    <div key={id} className="epm-rate-row">
                      <span className="epm-rate-name">
                        {staffName(s)}
                        {hist && <span style={{ display: 'block', fontSize: 11, color: '#71717a', fontWeight: 400, whiteSpace: 'normal' }}>{hist}</span>}
                      </span>
                      {!inrMode && <span className={`epm-rate-input${missing ? ' err' : ''}`}>
                        <span>{amtSym}</span>
                        <input
                          type="number" min="0" step="any" placeholder="0"
                          value={form.staffRates[id] ?? ''}
                          onChange={e => setStaffRate(id, e.target.value)}
                          disabled={saving}
                          aria-label={`Rate for ${staffName(s)}`}
                        />
                        <span className="unit">{rateUnit}</span>
                      </span>}
                      <span className="epm-rate-input from" title="Billed from this date (empty = since the project started). Days before it are not invoiced.">
                        <span>From</span>
                        <input
                          type="date"
                          min={form.startDate || undefined}
                          max={form.endDate || undefined}
                          value={form.staffFrom[id] || ''}
                          onChange={e => { const v = e.target.value; setForm(f => ({ ...f, staffFrom: { ...f.staffFrom, [id]: v } })); if (errors.staffRates) setErrors(x => ({ ...x, staffRates: undefined })) }}
                          disabled={saving}
                          aria-label={`Billed from, ${staffName(s)}`}
                        />
                      </span>
                      <button type="button" className="epm-rate-x" aria-label={`Remove ${staffName(s)}`} onClick={() => toggleStaff(id)} disabled={saving}>×</button>
                      <label className={`epm-billname${String(form.staffBillName[id] || '').trim() !== String(initial.staffBillName[id] || '').trim() ? ' changed' : ''}`}>
                        <span>Name on invoice</span>
                        <input
                          type="text" maxLength={120}
                          placeholder={[staffName(s), s.designation].filter(Boolean).join(' — ')}
                          value={form.staffBillName[id] ?? ''}
                          onChange={e => { const v = e.target.value; setForm(f => ({ ...f, staffBillName: { ...f.staffBillName, [id]: v } })) }}
                          disabled={saving}
                          aria-label={`Name on invoice for ${staffName(s)} on this project`}
                        />
                        {String(form.staffBillName[id] || '').trim() !== String(initial.staffBillName[id] || '').trim() && (initial.staffBillName[id] !== undefined || String(form.staffBillName[id] || '').trim()) &&
                          <em>Saving updates this project's earlier invoices too</em>}
                      </label>
                      {rateChanged && (
                        <div className="epm-rate-change">
                          New rate {amtSym}{Number(form.staffRates[id]) || 0} from
                          <input
                            type="month"
                            min={(form.startDate || '').slice(0, 7) || undefined}
                            value={form.staffRateFrom[id] || thisMonthKey()}
                            onChange={e => { const v = e.target.value; setForm(f => ({ ...f, staffRateFrom: { ...f.staffRateFrom, [id]: v } })) }}
                            disabled={saving}
                            aria-label={`New rate starts from, ${staffName(s)}`}
                          />
                          <span>— months before keep {amtSym}{savedRate}</span>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
            {errors.staffRates && <div className="epm-err" style={{ marginBottom: 8 }}>{errors.staffRates}</div>}
            {staffList.length > 5 && (
              <input className="epm-input" placeholder="Search staff…" value={staffSearch} onChange={e => setStaffSearch(e.target.value)} style={{ marginBottom: 8 }} />
            )}
            <div className="epm-list">
              {staffList.length === 0 ? (
                <div className="epm-empty">No staff found.</div>
              ) : shownStaff.length === 0 ? (
                <div className="epm-empty">No match.</div>
              ) : shownStaff.map(s => {
                const id = String(s._id)
                return (
                  <label key={id} className="epm-item">
                    <input type="checkbox" checked={form.assignedStaff.includes(id)} onChange={() => toggleStaff(id)} disabled={saving} />
                    <div style={{ minWidth: 0 }}>
                      <div>{staffName(s)}</div>
                      <div className="epm-meta">{[s.employeeId, s.designation].filter(Boolean).join(' · ')}</div>
                    </div>
                  </label>
                )
              })}
            </div>
          </div>
          </>}

          {saveError && <div className="epm-save-err">{saveError}</div>}
        </div>

        <div className="epm-foot">
          <div className="epm-changes">
            {isDirty ? <><b>{changedKeys.length}</b> field{changedKeys.length !== 1 ? 's' : ''} changed</> : 'No changes yet'}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="epm-btn ghost" onClick={close} disabled={saving}>Cancel</button>
            <button type="submit" className="epm-btn primary" disabled={saving || !isDirty}>{saving ? 'Saving…' : 'Save Changes'}</button>
          </div>
        </div>
      </form>
    </div>
  )
}

const Projectmaster = () => {
  const navigate = useNavigate()
  const [projects, setProjects]   = useState([])
  const [loading, setLoading]     = useState(true)
  const [error, setError]         = useState(null)
  const [years, setYears]         = useState([])
  const [year, setYear]           = useState(new Date().getFullYear())
  const [view, setView]           = useState('all')
  const [half, setHalf]           = useState('all')
  // New: single-month filter. null = no single month selected.
  const [month, setMonth]         = useState(null) // 0-11 calendar index
  const [editProject, setEditProject] = useState(null) // project being edited
  const [deleteProject, setDeleteProject] = useState(null) // project waiting for delete confirmation
  const [deleting, setDeleting]   = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [toast, setToast]         = useState('')
  const [customerNames, setCustomerNames] = useState({}) // customer id → name (for the table)

  useEffect(() => {
    fetch(`${API_BASE}/customers/all`)
      .then(r => (r.ok ? r.json() : []))
      .then(list => setCustomerNames(Object.fromEntries((Array.isArray(list) ? list : []).map(c => [String(c._id), c.legalName || c.tradeName || 'Customer']))))
      .catch(() => {})
  }, [editProject])

  // Delete a project (its monthly records and project attendance go with it)
  const confirmDelete = async () => {
    if (!deleteProject) return
    setDeleting(true)
    setDeleteError('')
    try {
      const res = await fetch(`${API_BASE}/project/delete/${deleteProject._id}`, { method: 'DELETE' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || 'Failed to delete project')
      // The Project Tracker caches projects in this tab — make it reload fresh data
      try { sessionStorage.removeItem(PROJECT_CACHE_KEY) } catch (e) { /* ignore */ }
      setProjects(prev => prev.filter(p => p._id !== deleteProject._id))
      setToast(`${deleteProject.projectName} deleted`)
      setTimeout(() => setToast(''), 2500)
      setDeleteProject(null)
    } catch (err) {
      setDeleteError(err.message)
    } finally {
      setDeleting(false)
    }
  }

  // Close the delete popup with Esc
  useEffect(() => {
    if (!deleteProject) return
    const onKey = (e) => { if (e.key === 'Escape' && !deleting) setDeleteProject(null) }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [deleteProject, deleting])

  // After editing: show the updated project straight away
  const handleProjectSaved = (updated) => {
    setProjects(prev => prev.map(p => (p._id === updated._id ? { ...p, ...updated } : p)))
    setEditProject(null)
    setToast(`${updated.projectName} updated`)
    setTimeout(() => setToast(''), 2500)
  }

  // Month the invoice is for: the month picked in the filter, otherwise this month
  const now = new Date()
  const invoiceMonth = month !== null ? month : now.getMonth()
  const invoiceYear = month !== null ? Number(year) : now.getFullYear()

  // After an invoice is saved: remember its customer on the project (pre-fills next time)
  const handleInvoiceSaved = (inv) => {
    setProjects(prev => prev.map(p => (String(p._id) === String(inv.projectId)
      ? { ...p, customerId: inv.customerId, billingCompanyId: inv.companyId } : p)))
    try { sessionStorage.removeItem(PROJECT_CACHE_KEY) } catch (e) { /* ignore */ }
  }

  useEffect(() => {
    fetch(`${API_BASE}/project/all`)
      .then(r => { if (!r.ok) throw new Error('Failed'); return r.json() })
      .then(data => {
        setProjects(data)

        const ys = [...new Set(data.flatMap(p => (p.monthlyBreakdowns || []).map(b => b.year)))]
          .sort((a, b) => b - a)
        if (!ys.length) ys.push(new Date().getFullYear())
        setYears(ys)
        setYear(ys[0])
        setLoading(false)
      })
      .catch(e => { setError(e.message); setLoading(false) })
  }, [])

  const visibleMonths = () => {
    if (month !== null) return [month]
    if (half === 'H1') return H.H1
    if (half === 'H2') return H.H2
    if (view !== 'all') return Q[view]
    return H.all
  }

  // Per-month rows
  const monthData = MONTHS.map((m, mi) => {
    const matched = projects.filter(p =>
      (p.monthlyBreakdowns || []).some(b => b.month === m && Number(b.year) === Number(year))
    )
    const rows = matched.map(p => {
      const b = p.monthlyBreakdowns.find(b => b.month === m && Number(b.year) === Number(year))
      return {
        name: p.projectName,
        amt: b?.amt || 0,
        paid: b?.paid || 0,
      }
    })
    return { mi, rows }
  })

  const vis = visibleMonths()
  const visData = vis.map(mi => monthData[mi])
  const totalAmt     = visData.reduce((s, d) => s + d.rows.reduce((a, r) => a + r.amt, 0), 0)
  const totalPaid    = visData.reduce((s, d) => s + d.rows.reduce((a, r) => a + r.paid, 0), 0)
  const activeProjs  = new Set(visData.flatMap(d => d.rows.map(r => r.name))).size
  const activeMonths = visData.filter(d => d.rows.length > 0).length

  // Rows for the single-month detail table (only when a month is selected)
  const singleMonthRows = month !== null ? (monthData[month]?.rows || []) : []
  const singleMonthAmt  = singleMonthRows.reduce((s, r) => s + r.amt, 0)
  const singleMonthPaid = singleMonthRows.reduce((s, r) => s + r.paid, 0)

  const sectionLabel =
    month !== null ? `${MONTH_FULL[month]} only` :
    half === 'H1' ? 'H1 \u2014 Jan to Jun' :
    half === 'H2' ? 'H2 \u2014 Jul to Dec' :
    view !== 'all' ? `${view} \u2014 ${vis.map(i => MONTHS[i]).join(', ')}` :
    'Full year'

  const activeNow = projects.filter(isProjectActive).length
  const Caret = (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 9l-7 7-7-7" /></svg>
  )

  if (loading) return (
    <div style={{ minHeight: '100vh', background: '#f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#9ca3af', fontFamily: 'Inter, sans-serif' }}>
      Loading…
    </div>
  )

  if (error) return (
    <div style={{ minHeight: '100vh', background: '#f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#dc2626', fontFamily: 'Inter, sans-serif' }}>
      {error}
    </div>
  )

  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
        *, *::before, *::after { box-sizing: border-box; }

        .pm-page { width: 100%; min-height: 100vh; background: #f8fafc; color: #0f172a; padding: clamp(16px, 2.2vw, 32px) clamp(14px, 2.4vw, 36px) 60px; font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif; }

        .pm-header { display: flex; align-items: flex-end; justify-content: space-between; flex-wrap: wrap; gap: 16px; margin-bottom: 24px; }
        .pm-crumb { font-size: 12px; font-weight: 600; letter-spacing: 1.2px; text-transform: uppercase; color: #4f46e5; margin-bottom: 6px; }
        .pm-title { font-size: clamp(26px, 2.4vw, 32px); font-weight: 700; color: #0f172a; letter-spacing: -0.7px; margin: 0; }

        .pm-controls { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
        .pm-select-wrap { position: relative; display: inline-flex; }
        .pm-select-wrap svg { position: absolute; right: 13px; top: 50%; transform: translateY(-50%); pointer-events: none; color: #64748b; }
        .pm-select {
          appearance: none; -webkit-appearance: none;
          font-family: inherit; font-size: 15px; font-weight: 500; height: 46px; padding: 0 40px 0 16px;
          border-radius: 11px; border: 1px solid #e2e8f0; background: #ffffff;
          color: #334155; cursor: pointer; outline: none; box-shadow: 0 1px 2px rgba(15,23,42,0.05);
          transition: border-color 0.15s, box-shadow 0.15s;
        }
        .pm-select:hover { border-color: #cbd5e1; }
        .pm-select:focus { border-color: #4f46e5; box-shadow: 0 0 0 3px rgba(79,70,229,0.14); }
        .pm-select:disabled { opacity: 0.5; cursor: not-allowed; }
        .pm-select.month-select.active { border-color: #c7d2fe; background: #eef2ff; color: #3730a3; font-weight: 600; }

        .half-tabs { display: flex; gap: 2px; background: #f1f5f9; border-radius: 11px; padding: 4px; border: 1px solid #e2e8f0; height: 46px; align-items: center; }
        .half-tab {
          font-family: inherit; font-size: 14px; font-weight: 500; height: 100%;
          padding: 0 16px; border-radius: 8px; border: none; cursor: pointer;
          background: transparent; color: #64748b; transition: all 0.15s;
        }
        .half-tab:hover:not(:disabled):not(.active) { color: #0f172a; }
        .half-tab.active { background: #ffffff; color: #0f172a; font-weight: 700; box-shadow: 0 1px 2px rgba(15,23,42,0.08); }
        .half-tab:disabled { opacity: 0.5; cursor: not-allowed; }

        /* KPI banner */
        .pm-kpi {
          display: flex; align-items: center; justify-content: space-between; gap: 20px; flex-wrap: wrap;
          border-radius: 18px; padding: clamp(20px, 2vw, 30px) clamp(20px, 2.2vw, 32px); margin-bottom: 28px; color: #fff;
          background: linear-gradient(90deg, #1e1b4b 0%, #312e81 55%, #3730a3 100%);
          box-shadow: 0 12px 28px rgba(30,27,75,0.2); border: 1px solid rgba(67,56,202,0.4);
        }
        .pm-kpi-grid { flex: 1 1 600px; display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: clamp(18px, 2.6vw, 40px); }
        .pm-kpi-label { font-size: 13px; font-weight: 600; letter-spacing: 1px; text-transform: uppercase; color: rgba(199,210,254,0.85); }
        .pm-kpi-val { font-size: clamp(24px, 2.3vw, 32px); font-weight: 700; letter-spacing: -0.6px; margin-top: 6px; font-variant-numeric: tabular-nums; }
        .pm-kpi-val.small { font-size: clamp(19px, 1.7vw, 24px); font-weight: 600; letter-spacing: -0.3px; }
        .pm-kpi-val.green { color: #6ee7b7; }
        .pm-kpi-pill { display: inline-flex; align-items: center; gap: 9px; padding: 8px 17px; border-radius: 999px; font-size: 14px; font-weight: 700; letter-spacing: 0.6px; text-transform: uppercase; background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.16); color: #e0e7ff; white-space: nowrap; }
        .pm-kpi-pill .dot { width: 8px; height: 8px; border-radius: 50%; background: #34d399; }

        .pm-section-label { font-size: 16px; font-weight: 600; color: #0f172a; }

        /* Tables */
        .pm-projects-wrap {
          background: #ffffff; border: 1px solid #e2e8f0; border-radius: 18px;
          overflow: hidden; box-shadow: 0 1px 3px rgba(15,23,42,0.04); margin-bottom: 26px;
        }
        .pm-card-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 20px 26px; border-bottom: 1px solid #e2e8f0; }
        .pm-card-meta { font-size: 13.5px; color: #64748b; }
        .pm-table-scroll { overflow-x: auto; }
        .pm-projects-table { border-collapse: collapse; width: 100%; }
        .pm-projects-table th {
          background: rgba(248,250,252,0.85); color: #64748b; font-size: 13px; font-weight: 700;
          letter-spacing: 1px; text-transform: uppercase; text-align: left;
          padding: 18px 26px; border-bottom: 1px solid #e2e8f0; white-space: nowrap;
        }
        .pm-projects-table th.center { text-align: center; }
        .pm-projects-table th.right { text-align: right; }
        .pm-projects-table td {
          padding: 22px 26px; border-bottom: 1px solid #f1f5f9; font-size: 15.5px;
          color: #1e293b; vertical-align: middle;
        }
        .pm-projects-table td.right { text-align: right; font-variant-numeric: tabular-nums; }
        .pm-projects-table tr:last-child td { border-bottom: none; }
        .pm-projects-table tbody tr { transition: background 0.12s; }
        .pm-projects-table tbody tr:hover td { background: #f8fafc; }
        .pj-name { font-weight: 600; color: #0f172a; font-size: 16px; }
        .pj-date { font-size: 15.5px; color: #334155; white-space: nowrap; }
        .pj-date.ongoing { color: #059669; font-weight: 500; }

        .pm-total-row td {
          background: #f8fafc; font-weight: 700; border-top: 1px solid #e2e8f0;
          border-bottom: none; color: #0f172a;
        }

        .status-pill {
          display: inline-flex; align-items: center; gap: 7px; font-size: 14px;
          font-weight: 500; padding: 5px 13px; border-radius: 999px; white-space: nowrap;
        }
        .status-pill.active   { background: #ecfdf5; color: #059669; border: 1px solid #a7f3d0; }
        .status-pill.inactive { background: #f8fafc; color: #64748b; border: 1px solid #e2e8f0; }
        .status-dot { width: 6px; height: 6px; border-radius: 50%; }
        .status-pill.active   .status-dot { background: #10b981; }
        .status-pill.inactive .status-dot { background: #94a3b8; }

        .pj-type {
          display: inline-block; margin-top: 8px; background: #eff6ff; border: 1px solid #bfdbfe;
          color: #1d4ed8; border-radius: 6px; padding: 3px 9px; font-size: 11.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px;
        }
        .pj-type.intl { background: #f0f9ff; border-color: #bae6fd; color: #0369a1; margin-left: 6px; }
        .pj-customer { margin-top: 6px; font-size: 13px; font-weight: 500; color: #475569; }
        .pj-customer .none { color: #d97706; }
        .pj-billing { font-size: 15.5px; color: #0f172a; white-space: nowrap; font-variant-numeric: tabular-nums; }
        .pj-team { font-size: 15.5px; color: #1e293b; white-space: nowrap; }
        .pj-team-main { display: inline-flex; align-items: center; gap: 7px; }
        .pj-team-main svg { color: #6366f1; }
        .pj-team-sub { display: block; font-size: 13.5px; color: #94a3b8; margin-top: 4px; }
        .pj-actions { display: inline-flex; gap: 10px; justify-content: flex-end; }
        .pj-edit-btn {
          display: inline-flex; align-items: center; gap: 8px; height: 40px;
          border: 1px solid #e2e8f0; background: #fff; color: #334155;
          border-radius: 10px; padding: 0 15px; font-size: 14px; font-weight: 500;
          cursor: pointer; font-family: inherit; transition: all 0.13s; white-space: nowrap;
          box-shadow: 0 1px 2px rgba(15,23,42,0.04);
        }
        .pj-edit-btn:hover { background: #f4f4f5; border-color: #d4d4d8; color: #18181b; }
        .pm-add-btn {
          display: inline-flex; align-items: center; gap: 7px;
          font-family: inherit; font-size: 13px; font-weight: 600;
          padding: 8px 14px; border-radius: 9px; border: 1px solid #18181b;
          background: #18181b; color: #fff; cursor: pointer; white-space: nowrap;
          transition: background 0.15s, box-shadow 0.15s;
        }
        .pm-add-btn:hover { background: #000; box-shadow: 0 4px 12px rgba(16,24,40,0.15); }
        .pm-add-btn:focus-visible { outline: none; box-shadow: 0 0 0 3px rgba(24,24,27,0.2); }
        .pj-del-btn {
          display: inline-flex; align-items: center; justify-content: center; vertical-align: middle;
          width: 30px; height: 30px; margin-left: 6px; border-radius: 8px;
          border: 1px solid #e5e7eb; background: #fff; color: #9ca3af; cursor: pointer; transition: all 0.13s;
        }
        .pj-del-btn:hover { background: #fef2f2; border-color: #fecaca; color: #dc2626; }
        .pm-del-overlay {
          position: fixed; inset: 0; background: rgba(17,24,39,0.45); backdrop-filter: blur(4px);
          display: flex; align-items: center; justify-content: center; padding: 16px; z-index: 1000;
        }
        .pm-del-box {
          background: #fff; border-radius: 16px; width: 100%; max-width: 400px; padding: 24px;
          border: 1px solid #ececec; box-shadow: 0 24px 60px rgba(16,24,40,0.22);
        }
        .pm-del-title { font-size: 16px; font-weight: 600; color: #18181b; }
        .pm-del-name {
          margin-top: 12px; padding: 9px 12px; border-radius: 9px; background: #fafafa; border: 1px solid #ececec;
          font-size: 13.5px; font-weight: 500; color: #18181b;
        }
        .pm-del-text { font-size: 12.5px; color: #6b7280; line-height: 1.6; margin: 12px 0 18px; }
        .pm-del-err { margin: -6px 0 14px; padding: 8px 11px; border-radius: 9px; background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; font-size: 12.5px; }
        .pm-del-actions { display: flex; justify-content: flex-end; gap: 8px; }
        .pm-del-confirm {
          font-family: inherit; font-size: 12.5px; font-weight: 600; padding: 7px 14px; border-radius: 8px;
          border: 1px solid #dc2626; background: #dc2626; color: #fff; cursor: pointer;
        }
        .pm-del-confirm:hover { background: #b91c1c; }
        .pm-del-confirm:disabled { opacity: 0.6; cursor: not-allowed; }
        .pm-toast {
          position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%);
          background: #0f172a; color: #fff; font-size: 13.5px; font-weight: 500;
          padding: 11px 18px; border-radius: 11px; box-shadow: 0 10px 30px rgba(15,23,42,0.25); z-index: 1100;
        }

        .amt-neg { color: #ea580c; }
        .amt-pos { color: #059669; }

        @media (max-width: 760px) {
          .pm-controls { width: 100%; }
          .pm-select-wrap { flex: 1 1 140px; }
          .pm-select { width: 100%; }
        }
      `}</style>

      <div className="pm-page">
        {/* Header */}
        <div className="pm-header">
          <div>
            <div className="pm-crumb">Project Tracker / Project Master</div>
            <h1 className="pm-title">Project Master</h1>
          </div>
          <div className="pm-controls">
            <div className="pm-select-wrap">
              <select className="pm-select" value={year} onChange={e => setYear(Number(e.target.value))} aria-label="Year">
                {years.map(y => <option key={y} value={y}>{y}</option>)}
              </select>
              {Caret}
            </div>

            <div className="pm-select-wrap">
              <select
                className={`pm-select month-select${month !== null ? ' active' : ''}`}
                value={month === null ? '' : month}
                aria-label="Month"
                onChange={e => {
                  const v = e.target.value
                  if (v === '') { setMonth(null) }
                  else { setMonth(Number(v)); setView('all'); setHalf('all') }
                }}
              >
                <option value="">All months</option>
                {MONTHS.map((m, mi) => (
                  <option key={m} value={mi}>{MONTH_FULL[mi]}</option>
                ))}
              </select>
              {Caret}
            </div>

            <div className="pm-select-wrap">
              <select
                className="pm-select"
                value={view}
                aria-label="Quarter"
                onChange={e => { setView(e.target.value); setHalf('all'); setMonth(null) }}
                disabled={half !== 'all' || month !== null}
              >
                <option value="all">All quarters</option>
                <option value="Q1">Q1 — Jan Feb Mar</option>
                <option value="Q2">Q2 — Apr May Jun</option>
                <option value="Q3">Q3 — Jul Aug Sep</option>
                <option value="Q4">Q4 — Oct Nov Dec</option>
              </select>
              {Caret}
            </div>

            <div className="half-tabs" role="group" aria-label="Half-year filter">
              {['all','H1','H2'].map(h => (
                <button
                  key={h}
                  className={`half-tab${half === h ? ' active' : ''}`}
                  disabled={month !== null}
                  onClick={() => { setHalf(h); if (h !== 'all') { setView('all'); setMonth(null) } }}
                >
                  {h === 'all' ? 'All' : h}
                </button>
              ))}
            </div>

            <button type="button" className="pm-add-btn" onClick={() => navigate('/project')}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 5v14"/><path d="M5 12h14"/>
              </svg>
              Add Project
            </button>
          </div>
        </div>

        {/* Summary banner */}
        <div className="pm-kpi">
          <div className="pm-kpi-grid">
            <div>
              <div className="pm-kpi-label">Period</div>
              <div className="pm-kpi-val small">{sectionLabel} · {year}</div>
            </div>
            <div>
              <div className="pm-kpi-label">Total Amount</div>
              <div className="pm-kpi-val">{fmt(totalAmt)}</div>
            </div>
            <div>
              <div className="pm-kpi-label">Total Received</div>
              <div className="pm-kpi-val green">{fmt(totalPaid)}</div>
            </div>
            <div>
              <div className="pm-kpi-label">Months / Projects</div>
              <div className="pm-kpi-val">{activeMonths} / {activeProjs}</div>
            </div>
          </div>
          <span className="pm-kpi-pill"><span className="dot" />{activeNow} Active Project{activeNow !== 1 ? 's' : ''}</span>
        </div>

        {/* Single-month project detail table (only when a month is selected) */}
        {month !== null && (
          <div className="pm-projects-wrap">
            <div className="pm-card-head">
              <span className="pm-section-label">{MONTH_FULL[month]} {year} · Projects this month</span>
              <button type="button" className="pj-edit-btn" onClick={() => setMonth(null)}>Show all months</button>
            </div>
            <div className="pm-table-scroll">
              <table className="pm-projects-table">
                <thead>
                  <tr>
                    <th>Project Name</th>
                    <th className="right">Amount</th>
                    <th className="right">Received</th>
                  </tr>
                </thead>
                <tbody>
                  {singleMonthRows.length === 0 && (
                    <tr><td colSpan={3} className="pm-empty">No project data for {MONTH_FULL[month]} {year}</td></tr>
                  )}
                  {singleMonthRows.map((r, i) => (
                    <tr key={i}>
                      <td className="pj-name">{r.name}</td>
                      <td className="right amt-neg">{fmt(r.amt)}</td>
                      <td className="right amt-pos">{fmt(r.paid)}</td>
                    </tr>
                  ))}
                  {singleMonthRows.length > 0 && (
                    <tr className="pm-total-row">
                      <td>Total ({singleMonthRows.length})</td>
                      <td className="right">{fmt(singleMonthAmt)}</td>
                      <td className="right amt-pos">{fmt(singleMonthPaid)}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Project summary table */}
        <div className="pm-projects-wrap">
          <table className="pm-projects-table">
            <thead>
              <tr>
                <th>Project Name</th>
                <th>Start Date</th>
                <th>End Date</th>
                <th>Billing</th>
                <th>Team</th>
                <th className="center">Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {projects.length === 0 && (
                <tr><td colSpan={7} style={{ textAlign: 'center', color: '#c5c5c9' }}>No projects</td></tr>
              )}
              {projects.map(p => {
                const active = isProjectActive(p)
                return (
                  <tr key={p._id}>
                    <td className="pj-name">
                      {p.projectName}
                      <div><span className="pj-type">{p.projectType || 'monthly'}</span></div>
                      <div className="pj-customer">{p.customerId ? (customerNames[String(p.customerId)] || 'Customer set') : <span className="none">No customer</span>}</div>
                    </td>
                    <td className="pj-date">{fmtDate(p.startDate)}</td>
                    <td className="pj-date">{p.endDate ? fmtDate(p.endDate) : 'Ongoing'}</td>
                    <td className="pj-billing">{billingText(p)}</td>
                    <td className="pj-team">
                      {(p.assignedStaff || []).length > 0
                        ? <>👥 {p.assignedStaff.length - runningShadowIds(p).size} staff{runningShadowIds(p).size > 0 ? ` + ${runningShadowIds(p).size} shadow` : ''}<span className="pj-team-sub">{!p.loginTime ? 'No login time' : Number(p.lateWindowMinutes) === 0 ? 'Login any time' : `Login ${fmtTime12(p.loginTime)}`}</span></>
                        : <span style={{ color: '#c5c5c9' }}>—</span>}
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      <span className={`status-pill ${active ? 'active' : 'inactive'}`}>
                        <span className="status-dot" />
                        {active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button type="button" className="pj-edit-btn" onClick={() => setEditProject(p)}>
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>
                        </svg>
                        Edit
                      </button>
                      <button
                        type="button"
                        className="pj-del-btn"
                        title={`Delete ${p.projectName}`}
                        aria-label={`Delete ${p.projectName}`}
                        onClick={() => { setDeleteError(''); setDeleteProject(p) }}
                      >
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>
                        </svg>
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {editProject && (
        <EditProjectForm
          project={editProject}
          onClose={() => setEditProject(null)}
          onSaved={handleProjectSaved}
        />
      )}
      {deleteProject && (
        <div className="pm-del-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !deleting) setDeleteProject(null) }}>
          <div className="pm-del-box" role="dialog" aria-modal="true" aria-labelledby="pm-del-title">
            <div className="pm-del-title" id="pm-del-title">Delete project?</div>
            <div className="pm-del-name">{deleteProject.projectName}</div>
            <p className="pm-del-text">
              Its monthly billing and received amounts, and all project attendance for it, will be permanently removed.
              This can't be undone.
            </p>
            {deleteError && <div className="pm-del-err">{deleteError}</div>}
            <div className="pm-del-actions">
              <button type="button" className="pj-edit-btn" onClick={() => setDeleteProject(null)} disabled={deleting}>Cancel</button>
              <button type="button" className="pm-del-confirm" onClick={confirmDelete} disabled={deleting}>
                {deleting ? 'Deleting…' : 'Delete project'}
              </button>
            </div>
          </div>
        </div>
      )}
      {toast && <div className="pm-toast">{toast}</div>}
    </>
  )
}

export default Projectmaster