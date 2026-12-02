import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useUser } from '@clerk/clerk-react'
import * as d3 from 'd3'

// ─────────────────────────────────────────────────────────────
//  HOME — the dashboard people land on after signing in.
//  Every figure is worked out the same way as on its own page:
//    • This month's expenses + Home/Office pools → Expense › Month View
//    • Billed / collected                         → Project Tracker (monthly breakdowns)
//    • Sales                                      → Sales
//    • Recent invoices                            → Invoices
//    • Who's in today                             → Attendance
// ─────────────────────────────────────────────────────────────

const API_BASE = import.meta.env.VITE_API_BASE
const EXPENSE_CACHE_KEY = 'local_employee_data_cache'
const PROJECT_CACHE_KEY = 'local_project_data_cache'
const SALES_CACHE_KEY = 'local_sales_data_cache'

const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
const MONTH_FULL = ['January','February','March','April','May','June','July','August','September','October','November','December']
const FY_MONTHS = ['Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec','Jan','Feb','Mar']

// ─── Money ───
const inr = (n) => '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN')
const compact = (n) => {
  const v = Number(n) || 0
  const a = Math.abs(v), s = v < 0 ? '−' : ''
  if (a >= 1e7) return `${s}₹${(a / 1e7).toFixed(a >= 1e8 ? 0 : 1)}Cr`
  if (a >= 1e5) return `${s}₹${(a / 1e5).toFixed(a >= 1e6 ? 0 : 1)}L`
  if (a >= 1e3) return `${s}₹${(a / 1e3).toFixed(a >= 1e4 ? 0 : 1)}K`
  return `${s}₹${Math.round(a)}`
}
const CURRENCY_SYMBOLS = { INR: '₹', USD: '$', EUR: '€', GBP: '£', AED: 'AED ', SGD: 'S$' }
const money = (n, cur) => (!cur || cur === 'INR'
  ? '₹' + (Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })
  : (CURRENCY_SYMBOLS[cur] || `${cur} `) + (Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: 2 }))
const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0)

// ─── Financial year (April → March) ───
const calYearForFYMonth = (fy, monthName) => (MONTHS.indexOf(monthName) >= 3 ? fy : fy + 1)
const toFYStartYear = (d) => (d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1)
const fyLabel = (fy) => `FY ${fy}-${String((fy + 1) % 100).padStart(2, '0')}`
const todayISO = () => {
  const d = new Date()
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}

// ─── Expense maths (same as Expense › Month View) ───
function parseUTCDate(dateStr) {
  const d = new Date(dateStr)
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
}
function isMonthActive(rec, monthIndex, year) {
  if (!rec.startDate) return false
  const monthStart = new Date(year, monthIndex, 1)
  const monthEnd = new Date(year, monthIndex + 1, 0)
  const start = parseUTCDate(rec.startDate)
  const end = rec.endDate ? parseUTCDate(rec.endDate) : null
  if (monthEnd < start) return false
  if (end && monthStart > end) return false
  return true
}
function getEffectiveAmount(baseAmount, overrides = [], monthIndex, year) {
  if (!overrides || overrides.length === 0) return baseAmount
  const applicable = overrides.filter(ov => {
    const ovIdx = MONTHS.indexOf(ov.month)
    return (ov.year < year) || (ov.year === year && ovIdx <= monthIndex)
  })
  if (applicable.length === 0) return baseAmount
  applicable.sort((a, b) => (a.year !== b.year ? a.year - b.year : MONTHS.indexOf(a.month) - MONTHS.indexOf(b.month)))
  return applicable[applicable.length - 1].amount
}
function readPaymentSplits(payment) {
  if (!payment) return []
  if (Array.isArray(payment.splits) && payment.splits.length > 0) {
    return payment.splits.map(s => ({ paid: Number(s.paid) || 0, source: s.source || 'Office' }))
  }
  if (Number(payment.paid) > 0) return [{ paid: Number(payment.paid), source: payment.source || 'Office' }]
  return []
}
function mergeRecurringByName(records) {
  const byName = new Map()
  records.forEach(rec => {
    const name = (rec.expenseName || rec.name || '?').trim()
    if (!byName.has(name)) byName.set(name, [])
    byName.get(name).push(rec)
  })
  const merged = []
  byName.forEach((list, name) => {
    const sorted = [...list].sort((a, b) => parseUTCDate(a.startDate) - parseUTCDate(b.startDate))
    const earliest = sorted[0]
    const anyOngoing = sorted.some(r => !r.endDate)
    let latestEnd = null
    if (!anyOngoing) {
      latestEnd = sorted.reduce((acc, r) => { const e = parseUTCDate(r.endDate); return !acc || e > acc ? e : acc }, null)
    }
    merged.push({
      _id: `merged::${name}`, _merged: true, _records: sorted, type: 'recurring',
      expenseName: name, expenseType: earliest.expenseType, category: earliest.category || 'Office',
      amount: earliest.amount, startDate: earliest.startDate,
      endDate: latestEnd ? latestEnd.toISOString() : null,
      amountOverrides: sorted.flatMap(r => (r.amountOverrides || []).map(ov => ({ ...ov, _srcId: r._id }))),
    })
  })
  return merged
}
const resolveRecordForMonth = (m, monthIndex, year) =>
  (m?._records ? m._records.find(r => isMonthActive(r, monthIndex, year)) || null : m)
function getEmployeeYears(emp) {
  const records = emp._merged ? emp._records : [emp]
  const set = new Set()
  records.forEach(rec => {
    if (!rec.startDate) return
    const start = toFYStartYear(parseUTCDate(rec.startDate))
    const end = rec.endDate ? toFYStartYear(parseUTCDate(rec.endDate)) : toFYStartYear(new Date())
    for (let y = start; y <= Math.max(start, end); y++) set.add(y)
  })
  return Array.from(set).sort((a, b) => a - b)
}
function buildPaidMapForYear(emp, year) {
  const paidMap = {}
  FY_MONTHS.forEach(m => {
    const rec = resolveRecordForMonth(emp, MONTHS.indexOf(m), calYearForFYMonth(year, m))
    if (!rec) return
    const pay = (rec.payments || []).find(p => p.year === calYearForFYMonth(year, m) && p.month === m)
    if (pay) paidMap[m] = pay.paid
  })
  return paidMap
}
function buildMonthData(emp, year, paidMap = {}, openingCarry = 0) {
  let carry = openingCarry
  const result = {}
  FY_MONTHS.forEach(m => {
    const i = MONTHS.indexOf(m)
    const calYr = calYearForFYMonth(year, m)
    const activeRec = emp._merged ? resolveRecordForMonth(emp, i, calYr) : emp
    const active = emp._merged ? !!activeRec : isMonthActive(emp, i, calYr)
    if (!active) { result[m] = { amt: 0, paid: 0, carry: 0, active: false }; return }
    const carryForwardEnabled = activeRec.carryForward !== false
    const baseAmt = getEffectiveAmount(activeRec.amount, activeRec.amountOverrides, i, calYr)
    const paid = paidMap[m] !== undefined ? paidMap[m] : 0
    const incomingCarry = carryForwardEnabled ? carry : 0
    const monthEndCarry = baseAmt + incomingCarry - paid
    result[m] = { amt: baseAmt, paid, carry: monthEndCarry, active: true }
    carry = carryForwardEnabled ? monthEndCarry : 0
  })
  return result
}
function buildChainedYears(emp) {
  const result = {}
  let openingCarry = 0
  getEmployeeYears(emp).forEach(year => {
    const data = buildMonthData(emp, year, buildPaidMapForYear(emp, year), openingCarry)
    result[year] = data
    const lastActive = [...FY_MONTHS].reverse().find(m => data[m]?.active)
    openingCarry = lastActive ? (data[lastActive].carry || 0) : openingCarry
  })
  return result
}

// ─── Attendance (today) ───
const LEGACY_STATUS = { 1: 'present', 2: 'wfh', 0.5: 'halfday', 0: 'absent', 3: 'leave' }
const normStatus = (v) => {
  if (v === null || v === undefined || v === '') return undefined
  if (typeof v === 'number') return LEGACY_STATUS[v]
  if (typeof v === 'object') return normStatus(v.status)
  const w = String(v).trim().toLowerCase()
  if (['present', 'absent', 'wfh', 'leave', 'halfday', 'late'].includes(w)) return w
  const n = Number(w)
  return Number.isNaN(n) ? undefined : LEGACY_STATUS[n]
}
const STATUS_CHIP = {
  present: { label: 'Present', bg: '#dcfce7', fg: '#15803d' },
  late:    { label: 'Late', bg: '#ffedd5', fg: '#c2410c' },
  wfh:     { label: 'WFH', bg: '#e0f2fe', fg: '#0369a1' },
  halfday: { label: 'Half day', bg: '#fef3c7', fg: '#b45309' },
  leave:   { label: 'Leave', bg: '#ede9fe', fg: '#6d28d9' },
  absent:  { label: 'Absent', bg: '#fee2e2', fg: '#b91c1c' },
  none:    { label: 'Not marked', bg: '#f1f5f9', fg: '#64748b' },
}
const AT_WORK = ['present', 'late', 'wfh', 'halfday']

// ─── Small helpers ───
const AVATAR_COLORS = [['#eef2ff', '#4338ca'], ['#f0fdf4', '#15803d'], ['#fff7ed', '#c2410c'], ['#fdf2f8', '#be185d'], ['#ecfeff', '#0e7490'], ['#f5f3ff', '#6d28d9']]
const initialsOf = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?'
const avatarOf = (name) => {
  let h = 0
  const s = String(name || '')
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0
  return AVATAR_COLORS[h % AVATAR_COLORS.length]
}
const readCache = (key) => {
  try { const v = JSON.parse(sessionStorage.getItem(key) || 'null'); return Array.isArray(v) ? v : null } catch { return null }
}
async function getJSON(path) {
  const res = await fetch(`${API_BASE}${path}`)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}
const asList = (d) => (Array.isArray(d) ? d : Array.isArray(d?.data) ? d.data : Array.isArray(d?.staff) ? d.staff : [])

// Measure a box's width so the charts fill whatever space they get
function useWidth() {
  const ref = useRef(null)
  const [w, setW] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setW(el.clientWidth)
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, w]
}

// ─────────────────────────────────────────────────────────────
//  CHARTS
// ─────────────────────────────────────────────────────────────
function TrendChart({ data, height = 260 }) {
  const [ref, W] = useWidth()
  const [hover, setHover] = useState(null)
  const m = { top: 14, right: 18, bottom: 30, left: 56 }
  const iw = Math.max(0, W - m.left - m.right), ih = height - m.top - m.bottom
  const max = d3.max(data, d => Math.max(d.billed, d.collected)) || 1
  const x = d3.scalePoint().domain(data.map(d => d.label)).range([0, iw]).padding(0.35)
  const y = d3.scaleLinear().domain([0, max * 1.15]).nice(4).range([ih, 0])
  const line = (k) => d3.line().x(d => x(d.label)).y(d => y(d[k])).curve(d3.curveMonotoneX)(data)
  const area = (k) => d3.area().x(d => x(d.label)).y0(ih).y1(d => y(d[k])).curve(d3.curveMonotoneX)(data)
  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect()
    const px = e.clientX - r.left - m.left
    let best = 0, bd = Infinity
    data.forEach((d, i) => { const dd = Math.abs(x(d.label) - px); if (dd < bd) { bd = dd; best = i } })
    setHover(best)
  }
  const h = hover !== null ? data[hover] : null
  // Skip some month labels when there isn't room for all of them (phones)
  const every = Math.max(1, Math.ceil(data.length / Math.max(1, Math.floor(iw / 58))))
  return (
    <div ref={ref} className="hm-chart" style={{ height }}>
      {W > 0 && (
        <svg width={W} height={height} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
          <defs>
            <linearGradient id="hmBilled" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#4f46e5" stopOpacity="0.22" /><stop offset="100%" stopColor="#4f46e5" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="hmColl" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#059669" stopOpacity="0.2" /><stop offset="100%" stopColor="#059669" stopOpacity="0" />
            </linearGradient>
          </defs>
          <g transform={`translate(${m.left},${m.top})`}>
            {y.ticks(4).map(t => (
              <g key={t} transform={`translate(0,${y(t)})`}>
                <line x1={0} x2={iw} stroke="#e2e8f0" strokeDasharray="4 4" />
                <text x={-10} dy="0.32em" textAnchor="end" className="hm-axis">{compact(t)}</text>
              </g>
            ))}
            <path d={area('billed')} fill="url(#hmBilled)" />
            <path d={area('collected')} fill="url(#hmColl)" />
            <path d={line('billed')} fill="none" stroke="#4f46e5" strokeWidth="2.5" />
            <path d={line('collected')} fill="none" stroke="#059669" strokeWidth="2.5" />
            {data.map((d, i) => (
              <g key={d.label}>
                <circle cx={x(d.label)} cy={y(d.billed)} r={hover === i ? 5 : 3.2} fill="#4f46e5" stroke="#fff" strokeWidth="1.5" />
                <circle cx={x(d.label)} cy={y(d.collected)} r={hover === i ? 5 : 3.2} fill="#059669" stroke="#fff" strokeWidth="1.5" />
                {(i % every === 0 || i === data.length - 1) && (i === data.length - 1 || data.length - 1 - i >= every) && (
                  <text x={x(d.label)} y={ih + 20} textAnchor="middle" className="hm-axis">{d.label}</text>
                )}
              </g>
            ))}
            {h && <line x1={x(h.label)} x2={x(h.label)} y1={0} y2={ih} stroke="#c7d2fe" />}
          </g>
        </svg>
      )}
      {h && (
        <div className="hm-tip" style={{ left: Math.min(m.left + x(h.label) + 12, W - 170), top: 8 }}>
          <b>{h.full}</b>
          <div><i style={{ background: '#4f46e5' }} />Billed <span>{inr(h.billed)}</span></div>
          <div><i style={{ background: '#059669' }} />Collected <span>{inr(h.collected)}</span></div>
        </div>
      )}
    </div>
  )
}

function Donut({ slices, size = 190, centerLabel, centerValue }) {
  const total = d3.sum(slices, s => s.value)
  const r = size / 2, ir = r * 0.7
  const arcs = d3.pie().value(d => d.value).sort(null).padAngle(total > 0 ? 0.03 : 0)(total > 0 ? slices : [{ value: 1, color: '#e2e8f0' }])
  const arc = d3.arc().innerRadius(ir).outerRadius(r).cornerRadius(6)
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ display: 'block', margin: '0 auto' }}>
      <g transform={`translate(${r},${r})`}>
        {arcs.map((a, i) => <path key={i} d={arc(a)} fill={a.data.color} />)}
        <text textAnchor="middle" dy="-0.35em" className="hm-donut-lbl">{centerLabel}</text>
        <text textAnchor="middle" dy="1.05em" className="hm-donut-val">{centerValue}</text>
      </g>
    </svg>
  )
}

function GroupedBars({ data, height = 200 }) {
  const [ref, W] = useWidth()
  const keys = [['expected', '#cbd5e1'], ['billed', '#4f46e5'], ['collected', '#059669']]
  const m = { top: 10, right: 8, bottom: 26, left: 8 }
  const iw = Math.max(0, W - m.left - m.right), ih = height - m.top - m.bottom
  const max = d3.max(data, d => Math.max(d.expected, d.billed, d.collected)) || 1
  const x0 = d3.scaleBand().domain(data.map(d => d.id)).range([0, iw]).padding(0.3)
  const x1 = d3.scaleBand().domain(keys.map(k => k[0])).range([0, x0.bandwidth()]).padding(0.12)
  const y = d3.scaleLinear().domain([0, max * 1.08]).range([ih, 0])
  return (
    <div ref={ref} style={{ height }}>
      {W > 0 && (
        <svg width={W} height={height}>
          <g transform={`translate(${m.left},${m.top})`}>
            <line x1={0} x2={iw} y1={ih} y2={ih} stroke="#e2e8f0" />
            {data.map(d => (
              <g key={d.id} transform={`translate(${x0(d.id)},0)`}>
                {keys.map(([k, c]) => (
                  <rect key={k} x={x1(k)} y={y(d[k])} width={Math.max(2, x1.bandwidth())} height={Math.max(0, ih - y(d[k]))} rx="3" fill={c}>
                    <title>{`${d.name} · ${k[0].toUpperCase()}${k.slice(1)}: ${inr(d[k])}`}</title>
                  </rect>
                ))}
                <text x={x0.bandwidth() / 2} y={ih + 17} textAnchor="middle" className="hm-axis strong">
                  {d.short}
                </text>
              </g>
            ))}
          </g>
        </svg>
      )}
    </div>
  )
}

function Sparkline({ values, height = 46 }) {
  const [ref, W] = useWidth()
  const x = d3.scaleLinear().domain([0, Math.max(1, values.length - 1)]).range([4, Math.max(4, W - 6)])
  const y = d3.scaleLinear().domain([0, d3.max(values) || 1]).range([height - 4, 6])
  const pts = values.map((v, i) => [x(i), y(v)])
  const line = d3.line().curve(d3.curveMonotoneX)(pts)
  const area = d3.area().y0(height).curve(d3.curveMonotoneX)(pts)
  return (
    <div ref={ref} style={{ height, flex: 1, minWidth: 80 }}>
      {W > 0 && values.length > 1 && (
        <svg width={W} height={height}>
          <defs>
            <linearGradient id="hmSpark" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#4f46e5" stopOpacity="0.25" /><stop offset="100%" stopColor="#4f46e5" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={area} fill="url(#hmSpark)" />
          <path d={line} fill="none" stroke="#4f46e5" strokeWidth="2" />
          <circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r="3.5" fill="#4f46e5" />
        </svg>
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────
//  PAGE
// ─────────────────────────────────────────────────────────────
const Home = () => {
  const navigate = useNavigate()
  const { user } = useUser()
  const now = useMemo(() => new Date(), [])
  const fy = toFYStartYear(now)
  const monthIdx = now.getMonth()
  const monthName = MONTHS[monthIdx]
  const calYr = now.getFullYear()
  const fyMonthsSoFar = useMemo(() => FY_MONTHS.slice(0, FY_MONTHS.indexOf(monthName) + 1), [monthName])

  const [expenses, setExpenses] = useState(() => readCache(EXPENSE_CACHE_KEY) || [])
  const [projects, setProjects] = useState(() => readCache(PROJECT_CACHE_KEY) || [])
  const [sales, setSales] = useState(() => readCache(SALES_CACHE_KEY) || [])
  const [invoices, setInvoices] = useState([])
  const [budgets, setBudgets] = useState([])
  const [transfers, setTransfers] = useState([])
  const [staff, setStaff] = useState([])
  const [attMonth, setAttMonth] = useState(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState([])
  const [trendMode, setTrendMode] = useState('all') // all | projects | sales
  const [quickOpen, setQuickOpen] = useState(false)
  const quickRef = useRef(null)

  // ─── Load everything at once; each source can fail on its own ───
  useEffect(() => {
    let cancelled = false
    const jobs = [
      ['Expenses', '/employee/all', d => { const l = asList(d); sessionStorage.setItem(EXPENSE_CACHE_KEY, JSON.stringify(l)); setExpenses(l) }],
      ['Projects', '/project/all', d => { const l = asList(d); sessionStorage.setItem(PROJECT_CACHE_KEY, JSON.stringify(l)); setProjects(l) }],
      ['Sales', '/sales', d => { const l = asList(d); sessionStorage.setItem(SALES_CACHE_KEY, JSON.stringify(l)); setSales(l) }],
      ['Invoices', '/invoices/all', d => setInvoices(asList(d))],
      ['Pools', '/budget/all', d => setBudgets(asList(d))],
      ['Transfers', '/budget/transfers', d => setTransfers(asList(d))],
      ['Staff', '/staff/all', d => setStaff(asList(d))],
      ['Attendance', `/attendance/month?year=${calYr}&month=${monthIdx}`, d => setAttMonth(d || null)],
    ]
    Promise.allSettled(jobs.map(([, path]) => getJSON(path))).then(results => {
      if (cancelled) return
      const bad = []
      results.forEach((r, i) => {
        if (r.status === 'fulfilled') jobs[i][2](r.value)
        else bad.push(jobs[i][0])
      })
      setFailed(bad)
      setLoading(false)
    })
    return () => { cancelled = true }
  }, [calYr, monthIdx])

  // Close the Quick Entry menu on outside click
  useEffect(() => {
    if (!quickOpen) return
    const close = (e) => { if (quickRef.current && !quickRef.current.contains(e.target)) setQuickOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [quickOpen])

  // ─── Expenses: this month (exactly like the Month View) + this FY so far ───
  const exp = useMemo(() => {
    const list = Array.isArray(expenses) ? expenses : []
    const merged = mergeRecurringByName(list.filter(e => e.type === 'recurring'))
    const chains = merged.map(emp => ({ emp, years: buildChainedYears(emp) }))

    let recDue = 0, recPaid = 0
    chains.forEach(({ years }) => {
      const cell = years[fy]?.[monthName]
      if (cell?.active) { recDue += cell.amt || 0; recPaid += cell.paid || 0 }
    })
    const oneTimeThisMonth = list.filter(e => {
      if (e.type !== 'one-time' || !e.date) return false
      const d = parseUTCDate(e.date)
      return d.getMonth() === monthIdx && d.getFullYear() === calYr
    })
    const otDue = oneTimeThisMonth.reduce((s, e) => s + (Number(e.amount) || 0), 0)
    const otPaid = oneTimeThisMonth.reduce((s, e) => s + (e.otPaid ? Number(e.amount) || 0 : 0), 0)
    const due = recDue + otDue, paid = recPaid + otPaid

    // This FY so far, per expense name and per month
    const byName = {}
    const perMonth = fyMonthsSoFar.map(() => 0)
    let recurringFY = 0, oneTimeFY = 0
    chains.forEach(({ emp, years }) => {
      fyMonthsSoFar.forEach((m, i) => {
        const cell = years[fy]?.[m]
        if (!cell?.active) return
        byName[emp.expenseName] = (byName[emp.expenseName] || 0) + (cell.amt || 0)
        perMonth[i] += cell.amt || 0
        recurringFY += cell.amt || 0
      })
    })
    list.forEach(e => {
      if (e.type !== 'one-time' || !e.date) return
      const d = parseUTCDate(e.date)
      if (toFYStartYear(d) !== fy) return
      const i = fyMonthsSoFar.indexOf(MONTHS[d.getMonth()])
      if (i < 0) return
      const name = (e.expenseName || 'One-time').trim()
      byName[name] = (byName[name] || 0) + (Number(e.amount) || 0)
      perMonth[i] += Number(e.amount) || 0
      oneTimeFY += Number(e.amount) || 0
    })
    let run = 0
    const cumulative = perMonth.map(v => (run += v))
    const top = Object.entries(byName).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value)
    return {
      due, paid, balance: Math.max(0, due - paid), items: chains.filter(c => c.years[fy]?.[monthName]?.active).length + oneTimeThisMonth.length,
      top, cumulative, totalFY: recurringFY + oneTimeFY, recurringFY, oneTimeFY,
      activeRecurring: chains.filter(c => c.years[fy]?.[monthName]?.active).length,
    }
  }, [expenses, fy, monthName, monthIdx, calYr, fyMonthsSoFar])

  // ─── Pools this month (exactly like the Month View) ───
  const pools = useMemo(() => {
    const build = (pool) => {
      const b = budgets.find(x => x.fyStartYear === fy && x.month === monthName)
      const deposit = b ? (pool === 'Home' ? b.homeDeposit || 0 : b.officeDeposit || 0) : 0
      const xfer = transfers
        .filter(t => t.fyStartYear === fy && t.month === monthName)
        .reduce((s, t) => s + (t.to === pool ? t.amount : 0) - (t.from === pool ? t.amount : 0), 0)
      let spent = 0
      ;(expenses || []).forEach(e => {
        ;(e.payments || []).forEach(p => {
          if (p.year !== calYr || p.month !== monthName) return
          readPaymentSplits(p).forEach(s => { if ((s.source || 'Office') === pool) spent += s.paid || 0 })
        })
        if (e.type === 'one-time' && e.otPaid && (e.otSource || 'Office') === pool && e.date) {
          const d = parseUTCDate(e.date)
          if (d.getMonth() === monthIdx && d.getFullYear() === calYr) spent += Number(e.amount) || 0
        }
      })
      return { available: deposit + xfer, spent, balance: deposit + xfer - spent }
    }
    return { Home: build('Home'), Office: build('Office') }
  }, [budgets, transfers, expenses, fy, monthName, monthIdx, calYr])

  // ─── Revenue: projects (Project Tracker) + sales, this FY ───
  const revenue = useMemo(() => {
    const pList = Array.isArray(projects) ? projects : []
    const sList = Array.isArray(sales) ? sales : []
    const rows = fyMonthsSoFar.map(m => {
      const y = calYearForFYMonth(fy, m)
      let billed = 0, collected = 0
      pList.forEach(p => (p.monthlyBreakdowns || []).forEach(b => {
        if (b.month === m && Number(b.year) === y) { billed += Number(b.amt) || 0; collected += Number(b.paid) || 0 }
      }))
      const sale = sList.reduce((s, x) => {
        const d = new Date(x.createdAt)
        return !isNaN(d) && d.getMonth() === MONTHS.indexOf(m) && d.getFullYear() === y ? s + (Number(x.amount) || 0) : s
      }, 0)
      const salesCount = sList.filter(x => { const d = new Date(x.createdAt); return !isNaN(d) && d.getMonth() === MONTHS.indexOf(m) && d.getFullYear() === y }).length
      return { label: `${m} '${String(y).slice(2)}`, full: `${MONTH_FULL[MONTHS.indexOf(m)]} ${y}`, projBilled: billed, projCollected: collected, sales: sale, salesCount }
    })
    const sum = (k) => rows.reduce((s, r) => s + r[k], 0)
    const activeProjects = pList.filter(p => isMonthActive(p, monthIdx, calYr)).length
    return {
      rows, billed: sum('projBilled'), collected: sum('projCollected'), sales: sum('sales'),
      salesCount: sum('salesCount'), activeProjects,
    }
  }, [projects, sales, fy, fyMonthsSoFar, monthIdx, calYr])

  const trendData = revenue.rows.map(r => ({
    label: r.label, full: r.full,
    billed: trendMode === 'projects' ? r.projBilled : trendMode === 'sales' ? r.sales : r.projBilled + r.sales,
    collected: trendMode === 'projects' ? r.projCollected : trendMode === 'sales' ? r.sales : r.projCollected + r.sales,
  }))

  // ─── Project comparison (all time, like Project Analytics) ───
  const projectBars = useMemo(() => (Array.isArray(projects) ? projects : [])
    .map(p => {
      const bd = p.monthlyBreakdowns || []
      const name = p.projectName || 'Untitled'
      return {
        id: String(p._id), name,
        short: name.length > 12 ? `${name.slice(0, 11)}…` : name,
        expected: Number(p.expectedAmount) || 0,
        billed: bd.reduce((s, b) => s + (Number(b.amt) || 0), 0),
        collected: bd.reduce((s, b) => s + (Number(b.paid) || 0), 0),
      }
    })
    .sort((a, b) => b.billed - a.billed)
    .slice(0, 6), [projects])

  // ─── Today's attendance ───
  const today = useMemo(() => {
    const day = String(now.getDate())
    const weekend = now.getDay() === 0 || now.getDay() === 6
    const holiday = (attMonth?.holidays || []).some(h => Number(h.day) === now.getDate())
    const office = {}
    ;(attMonth?.attendance || []).forEach(r => { office[String(r.staffId)] = normStatus((r.days || {})[day]) })
    const proj = {}
    ;(attMonth?.projectAttendance || []).forEach(r => {
      const st = normStatus((r.days || {})[day])
      if (st) (proj[String(r.staffId)] = proj[String(r.staffId)] || []).push(st)
    })
    const people = (Array.isArray(staff) ? staff : []).map(s => {
      const id = String(s._id)
      const all = [office[id], ...(proj[id] || [])].filter(Boolean)
      const status = all.find(x => AT_WORK.includes(x)) || all[0] || 'none'
      return { id, name: `${s.firstName || ''} ${s.lastName || ''}`.trim() || s.employeeId || 'Staff', role: s.designation || s.department || s.employeeId || '', status }
    })
    const order = ['present', 'late', 'wfh', 'halfday', 'leave', 'absent', 'none']
    people.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status))
    return { weekend, holiday, people, atWork: people.filter(p => AT_WORK.includes(p.status)).length }
  }, [attMonth, staff, now])

  // ─── Recent invoices + sales ───
  const recent = useMemo(() => {
    const t = todayISO()
    const inv = (Array.isArray(invoices) ? invoices : [])
      .filter(i => i.status !== 'cancelled')
      .map(i => {
        const overdue = i.status === 'issued' && i.dueDate && i.dueDate < t
        return {
          id: `inv-${i._id}`, party: i.buyer?.legalName || 'Customer', ref: i.invoiceNumber || 'Invoice', kind: 'Invoice',
          date: new Date(i.invoiceDate || i.createdAt), amount: money(i.total, i.currency),
          status: i.status === 'paid' ? 'paid' : overdue ? 'overdue' : i.status === 'draft' ? 'draft' : 'unpaid',
        }
      })
    const sal = (Array.isArray(sales) ? sales : []).map(s => ({
      id: `sale-${s._id}`, party: s.name || 'Customer', ref: `Bill #${s.billNumber || '—'}`, kind: (s.source || 'cash').toUpperCase(),
      date: new Date(s.createdAt), amount: money(s.amount), status: 'settled',
    }))
    return [...inv, ...sal].filter(r => !isNaN(r.date)).sort((a, b) => b.date - a.date).slice(0, 6)
  }, [invoices, sales])

  // ─── Derived banner figures ───
  const collectionRate = pct(revenue.collected, revenue.billed)
  const hour = now.getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
  const firstName = user?.firstName || user?.username || ''
  const donutSlices = [
    { label: 'Expenses (due)', value: exp.totalFY, color: '#4f46e5' },
    { label: 'Revenue collected', value: revenue.collected + revenue.sales, color: '#34d399' },
  ]
  const topMax = exp.top[0]?.value || 1
  const quickItems = [
    ['🧾', 'Expense', '/employee'], ['🛒', 'Sale', '/salesform'], ['📁', 'Project', '/project'],
    ['🏢', 'Customer', '/customers?add=1'], ['👤', 'Staff member', '/staffform'], ['📄', 'Invoices', '/invoices'],
  ]
  const STATUS_PILL = {
    paid: ['Paid', '#dcfce7', '#15803d'], settled: ['Settled', '#dcfce7', '#15803d'],
    unpaid: ['Unpaid', '#fee2e2', '#b91c1c'], overdue: ['Overdue', '#fee2e2', '#b91c1c'], draft: ['Draft', '#f1f5f9', '#64748b'],
  }

  return (
    <div className="hm-page">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@500;600&display=swap');
        .hm-page, .hm-page * { box-sizing: border-box; }
        .hm-page {
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif; color: #0f172a;
          width: 100%; min-height: 100vh; background: #f8fafc;
          padding: clamp(16px,2.2vw,32px) clamp(14px,2.4vw,36px) 60px;
        }

        /* Header */
        .hm-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-bottom: 22px; }
        .hm-eyebrow { font-size: 11px; font-weight: 700; letter-spacing: .8px; text-transform: uppercase; color: #4f46e5; margin-bottom: 6px; }
        .hm-eyebrow span { color: #94a3b8; margin: 0 6px; }
        .hm-title { font-size: clamp(24px,2.4vw,32px); font-weight: 800; letter-spacing: -.6px; margin: 0 0 6px; }
        .hm-sub { font-size: 13.5px; color: #64748b; margin: 0; }
        .hm-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
        .hm-fy { display: inline-flex; align-items: center; gap: 7px; height: 40px; padding: 0 14px; border-radius: 12px; background: #eef2ff; border: 1px solid #e0e7ff; color: #3730a3; font-size: 12.5px; font-weight: 700; }
        .hm-quick-wrap { position: relative; }
        .hm-quick { display: inline-flex; align-items: center; gap: 8px; height: 40px; padding: 0 18px; border: none; border-radius: 12px; background: #4f46e5; color: #fff; font-family: inherit; font-size: 13.5px; font-weight: 700; cursor: pointer; box-shadow: 0 10px 24px -8px rgba(79,70,229,.55); }
        .hm-quick:hover { background: #4338ca; }
        .hm-quick-menu { position: absolute; right: 0; top: calc(100% + 8px); z-index: 50; width: 210px; background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 6px; box-shadow: 0 16px 40px rgba(15,23,42,.16); animation: hmIn .12s ease; }
        .hm-quick-item { width: 100%; display: flex; align-items: center; gap: 10px; border: none; background: none; padding: 9px 10px; border-radius: 9px; font-family: inherit; font-size: 13.5px; font-weight: 500; color: #334155; cursor: pointer; text-align: left; }
        .hm-quick-item:hover { background: #eef2ff; color: #3730a3; }
        @keyframes hmIn { from { opacity: 0; transform: translateY(-4px) } to { opacity: 1; transform: none } }

        /* Hero */
        .hm-hero {
          position: relative; overflow: hidden; border-radius: 22px; padding: clamp(20px,2vw,28px) clamp(20px,2.4vw,32px); margin-bottom: 22px; color: #fff;
          background: linear-gradient(110deg,#1e1b4b 0%,#312e81 45%,#4338ca 100%); box-shadow: 0 16px 36px -12px rgba(49,46,129,.45);
        }
        .hm-hero::after { content: ''; position: absolute; right: -60px; top: -80px; width: 320px; height: 320px; border-radius: 50%; background: rgba(129,140,248,.18); filter: blur(40px); pointer-events: none; }
        .hm-hero-top { position: relative; display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 20px; }
        .hm-pills { display: flex; gap: 8px; flex-wrap: wrap; }
        .hm-pill { padding: 5px 12px; border-radius: 999px; font-size: 11.5px; font-weight: 700; letter-spacing: .5px; text-transform: uppercase; background: rgba(255,255,255,.12); border: 1px solid rgba(255,255,255,.18); color: #e0e7ff; white-space: nowrap; }
        .hm-pill.green { background: rgba(16,185,129,.18); border-color: rgba(52,211,153,.35); color: #6ee7b7; text-transform: none; letter-spacing: 0; }
        .hm-hero-link { border: none; background: none; color: #c7d2fe; font-family: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; }
        .hm-hero-link:hover { color: #fff; text-decoration: underline; }
        .hm-hero-body { position: relative; display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); gap: 20px; align-items: stretch; }
        .hm-hero-figs { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; align-items: center; }
        .hm-lbl { font-size: 11px; font-weight: 700; letter-spacing: .8px; text-transform: uppercase; color: #c7d2fe; }
        .hm-big { font-size: clamp(22px,2.4vw,32px); font-weight: 800; letter-spacing: -.8px; margin-top: 6px; font-variant-numeric: tabular-nums; white-space: nowrap; }
        .hm-big.green { color: #6ee7b7; } .hm-big.amber { color: #fcd34d; }
        .hm-note { font-size: 12px; color: #a5b4fc; margin-top: 4px; }
        .hm-hero-side { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); border-radius: 16px; background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.14); }
        .hm-side-item { padding: 16px 18px; border-right: 1px solid rgba(255,255,255,.12); }
        .hm-side-item:last-child { border-right: none; }
        .hm-mid { font-size: clamp(18px,1.6vw,22px); font-weight: 800; margin-top: 6px; font-variant-numeric: tabular-nums; }

        /* Grid + cards */
        .hm-row { display: grid; gap: 20px; margin-bottom: 20px; }
        .hm-row.a { grid-template-columns: minmax(0, 1.75fr) minmax(0, 1fr); }
        .hm-row.b { grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); }
        .hm-row.c { grid-template-columns: minmax(0, 1fr) minmax(0, 1.6fr); align-items: start; }
        .hm-col { display: flex; flex-direction: column; gap: 20px; }
        .hm-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 20px; padding: 20px 22px; box-shadow: 0 1px 3px rgba(15,23,42,.04); min-width: 0; }
        .hm-card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 16px; flex-wrap: wrap; }
        .hm-card-title { display: flex; gap: 10px; }
        .hm-card-title::before { content: ''; width: 4px; border-radius: 4px; background: var(--accent, #4f46e5); flex-shrink: 0; }
        .hm-card-title h3 { margin: 0; font-size: 16px; font-weight: 700; letter-spacing: -.2px; }
        .hm-card-title p { margin: 3px 0 0; font-size: 12.5px; color: #64748b; }
        .hm-seg { display: inline-flex; gap: 3px; padding: 3px; border-radius: 11px; background: #f1f5f9; }
        .hm-seg button { border: none; background: none; padding: 6px 12px; border-radius: 8px; font-family: inherit; font-size: 12.5px; font-weight: 600; color: #64748b; cursor: pointer; }
        .hm-seg button.on { background: #4f46e5; color: #fff; box-shadow: 0 4px 10px -4px rgba(79,70,229,.6); }
        .hm-tag { padding: 4px 10px; border-radius: 999px; font-size: 11.5px; font-weight: 700; background: #f1f5f9; color: #475569; white-space: nowrap; }
        .hm-tag.red { background: #fee2e2; color: #b91c1c; }
        .hm-tag.green { background: #dcfce7; color: #15803d; }
        .hm-link { border: none; background: none; font-family: inherit; font-size: 12.5px; font-weight: 700; color: #4f46e5; cursor: pointer; padding: 0; }
        .hm-link:hover { text-decoration: underline; }
        .hm-legend { display: flex; gap: 16px; flex-wrap: wrap; font-size: 12.5px; color: #475569; margin-bottom: 8px; }
        .hm-legend span { display: inline-flex; align-items: center; gap: 6px; }
        .hm-legend i { width: 9px; height: 9px; border-radius: 50%; display: inline-block; }

        .hm-chart { position: relative; width: 100%; }
        .hm-axis { font-size: 11px; fill: #94a3b8; font-family: 'Inter', sans-serif; }
        .hm-axis.strong { fill: #334155; font-weight: 600; }
        .hm-tip { position: absolute; pointer-events: none; background: #0f172a; color: #fff; border-radius: 10px; padding: 9px 12px; font-size: 12px; min-width: 160px; box-shadow: 0 10px 24px rgba(15,23,42,.25); }
        .hm-tip b { display: block; margin-bottom: 5px; font-size: 12.5px; }
        .hm-tip div { display: flex; align-items: center; gap: 6px; margin-top: 2px; color: #cbd5e1; }
        .hm-tip div span { margin-left: auto; color: #fff; font-weight: 700; font-variant-numeric: tabular-nums; }
        .hm-tip i { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
        .hm-donut-lbl { font-size: 12px; fill: #64748b; font-family: 'Inter', sans-serif; }
        .hm-donut-val { font-size: 20px; font-weight: 800; fill: #0f172a; font-family: 'Inter', sans-serif; }
        .hm-split { display: flex; flex-direction: column; gap: 8px; margin-top: 16px; }
        .hm-split-row { display: flex; align-items: center; gap: 10px; padding: 11px 14px; border-radius: 12px; background: #f8fafc; border: 1px solid #f1f5f9; font-size: 13.5px; }
        .hm-split-row i { width: 11px; height: 11px; border-radius: 3px; flex-shrink: 0; }
        .hm-split-row b { margin-left: auto; font-variant-numeric: tabular-nums; }
        .hm-split-row small { display: block; font-size: 11.5px; color: #94a3b8; }

        .hm-proj { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); gap: 18px; align-items: center; }
        .hm-proj-chart { background: #f8faff; border: 1px solid #eef2ff; border-radius: 16px; padding: 10px 8px 4px; }
        .hm-mini-lbl { font-size: 10.5px; font-weight: 700; letter-spacing: .7px; text-transform: uppercase; color: #64748b; margin-bottom: 10px; }
        .hm-bar-row { margin-bottom: 12px; }
        .hm-bar-top { display: flex; justify-content: space-between; gap: 10px; font-size: 13px; font-weight: 600; color: #1e293b; margin-bottom: 6px; }
        .hm-bar-top span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .hm-bar-top span:last-child { font-variant-numeric: tabular-nums; color: #475569; }
        .hm-bar { height: 8px; border-radius: 99px; background: #eef2f7; overflow: hidden; }
        .hm-bar i { display: block; height: 100%; border-radius: 99px; background: linear-gradient(90deg,#4f46e5,#6366f1); }
        .hm-bar.green i { background: linear-gradient(90deg,#059669,#34d399); }
        .hm-burn { display: flex; align-items: center; gap: 16px; margin-top: 16px; padding: 14px 16px; border-radius: 14px; background: #f8faff; border: 1px solid #eef2ff; }
        .hm-burn-val { font-size: 22px; font-weight: 800; letter-spacing: -.5px; margin-top: 2px; font-variant-numeric: tabular-nums; }

        .hm-pools { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
        .hm-pool { padding: 14px 16px; border-radius: 14px; background: #f8faff; border: 1px solid #eef2ff; }
        .hm-pool-name { font-size: 12.5px; font-weight: 600; color: #475569; display: flex; align-items: center; gap: 6px; }
        .hm-pool-val { font-size: 22px; font-weight: 800; letter-spacing: -.5px; margin-top: 4px; font-variant-numeric: tabular-nums; }
        .hm-pool-val.neg { color: #b91c1c; }
        .hm-pool-sub { font-size: 11.5px; color: #94a3b8; margin-top: 3px; }

        .hm-people { display: flex; flex-direction: column; gap: 8px; }
        .hm-person { display: flex; align-items: center; gap: 12px; padding: 10px 12px; border-radius: 12px; background: #f8fafc; border: 1px solid #f1f5f9; }
        .hm-av { width: 36px; height: 36px; border-radius: 11px; display: flex; align-items: center; justify-content: center; font-size: 12.5px; font-weight: 800; flex-shrink: 0; }
        .hm-person-name { font-size: 13.5px; font-weight: 700; }
        .hm-person-role { font-size: 11.5px; color: #94a3b8; margin-top: 1px; }
        .hm-chip { margin-left: auto; padding: 3px 10px; border-radius: 999px; font-size: 11.5px; font-weight: 700; white-space: nowrap; }

        .hm-table { width: 100%; border-collapse: collapse; }
        .hm-table th { text-align: left; font-size: 10.5px; font-weight: 700; letter-spacing: .6px; text-transform: uppercase; color: #64748b; padding: 10px 12px; background: #f8fafc; border-bottom: 1px solid #e2e8f0; white-space: nowrap; }
        .hm-table th.r, .hm-table td.r { text-align: right; }
        .hm-table td { padding: 13px 12px; border-bottom: 1px solid #f1f5f9; font-size: 13.5px; vertical-align: middle; }
        .hm-table tr:last-child td { border-bottom: none; }
        .hm-table tbody tr:hover td { background: #fafbff; }
        .hm-party { font-weight: 700; color: #0f172a; }
        .hm-kind { font-size: 11px; color: #94a3b8; margin-top: 2px; }
        .hm-ref { font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 12px; color: #475569; }
        .hm-amt { font-weight: 800; font-variant-numeric: tabular-nums; }
        .hm-scroll { overflow-x: auto; }

        .hm-empty { padding: 28px 10px; text-align: center; color: #94a3b8; font-size: 13px; }
        .hm-warn { margin-bottom: 18px; padding: 10px 14px; border-radius: 12px; background: #fffbeb; border: 1px solid #fde68a; color: #92400e; font-size: 12.5px; }
        .hm-skel { height: 12px; border-radius: 6px; background: linear-gradient(90deg,#eef2f7,#f8fafc,#eef2f7); background-size: 200% 100%; animation: hmSk 1.2s infinite; }
        @keyframes hmSk { from { background-position: 200% 0 } to { background-position: -200% 0 } }

        @media (max-width: 1200px) {
          .hm-hero-body { grid-template-columns: 1fr; }
          .hm-row.a, .hm-row.b, .hm-row.c { grid-template-columns: 1fr; }
        }
        @media (max-width: 640px) {
          .hm-hero-figs, .hm-hero-side { grid-template-columns: 1fr; }
          .hm-side-item { border-right: none; border-bottom: 1px solid rgba(255,255,255,.12); }
          .hm-side-item:last-child { border-bottom: none; }
          .hm-proj { grid-template-columns: 1fr; }
          .hm-pools { grid-template-columns: 1fr; }
        }
      `}</style>

      {/* ── Header ── */}
      <div className="hm-head">
        <div>
          <div className="hm-eyebrow">Home<span>/</span>Overview</div>
          <h1 className="hm-title">{greeting}{firstName ? `, ${firstName}` : ''}</h1>
          <p className="hm-sub">
            {now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} · here's how the business is doing
          </p>
        </div>
        <div className="hm-actions">
          <span className="hm-fy">🗓 {fyLabel(fy)} · {MONTH_FULL[monthIdx]}</span>
          <div className="hm-quick-wrap" ref={quickRef}>
            <button className="hm-quick" onClick={() => setQuickOpen(o => !o)} aria-haspopup="menu" aria-expanded={quickOpen}>
              <span style={{ fontSize: 17, lineHeight: 1 }}>+</span> Quick Entry
            </button>
            {quickOpen && (
              <div className="hm-quick-menu" role="menu">
                {quickItems.map(([ic, label, to]) => (
                  <button key={label} className="hm-quick-item" role="menuitem" onClick={() => { setQuickOpen(false); navigate(to) }}>
                    <span>{ic}</span>{label === 'Invoices' ? 'Open Invoices' : `Add ${label.toLowerCase()}`}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {failed.length > 0 && !loading && (
        <div className="hm-warn">Couldn't load: {failed.join(', ')}. Those parts may show zero — refresh to try again.</div>
      )}

      {/* ── Hero ── */}
      <div className="hm-hero">
        <div className="hm-hero-top">
          <div className="hm-pills">
            <span className="hm-pill">{fyLabel(fy)} · {MONTH_FULL[monthIdx]}</span>
            {revenue.billed > 0 && <span className="hm-pill green">● {collectionRate}% collection rate this FY</span>}
          </div>
          <button className="hm-hero-link" onClick={() => navigate('/employeetable')}>Open this month's expenses →</button>
        </div>
        <div className="hm-hero-body">
          <div className="hm-hero-figs">
            <div>
              <div className="hm-lbl">Expenses due</div>
              <div className="hm-big">{inr(exp.due)}</div>
              <div className="hm-note">{exp.items} item{exp.items !== 1 ? 's' : ''} this month</div>
            </div>
            <div>
              <div className="hm-lbl">Paid</div>
              <div className="hm-big green">{inr(exp.paid)}</div>
              <div className="hm-note">settled this month</div>
            </div>
            <div>
              <div className="hm-lbl">Balance</div>
              <div className="hm-big amber">{inr(exp.balance)}</div>
              <div className="hm-note">{exp.balance > 0 ? 'still to pay' : 'all paid'}</div>
            </div>
          </div>
          <div className="hm-hero-side">
            <div className="hm-side-item">
              <div className="hm-lbl">Billed · FY</div>
              <div className="hm-mid">{compact(revenue.billed)}</div>
              <div className="hm-note">{revenue.activeProjects} active project{revenue.activeProjects !== 1 ? 's' : ''}</div>
            </div>
            <div className="hm-side-item">
              <div className="hm-lbl">Collected · FY</div>
              <div className="hm-mid" style={{ color: '#6ee7b7' }}>{compact(revenue.collected)}</div>
              <div className="hm-note">{revenue.billed > 0 ? `${collectionRate}% realised` : 'from projects'}</div>
            </div>
            <div className="hm-side-item">
              <div className="hm-lbl">Sales · FY</div>
              <div className="hm-mid">{compact(revenue.sales)}</div>
              <div className="hm-note">{revenue.salesCount} sale{revenue.salesCount !== 1 ? 's' : ''}</div>
            </div>
          </div>
        </div>
      </div>

      {/* ── Row A: revenue trend + breakdown ── */}
      <div className="hm-row a">
        <div className="hm-card">
          <div className="hm-card-head">
            <div className="hm-card-title">
              <div>
                <h3>Monthly Revenue Trend</h3>
                <p>Billed vs collected · {revenue.rows[0]?.label} – {revenue.rows[revenue.rows.length - 1]?.label}</p>
              </div>
            </div>
            <div className="hm-seg">
              {[['all', 'All'], ['projects', 'Projects'], ['sales', 'Sales']].map(([k, l]) => (
                <button key={k} className={trendMode === k ? 'on' : ''} onClick={() => setTrendMode(k)}>{l}</button>
              ))}
            </div>
          </div>
          <div className="hm-legend">
            <span><i style={{ background: '#4f46e5' }} />{trendMode === 'sales' ? 'Sales' : 'Billed'}</span>
            <span><i style={{ background: '#059669' }} />Collected</span>
          </div>
          {loading && !revenue.rows.some(r => r.projBilled || r.sales)
            ? <div style={{ padding: '20px 0' }}><div className="hm-skel" style={{ height: 200 }} /></div>
            : <TrendChart data={trendData} />}
        </div>

        <div className="hm-card" style={{ '--accent': '#059669' }}>
          <div className="hm-card-head">
            <div className="hm-card-title">
              <div>
                <h3>Expense &amp; Revenue Breakdown</h3>
                <p>Money out vs money in · {fyLabel(fy)} so far</p>
              </div>
            </div>
            <span className="hm-tag">This FY</span>
          </div>
          <Donut
            slices={donutSlices}
            centerLabel="Net"
            centerValue={compact(revenue.collected + revenue.sales - exp.totalFY)}
          />
          <div className="hm-split">
            <div className="hm-split-row">
              <i style={{ background: '#4f46e5' }} />
              <div>Expenses<small>{compact(exp.recurringFY)} recurring · {compact(exp.oneTimeFY)} one-time</small></div>
              <b>{compact(exp.totalFY)}</b>
            </div>
            <div className="hm-split-row">
              <i style={{ background: '#34d399' }} />
              <div>Revenue collected<small>{compact(revenue.collected)} projects · {compact(revenue.sales)} sales</small></div>
              <b>{compact(revenue.collected + revenue.sales)}</b>
            </div>
          </div>
        </div>
      </div>

      {/* ── Row B: projects + top expenses ── */}
      <div className="hm-row b">
        <div className="hm-card" style={{ '--accent': '#4338ca' }}>
          <div className="hm-card-head">
            <div className="hm-card-title">
              <div>
                <h3>Project Revenue Comparison</h3>
                <p>Expected, billed &amp; collected by project · all time</p>
              </div>
            </div>
            <div className="hm-legend" style={{ margin: 0 }}>
              <span><i style={{ background: '#cbd5e1' }} />Expected</span>
              <span><i style={{ background: '#4f46e5' }} />Billed</span>
              <span><i style={{ background: '#059669' }} />Collected</span>
            </div>
          </div>
          {projectBars.length === 0 ? (
            <div className="hm-empty">{loading ? 'Loading projects…' : 'No projects yet.'}</div>
          ) : (
            <div className="hm-proj">
              <div className="hm-proj-chart"><GroupedBars data={projectBars} /></div>
              <div>
                <div className="hm-mini-lbl">Collection efficiency</div>
                {projectBars.map(p => (
                  <div key={p.id} className="hm-bar-row">
                    <div className="hm-bar-top"><span title={p.name}>{p.name}</span><span>{pct(p.collected, p.billed)}%</span></div>
                    <div className="hm-bar"><i style={{ width: `${Math.min(100, pct(p.collected, p.billed))}%` }} /></div>
                  </div>
                ))}
                <button className="hm-link" onClick={() => navigate('/projectanl')}>Project analytics →</button>
              </div>
            </div>
          )}
        </div>

        <div className="hm-card" style={{ '--accent': '#dc2626' }}>
          <div className="hm-card-head">
            <div className="hm-card-title">
              <div>
                <h3>Top Expenses &amp; Cumulative Burn</h3>
                <p>{exp.activeRecurring} recurring active this month · {fyLabel(fy)} so far</p>
              </div>
            </div>
            {exp.totalFY > 0 && <span className="hm-tag red">{compact(exp.totalFY)} total</span>}
          </div>
          {exp.top.length === 0 ? (
            <div className="hm-empty">{loading ? 'Loading expenses…' : 'No expenses this financial year yet.'}</div>
          ) : (
            <>
              {exp.top.slice(0, 5).map((t, i) => (
                <div key={t.name} className="hm-bar-row">
                  <div className="hm-bar-top"><span title={t.name}>{t.name}</span><span>{compact(t.value)}</span></div>
                  <div className={`hm-bar${i % 2 ? ' green' : ''}`}><i style={{ width: `${Math.max(2, (t.value / topMax) * 100)}%` }} /></div>
                </div>
              ))}
              <div className="hm-burn">
                <div>
                  <div className="hm-mini-lbl" style={{ marginBottom: 0 }}>Cumulative burn</div>
                  <div className="hm-burn-val">{inr(exp.totalFY)}</div>
                </div>
                <Sparkline values={exp.cumulative} />
              </div>
              <div style={{ marginTop: 12 }}><button className="hm-link" onClick={() => navigate('/expenseanl')}>Expense analytics →</button></div>
            </>
          )}
        </div>
      </div>

      {/* ── Row C: pools + attendance | recent ledger ── */}
      <div className="hm-row c">
        <div className="hm-col">
          <div className="hm-card">
            <div className="hm-card-head" style={{ alignItems: 'center' }}>
              <div className="hm-card-title"><div><h3>Pool Balances</h3><p>{MONTH_FULL[monthIdx]} {calYr}</p></div></div>
              <button className="hm-link" onClick={() => navigate('/employeetable')}>Manage →</button>
            </div>
            <div className="hm-pools">
              {['Home', 'Office'].map(pool => {
                const p = pools[pool]
                return (
                  <div key={pool} className="hm-pool">
                    <div className="hm-pool-name">{pool === 'Home' ? '🏠' : '🏢'} {pool} pool</div>
                    <div className={`hm-pool-val${p.balance < 0 ? ' neg' : ''}`}>{inr(p.balance)}</div>
                    <div className="hm-pool-sub">{compact(p.available)} in · {compact(p.spent)} spent</div>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="hm-card">
            <div className="hm-card-head" style={{ alignItems: 'center' }}>
              <div className="hm-card-title"><div><h3>Staff &amp; Attendance</h3><p>Today</p></div></div>
              {today.weekend ? <span className="hm-tag">Weekend</span>
                : today.holiday ? <span className="hm-tag">★ Holiday</span>
                : <span className="hm-tag green">● {today.atWork} at work today</span>}
            </div>
            {today.people.length === 0 ? (
              <div className="hm-empty">{loading ? 'Loading staff…' : 'No staff added yet.'}</div>
            ) : (
              <div className="hm-people">
                {today.people.slice(0, 5).map(p => {
                  const [bg, fg] = avatarOf(p.name)
                  const chip = STATUS_CHIP[p.status] || STATUS_CHIP.none
                  return (
                    <div key={p.id} className="hm-person">
                      <div className="hm-av" style={{ background: bg, color: fg }}>{initialsOf(p.name)}</div>
                      <div style={{ minWidth: 0 }}>
                        <div className="hm-person-name">{p.name}</div>
                        {p.role && <div className="hm-person-role">{p.role}</div>}
                      </div>
                      <span className="hm-chip" style={{ background: chip.bg, color: chip.fg }}>{chip.label}</span>
                    </div>
                  )
                })}
              </div>
            )}
            <div style={{ marginTop: 12 }}>
              <button className="hm-link" onClick={() => navigate('/attendance')}>
                {today.people.length > 5 ? `See all ${today.people.length} staff →` : 'Open attendance →'}
              </button>
            </div>
          </div>
        </div>

        <div className="hm-card">
          <div className="hm-card-head" style={{ alignItems: 'center' }}>
            <div className="hm-card-title"><div><h3>Recent Invoices &amp; Sales</h3><p>Latest 6 entries</p></div></div>
            <div style={{ display: 'flex', gap: 14 }}>
              <button className="hm-link" onClick={() => navigate('/invoices')}>All invoices →</button>
              <button className="hm-link" onClick={() => navigate('/salestable')}>All sales →</button>
            </div>
          </div>
          {recent.length === 0 ? (
            <div className="hm-empty">{loading ? 'Loading…' : 'No invoices or sales yet.'}</div>
          ) : (
            <div className="hm-scroll">
              <table className="hm-table">
                <thead>
                  <tr><th>Party / Customer</th><th>Reference</th><th>Date</th><th>Status</th><th className="r">Amount</th></tr>
                </thead>
                <tbody>
                  {recent.map(r => {
                    const [label, bg, fg] = STATUS_PILL[r.status] || STATUS_PILL.unpaid
                    return (
                      <tr key={r.id}>
                        <td><div className="hm-party">{r.party}</div><div className="hm-kind">{r.kind === 'Invoice' ? 'Invoice' : `Sale · ${r.kind}`}</div></td>
                        <td><span className="hm-ref">{r.ref}</span></td>
                        <td style={{ color: '#64748b', whiteSpace: 'nowrap' }}>{r.date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</td>
                        <td><span className="hm-chip" style={{ background: bg, color: fg, marginLeft: 0 }}>{label}</span></td>
                        <td className="r hm-amt">{r.amount}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export default Home