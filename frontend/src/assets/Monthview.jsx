import React, { useEffect, useState, useRef, useMemo, memo } from 'react'

// ─────────────────────────────────────────────────────────────
//  SHARED EXPENSE HELPERS
//  Used here and by EmployeeTable (it imports them from this file).
//  Pure functions and constants only.
// ─────────────────────────────────────────────────────────────

export const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
// Indian financial year: April → March. Drives column display order.
export const FY_MONTHS = ['Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec','Jan','Feb','Mar']
// For a given FY-start year and month name, return the real CALENDAR year.
// Apr–Dec belong to the FY start year; Jan–Mar roll into the next year.
export function calYearForFYMonth(fyStartYear, monthName) {
  const idx = MONTHS.indexOf(monthName) // 0=Jan … 11=Dec
  return idx >= 3 ? fyStartYear : fyStartYear + 1 // Jan,Feb,Mar (idx 0-2) → +1
}
// Label like "FY 2025-26"
export function fyLabel(fyStartYear) {
  const next = String((fyStartYear + 1) % 100).padStart(2, '0')
  return `FY ${fyStartYear}-${next}`
}
// Convert a date to the FY-start year it belongs to (Jan-Mar → previous year).
export function toFYStartYear(d) {
  return d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1
}
export const fmt = (n) => '₹' + Number(n).toLocaleString('en-IN')

// ─── Period filter config (financial-year aligned) ───────────────────────────
export const PERIOD_OPTIONS = [
  { label: 'Full Year', value: 'full', months: FY_MONTHS },
  { label: 'H1',        value: 'h1',   months: ['Apr','May','Jun','Jul','Aug','Sep'] },
  { label: 'H2',        value: 'h2',   months: ['Oct','Nov','Dec','Jan','Feb','Mar'] },
  { label: 'Q1',        value: 'q1',   months: ['Apr','May','Jun'] },
  { label: 'Q2',        value: 'q2',   months: ['Jul','Aug','Sep'] },
  { label: 'Q3',        value: 'q3',   months: ['Oct','Nov','Dec'] },
  { label: 'Q4',        value: 'q4',   months: ['Jan','Feb','Mar'] },
]

export function getMonthsForPeriod(periodValue) {
  return PERIOD_OPTIONS.find(p => p.value === periodValue)?.months || FY_MONTHS
}

// ─── Amount override helpers ─────────────────────────────────────────────────
export function getEffectiveAmount(baseAmount, overrides = [], monthIndex, year) {
  if (!overrides || overrides.length === 0) return baseAmount
  const applicable = overrides.filter(ov => {
    const ovIdx = MONTHS.indexOf(ov.month)
    return (ov.year < year) || (ov.year === year && ovIdx <= monthIndex)
  })
  if (applicable.length === 0) return baseAmount
  applicable.sort((a, b) => {
    if (a.year !== b.year) return a.year - b.year
    return MONTHS.indexOf(a.month) - MONTHS.indexOf(b.month)
  })
  return applicable[applicable.length - 1].amount
}

// Normalise a payment doc into a splits array (lifts legacy single-source).
export function readPaymentSplits(payment) {
  if (!payment) return []
  if (Array.isArray(payment.splits) && payment.splits.length > 0) {
    return payment.splits.map(s => ({ paid: Number(s.paid) || 0, source: s.source || 'Office' }))
  }
  if (Number(payment.paid) > 0) return [{ paid: Number(payment.paid), source: payment.source || 'Office' }]
  return []
}

// ─── Core helpers ─────────────────────────────────────────────────────────────
export function parseUTCDate(dateStr) {
  const d = new Date(dateStr)
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
}

// ─── Core Helpers ─────────────────────────────────────────────────────────────
export function isMonthActive(emp, monthIndex, year) {
  const monthStart = new Date(year, monthIndex, 1)
  const monthEnd   = new Date(year, monthIndex + 1, 0)
  const start = parseUTCDate(emp.startDate)
  const end   = emp.endDate ? parseUTCDate(emp.endDate) : null
  if (monthEnd < start) return false
  if (end && monthStart > end) return false
  return true
}

// ─── Merge helpers ────────────────────────────────────────────────────────────
export function mergeRecurringByName(recurringRecords) {
  const byName = new Map()
  recurringRecords.forEach(rec => {
    const name = (rec.expenseName || rec.name || '?').trim()
    if (!byName.has(name)) byName.set(name, [])
    byName.get(name).push(rec)
  })

  const merged = []
  byName.forEach((records, name) => {
    const sorted = [...records].sort(
      (a, b) => parseUTCDate(a.startDate) - parseUTCDate(b.startDate)
    )
    const earliest = sorted[0]
    const anyOngoing = sorted.some(r => !r.endDate)
    let latestEnd = null
    if (!anyOngoing) {
      latestEnd = sorted.reduce((acc, r) => {
        const e = parseUTCDate(r.endDate)
        return !acc || e > acc ? e : acc
      }, null)
    }

    const allOverrides = sorted.flatMap(r =>
      (r.amountOverrides || []).map(ov => ({ ...ov, _srcId: r._id }))
    )

    // carryForward is stored per date-range record (so it can change when an
    // expense's rate/record changes over time). For the checkbox shown on the
    // merged row, reflect whichever record is active *today*, falling back to
    // the most recent record if nothing is active right now.
    const today = new Date()
    const todaysRecord = sorted.find(r => isMonthActive(r, today.getMonth(), today.getFullYear()))
    const cfSourceRecord = todaysRecord || sorted[sorted.length - 1]

    merged.push({
      _id: `merged::${name}`,
      _merged: true,
      _records: sorted,
      type: 'recurring',
      expenseName: name,
      expenseType: earliest.expenseType,
      category: earliest.category || 'Office',
      amount: earliest.amount,
      startDate: earliest.startDate,
      endDate: latestEnd ? latestEnd.toISOString() : null,
      amountOverrides: allOverrides,
      carryForward: cfSourceRecord.carryForward !== false,
    })
  })

  return merged
}

export function resolveRecordForMonth(mergedEmp, monthIndex, year) {
  if (!mergedEmp?._records) return mergedEmp
  return mergedEmp._records.find(r => isMonthActive(r, monthIndex, year)) || null
}

export function buildMonthData(emp, year, paidMap = {}, openingCarry = 0) {
  let carry = openingCarry
  const result = {}
  FY_MONTHS.forEach((m) => {
    const i     = MONTHS.indexOf(m)
    const calYr = calYearForFYMonth(year, m)

    const activeRec = emp._merged ? resolveRecordForMonth(emp, i, calYr) : emp
    const active = emp._merged
      ? !!activeRec
      : isMonthActive(emp, i, calYr)

    if (!active) {
      result[m] = { amt: 0, paid: 0, carry: 0, active: false }
      return
    }
    // carryForward defaults to true unless explicitly disabled on the record
    // that is active for this specific month (a merged expense can switch
    // between records with different settings over its lifetime).
    const carryForwardEnabled = activeRec.carryForward !== false

    const baseAmount    = activeRec.amount
    const overrides     = activeRec.amountOverrides
    const baseAmt       = getEffectiveAmount(baseAmount, overrides, i, calYr)
    const paid          = paidMap[m] !== undefined ? paidMap[m] : 0
    // Only pull in the incoming balance from the previous month if THIS
    // record has carry-forward enabled; otherwise this month starts fresh.
    const incomingCarry = carryForwardEnabled ? carry : 0
    const totalDue       = baseAmt + incomingCarry
    const monthEndCarry  = totalDue - paid
    result[m]        = {
      amt: baseAmt,
      paid,
      carry: monthEndCarry,
      active: true,
      _srcId: activeRec._id,
      carryForward: carryForwardEnabled,
    }
    // Propagate the balance to next month only when carry-forward is on for
    // this record — this is what stops the amount from compounding.
    carry = carryForwardEnabled ? monthEndCarry : 0
  })
  return result
}

export function buildPaidMapForYear(emp, year) {
  const paidMap = {}
  FY_MONTHS.forEach((m) => {
    const i     = MONTHS.indexOf(m)
    const calYr = calYearForFYMonth(year, m)
    const rec = emp._merged ? resolveRecordForMonth(emp, i, calYr) : emp
    if (!rec) return
    const pay = (rec.payments || []).find(p => p.year === calYr && p.month === m)
    if (pay) paidMap[m] = pay.paid
  })
  return paidMap
}

export function recalcEmployee(emp, year, oldData, changedMonth, newPaidValue) {
  const paidMap = {}
  FY_MONTHS.forEach((m) => { paidMap[m] = oldData[m]?.paid })
  paidMap[changedMonth] = newPaidValue
  return buildMonthData(emp, year, paidMap)
}

// Build all years for one emp, chaining closing carry → next year's opening.
export function buildChainedYears(emp) {
  const result = {}
  let openingCarry = 0
  getEmployeeYears(emp).forEach(year => {
    const data = buildMonthData(emp, year, buildPaidMapForYear(emp, year), openingCarry)
    result[`${emp._id}_${year}`] = data
    const lastActive = [...FY_MONTHS].reverse().find(m => data[m]?.active)
    openingCarry = lastActive ? (data[lastActive].carry || 0) : openingCarry
  })
  return result
}

export function rebuildAllYearsForEmp(emp) {
  return buildChainedYears(emp)
}

export function getEmployeeYears(emp) {
  const records = emp._merged ? emp._records : [emp]
  const set = new Set()
  records.forEach(rec => {
    const start = toFYStartYear(parseUTCDate(rec.startDate))
    const end   = rec.endDate ? toFYStartYear(parseUTCDate(rec.endDate)) : toFYStartYear(new Date())
    for (let y = start; y <= Math.max(start, end); y++) set.add(y)
  })
  return Array.from(set).sort((a, b) => a - b)
}

export function getAllYears(employees) {
  const set = new Set()
  employees.forEach(emp => getEmployeeYears(emp).forEach(y => set.add(y)))
  return Array.from(set).sort()
}

export function groupByExpenseType(expenses) {
  return expenses.reduce((acc, exp) => {
    const key = (exp.expenseType || 'Uncategorised').trim()
    if (!acc[key]) acc[key] = []
    acc[key].push(exp)
    return acc
  }, {})
}

export const MONTH_FULL = ['January','February','March','April','May','June','July','August','September','October','November','December']


// ─────────────────────────────────────────────────────────────
//  MONTH VIEW — the full-screen month popup opened from the Expense page.
//  Rendered by EmployeeTable; all data and save actions come in as props.
// ─────────────────────────────────────────────────────────────

const MV_KEYFRAMES = `
  @keyframes spin { to { transform: rotate(360deg); } }
  @keyframes mvFade { from { opacity: 0 } to { opacity: 1 } }
  @keyframes mvPop { from { opacity: 0; transform: translateY(8px) scale(0.98) } to { opacity: 1; transform: none } }
`

// ─── Transfer Form (used inside MonthViewModal's transfer dialog) ─────────────
const TransferForm = memo(function TransferForm({ monthFull, calYr, available = {}, onSubmit, onCancel }) {
  const [from, setFrom]     = useState('Office')
  const [amount, setAmount] = useState('')
  const to = from === 'Office' ? 'Home' : 'Office'
  const amt = parseInt(amount)
  const valid = !isNaN(amt) && amt > 0
  const fromAvail = available[from] || 0
  const toAvail   = available[to] || 0
  const exceeds   = valid && amt > fromAvail

  const directions = [
    { from: 'Office', to: 'Home',   accent: '#3b2fc9', bg: '#eef2ff', border: '#c7d2fe' },
    { from: 'Home',   to: 'Office', accent: '#059669', bg: '#ecfdf5', border: '#a7f3d0' },
  ]
  const icon = (p) => (p === 'Home' ? '🏠' : '🏢')

  return (
    <MvPopup
      eyebrow="Transfer funds"
      title="Move money between pools"
      subtitle={`${monthFull} ${calYr}`}
      icon="⇄"
      onClose={onCancel}
      maxWidth={560}
      footer={
        <>
          <button onClick={onCancel} style={mvGhostBtn}>Cancel</button>
          <button onClick={() => valid && onSubmit(from, to, amt)} disabled={!valid} style={mvPrimaryBtn(valid)}>
            {valid ? `Transfer ${fmt(amt)}` : 'Transfer'}
          </button>
        </>
      }
    >
      <label style={mvLabel}>Direction</label>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12, marginBottom: 22 }}>
        {directions.map(d => {
          const active = from === d.from
          return (
            <button
              key={d.from}
              onClick={() => setFrom(d.from)}
              style={{
                textAlign: 'left', padding: '14px 16px', borderRadius: 14, cursor: 'pointer', fontFamily: MV_FONT,
                border: `1.5px solid ${active ? d.border : '#ececf3'}`,
                background: active ? d.bg : '#ffffff',
                boxShadow: active ? `0 4px 14px ${d.accent}1f` : 'none', transition: 'all 0.15s',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15, fontWeight: 700, color: active ? d.accent : '#374151' }}>
                {icon(d.from)} {d.from} <span style={{ color: '#9ca3af', fontWeight: 500 }}>→</span> {icon(d.to)} {d.to}
              </div>
              <div style={{ fontSize: 12.5, color: '#6b7280', marginTop: 6 }}>
                {d.from} available: <span style={{ fontWeight: 600, color: '#111827', fontVariantNumeric: 'tabular-nums' }}>{fmt(available[d.from] || 0)}</span>
              </div>
            </button>
          )
        })}
      </div>

      <label style={mvLabel}>Amount</label>
      <div style={{ position: 'relative', marginBottom: 14 }}>
        <span style={{ position: 'absolute', left: 16, top: '50%', transform: 'translateY(-50%)', color: '#9ca3af', fontSize: 18, fontWeight: 600 }}>₹</span>
        <input
          type="number" value={amount} onChange={e => setAmount(e.target.value)} placeholder="0" autoFocus
          onKeyDown={e => { if (e.key === 'Enter' && valid) onSubmit(from, to, amt) }}
          style={{ ...mvInput(true), height: 54, paddingLeft: 36, fontSize: 22, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}
        />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        {[[from, fromAvail - (valid ? amt : 0)], [to, toAvail + (valid ? amt : 0)]].map(([p, v]) => (
          <div key={p} style={{ padding: '10px 14px', borderRadius: 12, background: '#fafaff', border: '1px solid #f0eff7' }}>
            <div style={{ fontSize: 11.5, fontWeight: 600, letterSpacing: 1, textTransform: 'uppercase', color: '#9ca3af' }}>{icon(p)} {p} after</div>
            <div style={{ fontSize: 16, fontWeight: 700, marginTop: 4, fontVariantNumeric: 'tabular-nums', color: v < 0 ? '#dc2626' : '#111827' }}>
              {v < 0 ? '−' : ''}{fmt(Math.abs(v))}
            </div>
          </div>
        ))}
      </div>
      {exceeds && (
        <div style={{ marginTop: 12, fontSize: 12.5, color: '#b45309', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 10, padding: '8px 12px' }}>
          This is more than the {from} pool has available this month. It will go into deficit.
        </div>
      )}
    </MvPopup>
  )
})

// ─── Month View style helpers ────────────────────────────────────────────────
const MV_FONT = "'Inter', -apple-system, BlinkMacSystemFont, sans-serif"
const mvHeaderBtn = (active) => ({
  display: 'inline-flex', alignItems: 'center', gap: 8,
  padding: '9px 16px', borderRadius: 10, cursor: 'pointer', whiteSpace: 'nowrap',
  border: `1px solid ${active ? '#c7d2fe' : '#e8e6f5'}`,
  background: active ? '#eef2ff' : '#ffffff',
  color: active ? '#3730a3' : '#1f2937',
  fontSize: 14, fontWeight: active ? 600 : 500, fontFamily: MV_FONT,
  boxShadow: '0 1px 2px rgba(16,24,40,0.04)', transition: 'all 0.15s',
})
const mvHeroPill = {
  display: 'inline-flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap',
  padding: '6px 14px', borderRadius: 999,
  border: '1px solid rgba(255,255,255,0.28)', background: 'rgba(255,255,255,0.1)',
  color: 'rgba(255,255,255,0.92)', fontSize: 12, fontWeight: 600,
  letterSpacing: 1, textTransform: 'uppercase',
}
const mvCard = (extra = {}) => ({
  background: '#ffffff', border: '1px solid #ecebf5', borderRadius: 18,
  boxShadow: '0 1px 2px rgba(16,24,40,0.04), 0 8px 24px rgba(67,56,202,0.05)',
  ...extra,
})
const mvTd = {
  padding: '18px clamp(14px, 1.8vw, 28px)', borderBottom: '1px solid #f3f3f8', fontSize: 14,
  fontFamily: MV_FONT, verticalAlign: 'middle',
}
const mvFootTd = {
  padding: '18px clamp(14px, 1.8vw, 28px)', background: '#fafaff', borderTop: '1px solid #f0eff7',
  fontVariantNumeric: 'tabular-nums', fontWeight: 600, fontSize: 14, fontFamily: MV_FONT,
}
const mvKindPill = {
  display: 'inline-flex', alignItems: 'center', gap: 5,
  padding: '4px 10px', borderRadius: 7, fontSize: 13, fontWeight: 500,
}
const mvCellInput = (color) => ({
  width: 100, textAlign: 'right', border: '1px solid #18181b', borderRadius: 8,
  padding: '4px 8px', fontVariantNumeric: 'tabular-nums', fontSize: 14, fontWeight: 600,
  color, outline: 'none', boxShadow: '0 0 0 3px rgba(24,24,27,0.06)', fontFamily: MV_FONT,
})


// ─── Month View popup shell + form helpers ───────────────────────────────────
const mvLabel = {
  display: 'block', fontSize: 12, fontWeight: 600, letterSpacing: 1, textTransform: 'uppercase',
  color: '#9ca3af', marginBottom: 8,
}
const mvInput = (strong = false) => ({
  width: '100%', height: 44, padding: '0 14px', borderRadius: 12,
  border: `1px solid ${strong ? '#c7d2fe' : '#e5e7eb'}`, background: strong ? '#ffffff' : '#f9fafb',
  fontSize: 15, color: '#111827', outline: 'none', fontFamily: MV_FONT,
  boxShadow: strong ? '0 0 0 4px rgba(79,70,229,0.08)' : 'none',
})
const mvPrimaryBtn = (enabled = true, color = '#3b2fc9') => ({
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
  minWidth: 130, height: 42, padding: '0 20px', borderRadius: 11, border: 'none',
  background: enabled ? color : '#e5e7eb', color: enabled ? '#ffffff' : '#9ca3af',
  fontSize: 14.5, fontWeight: 600, fontFamily: MV_FONT,
  cursor: enabled ? 'pointer' : 'not-allowed',
  boxShadow: enabled ? `0 4px 14px ${color}40` : 'none', transition: 'all 0.15s',
})
const mvGhostBtn = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
  height: 42, padding: '0 18px', borderRadius: 11, border: '1px solid #e5e7eb',
  background: '#ffffff', color: '#374151', fontSize: 14.5, fontWeight: 500,
  fontFamily: MV_FONT, cursor: 'pointer',
}
const mvSpinner = (color = '#ffffff') => (
  <span style={{ width: 14, height: 14, border: `2px solid ${color}55`, borderTopColor: color, borderRadius: '50%', display: 'inline-block', animation: 'spin 0.7s linear infinite' }} />
)

const MvPopup = memo(function MvPopup({
  eyebrow, title, subtitle, icon, iconBg = '#eef2ff', iconBorder = '#e0e7ff',
  headerRight, footer, children, onClose, closeDisabled = false,
  maxWidth = 520, zIndex = 1300, bodyPadding = '22px 26px',
}) {
  const close = () => { if (!closeDisabled) onClose() }
  return (
    <div
      onClick={close}
      style={{
        position: 'fixed', inset: 0, zIndex,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 'clamp(10px, 3vw, 32px)',
        background: 'rgba(20,14,60,0.42)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)',
        animation: 'mvFade 0.15s ease-out',
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{
          width: '100%', maxWidth, maxHeight: 'min(90vh, 900px)',
          display: 'flex', flexDirection: 'column', overflow: 'hidden',
          background: '#ffffff', border: '1px solid #ecebf5', borderRadius: 22,
          boxShadow: '0 30px 80px rgba(30,20,110,0.28)', fontFamily: MV_FONT,
          animation: 'mvPop 0.18s ease-out',
        }}
      >
        <div style={{
          flexShrink: 0, display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 14,
          padding: '22px 26px 18px', borderBottom: '1px solid #ecebf5',
          background: 'linear-gradient(135deg, #f8f8fc 0%, #f1efff 100%)',
        }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14, minWidth: 0 }}>
            {icon && (
              <div style={{ width: 46, height: 46, borderRadius: 13, flexShrink: 0, background: iconBg, border: `1px solid ${iconBorder}`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20 }}>
                {icon}
              </div>
            )}
            <div style={{ minWidth: 0 }}>
              {eyebrow && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 11.5, fontWeight: 700, letterSpacing: 1.3, textTransform: 'uppercase', color: '#4338ca', marginBottom: 5 }}>
                  <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#4f46e5', display: 'inline-block' }} />
                  {eyebrow}
                </div>
              )}
              <div style={{ fontSize: 20, fontWeight: 700, color: '#0f0f1a', letterSpacing: '-0.4px', lineHeight: 1.2 }}>{title}</div>
              {subtitle && <div style={{ fontSize: 13.5, color: '#6b7280', marginTop: 4 }}>{subtitle}</div>}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            {headerRight}
            <button
              onClick={close}
              disabled={closeDisabled}
              title="Close"
              style={{ width: 36, height: 36, borderRadius: 10, border: '1px solid #e5e7eb', background: '#ffffff', color: '#6b7280', cursor: closeDisabled ? 'wait' : 'pointer', fontSize: 15, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            >
              ✕
            </button>
          </div>
        </div>

        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: bodyPadding }}>{children}</div>

        {footer && (
          <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap', padding: '16px 26px', borderTop: '1px solid #f0eff7', background: '#fafaff' }}>
            {footer}
          </div>
        )}
      </div>
    </div>
  )
})

// ─── Month View Modal ─────────────────────────────────────────────────────────
const MonthViewModal = memo(function MonthViewModal({
  monthIndex,
  mergedRecurring,
  allExpenses,
  monthData,
  onClose,
  onMarkPaid,
  savingPaidId,
  onPaidEdit,
  onAmountEdit,
  budgets,
  transfers,
  ledger,
  onSetBudget,
  onAdjustBudget,
  borrows,
  lendings,
  onTransfer,
  onDeleteTransfer, 
  onAddExpense,
  onAddAmount,
  onCategory,

}) {
  const [editMode, setEditMode] = useState(false)
  const [showTransfer, setShowTransfer] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [deletingTransferId, setDeletingTransferId] = useState(null)
  const [showAddAmount, setShowAddAmount] = useState(false)
  const [analyticsPool, setAnalyticsPool] = useState(null)  // 'Home' | 'Office' | null
  const [expenseFilter, setExpenseFilter] = useState('all')  // 'all' | 'Home' | 'Office'
  const [addForm, setAddForm] = useState({ name: '', amount: '', expenseType: '', category: 'Office' })
  const [savingAdd, setSavingAdd] = useState(false)
  const [downloadFor, setDownloadFor] = useState(null)

  const [editCell, setEditCell] = useState(null)  // { rowId, field } field: 'paid'|'amt'
  const [editVal, setEditVal]   = useState('')
  const editInputRef = useRef(null)
  const allYears = useMemo(() => getAllYears(allExpenses), [allExpenses])

  const [selectedYear, setSelectedYear] = useState(() => {
    if (allYears.length > 0) {
      const todayFY = toFYStartYear(new Date())
      return allYears.includes(todayFY) ? todayFY : allYears[allYears.length - 1]
    }
    return toFYStartYear(new Date())
  })

  const monthName = MONTHS[monthIndex]
  const monthFull = MONTH_FULL[monthIndex]
  const calYr = calYearForFYMonth(selectedYear, monthName)

  const recurringRows = useMemo(() => {
    return mergedRecurring
      .map(emp => {
        const key = `${emp._id}_${selectedYear}`
        const yearData = monthData[key] || {}
        const cell = yearData[monthName]
        return { ...emp, cell }
      })
      .filter(emp => emp.cell && emp.cell.active)
  }, [mergedRecurring, monthData, selectedYear, monthName])

  const oneTimeRows = useMemo(() => {
    return allExpenses
      .filter(e => {
        if (e.type !== 'one-time') return false
        const d = parseUTCDate(e.date)
        return d.getMonth() === monthIndex && d.getFullYear() === calYr
      })
      .map(e => ({ ...e, _sortDate: parseUTCDate(e.date) }))
      .sort((a, b) => a._sortDate - b._sortDate)
  }, [allExpenses, monthIndex, calYr])

    

  const combinedRows = useMemo(() => {
    const recurring = recurringRows.map(emp => {
      const amt  = emp.cell.amt  || 0
      const paid = emp.cell.paid || 0
      // Due includes any balance carried in from prior months. cell.carry is the
      // month-end balance; when positive it's what's still owed this month.
      const due = Math.max(0, amt - paid)
      // Resolve the underlying record that owns this month (merged emps span
      // several date-range records), so mark-as-paid writes to the right _id.
      const ownerRec = emp._merged
        ? resolveRecordForMonth(emp, monthIndex, calYr)
        : emp
      // Existing payment for this month (if any) — used to restore the pool
      // source when unticking Paid.
      const existingPay = (ownerRec?.payments || []).find(
  p => p.year === calYr && p.month === monthName
)
const paySplits = readPaymentSplits(existingPay)
const paidHome   = paySplits.filter(s => s.source === 'Home').reduce((a, s) => a + s.paid, 0)
const paidOffice = paySplits.filter(s => s.source === 'Office').reduce((a, s) => a + s.paid, 0)
return {
  _id: emp._id,
  name: emp.expenseName || emp.name,
  expenseType: emp.expenseType,
  category: emp.category || 'Office',
  kind: 'recurring',
  amt, paid, due,
  overridden: !!(emp.cell._srcId) && emp.amountOverrides?.some(ov => ov.year === calYr && ov.month === monthName && ov._srcId === emp.cell._srcId),
  sub: 'since ' + parseUTCDate(emp.startDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
  _emp: emp,
  _cell: emp.cell,
  _realId: ownerRec?._id || null,
  _calYr: calYr,
  _monthName: monthName,
  _isPaid: due <= 0,
  _paidHome: paidHome,
  _paidOffice: paidOffice,
}
    })
const oneTime = oneTimeRows.map(exp => {
      const isPaid = !!exp.otPaid
      return {
        _id: exp._id,
        name: exp.expenseName,
        expenseType: exp.expenseType,
        category: exp.category || 'Office',
        kind: 'one-time',
        amt: exp.amount,
        paid: isPaid ? exp.amount : 0,
        due: isPaid ? 0 : exp.amount,
        overridden: false,
        sub: parseUTCDate(exp.date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
        _realId: exp._id,
        _calYr: calYr,
        _monthName: monthName,
        _isPaid: isPaid,
        _paidHome:   (isPaid && (exp.otSource || 'Office') === 'Home') ? exp.amount : 0,
        _paidOffice: (isPaid && (exp.otSource || 'Office') !== 'Home') ? exp.amount : 0,
        _paySource: exp.otSource || (exp.category === 'Home' ? 'Home' : 'Office'),
      }
    })
    const all = [...recurring, ...oneTime]
    // Two-level sort:
    //   1) group by expense type, alphabetical (A before B)
    //   2) within each type, unpaid first (due > 0), paid last
    return all.sort((a, b) => {
      const typeA = (a.expenseType || '').toLowerCase()
      const typeB = (b.expenseType || '').toLowerCase()
      if (typeA !== typeB) return typeA.localeCompare(typeB)
      const aPaid = (a.due || 0) <= 0
      const bPaid = (b.due || 0) <= 0
      if (aPaid === bPaid) return 0
      return aPaid ? 1 : -1
    })
  }, [recurringRows, oneTimeRows, calYr, monthName, monthIndex])

    const visibleRows = useMemo(() => (
    expenseFilter === 'all'
      ? combinedRows
      : combinedRows.filter(r => (r.category || 'Office') === expenseFilter)
  ), [combinedRows, expenseFilter])

    const filteredTotals = useMemo(() => {
    const due  = visibleRows.reduce((s, r) => s + (r.due || 0), 0)
    const paid = visibleRows.reduce((s, r) => s + (r.paid || 0), 0)
    const bal  = visibleRows.reduce((s, r) => s + ((r.amt || 0) - (r.paid || 0)), 0)
    return { due, paid, bal }
  }, [visibleRows])

   const getExportData = (what) => {
    if (what === 'expenses') {
      const headers = ['#', 'Expense Name', 'Type', 'Kind', 'Amount', 'Paid', 'Balance']
      const rows = visibleRows.map((r, i) => [
        i + 1, r.name, r.expenseType || '', r.kind,
        r.amt || 0, r.paid || 0, (r.amt || 0) - (r.paid || 0),
      ])
      const title = `Expenses — ${monthFull} ${calYr}`
      return { headers, rows, title, numericCols: [4, 5, 6] }
    }
    const bd = poolBreakdown[what]
    const headers = ['Date', 'Description', 'Amount', 'Balance']
    const rows = bd.rows.map(r => [
      r.date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
      r.label, r.amount, r.balance,
    ])
    const title = `${what} Pool Statement — ${monthFull} ${calYr}`
    return { headers, rows, title, numericCols: [2, 3] }
  }

  const downloadCSV = (what) => {
    const { headers, rows, title } = getExportData(what)
    const esc = (v) => {
      const s = String(v)
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
    }
    const csv = [headers.map(esc).join(','), ...rows.map(r => r.map(esc).join(','))].join('\n')
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = title.replace(/[^a-z0-9]+/gi, '_') + '.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

  const downloadPDF = (what) => {
    const { headers, rows, title, numericCols } = getExportData(what)
    const th = headers.map((h, i) => `<th style="text-align:${numericCols.includes(i) ? 'right' : 'left'};padding:8px;border-bottom:2px solid #333;font-size:11px;text-transform:uppercase">${h}</th>`).join('')
    const trs = rows.map(r => '<tr>' + r.map((cell, i) => {
      const isNum = numericCols.includes(i)
      const val = isNum ? fmt(Number(cell)) : cell
      return `<td style="padding:8px;border-bottom:1px solid #eee;text-align:${isNum ? 'right' : 'left'}">${val}</td>`
    }).join('') + '</tr>').join('')
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
      <style>body{font-family:Arial,sans-serif;padding:32px;color:#18181b}h1{font-size:18px}
      table{width:100%;border-collapse:collapse;font-size:13px;margin-top:16px}</style></head><body>
      <h1>${title}</h1>
      <table><thead><tr>${th}</tr></thead><tbody>${trs || '<tr><td colspan="' + headers.length + '" style="padding:16px;text-align:center;color:#999">No records</td></tr>'}</tbody></table>
      </body></html>`
    const w = window.open('', '_blank')
    if (!w) { alert('Please allow popups to download.'); return }
    w.document.write(html); w.document.close(); w.focus()
    setTimeout(() => w.print(), 300)
  }

  const recurringTotal = recurringRows.reduce((s, r) => s + (r.cell.amt  || 0), 0)
  const recurringPaid  = recurringRows.reduce((s, r) => s + (r.cell.paid || 0), 0)
  const oneTimeTotal   = oneTimeRows.reduce((s, r) => s + r.amount, 0)
  const oneTimePaid    = oneTimeRows.reduce((s, r) => s + (r.otPaid ? r.amount : 0), 0)
  const totalDue     = recurringTotal + oneTimeTotal
  const totalPaid    = recurringPaid + oneTimePaid
  const totalBalance = Math.max(0, totalDue - totalPaid)

  // ─── Budget chain: Home & Office pools, chained across the FY ──────────────
  const budgetChain = useMemo(() => {
    const depFor = (mName, pool) => {
      const b = budgets?.find(x => x.fyStartYear === selectedYear && x.month === mName)
      if (!b) return 0
      return pool === 'Home' ? (b.homeDeposit || 0) : (b.officeDeposit || 0)
    }
    const xferFor = (mName, pool) => {
      return (transfers || [])
        .filter(t => t.fyStartYear === selectedYear && t.month === mName)
        .reduce((s, t) => s + (t.to === pool ? t.amount : 0) - (t.from === pool ? t.amount : 0), 0)
    }
    const spendFor = (mName, pool) => {
      const cy = calYearForFYMonth(selectedYear, mName)
      let spent = 0
            allExpenses.forEach(e => {
        ;(e.payments || []).forEach(p => {
    if (p.year !== cy || p.month !== mName) return
    readPaymentSplits(p).forEach(s => {
      if ((s.source || 'Office') === pool) spent += (s.paid || 0)
    })
  })
})
      // One-time expenses paid from this pool in this month
      allExpenses.forEach(e => {
        if (e.type !== 'one-time' || !e.otPaid) return
        const src = e.otSource || 'Office'
        if (src !== pool) return
        const d = parseUTCDate(e.date)
        if (d.getMonth() === MONTHS.indexOf(mName) && d.getFullYear() === cy) {
          spent += (e.amount || 0)
        }
      })
      return spent
    }

      const build = (pool) => {
      const deposit = depFor(monthName, pool)
      const xfer    = xferFor(monthName, pool)
      const spent   = spendFor(monthName, pool)
      const available = deposit + xfer
      const surplus   = available - spent
      return { opening: 0, deposit, xfer, spent, loanFlow: 0, available, surplus }
    }
    return { Home: build('Home'), Office: build('Office') }
  },  [budgets, transfers, selectedYear, monthName, allExpenses])

    // For the per-pool analytics popup: every expense paid from a given pool
  // in the viewed month, plus the transfers that touched that pool.
  const poolBreakdown = useMemo(() => {
    const build = (pool) => {
      const events = []

      // 1) Direct deposits / withdrawals from the ledger
      ;(ledger || []).forEach(l => {
        if (l.fyStartYear !== selectedYear || l.month !== monthName || l.pool !== pool) return
        events.push({
          date: l.date ? new Date(l.date) : new Date(),
          label: (l.amount >= 0 ? 'Added to pool' : 'Withdrawn from pool'),
          amount: l.amount,
          type: 'deposit',
        })
      })

      // 2) Expenses paid from this pool (split-aware)
      allExpenses.forEach(e => {
        ;(e.payments || []).forEach(p => {
          if (p.year !== calYr || p.month !== monthName) return
          const splits = (Array.isArray(p.splits) && p.splits.length > 0)
            ? p.splits
            : (p.paid > 0 ? [{ paid: p.paid, source: p.source || 'Office' }] : [])
          splits.forEach(s => {
            if ((s.source || 'Office') === pool && (s.paid || 0) > 0) {
              events.push({
                date: s.paidDate ? new Date(s.paidDate) : (p.updatedAt ? new Date(p.updatedAt) : new Date(calYr, monthIndex, 1)),
                label: e.expenseName,
                amount: -(s.paid || 0),
                type: 'expense',
              })
            }
          })
        })
        if (e.type === 'one-time' && e.otPaid) {
          const src = e.otSource || 'Office'
          const d = parseUTCDate(e.date)
          if (src === pool && d.getMonth() === monthIndex && d.getFullYear() === calYr) {
            events.push({ date: d, label: e.expenseName, amount: -(e.amount || 0), type: 'expense' })
          }
        }
      })

      // 3) Transfers touching this pool
      ;(transfers || []).forEach(t => {
        if (t.fyStartYear !== selectedYear || t.month !== monthName) return
        if (t.to === pool)   events.push({ date: t.createdAt ? new Date(t.createdAt) : new Date(calYr, monthIndex, 1), label: `Transfer from ${t.from}`, amount: (t.amount || 0), type: 'transfer' })
        if (t.from === pool) events.push({ date: t.createdAt ? new Date(t.createdAt) : new Date(calYr, monthIndex, 1), label: `Transfer to ${t.to}`, amount: -(t.amount || 0), type: 'transfer' })
      })

      events.sort((a, b) => a.date - b.date)
      let running = 0
      const rows = events.map(ev => {
        running += ev.amount
        return { ...ev, balance: running }
      })
      return { rows, finalBalance: running }
    }
    return { Home: build('Home'), Office: build('Office') }
  }, [ledger, allExpenses, transfers, calYr, monthName, monthIndex, selectedYear])

  useEffect(() => {
    document.body.style.overflow = 'hidden'
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = ''
      document.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  const tdBase = { padding: '11px 14px', borderBottom: '1px solid #f4f4f5', fontSize: 13, fontFamily: "'Inter', sans-serif", verticalAlign: 'middle' }

  return (
    <div
      style={{ position: 'fixed', inset: 0, zIndex: 500, background: 'linear-gradient(135deg, #f8f8fc 0%, #f3f1ff 55%, #ece9ff 100%)', overflowY: 'auto' }}
    >
      <style>{MV_KEYFRAMES}</style>
     
      {showAddAmount && (
        <MvPopup
          eyebrow="Add amount"
          title="One-time expense"
          subtitle={`${monthFull} ${calYr}`}
          icon="⚡" iconBg="#fffbeb" iconBorder="#fde68a"
          onClose={() => setShowAddAmount(false)}
          closeDisabled={savingAdd}
          zIndex={1350}
          footer={(() => {
            const ok = !savingAdd && addForm.name.trim() && parseInt(addForm.amount) > 0
            return (
              <>
                <button onClick={() => setShowAddAmount(false)} disabled={savingAdd} style={mvGhostBtn}>Cancel</button>
                <button
                  disabled={!ok}
                  style={mvPrimaryBtn(!!ok || savingAdd, '#18181b')}
                  onClick={async () => {
                    const amt = parseInt(addForm.amount)
                    if (!addForm.name.trim() || isNaN(amt) || amt <= 0) return
                    setSavingAdd(true)
                    try {
                      await onAddAmount({
                        expenseName: addForm.name.trim(),
                        amount: amt,
                        expenseType: addForm.expenseType.trim() || 'Uncategorised',
                        category: addForm.category,
                        monthName,
                        calYr,
                      })
                      setShowAddAmount(false)
                    } finally {
                      setSavingAdd(false)
                    }
                  }}
                >
                  {savingAdd ? <>{mvSpinner()}Adding…</> : 'Add Expense'}
                </button>
              </>
            )
          })()}
        >
          <div style={{ display: 'grid', gap: 16 }}>
            <div>
              <label style={mvLabel}>Expense name</label>
              <input type="text" autoFocus value={addForm.name} placeholder="e.g. Courier, Repair"
                onChange={e => setAddForm(f => ({ ...f, name: e.target.value }))} style={mvInput(true)} />
            </div>
            <div>
              <label style={mvLabel}>Expense type</label>
              <input type="text" value={addForm.expenseType} placeholder="e.g. Travel, Office Supplies"
                onChange={e => setAddForm(f => ({ ...f, expenseType: e.target.value }))} style={mvInput()} />
            </div>
            <div>
              <label style={mvLabel}>Amount</label>
              <div style={{ position: 'relative' }}>
                <span style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: '#9ca3af', fontSize: 15, fontWeight: 600 }}>₹</span>
                <input type="number" value={addForm.amount} placeholder="0"
                  onChange={e => setAddForm(f => ({ ...f, amount: e.target.value }))}
                  style={{ ...mvInput(true), paddingLeft: 32, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }} />
              </div>
            </div>
            <div>
              <label style={mvLabel}>Pool</label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                {['Home', 'Office'].map(pool => {
                  const active = addForm.category === pool
                  const isHome = pool === 'Home'
                  return (
                    <button key={pool} onClick={() => setAddForm(f => ({ ...f, category: pool }))}
                      style={{ height: 44, borderRadius: 12, cursor: 'pointer', fontFamily: MV_FONT, fontSize: 14, fontWeight: 600,
                        border: `1.5px solid ${active ? (isHome ? '#a7f3d0' : '#c7d2fe') : '#ececf3'}`,
                        background: active ? (isHome ? '#ecfdf5' : '#eef2ff') : '#ffffff',
                        color: active ? (isHome ? '#059669' : '#3b2fc9') : '#6b7280' }}>
                      {isHome ? '🏠 Home' : '🏢 Office'}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        </MvPopup>
      )}

      {showTransfer && (
        <TransferForm
          monthFull={monthFull}
          calYr={calYr}
          available={{ Home: budgetChain.Home.surplus, Office: budgetChain.Office.surplus }}
          onSubmit={(from, to, amount) => { onTransfer(selectedYear, monthName, calYr, from, to, amount); setShowTransfer(false) }}
          onCancel={() => setShowTransfer(false)}
        />
      )}

      {showHistory && (() => {
        const rows = (transfers || [])
          .filter(t => t.fyStartYear === selectedYear && t.month === monthName)
          .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
        const totalMoved = rows.reduce((s, t) => s + (t.amount || 0), 0)
        const poolChip = (p) => {
          const isHome = p === 'Home'
          return (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '4px 10px', borderRadius: 8, fontSize: 13, fontWeight: 600,
              background: isHome ? '#ecfdf5' : '#eef2ff', color: isHome ? '#059669' : '#3b2fc9' }}>
              {isHome ? '🏠' : '🏢'} {p}
            </span>
          )
        }
        return (
          <MvPopup
            eyebrow="Transfer history"
            title={`${monthFull} ${calYr}`}
            subtitle={`${rows.length} transfer${rows.length === 1 ? '' : 's'} · ${fmt(totalMoved)} moved`}
            icon="🕑"
            onClose={() => setShowHistory(false)}
            maxWidth={640}
            zIndex={1400}
          >
            {rows.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '40px 0', color: '#9ca3af' }}>
                <div style={{ width: 56, height: 56, borderRadius: 16, background: '#f3f1ff', margin: '0 auto 12px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 24, color: '#4338ca' }}>⇄</div>
                <div style={{ fontSize: 15, fontWeight: 600, color: '#374151' }}>No transfers in {monthFull}</div>
                <div style={{ fontSize: 13, marginTop: 4 }}>Funds you move between pools will show up here.</div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {rows.map(t => {
                  const when = new Date(t.createdAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
                  return (
                    <div key={t._id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14, flexWrap: 'wrap', padding: '14px 16px', border: '1px solid #ecebf5', borderRadius: 14, background: '#ffffff', boxShadow: '0 1px 2px rgba(16,24,40,0.03)' }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          {poolChip(t.from)}
                          <span style={{ color: '#9ca3af' }}>→</span>
                          {poolChip(t.to)}
                        </div>
                        <div style={{ fontSize: 12.5, color: '#9ca3af', marginTop: 6 }}>{when}</div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginLeft: 'auto' }}>
                        <span style={{ fontSize: 17, fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: '#111827' }}>{fmt(t.amount)}</span>
                        {deletingTransferId === t._id ? (
                          <span style={{ width: 34, height: 34, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{mvSpinner('#dc2626')}</span>
                        ) : (
                          <button
                            onClick={async () => {
                              setDeletingTransferId(t._id)
                              try { await onDeleteTransfer(t) } finally { setDeletingTransferId(null) }
                            }}
                            title="Undo this transfer"
                            style={{ height: 34, padding: '0 12px', borderRadius: 10, border: '1px solid #fecaca', background: '#fef2f2', color: '#dc2626', cursor: 'pointer', fontSize: 13, fontWeight: 600, fontFamily: MV_FONT, display: 'inline-flex', alignItems: 'center', gap: 6 }}
                          >
                            ↩ Undo
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </MvPopup>
        )
      })()}

      <div style={{ width: '100%', minHeight: '100%', padding: 'clamp(18px, 2.6vw, 40px) clamp(14px, 2.8vw, 48px) 56px', fontFamily: MV_FONT }}>

        {/* ── Header ─────────────────────────────────────────────────────── */}
        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', marginBottom: 30 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 700, letterSpacing: 1.4, textTransform: 'uppercase', color: '#4338ca', marginBottom: 10 }}>
              <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#4f46e5', display: 'inline-block' }} />
              Monthly View
            </div>
            <div style={{ fontSize: 'clamp(24px, 2.4vw, 36px)', fontWeight: 700, color: '#0f0f1a', letterSpacing: '-0.8px', lineHeight: 1.1 }}>{monthFull} {calYr}</div>
            <div style={{ fontSize: 14.5, color: '#6b7280', marginTop: 8 }}>
              {recurringRows.length} recurring · {oneTimeRows.length} one-time
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            {allYears.length > 0 && (
              <div style={{ display: 'inline-flex', gap: 2, padding: 4, background: '#ffffff', border: '1px solid #e8e6f5', borderRadius: 12, boxShadow: '0 1px 2px rgba(16,24,40,0.04)' }}>
                {allYears.map(y => {
                  const active = selectedYear === y
                  return (
                    <button
                      key={y}
                      onClick={() => setSelectedYear(y)}
                      style={{
                        padding: '8px 16px', borderRadius: 9, cursor: 'pointer', whiteSpace: 'nowrap',
                        border: active ? '1px solid #c7d2fe' : '1px solid transparent',
                        background: active ? '#eef2ff' : 'transparent',
                        color: active ? '#3730a3' : '#6b7280',
                        fontSize: 14, fontWeight: active ? 600 : 500, fontFamily: MV_FONT,
                        transition: 'all 0.15s',
                      }}
                    >
                      {fyLabel(y)}
                    </button>
                  )
                })}
              </div>
            )}
            <button
              onClick={() => { setEditMode(p => !p); setEditCell(null) }}
              title="Toggle inline editing of amount and paid"
              style={mvHeaderBtn(editMode)}
            >
              <span style={{ fontSize: 14 }}>✏️</span>
              {editMode ? 'Done editing' : 'Edit'}
            </button>
            <button onClick={() => onCategory()} title="Go to the category view" style={mvHeaderBtn(false)}>
              <span style={{ fontSize: 14 }}>📁</span>
              Category
            </button>
            <button onClick={() => setDownloadFor('expenses')} title="Download the expense table" style={mvHeaderBtn(false)}>
              <span style={{ fontSize: 14 }}>↓</span>
              Download
            </button>
          </div>
        </div>

        {/* ── Summary hero ───────────────────────────────────────────────── */}
        <div style={{
          position: 'relative', overflow: 'hidden', borderRadius: 20, padding: 'clamp(20px, 2.2vw, 36px) clamp(20px, 2.4vw, 40px)',
          background: 'linear-gradient(115deg, #2b1db3 0%, #4030cc 45%, #5a4ee3 100%)',
          boxShadow: '0 16px 36px rgba(67,56,202,0.28)', color: '#ffffff',
          display: 'flex', alignItems: 'center', gap: 24, flexWrap: 'wrap', marginBottom: 30,
        }}>
          {[
            { label: 'Total Due',     value: totalDue,     color: '#ffffff' },
            { label: 'Total Paid',    value: totalPaid,    color: '#ffffff' },
            { label: 'Total Balance', value: totalBalance, color: totalBalance > 0 ? '#fcd34d' : '#86efac' },
          ].map(s => (
            <div key={s.label} style={{ flex: '1 1 180px', minWidth: 150 }}>
              <div style={{ fontSize: 12.5, fontWeight: 600, letterSpacing: 1.2, textTransform: 'uppercase', color: 'rgba(255,255,255,0.8)', marginBottom: 10 }}>{s.label}</div>
              <div style={{ fontSize: 'clamp(22px, 2.3vw, 36px)', fontWeight: 700, fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.6px', color: s.color }}>{fmt(s.value)}</div>
            </div>
          ))}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 10, marginLeft: 'auto' }}>
            <span style={mvHeroPill}>
              <span style={{ width: 7, height: 7, borderRadius: '50%', background: '#4ade80', display: 'inline-block' }} />
              {recurringRows.length} Recurring Active
            </span>
            <span style={mvHeroPill}>{fyLabel(selectedYear)} · {monthFull}</span>
          </div>
        </div>

        {/* ── Pool cards ─────────────────────────────────────────────────── */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))', gap: 'clamp(14px, 1.8vw, 28px)' }}>
          {['Home', 'Office'].map(pool => {
            const c = budgetChain[pool]
            const isHome    = pool === 'Home'
            const accent    = isHome ? '#059669' : '#3b2fc9'
            const tintBg    = isHome ? '#ecfdf5' : '#eef2ff'
            const tintBd    = isHome ? '#d1fae5' : '#e0e7ff'
            const isDeficit = c.surplus < 0
            return (
              <div key={pool} style={mvCard({ padding: 'clamp(18px, 1.8vw, 28px) clamp(18px, 2vw, 30px)' })}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 22 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                    <div style={{ width: 40, height: 40, borderRadius: 10, background: tintBg, border: `1px solid ${tintBd}`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 18 }}>
                      {isHome ? '🏠' : '🏢'}
                    </div>
                    <span style={{ fontSize: 17.5, fontWeight: 700, color: '#111827', letterSpacing: '-0.2px' }}>{pool} Pool</span>
                  </div>
                  <button
                    onClick={() => setAnalyticsPool(pool)}
                    title="View detailed transactions"
                    style={{ width: 36, height: 34, borderRadius: 10, border: '1px solid #e5e7eb', background: '#ffffff', color: '#6b7280', cursor: 'pointer', fontSize: 16, letterSpacing: 1, lineHeight: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                  >
                    •••
                  </button>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10, marginBottom: 20 }}>
                  {[
                    { label: 'Available', value: c.available, color: '#111827' },
                    { label: 'Spent',     value: c.spent,     color: '#ea580c' },
                    { label: isDeficit ? 'Deficit' : 'Surplus', value: Math.abs(c.surplus), color: isDeficit ? '#dc2626' : '#059669' },
                  ].map(s => (
                    <div key={s.label}>
                      <div style={{ fontSize: 12, fontWeight: 600, letterSpacing: 1.1, textTransform: 'uppercase', color: '#9ca3af', marginBottom: 6 }}>{s.label}</div>
                      <div style={{ fontSize: 17, fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: s.color }}>{fmt(s.value)}</div>
                    </div>
                  ))}
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'minmax(90px, 160px) 1fr 1fr', gap: 10, alignItems: 'center' }}>
                  <div style={{ position: 'relative' }}>
                    <span style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: '#9ca3af', fontSize: 13 }}>₹</span>
                    <input
                      type="number"
                      id={`pool-input-${pool}`}
                      placeholder="0"
                      style={{ width: '100%', height: 38, padding: '0 10px 0 28px', border: '1px solid #e5e7eb', borderRadius: 10, background: '#f9fafb', fontVariantNumeric: 'tabular-nums', fontSize: 14, color: '#18181b', outline: 'none', fontFamily: MV_FONT }}
                    />
                  </div>
                  <button
                    onClick={() => {
                      const el = document.getElementById(`pool-input-${pool}`)
                      const v = Math.abs(parseInt(el?.value) || 0)
                      if (v <= 0) return
                      onAdjustBudget(selectedYear, monthName, calYr, pool, v)
                      if (el) el.value = ''
                    }}
                    style={{ height: 38, borderRadius: 10, border: 'none', background: accent, color: '#ffffff', fontSize: 14.5, fontWeight: 600, cursor: 'pointer', fontFamily: MV_FONT, boxShadow: `0 2px 8px ${isHome ? 'rgba(5,150,105,0.25)' : 'rgba(59,47,201,0.25)'}` }}
                  >
                    + Add
                  </button>
                  <button
                    onClick={() => {
                      const el = document.getElementById(`pool-input-${pool}`)
                      const v = Math.abs(parseInt(el?.value) || 0)
                      if (v <= 0) return
                      onAdjustBudget(selectedYear, monthName, calYr, pool, -v)
                      if (el) el.value = ''
                    }}
                    style={{ height: 38, borderRadius: 10, border: '1px solid #e5e7eb', background: '#ffffff', color: '#111827', fontSize: 14.5, fontWeight: 500, cursor: 'pointer', fontFamily: MV_FONT }}
                  >
                    − Withdraw
                  </button>
                </div>
              </div>
            )
          })}
        </div>

        {/* ── Toolbar ────────────────────────────────────────────────────── */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', margin: 'clamp(16px, 1.8vw, 26px) 0 clamp(18px, 2vw, 30px)' }}>
          <div style={{ position: 'relative', display: 'inline-block' }}>
            <select
              value={expenseFilter}
              onChange={(e) => setExpenseFilter(e.target.value)}
              style={{ ...mvHeaderBtn(false), appearance: 'none', WebkitAppearance: 'none', MozAppearance: 'none', padding: '9px 36px 9px 16px', outline: 'none' }}
            >
              <option value="all">All Expenses</option>
              <option value="Home">🏠 Home</option>
              <option value="Office">🏢 Office</option>
            </select>
            <span style={{ position: 'absolute', right: 14, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none', fontSize: 10, color: '#4b5563' }}>⌄</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button onClick={() => setShowTransfer(true)} style={mvHeaderBtn(false)}>
              <span style={{ fontSize: 12, color: '#6b7280' }}>⇄</span>
              Transfer funds
            </button>
            <button onClick={() => setShowHistory(true)} style={mvHeaderBtn(false)}>
              <span style={{ fontSize: 14 }}>🕑</span>
              History
            </button>
          </div>
        </div>
      
        {analyticsPool && (() => {
          const c  = budgetChain[analyticsPool]
          const bd = poolBreakdown[analyticsPool]
          const isHome = analyticsPool === 'Home'
          const typeChip = {
            deposit:  { icon: '💰', bg: '#ecfdf5', border: '#d1fae5' },
            transfer: { icon: '⇄',  bg: '#eef2ff', border: '#e0e7ff' },
            expense:  { icon: '🧾', bg: '#fff7ed', border: '#fed7aa' },
          }
          return (
            <MvPopup
              eyebrow={`${analyticsPool} Pool · Transactions`}
              title={`${monthFull} ${calYr}`}
              subtitle={`${bd.rows.length} transaction${bd.rows.length === 1 ? '' : 's'}`}
              icon={isHome ? '🏠' : '🏢'}
              iconBg={isHome ? '#ecfdf5' : '#eef2ff'}
              iconBorder={isHome ? '#d1fae5' : '#e0e7ff'}
              onClose={() => setAnalyticsPool(null)}
              maxWidth={860}
              zIndex={1450}
              headerRight={
                <button onClick={() => setDownloadFor(analyticsPool)} title="Download statement" style={{ ...mvGhostBtn, height: 36, padding: '0 14px', fontSize: 13.5 }}>
                  ↓ Download
                </button>
              }
            >
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, marginBottom: 20 }}>
                {[
                  { label: 'Available', value: c.available, color: '#111827', bg: '#fafaff', border: '#f0eff7' },
                  { label: 'Spent',     value: c.spent,     color: '#ea580c', bg: '#fff7ed', border: '#fed7aa' },
                  c.surplus < 0
                    ? { label: 'Deficit', value: Math.abs(c.surplus), color: '#dc2626', bg: '#fef2f2', border: '#fecaca' }
                    : { label: 'Surplus', value: c.surplus,           color: '#059669', bg: '#ecfdf5', border: '#d1fae5' },
                ].map(s => (
                  <div key={s.label} style={{ padding: '14px 16px', borderRadius: 14, background: s.bg, border: `1px solid ${s.border}` }}>
                    <div style={{ fontSize: 11.5, fontWeight: 600, letterSpacing: 1.1, textTransform: 'uppercase', color: '#9ca3af', marginBottom: 6 }}>{s.label}</div>
                    <div style={{ fontSize: 20, fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: s.color }}>{fmt(s.value)}</div>
                  </div>
                ))}
              </div>

              {bd.rows.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '36px 0', color: '#9ca3af', border: '1px dashed #e5e7eb', borderRadius: 14 }}>
                  <div style={{ fontSize: 26, marginBottom: 8 }}>🧾</div>
                  <div style={{ fontSize: 14.5, fontWeight: 600, color: '#374151' }}>No transactions for this pool this month</div>
                </div>
              ) : (
                <div style={{ border: '1px solid #ecebf5', borderRadius: 14, overflowX: 'auto' }}>
                  <table style={{ width: '100%', minWidth: 520, borderCollapse: 'collapse', fontFamily: MV_FONT }}>
                    <thead>
                      <tr>
                        {['Date', 'Description', 'Amount', 'Balance'].map((h, i) => (
                          <th key={h} style={{ padding: '13px 18px', fontSize: 11.5, fontWeight: 600, letterSpacing: 1.1, textTransform: 'uppercase', color: '#94a3b8', background: '#fafaff', borderBottom: '1px solid #f0eff7', textAlign: i >= 2 ? 'right' : 'left', whiteSpace: 'nowrap' }}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {bd.rows.map((r, i) => {
                        const isCredit = r.amount >= 0
                        const chip = typeChip[r.type] || typeChip.expense
                        return (
                          <tr key={i} onMouseEnter={e => e.currentTarget.style.background = '#fbfbfe'} onMouseLeave={e => e.currentTarget.style.background = ''}>
                            <td style={{ padding: '14px 18px', borderBottom: '1px solid #f3f3f8', fontSize: 13.5, color: '#6b7280', whiteSpace: 'nowrap' }}>
                              {r.date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}
                            </td>
                            <td style={{ padding: '14px 18px', borderBottom: '1px solid #f3f3f8', fontSize: 14, color: '#111827' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                <span style={{ width: 30, height: 30, borderRadius: '50%', flexShrink: 0, background: chip.bg, border: `1px solid ${chip.border}`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13 }}>{chip.icon}</span>
                                <span style={{ fontWeight: 500 }}>{r.label}</span>
                              </div>
                            </td>
                            <td style={{ padding: '14px 18px', borderBottom: '1px solid #f3f3f8', textAlign: 'right', fontSize: 14, fontWeight: 600, fontVariantNumeric: 'tabular-nums', color: isCredit ? '#059669' : '#dc2626', whiteSpace: 'nowrap' }}>
                              {isCredit ? '+' : '−'}{fmt(Math.abs(r.amount))}
                            </td>
                            <td style={{ padding: '14px 18px', borderBottom: '1px solid #f3f3f8', textAlign: 'right', fontSize: 14, fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: r.balance < 0 ? '#dc2626' : '#111827', whiteSpace: 'nowrap' }}>
                              {r.balance < 0 ? '−' : ''}{fmt(Math.abs(r.balance))}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </MvPopup>
          )
        })()}

        {downloadFor && (
          <MvPopup
            eyebrow="Download"
            title={downloadFor === 'expenses' ? 'Expense Table' : `${downloadFor} Pool Statement`}
            subtitle={`${monthFull} ${calYr} · choose a format`}
            icon="↓"
            onClose={() => setDownloadFor(null)}
            maxWidth={480}
            zIndex={1500}
          >
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
              {[
                { key: 'pdf', icon: '📄', title: 'PDF', desc: 'Print-ready document', color: '#dc2626', bg: '#fef2f2', border: '#fecaca', run: () => downloadPDF(downloadFor) },
                { key: 'csv', icon: '📊', title: 'Excel (CSV)', desc: 'Opens in Excel or Sheets', color: '#059669', bg: '#ecfdf5', border: '#a7f3d0', run: () => downloadCSV(downloadFor) },
              ].map(o => (
                <button
                  key={o.key}
                  onClick={() => { o.run(); setDownloadFor(null) }}
                  onMouseEnter={e => { e.currentTarget.style.borderColor = o.border; e.currentTarget.style.background = o.bg }}
                  onMouseLeave={e => { e.currentTarget.style.borderColor = '#ececf3'; e.currentTarget.style.background = '#ffffff' }}
                  style={{ textAlign: 'left', padding: '18px 18px', borderRadius: 14, border: '1.5px solid #ececf3', background: '#ffffff', cursor: 'pointer', fontFamily: MV_FONT, transition: 'all 0.15s' }}
                >
                  <div style={{ width: 42, height: 42, borderRadius: 12, background: o.bg, border: `1px solid ${o.border}`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 19, marginBottom: 12 }}>{o.icon}</div>
                  <div style={{ fontSize: 15, fontWeight: 700, color: o.color }}>{o.title}</div>
                  <div style={{ fontSize: 12.5, color: '#6b7280', marginTop: 3 }}>{o.desc}</div>
                </button>
              ))}
            </div>
          </MvPopup>
        )}


        {/* ── Expense table card ─────────────────────────────────────────── */}
        <div style={mvCard({ overflow: 'hidden' })}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '16px 26px', background: '#fafaff', borderBottom: '1px solid #f0eff7', fontSize: 14.5, fontWeight: 500, color: '#374151' }}>
            <span style={{ fontSize: 14, opacity: 0.6 }}>📄</span>
            {monthFull} {calYr} · {fyLabel(selectedYear)} · {expenseFilter === 'all' ? 'All Expenses' : `${expenseFilter} Expenses`}
          </div>

          {visibleRows.length > 0 ? (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 860, whiteSpace: 'nowrap' }}>
                <thead>
                  <tr>
                    {['#', 'Expense Name', 'Type', 'Kind', 'Amount', 'Paid', 'Balance', 'Pay'].map((h, i) => (
                      <th key={h} style={{
                        padding: '18px clamp(14px, 1.8vw, 28px)', fontSize: 12, fontWeight: 600, letterSpacing: 1.1, textTransform: 'uppercase',
                        color: '#94a3b8', background: '#ffffff', borderBottom: '1px solid #f0eff7', fontFamily: MV_FONT,
                        textAlign: (i >= 4 && i <= 6) ? 'right' : (i === 7 ? 'center' : 'left'),
                        width: i === 0 ? 40 : (i === 7 ? 140 : undefined),
                      }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((row, idx) => {
                    const editableRecurring = editMode && row.kind === 'recurring'
                    return (
                      <tr key={row._id} onMouseEnter={e => e.currentTarget.style.background = '#fbfbfe'} onMouseLeave={e => e.currentTarget.style.background = ''}>
                        <td style={{ ...mvTd, color: '#94a3b8', fontVariantNumeric: 'tabular-nums' }}>{idx + 1}</td>

                        <td style={mvTd}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                            {row.kind === 'recurring' ? (
                              <div style={{ width: 40, height: 40, borderRadius: '50%', flexShrink: 0, background: '#eef2ff', border: '1px solid #e0e7ff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 15, fontWeight: 600, color: '#3730a3' }}>
                                {(row.name || '?').trim().charAt(0).toUpperCase()}
                              </div>
                            ) : (
                              <div style={{ width: 40, height: 40, borderRadius: '50%', flexShrink: 0, background: '#fffbeb', border: '1px solid #fde68a', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 15 }}>⚡</div>
                            )}
                            <div>
                              <div style={{ fontWeight: 600, color: '#111827', fontSize: 14.5 }}>{row.name}</div>
                              <div style={{ fontSize: 12.5, color: '#9ca3af', marginTop: 3 }}>{row.sub}</div>
                            </div>
                          </div>
                        </td>

                        <td style={{ ...mvTd, color: '#374151' }}>{row.expenseType || '—'}</td>

                        <td style={mvTd}>
                          {row.kind === 'recurring'
                            ? <span style={{ ...mvKindPill, background: '#eef2ff', color: '#4338ca' }}>↻ Recurring</span>
                            : <span style={{ ...mvKindPill, background: '#fffbeb', color: '#b45309' }}>⚡ One-Time</span>}
                        </td>

                        {/* Amount */}
                        <td
                          style={{ ...mvTd, textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 600, color: '#ea580c', cursor: editableRecurring ? 'pointer' : 'default', background: editableRecurring ? '#fffaf3' : undefined }}
                          onClick={() => {
                            if (!editableRecurring) return
                            setEditCell({ rowId: row._id, field: 'amt' })
                            setEditVal(String(row.amt))
                            setTimeout(() => { editInputRef.current?.focus(); editInputRef.current?.select() }, 20)
                          }}
                          title={editableRecurring ? 'Click to change amount from this month onwards' : undefined}
                        >
                          {editCell?.rowId === row._id && editCell?.field === 'amt' ? (
                            <input
                              ref={editInputRef}
                              value={editVal}
                              onChange={e => setEditVal(e.target.value)}
                              onBlur={() => { onAmountEdit(row, editVal); setEditCell(null) }}
                              onKeyDown={e => {
                                if (e.key === 'Enter') { onAmountEdit(row, editVal); setEditCell(null) }
                                if (e.key === 'Escape') setEditCell(null)
                              }}
                              style={mvCellInput('#18181b')}
                            />
                          ) : (
                            <>
                              {editableRecurring && <span style={{ fontSize: 10, color: '#c5c5c9', marginRight: 4 }}>✏️</span>}
                              {fmt(row.amt)}
                              {row.overridden && <span title="Amount overridden" style={{ marginLeft: 5, fontSize: 9, color: '#4f46e5' }}>●</span>}
                            </>
                          )}
                        </td>

                        {/* Paid */}
                        <td
                          style={{ ...mvTd, textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 600, color: '#059669', cursor: editableRecurring ? 'pointer' : 'default', background: editableRecurring ? '#f3fcf8' : undefined }}
                          onClick={() => {
                            if (!editableRecurring) return
                            setEditCell({ rowId: row._id, field: 'paid' })
                            setEditVal(String(row.paid))
                            setTimeout(() => { editInputRef.current?.focus(); editInputRef.current?.select() }, 20)
                          }}
                          title={editableRecurring ? 'Click to edit paid amount' : undefined}
                        >
                          {editCell?.rowId === row._id && editCell?.field === 'paid' ? (
                            <input
                              ref={editInputRef}
                              value={editVal}
                              onChange={e => setEditVal(e.target.value)}
                              onBlur={() => { onPaidEdit(row, editVal); setEditCell(null) }}
                              onKeyDown={e => {
                                if (e.key === 'Enter') { onPaidEdit(row, editVal); setEditCell(null) }
                                if (e.key === 'Escape') setEditCell(null)
                              }}
                              style={mvCellInput('#059669')}
                            />
                          ) : (
                            <>
                              {editableRecurring && <span style={{ fontSize: 10, color: '#c5c5c9', marginRight: 4 }}>✏️</span>}
                              {fmt(row.paid)}
                            </>
                          )}
                        </td>

                        {/* Balance */}
                        <td style={{ ...mvTd, textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 600, color: row.due > 0 ? '#ea580c' : '#059669' }}>
                          {row.due > 0 ? fmt(row.due) : <span style={{ fontSize: 13 }}>✓ Paid</span>}
                        </td>

                        {/* Pay */}
                        <td style={{ ...mvTd, textAlign: 'center' }}>
                          {onMarkPaid ? (
                            savingPaidId === row._id ? (
                              <span style={{ display: 'inline-block', width: 16, height: 16, border: '2px solid #e0e7ff', borderTopColor: '#4f46e5', borderRadius: '50%', animation: 'spin 0.7s linear infinite' }} />
                            ) : (
                              <div style={{ display: 'flex', gap: 14, justifyContent: 'center', alignItems: 'center' }}>
                                {['Home', 'Office'].map(pool => {
                                  const poolPaid = pool === 'Home' ? (row._paidHome || 0) : (row._paidOffice || 0)
                                  const checked  = poolPaid > 0
                                  const accent   = pool === 'Home' ? '#059669' : '#4f46e5'
                                  return (
                                    <label
                                      key={pool}
                                      title={checked ? `${fmt(poolPaid)} paid from ${pool} — untick to remove` : `Pay remaining ${fmt(row.due)} from ${pool}`}
                                      style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer', fontSize: 14, opacity: checked ? 1 : 0.75 }}
                                    >
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={() => onMarkPaid(row, pool)}
                                        style={{ width: 18, height: 18, cursor: 'pointer', accentColor: accent, margin: 0 }}
                                      />
                                      {pool === 'Home' ? '🏠' : '🏢'}
                                    </label>
                                  )
                                })}
                              </div>
                            )
                          ) : (
                            <span style={{ color: '#d1d5db', fontSize: 12 }}>—</span>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={4} style={{ ...mvFootTd, color: '#111827', fontWeight: 600, fontSize: 14.5 }}>Total ({visibleRows.length})</td>
                    <td style={{ ...mvFootTd, textAlign: 'right', color: '#ea580c' }}>{fmt(filteredTotals.due)}</td>
                    <td style={{ ...mvFootTd, textAlign: 'right', color: '#059669' }}>{fmt(filteredTotals.paid)}</td>
                    <td style={{ ...mvFootTd, textAlign: 'right', color: filteredTotals.bal > 0 ? '#ea580c' : '#059669' }}>{fmt(filteredTotals.bal)}</td>
                    <td style={mvFootTd} />
                  </tr>
                </tfoot>
              </table>
            </div>
          ) : (
            <div style={{ textAlign: 'center', padding: '48px 0', color: '#9ca3af' }}>
              <div style={{ fontSize: 32, marginBottom: 10 }}>📭</div>
              <div style={{ fontSize: 14.5, fontWeight: 600, color: '#6b7280' }}>No expenses in {monthFull} {calYr}</div>
              <div style={{ fontSize: 12.5, marginTop: 4 }}>Try selecting a different year or filter above.</div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
})

export default MonthViewModal