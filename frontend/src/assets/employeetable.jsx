import React, { useEffect, useState, useRef, useMemo, useCallback, memo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '@clerk/clerk-react'
import MonthViewModal, {
  MONTHS,
  FY_MONTHS,
  calYearForFYMonth,
  fyLabel,
  toFYStartYear,
  fmt,
  PERIOD_OPTIONS,
  getMonthsForPeriod,
  parseUTCDate,
  mergeRecurringByName,
  resolveRecordForMonth,
  buildChainedYears,
  getEmployeeYears,
  getAllYears,
  groupByExpenseType,
} from './Monthview'

const CACHE_KEY = 'local_employee_data_cache'
const API_BASE = import.meta.env.VITE_API_BASE || 'http://localhost:5000/api'


// ─── Period Dropdown ─────────────────────────────────────────────────────────
const PeriodDropdown = memo(function PeriodDropdown({ value, onChange, year }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const selected = PERIOD_OPTIONS.find(p => p.value === value) || PERIOD_OPTIONS[0]

  useEffect(() => {
    const handler = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  return (
    <div ref={ref} style={{ position: 'relative', display: 'inline-block', flexShrink: 0 }}>
      <button
        onClick={(e) => { e.stopPropagation(); setOpen(p => !p) }}
        style={{
          display: 'inline-flex', alignItems: 'center', gap: 6,
          background: open ? '#f8fafc' : '#ffffff',
          border: '1px solid #e2e8f0', borderRadius: 8,
          padding: '6px 12px', cursor: 'pointer',
          fontFamily: "'Inter', sans-serif", fontSize: 13, fontWeight: 500,
          color: '#4b5563', transition: 'all 0.15s',
          boxShadow: open ? '0 2px 8px rgba(16,24,40,0.08)' : 'none',
          whiteSpace: 'nowrap',
        }}
      >
        <span style={{ fontSize: 11, color: '#9ca3af' }}>📅</span>
        <span style={{ color: '#334155', fontWeight: 500 }}>{selected.label}</span>
        <span style={{
          fontSize: 8, color: '#9ca3af',
          transform: open ? 'rotate(180deg)' : 'rotate(0deg)',
          transition: 'transform 0.15s', display: 'inline-block',
        }}>▼</span>
      </button>

      {open && (
        <div
          onClick={e => e.stopPropagation()}
          style={{
            position: 'absolute', top: 'calc(100% + 6px)', right: 0, zIndex: 100,
            background: '#ffffff', border: '1px solid #ececec', borderRadius: 12,
            boxShadow: '0 8px 28px rgba(16,24,40,0.12)', overflow: 'hidden',
            minWidth: 160, fontFamily: "'Inter', sans-serif",
          }}
        >
          <div style={{ padding: '8px 14px 6px', borderBottom: '1px solid #f1f1f1', fontSize: 10.5, color: '#9ca3af', letterSpacing: 0.3, fontWeight: 500 }}>
            Filter · {year}
          </div>
          {PERIOD_OPTIONS.map((opt) => {
            const isActive = opt.value === value
            return (
              <div
                key={opt.value}
                onClick={() => { onChange(opt.value); setOpen(false) }}
                style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  padding: '8px 14px', cursor: 'pointer',
                  background: isActive ? '#eef2ff' : 'transparent',
                  borderLeft: isActive ? '3px solid #4f46e5' : '3px solid transparent',
                  transition: 'background 0.1s',
                }}
                onMouseEnter={e => { if (!isActive) e.currentTarget.style.background = '#fafafa' }}
                onMouseLeave={e => { if (!isActive) e.currentTarget.style.background = 'transparent' }}
              >
                <span style={{ fontSize: 12.5, fontWeight: isActive ? 600 : 400, color: isActive ? '#4338ca' : '#374151' }}>
                  {opt.label}
                </span>
                <span style={{ fontSize: 10, color: '#9ca3af', marginLeft: 8 }}>
                  {opt.months[0]}–{opt.months[opt.months.length - 1]}
                </span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
})

// ─── Category Filter Dropdown (View Expenses) ────────────────────────────────
const CategoryFilterDropdown = memo(function CategoryFilterDropdown({ value, onChange }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const OPTIONS = [
    { value: 'all',   label: 'All Expenses', icon: '📑' },
    { value: 'Home',   label: 'Home',         icon: '🏠' },
    { value: 'Office', label: 'Office',       icon: '🏢' },
  ]
  const selected = OPTIONS.find(o => o.value === value) || OPTIONS[0]

  useEffect(() => {
    const handler = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  return (
    <div ref={ref} style={{ position: 'relative', display: 'inline-block', flexShrink: 0 }}>
      <button
        onClick={() => setOpen(p => !p)}
        style={{
          display: 'inline-flex', alignItems: 'center', gap: 7,
          padding: '8px 14px', borderRadius: 10, border: '1px solid #e2e8f0',
          background: open ? '#f8fafc' : '#ffffff', color: '#334155',
          fontFamily: "'Inter', sans-serif", fontSize: 13.5, fontWeight: 600,
          cursor: 'pointer', transition: 'all 0.15s', whiteSpace: 'nowrap',
          boxShadow: open ? '0 3px 12px rgba(16,24,40,0.1)' : '0 1px 2px rgba(15,23,42,0.05)',
        }}
      >
        <span style={{ fontSize: 14 }}>{selected.icon}</span>
        {value === 'all' ? 'View Expenses' : selected.label}
        <span style={{ fontSize: 9, color: '#9ca3af', display: 'inline-block', transform: open ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.15s' }}>▼</span>
      </button>

      {open && (
        <div className="emp-dropdown-menu" style={{
          position: 'absolute', top: 'calc(100% + 8px)', right: 0, zIndex: 200,
          background: '#ffffff', border: '1px solid #ececec', borderRadius: 14,
          boxShadow: '0 12px 40px rgba(16,24,40,0.16)', overflow: 'hidden',
          minWidth: 190, fontFamily: "'Inter', sans-serif",
        }}>
          <div style={{ padding: '10px 16px 8px', borderBottom: '1px solid #f1f1f1', fontSize: 10.5, color: '#9ca3af', letterSpacing: 0.3, fontWeight: 500 }}>
            Filter by Category
          </div>
          {OPTIONS.map((opt) => {
            const isActive = opt.value === value
            return (
              <div
                key={opt.value}
                onClick={() => { onChange(opt.value); setOpen(false) }}
                style={{
                  display: 'flex', alignItems: 'center', gap: 10,
                  padding: '10px 16px', cursor: 'pointer',
                  background: isActive ? '#eef2ff' : 'transparent',
                  borderLeft: isActive ? '3px solid #4f46e5' : '3px solid transparent',
                }}
                onMouseEnter={e => { if (!isActive) e.currentTarget.style.background = '#fafafa' }}
                onMouseLeave={e => { if (!isActive) e.currentTarget.style.background = 'transparent' }}
              >
                <span style={{ fontSize: 15 }}>{opt.icon}</span>
                <span style={{ fontSize: 13, fontWeight: isActive ? 600 : 400, color: isActive ? '#4338ca' : '#374151' }}>{opt.label}</span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
})

// ─── Shared sub-components ────────────────────────────────────────────────────
const Avatar = memo(function Avatar({ name = '' }) {
  const palette = ['#4f46e5','#0891b2','#7c3aed','#0d9488','#2563eb','#db2777','#ea580c','#059669']
  const color   = palette[name.charCodeAt(0) % palette.length]
  const initials = name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase()
  return (
    <div style={{
      width: 32, height: 32, borderRadius: '50%', flexShrink: 0,
      background: color + '18', border: `1.5px solid ${color}40`,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      fontSize: 11, fontWeight: 600, color,
      fontFamily: "'Inter', sans-serif", letterSpacing: 0.3,
    }}>
      {initials}
    </div>
  )
})

const DeleteModal = memo(function DeleteModal({ expense, onConfirm, onCancel, deleting }) {
  const recordCount = expense._merged ? expense._records.length : 1
  return (
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 1000,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: 'rgba(17,24,39,0.4)', backdropFilter: 'blur(4px)',
      }}
      onClick={onCancel}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{
          background: '#ffffff', border: '1px solid #ececec',
          borderRadius: 20, boxShadow: '0 24px 60px rgba(16,24,40,0.22)',
          padding: '32px 32px 24px', maxWidth: 380, width: '90vw',
          fontFamily: "'Inter', sans-serif",
        }}
      >
        <div style={{ width: 52, height: 52, borderRadius: 14, background: '#fef2f2', border: '1px solid #fecaca', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, marginBottom: 16 }}>🗑️</div>
        <div style={{ fontSize: 17, fontWeight: 600, color: '#18181b', marginBottom: 8, letterSpacing: '-0.2px' }}>Delete Expense?</div>
        <div style={{ fontSize: 13, color: '#6b7280', marginBottom: 6, lineHeight: 1.5 }}>You're about to delete:</div>
        <div style={{ background: '#fafafa', border: '1px solid #ececec', borderRadius: 12, padding: '12px 16px', marginBottom: 20 }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: '#18181b' }}>{expense.expenseName}</div>
          <div style={{ fontSize: 12, color: '#9ca3af', marginTop: 4 }}>
            {expense.expenseType} &nbsp;·&nbsp;
            <span style={{ color: '#d97706', fontVariantNumeric: 'tabular-nums' }}>{fmt(expense.amount)}</span>
            {expense.type === 'recurring' ? '/mo' : ' one-time'}
          </div>
          {recordCount > 1 && (
            <div style={{ fontSize: 11, color: '#4f46e5', marginTop: 6 }}>
              This name has {recordCount} date-range records — all will be deleted.
            </div>
          )}
        </div>
        <div style={{ fontSize: 12, color: '#dc2626', marginBottom: 22 }}>⚠️ This action cannot be undone. All payment history will be lost.</div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button onClick={onCancel} disabled={deleting} style={{ flex: 1, padding: '9px 0', borderRadius: 10, border: '1px solid #ececec', background: '#fff', color: '#4b5563', fontSize: 13, fontWeight: 500, cursor: 'pointer', fontFamily: "'Inter', sans-serif" }}>Cancel</button>
          <button onClick={onConfirm} disabled={deleting} style={{ flex: 1, padding: '9px 0', borderRadius: 10, border: 'none', background: deleting ? '#f87171' : '#dc2626', color: '#fff', fontSize: 13, fontWeight: 500, cursor: deleting ? 'wait' : 'pointer', fontFamily: "'Inter', sans-serif", boxShadow: '0 2px 8px rgba(220,38,38,0.25)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
            {deleting ? (<><div style={{ width: 13, height: 13, border: '2px solid rgba(255,255,255,0.4)', borderTopColor: '#fff', borderRadius: '50%', animation: 'spin 0.7s linear infinite' }} />Deleting…</>) : 'Delete'}
          </button>
        </div>
      </div>
    </div>
  )
})

const TrashBtn = memo(function TrashBtn({ onClick }) {
  const [hover, setHover] = useState(false)
  return (
    <button onClick={onClick} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} title="Delete expense"
      style={{ width: 28, height: 28, borderRadius: 8, flexShrink: 0, border: hover ? '1px solid #fecaca' : '1px solid transparent', background: hover ? '#fef2f2' : 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', fontSize: 13, transition: 'all 0.15s', color: hover ? '#dc2626' : '#9ca3af' }}>
      🗑️
    </button>
  )
})

// ─── Edit Icon Button (pencil) ───────────────────────────────────────────────
const EditBtn = memo(function EditBtn({ onClick }) {
  const [hover, setHover] = useState(false)
  return (
    <button onClick={onClick} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} title="Edit expense"
      style={{ width: 28, height: 28, borderRadius: 8, flexShrink: 0, border: hover ? '1px solid #c7d2fe' : '1px solid transparent', background: hover ? '#eef2ff' : 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', fontSize: 12, transition: 'all 0.15s', color: hover ? '#4f46e5' : '#9ca3af' }}>
      ✏️
    </button>
  )
})

// ─── Category Toggle Pill (Home ⇄ Office) ────────────────────────────────────
const CategoryPill = memo(function CategoryPill({ category, onChange, saving }) {
  const cat = category || 'Office'
  const isHome = cat === 'Home'
  const next = isHome ? 'Office' : 'Home'
  return (
    <button
      onClick={(e) => { e.stopPropagation(); onChange(next) }}
      disabled={saving}
      title={`Category: ${cat} — click to switch to ${next}`}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 4,
        padding: '2px 8px', borderRadius: 6, flexShrink: 0,
        border: `1px solid ${isHome ? '#bbf7d0' : '#c7d2fe'}`,
        background: isHome ? '#f0fdf4' : '#eef2ff',
        color: isHome ? '#16a34a' : '#4338ca',
        fontSize: 10, fontWeight: 600, cursor: saving ? 'wait' : 'pointer',
        fontFamily: "'Inter', sans-serif", opacity: saving ? 0.5 : 1,
        transition: 'all 0.15s',
      }}
    >
      {isHome ? '🏠' : '🏢'} {cat}
    </button>
  )
})

// ─── Carry-Forward Icon Button (matches TrashBtn sizing/style) ───────────────
const CarryForwardIconBtn = memo(function CarryForwardIconBtn({ on, onClick, saving }) {
  const [hover, setHover] = useState(false)
  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      disabled={saving}
      title={on ? 'Carry-forward is ON — click to turn off' : 'Carry-forward is OFF — click to turn on'}
      style={{
        width: 28, height: 28, borderRadius: 8, flexShrink: 0,
        border: hover ? `1px solid ${on ? '#c7d2fe' : '#ececec'}` : '1px solid transparent',
        background: hover ? (on ? '#eef2ff' : '#f3f4f6') : 'transparent',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        cursor: saving ? 'wait' : 'pointer', fontSize: 13, transition: 'all 0.15s',
        color: on ? '#4f46e5' : '#c5c5c9',
        opacity: saving ? 0.5 : 1,
      }}
    >
      🔁
    </button>
  )
})

// ─── Convert-to-One-Time Icon Button ─────────────────────────────────────────
const ConvertIconBtn = memo(function ConvertIconBtn({ onClick, saving }) {
  const [hover, setHover] = useState(false)
  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      disabled={saving}
      title="Convert this recurring expense to a one-time expense"
      style={{
        width: 28, height: 28, borderRadius: 8, flexShrink: 0,
        border: hover ? '1px solid #fde68a' : '1px solid transparent',
        background: hover ? '#fffbeb' : 'transparent',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        cursor: saving ? 'wait' : 'pointer', fontSize: 13, transition: 'all 0.15s',
        color: '#d97706', opacity: saving ? 0.5 : 1,
      }}
    >
      ⚡
    </button>
  )
})

// ─── Carry-Forward Confirm Modal ──────────────────────────────────────────────
const CarryForwardModal = memo(function CarryForwardModal({ emp, currentlyOn, onConfirm, onCancel, saving }) {
  const turningOff = currentlyOn
  return (
    <div
      style={{ position: 'fixed', inset: 0, zIndex: 1050, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(17,24,39,0.4)', backdropFilter: 'blur(4px)' }}
      onClick={onCancel}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{
          background: '#ffffff', border: '1px solid #ececec',
          borderRadius: 20, boxShadow: '0 24px 60px rgba(16,24,40,0.22)',
          padding: '32px 32px 24px', maxWidth: 380, width: '90vw',
          fontFamily: "'Inter', sans-serif",
        }}
      >
        <div style={{
          width: 52, height: 52, borderRadius: 14,
          background: turningOff ? '#fff7ed' : '#eef2ff',
          border: `1px solid ${turningOff ? '#fed7aa' : '#e0e7ff'}`,
          display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, marginBottom: 16,
        }}>
          {turningOff ? '⏸️' : '🔁'}
        </div>
        <div style={{ fontSize: 17, fontWeight: 600, color: '#18181b', marginBottom: 8, letterSpacing: '-0.2px' }}>
          {turningOff ? 'Turn Off Carry-Forward?' : 'Turn On Carry-Forward?'}
        </div>
        <div style={{ fontSize: 13, color: '#6b7280', marginBottom: 12, lineHeight: 1.5 }}>
          {emp.expenseName || emp.name}
        </div>
        <div style={{ background: '#fafafa', border: '1px solid #ececec', borderRadius: 12, padding: '12px 16px', marginBottom: 22, fontSize: 12.5, color: '#6b7280', lineHeight: 1.6 }}>
          {turningOff
            ? "Any unpaid balance for this expense will no longer roll into next month's due amount. Each month will start fresh."
            : "Unpaid balance for this expense will start rolling into next month's due amount again."}
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button onClick={onCancel} disabled={saving} style={{ flex: 1, padding: '9px 0', borderRadius: 10, border: '1px solid #ececec', background: '#fff', color: '#4b5563', fontSize: 13, fontWeight: 500, cursor: 'pointer', fontFamily: "'Inter', sans-serif" }}>Cancel</button>
          <button
            onClick={onConfirm}
            disabled={saving}
            style={{
              flex: 1, padding: '9px 0', borderRadius: 10, border: 'none',
              background: saving ? '#c7d2fe' : (turningOff ? '#d97706' : '#4f46e5'),
              color: '#fff', fontSize: 13, fontWeight: 500, cursor: saving ? 'wait' : 'pointer',
              fontFamily: "'Inter', sans-serif", boxShadow: '0 2px 8px rgba(79,70,229,0.2)',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
            }}
          >
            {saving
              ? (<><div style={{ width: 13, height: 13, border: '2px solid rgba(255,255,255,0.4)', borderTopColor: '#fff', borderRadius: '50%', animation: 'spin 0.7s linear infinite' }} />Saving…</>)
              : (turningOff ? 'Turn Off' : 'Turn On')
            }
          </button>
        </div>
      </div>
    </div>
  )
})

// ─── Convert to One-Time Modal ────────────────────────────────────────────────
const ConvertToOneTimeModal = memo(function ConvertToOneTimeModal({
  emp, defaultAmount, defaultDate, onConfirm, onCancel, saving
}) {
  const [amount, setAmount] = useState(String(defaultAmount || ''))
  const [date, setDate]     = useState(defaultDate || '')
  const inputRef = useRef(null)

  useEffect(() => {
    setTimeout(() => { inputRef.current?.focus(); inputRef.current?.select() }, 30)
  }, [])

  const parsedAmt = parseInt(amount)
  const valid = !isNaN(parsedAmt) && parsedAmt > 0 && !!date

  const recordCount = emp._merged ? emp._records.length : 1

  return (
    <div
      style={{ position: 'fixed', inset: 0, zIndex: 1150, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(17,24,39,0.45)', backdropFilter: 'blur(4px)' }}
      onClick={onCancel}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{ background: '#ffffff', border: '1px solid #ececec', borderRadius: 22, boxShadow: '0 24px 60px rgba(16,24,40,0.25)', padding: '30px 30px 24px', maxWidth: 400, width: '92vw', fontFamily: "'Inter', sans-serif" }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14, marginBottom: 20 }}>
          <div style={{ width: 46, height: 46, borderRadius: 12, background: '#fffbeb', border: '1px solid #fde68a', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20, flexShrink: 0 }}>⚡</div>
          <div>
            <div style={{ fontSize: 16, fontWeight: 600, color: '#18181b', letterSpacing: '-0.2px' }}>
              Convert to One-Time
            </div>
            <div style={{ fontSize: 12, color: '#6b7280', marginTop: 3 }}>
              {emp.expenseName || emp.name}
            </div>
          </div>
        </div>

        <div style={{ background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 12, padding: '10px 14px', marginBottom: 18, fontSize: 11.5, color: '#b45309', lineHeight: 1.6 }}>
          ⚠️ This removes the recurring expense from the recurring table and adds it as a single one-time entry. Payment history, amount overrides, and carry-forward will be cleared.
          {recordCount > 1 && (
            <div style={{ marginTop: 6, color: '#dc2626', fontWeight: 600 }}>
              Note: this name has {recordCount} date-range records. Only the one active for the chosen date will be converted — the others remain recurring.
            </div>
          )}
        </div>

        <div style={{ marginBottom: 14 }}>
          <label style={{ fontSize: 11.5, fontWeight: 500, color: '#6b7280', letterSpacing: 0.2, display: 'block', marginBottom: 6 }}>
            One-time amount
          </label>
          <div style={{ position: 'relative' }}>
            <span style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: '#9ca3af', fontVariantNumeric: 'tabular-nums', fontSize: 15, fontWeight: 600 }}>₹</span>
            <input
              ref={inputRef}
              type="number"
              value={amount}
              onChange={e => setAmount(e.target.value)}
              style={{ width: '100%', padding: '11px 12px 11px 28px', border: '1px solid #18181b', borderRadius: 10, background: '#ffffff', fontVariantNumeric: 'tabular-nums', fontSize: 16, fontWeight: 600, color: '#18181b', outline: 'none', boxShadow: '0 0 0 3px rgba(24,24,27,0.06)' }}
            />
          </div>
        </div>

        <div style={{ marginBottom: 20 }}>
          <label style={{ fontSize: 11.5, fontWeight: 500, color: '#6b7280', letterSpacing: 0.2, display: 'block', marginBottom: 6 }}>
            Date
          </label>
          <input
            type="date"
            value={date}
            onChange={e => setDate(e.target.value)}
            style={{ width: '100%', padding: '11px 12px', border: '1px solid #ececec', borderRadius: 10, background: '#ffffff', fontSize: 14, color: '#18181b', outline: 'none', fontFamily: "'Inter', sans-serif" }}
          />
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={onCancel} disabled={saving} style={{ flex: 1, padding: '9px 0', borderRadius: 10, border: '1px solid #ececec', background: '#fff', color: '#4b5563', fontSize: 13, fontWeight: 500, cursor: 'pointer', fontFamily: "'Inter', sans-serif" }}>
            Cancel
          </button>
          <button
            onClick={() => onConfirm(parsedAmt, date)}
            disabled={saving || !valid}
            style={{
              flex: 2, padding: '9px 0', borderRadius: 10, border: 'none',
              background: (saving || !valid) ? '#e5e7eb' : '#d97706',
              color: (saving || !valid) ? '#9ca3af' : '#fff',
              fontSize: 13, fontWeight: 600, cursor: (saving || !valid) ? 'not-allowed' : 'pointer',
              fontFamily: "'Inter', sans-serif", display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
            }}
          >
            {saving
              ? <><div style={{ width: 13, height: 13, border: '2px solid rgba(255,255,255,0.4)', borderTopColor: '#fff', borderRadius: '50%', animation: 'spin 0.7s linear infinite' }} />Converting…</>
              : 'Convert to One-Time'
            }
          </button>
        </div>
      </div>
    </div>
  )
})

// ----paysource Modal ----//

const PaySourceModal = memo(function PaySourceModal({ row, onConfirm, onCancel }) {
  const defaultSource = row.category === 'Home' ? 'Home' : 'Office'
  const [source, setSource] = useState(defaultSource)
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 1300, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(17,24,39,0.45)', backdropFilter: 'blur(4px)' }} onClick={onCancel}>
      <div onClick={e => e.stopPropagation()} style={{ background: '#fff', border: '1px solid #ececec', borderRadius: 20, boxShadow: '0 24px 60px rgba(16,24,40,0.25)', padding: '28px 28px 22px', maxWidth: 380, width: '92vw', fontFamily: "'Inter', sans-serif" }}>
        <div style={{ fontSize: 16, fontWeight: 600, color: '#18181b', marginBottom: 6 }}>Pay from which pool?</div>
        <div style={{ fontSize: 12.5, color: '#6b7280', marginBottom: 18 }}>{row.name} · {fmt((row.paid || 0) + (row.due || 0))}</div>
        <div style={{ display: 'flex', gap: 10, marginBottom: 20 }}>
          {['Home', 'Office'].map(pool => (
            <button key={pool} onClick={() => setSource(pool)} style={{ flex: 1, padding: '12px 0', borderRadius: 12, cursor: 'pointer', fontFamily: "'Inter', sans-serif", fontSize: 13, fontWeight: 600, border: '1px solid', borderColor: source === pool ? (pool === 'Home' ? '#16a34a' : '#4f46e5') : '#ececec', background: source === pool ? (pool === 'Home' ? '#f0fdf4' : '#eef2ff') : '#fff', color: source === pool ? (pool === 'Home' ? '#16a34a' : '#4338ca') : '#6b7280' }}>
              {pool === 'Home' ? '🏠 Home' : '🏢 Office'}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={onCancel} style={{ flex: 1, padding: '9px 0', borderRadius: 10, border: '1px solid #ececec', background: '#fff', color: '#4b5563', fontSize: 13, fontWeight: 500, cursor: 'pointer', fontFamily: "'Inter', sans-serif" }}>Cancel</button>
          <button onClick={() => onConfirm(source)} style={{ flex: 2, padding: '9px 0', borderRadius: 10, border: 'none', background: '#18181b', color: '#fff', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: "'Inter', sans-serif" }}>Confirm payment</button>
        </div>
      </div>
    </div>
  )
})

// ─── Edit One-Time Modal ──────────────────────────────────────────────────────
const EditOneTimeModal = memo(function EditOneTimeModal({ expense, onSave, onCancel, saving }) {
  const [name, setName]       = useState(expense.expenseName || '')
  const [amount, setAmount]   = useState(String(expense.amount || ''))
  const [expType, setExpType] = useState(expense.expenseType || '')
  const [date, setDate]       = useState(
    expense.date ? parseUTCDate(expense.date).toISOString().slice(0, 10) : ''
  )
  const inputRef = useRef(null)

  useEffect(() => {
    setTimeout(() => { inputRef.current?.focus(); inputRef.current?.select() }, 30)
  }, [])

  const parsedAmt = parseInt(amount)
  const valid = name.trim() && !isNaN(parsedAmt) && parsedAmt > 0 && !!date

  return (
    <div
      style={{ position: 'fixed', inset: 0, zIndex: 1200, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(17,24,39,0.45)', backdropFilter: 'blur(4px)' }}
      onClick={onCancel}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{ background: '#ffffff', border: '1px solid #ececec', borderRadius: 22, boxShadow: '0 24px 60px rgba(16,24,40,0.25)', padding: '30px 30px 24px', maxWidth: 420, width: '92vw', fontFamily: "'Inter', sans-serif" }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14, marginBottom: 20 }}>
          <div style={{ width: 46, height: 46, borderRadius: 12, background: '#fffbeb', border: '1px solid #fde68a', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20, flexShrink: 0 }}>✏️</div>
          <div>
            <div style={{ fontSize: 16, fontWeight: 600, color: '#18181b', letterSpacing: '-0.2px' }}>Edit One-Time Expense</div>
            <div style={{ fontSize: 12, color: '#6b7280', marginTop: 3 }}>Update the details below</div>
          </div>
        </div>

        <div style={{ marginBottom: 14 }}>
          <label style={{ fontSize: 11.5, fontWeight: 500, color: '#6b7280', letterSpacing: 0.2, display: 'block', marginBottom: 6 }}>Expense name</label>
          <input
            ref={inputRef}
            type="text"
            value={name}
            onChange={e => setName(e.target.value)}
            style={{ width: '100%', padding: '11px 12px', border: '1px solid #18181b', borderRadius: 10, background: '#ffffff', fontSize: 14, fontWeight: 500, color: '#18181b', outline: 'none', boxShadow: '0 0 0 3px rgba(24,24,27,0.06)', fontFamily: "'Inter', sans-serif" }}
          />
        </div>

        <div style={{ marginBottom: 14 }}>
          <label style={{ fontSize: 11.5, fontWeight: 500, color: '#6b7280', letterSpacing: 0.2, display: 'block', marginBottom: 6 }}>Expense type</label>
          <input
            type="text"
            value={expType}
            onChange={e => setExpType(e.target.value)}
            placeholder="e.g. Travel, Software"
            style={{ width: '100%', padding: '11px 12px', border: '1px solid #ececec', borderRadius: 10, background: '#ffffff', fontSize: 14, color: '#18181b', outline: 'none', fontFamily: "'Inter', sans-serif" }}
          />
        </div>

        <div style={{ marginBottom: 14 }}>
          <label style={{ fontSize: 11.5, fontWeight: 500, color: '#6b7280', letterSpacing: 0.2, display: 'block', marginBottom: 6 }}>Amount</label>
          <div style={{ position: 'relative' }}>
            <span style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: '#9ca3af', fontVariantNumeric: 'tabular-nums', fontSize: 15, fontWeight: 600 }}>₹</span>
            <input
              type="number"
              value={amount}
              onChange={e => setAmount(e.target.value)}
              style={{ width: '100%', padding: '11px 12px 11px 28px', border: '1px solid #18181b', borderRadius: 10, background: '#ffffff', fontVariantNumeric: 'tabular-nums', fontSize: 16, fontWeight: 600, color: '#18181b', outline: 'none', boxShadow: '0 0 0 3px rgba(24,24,27,0.06)' }}
            />
          </div>
        </div>

        <div style={{ marginBottom: 20 }}>
          <label style={{ fontSize: 11.5, fontWeight: 500, color: '#6b7280', letterSpacing: 0.2, display: 'block', marginBottom: 6 }}>Date</label>
          <input
            type="date"
            value={date}
            onChange={e => setDate(e.target.value)}
            style={{ width: '100%', padding: '11px 12px', border: '1px solid #ececec', borderRadius: 10, background: '#ffffff', fontSize: 14, color: '#18181b', outline: 'none', fontFamily: "'Inter', sans-serif" }}
          />
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={onCancel} disabled={saving} style={{ flex: 1, padding: '9px 0', borderRadius: 10, border: '1px solid #ececec', background: '#fff', color: '#4b5563', fontSize: 13, fontWeight: 500, cursor: 'pointer', fontFamily: "'Inter', sans-serif" }}>Cancel</button>
          <button
            onClick={() => onSave({ expenseName: name.trim(), amount: parsedAmt, expenseType: expType.trim(), date })}
            disabled={saving || !valid}
            style={{
              flex: 2, padding: '9px 0', borderRadius: 10, border: 'none',
              background: (saving || !valid) ? '#e5e7eb' : '#18181b',
              color: (saving || !valid) ? '#9ca3af' : '#fff',
              fontSize: 13, fontWeight: 600, cursor: (saving || !valid) ? 'not-allowed' : 'pointer',
              fontFamily: "'Inter', sans-serif", display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
            }}
          >
            {saving
              ? <><div style={{ width: 13, height: 13, border: '2px solid rgba(255,255,255,0.4)', borderTopColor: '#fff', borderRadius: '50%', animation: 'spin 0.7s linear infinite' }} />Saving…</>
              : 'Save Changes'
            }
          </button>
        </div>
      </div>
    </div>
  )
})

// ─── Amount Override Modal ────────────────────────────────────────────────────
const AmountOverrideModal = memo(function AmountOverrideModal({
  emp, month, year, currentAmt, existingOverride, onSave, onRemove, onCancel, saving
}) {
  const [val, setVal] = useState(String(existingOverride ? existingOverride.amount : currentAmt))
  const inputRef = useRef(null)

  useEffect(() => {
    setTimeout(() => { inputRef.current?.focus(); inputRef.current?.select() }, 30)
  }, [])

  const handleSave = () => {
    const parsed = parseInt(val)
    if (isNaN(parsed) || parsed <= 0) return
    onSave(parsed)
  }

  const monthIdx   = FY_MONTHS.indexOf(month)
  const initialVal = existingOverride ? existingOverride.amount : currentAmt
  const noChange = parseInt(val) === initialVal

  return (
    <div
      style={{ position: 'fixed', inset: 0, zIndex: 1100, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(17,24,39,0.45)', backdropFilter: 'blur(4px)' }}
      onClick={onCancel}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{ background: '#ffffff', border: '1px solid #ececec', borderRadius: 22, boxShadow: '0 24px 60px rgba(16,24,40,0.25)', padding: '30px 30px 24px', maxWidth: 400, width: '92vw', fontFamily: "'Inter', sans-serif" }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14, marginBottom: 20 }}>
          <div style={{ width: 46, height: 46, borderRadius: 12, background: '#eef2ff', border: '1px solid #e0e7ff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20, flexShrink: 0 }}>✏️</div>
          <div>
            <div style={{ fontSize: 16, fontWeight: 600, color: '#18181b', letterSpacing: '-0.2px' }}>
              Change Amount from {month} {fyLabel(year)}
            </div>
            <div style={{ fontSize: 12, color: '#6b7280', marginTop: 3 }}>
              {emp.expenseName || emp.name}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, marginBottom: 18, flexWrap: 'wrap' }}>
          <div style={{ background: '#fafafa', border: '1px solid #ececec', borderRadius: 8, padding: '5px 12px', fontSize: 11, color: '#6b7280' }}>
            Base: <span style={{ fontVariantNumeric: 'tabular-nums', color: '#d97706', fontWeight: 600 }}>{fmt(emp.amount)}/mo</span>
          </div>
          <div style={{ background: '#fafafa', border: '1px solid #ececec', borderRadius: 8, padding: '5px 12px', fontSize: 11, color: '#6b7280' }}>
            Current: <span style={{ fontVariantNumeric: 'tabular-nums', color: '#4f46e5', fontWeight: 600 }}>{fmt(currentAmt)}/mo</span>
          </div>
        </div>

        <div style={{ marginBottom: 14 }}>
          <label style={{ fontSize: 11.5, fontWeight: 500, color: '#6b7280', letterSpacing: 0.2, display: 'block', marginBottom: 6 }}>
            New monthly amount from {month} {fyLabel(year)}
          </label>
          <div style={{ position: 'relative' }}>
            <span style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: '#9ca3af', fontVariantNumeric: 'tabular-nums', fontSize: 15, fontWeight: 600 }}>₹</span>
            <input
              ref={inputRef}
              type="number"
              value={val}
              onChange={e => setVal(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') handleSave(); if (e.key === 'Escape') onCancel() }}
              style={{ width: '100%', padding: '11px 12px 11px 28px', border: '1px solid #18181b', borderRadius: 10, background: '#ffffff', fontVariantNumeric: 'tabular-nums', fontSize: 16, fontWeight: 600, color: '#18181b', outline: 'none', boxShadow: '0 0 0 3px rgba(24,24,27,0.06)' }}
            />
          </div>
        </div>

        <div style={{ background: '#fafafa', border: '1px solid #ececec', borderRadius: 12, padding: '10px 14px', marginBottom: 20, fontSize: 11.5, color: '#6b7280', lineHeight: 1.7 }}>
          <div style={{ fontWeight: 600, color: '#374151', marginBottom: 4 }}>Impact preview</div>
          <div>
            {month} – Mar {fyLabel(year)}: &nbsp;
            <span style={{ fontVariantNumeric: 'tabular-nums', color: '#d97706', fontWeight: 600 }}>
              {parseInt(val) > 0 ? fmt(parseInt(val)) : '—'}/mo
            </span>
          </div>
          <div style={{ color: '#9ca3af', fontSize: 10.5, marginTop: 2 }}>
            Apr – {FY_MONTHS[monthIdx > 0 ? monthIdx - 1 : 0]} {fyLabel(year)}: &nbsp;
            <span style={{ fontVariantNumeric: 'tabular-nums' }}>{fmt(currentAmt)}/mo (unchanged)</span>
          </div>
          <div style={{ color: '#9ca3af', fontSize: 10.5, marginTop: 1 }}>
            Carry-forward recalculated from {month} {fyLabel(year)} onwards
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button onClick={onCancel} style={{ flex: 1, minWidth: 80, padding: '9px 0', borderRadius: 10, border: '1px solid #ececec', background: '#fff', color: '#4b5563', fontSize: 13, fontWeight: 500, cursor: 'pointer', fontFamily: "'Inter', sans-serif" }}>
            Cancel
          </button>
          {existingOverride && (
            <button
              onClick={onRemove}
              disabled={saving}
              style={{ flex: 1, minWidth: 80, padding: '9px 0', borderRadius: 10, border: '1px solid #fecaca', background: '#fef2f2', color: '#dc2626', fontSize: 13, fontWeight: 500, cursor: saving ? 'wait' : 'pointer', fontFamily: "'Inter', sans-serif" }}
            >
              Remove Override
            </button>
          )}
          <button
            onClick={handleSave}
            disabled={saving || !val || parseInt(val) <= 0}
            style={{
              flex: 2, minWidth: 120, padding: '9px 0', borderRadius: 10, border: 'none',
              background: (saving || !val || parseInt(val) <= 0) ? '#e5e7eb' : '#18181b',
              color: (saving || !val || parseInt(val) <= 0) ? '#9ca3af' : '#fff',
              fontSize: 13, fontWeight: 600, cursor: (saving || !val || parseInt(val) <= 0) ? 'not-allowed' : 'pointer',
              fontFamily: "'Inter', sans-serif", display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
              transition: 'all 0.15s',
            }}
          >
            {saving
              ? <><div style={{ width: 13, height: 13, border: '2px solid rgba(255,255,255,0.4)', borderTopColor: '#fff', borderRadius: '50%', animation: 'spin 0.7s linear infinite' }} />Saving…</>
              : `Apply from ${month}`
            }
          </button>
        </div>

        {noChange && !saving && (
          <div style={{ marginTop: 10, fontSize: 11, color: '#9ca3af', textAlign: 'center' }}>
            No change from the current amount for this month.
          </div>
        )}
      </div>
    </div>
  )
})

// ─── Ledger (FY overview) style helpers ──────────────────────────────────────
const LG_FONT = "'Inter', -apple-system, BlinkMacSystemFont, sans-serif"
const lgCard = (extra = {}) => ({
  background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 14,
  boxShadow: '0 1px 2px rgba(15,23,42,0.04)', overflow: 'hidden', ...extra,
})
const lgToolbar = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap',
  padding: '12px 18px', background: 'rgba(248,250,252,0.7)', borderBottom: '1px solid #e2e8f0',
}
const lgPill = (solid) => ({
  display: 'inline-flex', alignItems: 'center', gap: 7, whiteSpace: 'nowrap',
  padding: '5px 13px', borderRadius: 999, fontSize: 13, fontWeight: 600, fontFamily: LG_FONT,
  background: solid ? '#4f46e5' : 'rgba(224,231,255,0.8)',
  color: solid ? '#ffffff' : '#4338ca',
  border: solid ? '1px solid #4f46e5' : '1px solid #c7d2fe',
  boxShadow: solid ? '0 2px 6px rgba(79,70,229,0.25)' : 'none',
})
const lgDot = (color) => (
  <span style={{ width: 6, height: 6, borderRadius: '50%', background: color, display: 'inline-block' }} />
)
const lgToolBtn = (active = false) => ({
  display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap',
  padding: '6px 13px', borderRadius: 8, cursor: 'pointer', fontFamily: LG_FONT,
  fontSize: 13, fontWeight: 500,
  border: `1px solid ${active ? '#c7d2fe' : '#e2e8f0'}`,
  background: active ? 'rgba(238,242,255,0.8)' : '#ffffff',
  color: active ? '#4f46e5' : '#475569', transition: 'all 0.15s',
})

// ─── One-Time table (period-aware) ────────────────────────────────────────────
const OneTimeExpensesTable = memo(function OneTimeExpensesTable({
  expenses, onDeleteRequest, onEditRequest, period, onPeriodChange, onCategoryChange, savingCategoryId,
}) {
  const activePeriodMonths = period === 'full' ? null : getMonthsForPeriod(period)
  const filtered = useMemo(() => {
    const base = !activePeriodMonths
      ? expenses
      : expenses.filter(exp => activePeriodMonths.includes(MONTHS[parseUTCDate(exp.date).getMonth()]))
    return [...base].sort((a, b) => parseUTCDate(a.date).getTime() - parseUTCDate(b.date).getTime())
  }, [expenses, activePeriodMonths])

  const total = filtered.reduce((s, e) => s + (e.amount || 0), 0)
  const th = (align = 'left', extra = {}) => ({
    padding: '11px 18px', fontSize: 13, fontWeight: 600, color: '#334155', textAlign: align,
    background: 'rgba(248,250,252,0.6)', borderBottom: '1px solid #e2e8f0', fontFamily: LG_FONT, whiteSpace: 'nowrap', ...extra,
  })
  const td = (extra = {}) => ({
    padding: '13px 18px', borderBottom: '1px solid #f1f5f9', fontSize: 13.5, fontFamily: LG_FONT, verticalAlign: 'middle', ...extra,
  })

  return (
    <div style={lgCard({ marginBottom: 18 })}>
      <div style={lgToolbar}>
        <span style={{ ...lgPill(false), background: '#fffbeb', color: '#b45309', border: '1px solid #fde68a' }}>
          {lgDot('#d97706')} One-Time
        </span>
        <PeriodDropdown value={period} onChange={onPeriodChange} year="All years" />
      </div>

      {filtered.length === 0 ? (
        <div style={{ padding: '28px 0', textAlign: 'center', fontSize: 13, color: '#94a3b8', fontFamily: LG_FONT }}>
          No one-time expenses in this period.
        </div>
      ) : (
        <div className="emp-table-scroll">
          <table style={{ borderCollapse: 'separate', borderSpacing: 0, width: '100%', whiteSpace: 'nowrap' }}>
            <thead>
              <tr>
                <th style={th('left', { width: 48 })}>#</th>
                <th style={th()}>Expense</th>
                <th style={th('right')}>Amount</th>
                <th style={th()}>Date</th>
                <th style={th('right', { width: 170 })} />
              </tr>
            </thead>
            <tbody>
              {filtered.map((exp, idx) => (
                <tr key={exp._id} className="lg-row">
                  <td style={td({ color: '#94a3b8', fontSize: 12.5, fontVariantNumeric: 'tabular-nums' })}>{idx + 1}</td>
                  <td style={td()}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span style={{ width: 30, height: 30, borderRadius: '50%', background: '#fffbeb', border: '1px solid #fde68a', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, flexShrink: 0 }}>⚡</span>
                      <span style={{ fontWeight: 600, color: '#0f172a' }}>{exp.expenseName}</span>
                    </div>
                  </td>
                  <td style={td({ textAlign: 'right', fontWeight: 600, color: '#b45309', fontVariantNumeric: 'tabular-nums' })}>{fmt(exp.amount)}</td>
                  <td style={td({ color: '#64748b', fontSize: 13 })}>
                    {parseUTCDate(exp.date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                  </td>
                  <td style={td({ textAlign: 'right' })}>
                    <div style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                      {onCategoryChange && (
                        <CategoryPill category={exp.category} saving={savingCategoryId === exp._id} onChange={(next) => onCategoryChange(exp, next)} />
                      )}
                      {onEditRequest && <EditBtn onClick={() => onEditRequest(exp)} />}
                      <TrashBtn onClick={() => onDeleteRequest(exp)} />
                    </div>
                  </td>
                </tr>
              ))}
              <tr>
                <td colSpan={2} style={td({ background: '#f8fafc', fontWeight: 700, color: '#334155', borderBottom: 'none', borderTop: '1px solid #e2e8f0' })}>
                  Total ({filtered.length} expense{filtered.length !== 1 ? 's' : ''})
                </td>
                <td style={td({ background: '#f8fafc', textAlign: 'right', fontWeight: 700, color: '#b45309', fontVariantNumeric: 'tabular-nums', borderBottom: 'none', borderTop: '1px solid #e2e8f0' })}>{fmt(total)}</td>
                <td colSpan={2} style={td({ background: '#f8fafc', borderBottom: 'none', borderTop: '1px solid #e2e8f0' })} />
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
})

// ─── Recurring FY table ───────────────────────────────────────────────────────
const RecurringYearTable = memo(function RecurringYearTable({
  year, activeEmps, monthData, editing, editVal, inputRef,
  setEditVal, handleEditStart, handleEditCommit, setEditing, savingCell,
  onDeleteRequest, onAmountOverrideRequest,
  onCarryForwardRequest, savingCarryForwardId,
  onConvertRequest, savingConvertId,
  onCategoryChange, savingCategoryId
}) {
  const [period, setPeriod] = useState('full')
  const [amtEditMode, setAmtEditMode] = useState(false)
  // Carry-forward is hidden until turned on from the ⋯ menu
  const [showCarry, setShowCarry] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef(null)
  const visibleMonths = useMemo(() => getMonthsForPeriod(period), [period])

  useEffect(() => {
    if (!menuOpen) return
    const close = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false) }
    const onKey = (e) => { if (e.key === 'Escape') setMenuOpen(false) }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', onKey) }
  }, [menuOpen])

  const today        = new Date()
  const isCurrentFY  = year === toFYStartYear(today)
  const currentMonth = isCurrentFY ? MONTHS[today.getMonth()] : null

  const empTotals = useMemo(() => {
    const map = {}
    activeEmps.forEach(emp => {
      const data = monthData[`${emp._id}_${year}`] || {}
      const totalPaid = visibleMonths.reduce((s, m) => s + (data[m]?.paid || 0), 0)
      const totalAmt  = visibleMonths.reduce((s, m) => {
        const c = data[m]
        if (!c || !c.active) return s
        const covered = c.paid === 0 && c.carry <= 0   // blank, prepaid
        return covered ? s : s + (c.amt || 0)
      }, 0)
      const lastActiveMonth = [...visibleMonths].reverse().find(m => data[m]?.active)
      const endCarry = lastActiveMonth ? (data[lastActiveMonth]?.carry || 0) : 0
      map[emp._id] = { paid: totalPaid, amt: totalAmt, due: Math.max(0, endCarry) }
    })
    return map
  }, [activeEmps, monthData, year, visibleMonths])

  const blankPair = (m) => (
    <React.Fragment key={m}>
      <td className={`td-inactive${m === currentMonth ? ' is-current' : ''}`}>—</td>
      <td className={`td-inactive td-inactive-end${m === currentMonth ? ' is-current' : ''}`}>—</td>
    </React.Fragment>
  )

  return (
    <div style={lgCard({ marginBottom: 18 })}>
      <div style={lgToolbar}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={lgPill(isCurrentFY)}>
            {lgDot(isCurrentFY ? '#ffffff' : '#4f46e5')}
            {fyLabel(year)} • Recurring
          </span>
          {isCurrentFY && <span style={{ fontSize: 13, color: '#94a3b8', fontWeight: 500, fontFamily: LG_FONT }}>Current Operational Period</span>}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="ry-legend"><i style={{ background: '#d97706' }} />Amount<i style={{ background: '#4338ca', marginLeft: 10 }} />Paid</span>
          {amtEditMode && (
            <button onClick={() => setAmtEditMode(false)} title="Stop editing amounts" style={lgToolBtn(true)}>
              <span style={{ fontSize: 12 }}>✏️</span> Done editing
            </button>
          )}
          <PeriodDropdown value={period} onChange={setPeriod} year={fyLabel(year)} />
          <div ref={menuRef} style={{ position: 'relative' }}>
            <button
              className={`ry-dots${menuOpen ? ' open' : ''}`}
              onClick={() => setMenuOpen(o => !o)}
              title="More options"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>
            </button>
            {menuOpen && (
              <div className="ry-menu" role="menu">
                <div className="ry-menu-head">{fyLabel(year)} · Recurring</div>
                <button role="menuitemcheckbox" aria-checked={showCarry} className={`ry-menu-item${showCarry ? ' on' : ''}`}
                  onClick={() => { setShowCarry(v => !v); setMenuOpen(false) }}>
                  <span className="ic">🔁</span>
                  <span className="txt">{showCarry ? 'Hide carry-forward' : 'Show carry-forward'}<small>Unpaid balance moving to next month</small></span>
                  {showCarry && <span className="chk">✓</span>}
                </button>
                <button role="menuitemcheckbox" aria-checked={amtEditMode} className={`ry-menu-item${amtEditMode ? ' on' : ''}`}
                  onClick={() => { setAmtEditMode(v => !v); setMenuOpen(false) }}>
                  <span className="ic">✏️</span>
                  <span className="txt">{amtEditMode ? 'Stop editing amounts' : 'Edit amounts'}<small>Change the monthly amount from a month</small></span>
                  {amtEditMode && <span className="chk">✓</span>}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {amtEditMode && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '9px 18px', background: '#eef2ff', borderBottom: '1px solid #e0e7ff', fontSize: 12.5, color: '#4338ca', fontFamily: LG_FONT }}>
          <span>💡</span>
          <span>Click any <strong>Amt</strong> cell to change the monthly amount from that month onwards. Carry-forward recalculates automatically.</span>
          <span style={{ color: '#b45309' }}>· Use <strong>⚡</strong> on a row to convert it into a one-time expense.</span>
        </div>
      )}

      <div className="emp-table-scroll">
        <table className="emp-table">
          <thead>
            <tr>
              <th className="col-name head ry-head" rowSpan={2}>Line item</th>
              {visibleMonths.map((m) => {
                const anyActive = activeEmps.some(emp => (monthData[`${emp._id}_${year}`] || {})[m]?.active)
                return (
                  <th key={m} colSpan={2} className={`th-month${!anyActive ? ' inactive-head' : ''}${m === currentMonth ? ' is-current' : ''}`}>{m}</th>
                )
              })}
              <th colSpan={2} className="th-month th-total-head">Total</th>
            </tr>
            <tr>
              {visibleMonths.map((m) => (
                <React.Fragment key={m}>
                  <th className={`th-sub amt${amtEditMode ? ' amt-edit-mode' : ''}${m === currentMonth ? ' is-current' : ''}`}>amt</th>
                  <th className={`th-sub paid${m === currentMonth ? ' is-current' : ''}`}>paid</th>
                </React.Fragment>
              ))}
              <th className="th-sub paid th-total-sub">Paid</th>
              <th className="th-sub th-total-sub" style={{ color: '#64748b' }}>Due</th>
            </tr>
          </thead>

          <tbody>
            {activeEmps.map((emp) => {
              const data      = monthData[`${emp._id}_${year}`] || {}
              const cfChecked = emp.carryForward !== false
              const cfSaving  = savingCarryForwardId === emp._id
              const name      = emp.expenseName || emp.name || '?'

              return (
                <tr key={emp._id} className="data-row">
                  <td className="col-name td-emp">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <div style={{
                        width: 38, height: 38, borderRadius: 11, flexShrink: 0,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: 14, fontWeight: 800, fontFamily: LG_FONT,
                        background: '#eef2ff', color: '#4338ca', border: '1px solid #e0e7ff',
                      }}>
                        {name.trim().charAt(0).toUpperCase()}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div title={name} style={{ fontSize: 13.5, fontWeight: 700, color: '#0f172a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</div>
                        <div style={{ fontSize: 11.5, color: '#64748b', fontWeight: 500, marginTop: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {fmt(emp.amount)}/mo base{emp.expenseType ? ` · ${emp.expenseType}` : ''}
                          {emp.amountOverrides?.length > 0 && (
                            <span style={{ marginLeft: 6, background: '#eef2ff', border: '1px solid #e0e7ff', color: '#4338ca', borderRadius: 4, padding: '0 5px', fontSize: 10, fontWeight: 600 }}>
                              ✏️ {emp.amountOverrides.length}
                            </span>
                          )}
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 2, flexShrink: 0 }}>
                        {amtEditMode && onCategoryChange && (
                          <CategoryPill category={emp.category} saving={savingCategoryId === emp._id} onChange={(next) => onCategoryChange(emp, next)} />
                        )}
                        {amtEditMode && onConvertRequest && (
                          <ConvertIconBtn saving={savingConvertId === emp._id} onClick={() => onConvertRequest(emp)} />
                        )}
                        {amtEditMode && onCarryForwardRequest && (
                          <CarryForwardIconBtn on={cfChecked} saving={cfSaving} onClick={() => onCarryForwardRequest(emp)} />
                        )}
                        <TrashBtn onClick={() => onDeleteRequest(emp)} />
                      </div>
                    </div>
                  </td>

                  {visibleMonths.map((m) => {
                    const cell      = data[m]
                    const isEditing = editing?.empId === emp._id && editing?.month === m && editing?.year === year
                    const isSaving  = savingCell?.empId === emp._id && savingCell?.month === m && savingCell?.year === year
                    const isCur     = m === currentMonth

                    if (!cell || !cell.active) return blankPair(m)

                    // Fully prepaid months (no payment, prior credit absorbed the due) stay blank.
                    if (cell.paid === 0 && cell.carry <= 0) return blankPair(m)

                    const calYr = calYearForFYMonth(year, m)
                    const hasOverrideHere = !!(cell._srcId) && emp.amountOverrides?.some(
                      ov => ov.year === calYr && ov.month === m && ov._srcId === cell._srcId
                    )
                    const cf        = cell.carryForward !== false
                    const hasCarry  = cf && cell.carry > 0
                    const hasCredit = cf && cell.carry < 0

                    return (
                      <React.Fragment key={m}>
                        <td
                          className={`td-amt${amtEditMode ? ' td-amt-editable' : ''}${hasOverrideHere ? ' td-amt-overridden' : ''}${isCur ? ' is-current' : ''}`}
                          onClick={() => { if (amtEditMode) onAmountOverrideRequest(emp, m, year, cell.amt) }}
                          title={amtEditMode ? `Click to change amount from ${m} ${fyLabel(year)}` : undefined}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
                            {hasOverrideHere && <span title="Overridden month rate" style={{ width: 6, height: 6, borderRadius: '50%', background: '#4f46e5', display: 'inline-block' }} />}
                            {amtEditMode && <span style={{ fontSize: 10, opacity: 0.5 }}>✏️</span>}
                            <span>{fmt(cell.amt)}</span>
                          </div>
                          {showCarry && hasCarry  && <div className="carry-note">carry: {fmt(cell.carry)} →</div>}
                          {showCarry && hasCredit && <div className="carry-note credit">credit: {fmt(Math.abs(cell.carry))} →</div>}
                        </td>
                        <td
                          className={`td-paid${showCarry && hasCarry ? ' has-carry' : ''}${isSaving ? ' saving' : ''}${isCur ? ' is-current' : ''}`}
                          onClick={() => !isEditing && !isSaving && handleEditStart(emp._id, m, year, cell.paid)}
                          title={isSaving ? 'Saving…' : 'Click to edit paid amount'}
                        >
                          {isEditing ? (
                            <input ref={inputRef} className="edit-inp" value={editVal}
                              onChange={(e) => setEditVal(e.target.value)}
                              onBlur={handleEditCommit}
                              onKeyDown={(e) => { if (e.key === 'Enter') handleEditCommit(); if (e.key === 'Escape') setEditing(null) }}
                            />
                          ) : (
                            <div>
                              <div>{fmt(cell.paid)}</div>
                              {isSaving && <span className="saving-badge">saving…</span>}
                              {!isSaving && showCarry && hasCarry  && <span className="carry-badge">+{fmt(cell.carry)}</span>}
                              {!isSaving && showCarry && hasCredit && <span className="credit-badge">-{fmt(Math.abs(cell.carry))}</span>}
                            </div>
                          )}
                        </td>
                      </React.Fragment>
                    )
                  })}

                  <td className="td-total-paid">{fmt(empTotals[emp._id]?.paid || 0)}</td>
                  <td className="td-total-amt">{fmt(empTotals[emp._id]?.due || 0)}</td>
                </tr>
              )
            })}

            <tr className="footer-row">
              <td className="col-name" style={{ textAlign: 'left' }}>Grand Total</td>
              {visibleMonths.map((m) => {
                const tAmt = activeEmps.reduce((s, e) => {
                  const c = monthData[`${e._id}_${year}`]?.[m]
                  if (!c || !c.active) return s
                  const covered = c.paid === 0 && c.carry <= 0
                  return covered ? s : s + (c.amt || 0)
                }, 0)
                const tPaid = activeEmps.reduce((s, e) => s + (monthData[`${e._id}_${year}`]?.[m]?.paid || 0), 0)
                const cur = m === currentMonth ? ' is-current' : ''
                return (
                  <React.Fragment key={m}>
                    <td className={`ft-amt${cur}`}>{fmt(tAmt)}</td>
                    <td className={`ft-paid${cur}`}>{fmt(tPaid)}</td>
                  </React.Fragment>
                )
              })}
              <td className="ft-paid" style={{ background: '#ecfdf5' }}>{fmt(activeEmps.reduce((s, e) => s + (empTotals[e._id]?.paid || 0), 0))}</td>
              <td style={{ color: '#64748b' }}>{fmt(activeEmps.reduce((s, e) => s + (empTotals[e._id]?.due || 0), 0))}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {(() => {
        const tDue  = activeEmps.reduce((s, e) => s + (empTotals[e._id]?.amt  || 0), 0)
        const tPaid = activeEmps.reduce((s, e) => s + (empTotals[e._id]?.paid || 0), 0)
        const tBal  = activeEmps.reduce((s, e) => s + (empTotals[e._id]?.due  || 0), 0)
        const overrides = activeEmps.reduce((s, e) => s + (e.amountOverrides?.length || 0), 0)
        const periodLabel = (PERIOD_OPTIONS.find(o => o.value === period) || PERIOD_OPTIONS[0]).label
        return (
          <div className="ry-summary">
            <div className="ry-sum-item">
              <div className="ry-sum-lbl">Total amount · {periodLabel}</div>
              <div className="ry-sum-val">{fmt(tDue)}</div>
            </div>
            <div className="ry-sum-item">
              <div className="ry-sum-lbl">Paid</div>
              <div className="ry-sum-val green">{fmt(tPaid)}</div>
            </div>
            <div className="ry-sum-item">
              <div className="ry-sum-lbl">Still due</div>
              <div className="ry-sum-val amber">{fmt(tBal)}</div>
            </div>
            <div className="ry-sum-pills">
              <span className="ry-sum-pill"><i />{activeEmps.length} recurring active</span>
              {overrides > 0 && <span className="ry-sum-pill">✏️ {overrides} amount change{overrides !== 1 ? 's' : ''}</span>}
              <span className={`ry-sum-pill${showCarry ? ' on' : ''}`}>🔁 Carry-forward {showCarry ? 'shown' : 'hidden'}</span>
            </div>
          </div>
        )
      })()}
    </div>
  )
})

// ─── Expense Type Group ───────────────────────────────────────────────────────
const ExpenseTypeGroup = memo(function ExpenseTypeGroup({
  typeName, recurringEmps, oneTimeEmps, monthData, editing, editVal, inputRef,
  setEditVal, handleEditStart, handleEditCommit, setEditing, savingCell,
  onDeleteRequest, onAmountOverrideRequest,
  onCarryForwardRequest, savingCarryForwardId,
  onConvertRequest, savingConvertId,
  onEditRequest,
  onCategoryChange, savingCategoryId,
  defaultOpen = true
}) {
  const [open, setOpen] = useState(defaultOpen)
  const [oneTimePeriod, setOneTimePeriod] = useState('full')

  const allYears       = useMemo(() => getAllYears(recurringEmps), [recurringEmps])
  const recurringTotal = useMemo(() => recurringEmps.reduce((s, e) => s + e.amount, 0), [recurringEmps])
  const oneTimeTotal   = useMemo(() => oneTimeEmps.reduce((s, e) => s + e.amount, 0), [oneTimeEmps])
  const totalCount     = recurringEmps.length + oneTimeEmps.length

  return (
    <div style={{ marginBottom: 26 }}>
      <div
        onClick={() => setOpen(p => !p)}
        style={{ ...lgCard({ overflow: 'visible' }), display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', padding: '16px 18px', cursor: 'pointer', userSelect: 'none', marginBottom: open ? 18 : 0, fontFamily: LG_FONT }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 13, minWidth: 0 }}>
          <div style={{ width: 40, height: 40, borderRadius: 10, background: '#fffbeb', border: '1px solid #fde68a', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 18, flexShrink: 0 }}>📁</div>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 15.5, fontWeight: 700, color: '#0f172a' }}>{typeName}</span>
              <span style={{ fontSize: 12, fontWeight: 500, color: '#334155', background: '#f1f5f9', padding: '2px 8px', borderRadius: 5 }}>
                {totalCount} expense{totalCount !== 1 ? 's' : ''}
              </span>
            </div>
            <div style={{ fontSize: 13, fontWeight: 600, color: '#b45309', marginTop: 3 }}>
              {recurringEmps.length > 0 && <span>{fmt(recurringTotal)}/mo recurring</span>}
              {recurringEmps.length > 0 && oneTimeEmps.length > 0 && <span style={{ color: '#cbd5e1' }}> · </span>}
              {oneTimeEmps.length > 0 && <span>{fmt(oneTimeTotal)} one-time</span>}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {recurringEmps.length > 0 && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '5px 11px', borderRadius: 7, background: '#eef2ff', border: '1px solid #c7d2fe', color: '#4338ca', fontSize: 13, fontWeight: 600 }}>
              ↻ {recurringEmps.length} Recurring
            </span>
          )}
          {oneTimeEmps.length > 0 && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '5px 11px', borderRadius: 7, background: '#fffbeb', border: '1px solid #fde68a', color: '#b45309', fontSize: 13, fontWeight: 600 }}>
              ⚡ {oneTimeEmps.length} One-Time
            </span>
          )}
          <span style={{ width: 28, height: 28, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: '#94a3b8', fontSize: 12, transition: 'transform 0.2s', transform: open ? 'rotate(0deg)' : 'rotate(-90deg)' }}>▼</span>
        </div>
      </div>

      {open && (
        <>
          {recurringEmps.length > 0 && allYears.map(year => {
            const activeEmps = recurringEmps.filter(emp => getEmployeeYears(emp).includes(year))
            if (activeEmps.length === 0) return null
            return (
              <RecurringYearTable
                key={year} year={year} activeEmps={activeEmps} monthData={monthData}
                editing={editing} editVal={editVal} inputRef={inputRef}
                setEditVal={setEditVal} handleEditStart={handleEditStart}
                handleEditCommit={handleEditCommit} setEditing={setEditing}
                savingCell={savingCell} onDeleteRequest={onDeleteRequest}
                onAmountOverrideRequest={onAmountOverrideRequest}
                onCarryForwardRequest={onCarryForwardRequest}
                savingCarryForwardId={savingCarryForwardId}
                onConvertRequest={onConvertRequest}
                savingConvertId={savingConvertId}
                onCategoryChange={onCategoryChange}
                savingCategoryId={savingCategoryId}
              />
            )
          })}

          {oneTimeEmps.length > 0 && (
            <OneTimeExpensesTable
              expenses={oneTimeEmps}
              period={oneTimePeriod}
              onPeriodChange={setOneTimePeriod}
              onDeleteRequest={onDeleteRequest}
              onEditRequest={onEditRequest}
              onCategoryChange={onCategoryChange}
              savingCategoryId={savingCategoryId}
            />
          )}

          {totalCount === 0 && (
            <p style={{ color: '#94a3b8', fontSize: 13, textAlign: 'center', padding: '20px 0', fontFamily: LG_FONT }}>No expenses in this group.</p>
          )}
        </>
      )}
    </div>
  )
})

// ─── Month Picker Dropdown ────────────────────────────────────────────────────
const FY_MONTH_INDICES = FY_MONTHS.map(m => MONTHS.indexOf(m))

const MonthPickerDropdown = memo(function MonthPickerDropdown({ onSelect }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const currentMonth = new Date().getMonth()

  useEffect(() => {
    const handler = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  return (
    <div ref={ref} style={{ position: 'relative', display: 'inline-block', flexShrink: 0 }}>
      <button
        onClick={() => setOpen(p => !p)}
        style={{
          display: 'inline-flex', alignItems: 'center', gap: 7,
          padding: '8px 14px', borderRadius: 10,
          border: '1px solid #e2e8f0',
          background: open ? '#f8fafc' : '#ffffff',
          color: '#334155', fontFamily: "'Inter', sans-serif",
          fontSize: 13.5, fontWeight: 600, cursor: 'pointer',
          transition: 'all 0.15s', whiteSpace: 'nowrap', flexShrink: 0,
          boxShadow: open ? '0 3px 12px rgba(16,24,40,0.1)' : 'none',
        }}
      >
        <span style={{ fontSize: 14 }}>📅</span>
        Month View
        <span style={{ fontSize: 9, color: '#9ca3af', display: 'inline-block', transform: open ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.15s' }}>▼</span>
      </button>

      {open && (
        <div className="emp-dropdown-menu" style={{
          position: 'absolute', top: 'calc(100% + 8px)', right: 0, zIndex: 200,
          background: '#ffffff', border: '1px solid #ececec', borderRadius: 14,
          boxShadow: '0 12px 40px rgba(16,24,40,0.16)', overflow: 'hidden',
          minWidth: 220, fontFamily: "'Inter', sans-serif",
        }}>
          <div style={{ padding: '10px 16px 8px', borderBottom: '1px solid #f1f1f1', fontSize: 10.5, color: '#9ca3af', letterSpacing: 0.3, fontWeight: 500 }}>
            View by Month
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 0 }}>
            {FY_MONTHS.map((m, pos) => {
              const i = FY_MONTH_INDICES[pos]
              const isCurrentMonth = i === currentMonth
              return (
                <div
                  key={m}
                  onClick={() => { onSelect(i); setOpen(false) }}
                  style={{
                    padding: '10px 8px', textAlign: 'center', cursor: 'pointer',
                    fontSize: 12, fontWeight: isCurrentMonth ? 600 : 400,
                    color: isCurrentMonth ? '#4338ca' : '#374151',
                    background: isCurrentMonth ? '#eef2ff' : 'transparent',
                    borderRight: (pos % 3 !== 2) ? '1px solid #f4f4f5' : 'none',
                    borderBottom: pos < 9 ? '1px solid #f4f4f5' : 'none',
                    transition: 'background 0.1s',
                    position: 'relative',
                  }}
                  onMouseEnter={e => { if (!isCurrentMonth) e.currentTarget.style.background = '#fafafa' }}
                  onMouseLeave={e => { if (!isCurrentMonth) e.currentTarget.style.background = 'transparent' }}
                >
                  {m}
                  {isCurrentMonth && (
                    <div style={{ position: 'absolute', bottom: 4, left: '50%', transform: 'translateX(-50%)', width: 4, height: 4, borderRadius: '50%', background: '#4f46e5' }} />
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
})



// ─── Global CSS ───────────────────────────────────────────────────────────────
const GLOBAL_STYLES = `
  @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
  * { box-sizing: border-box; }

  /* ── FY ledger matrix ── */
  .emp-table-scroll { overflow-x: auto; background: #ffffff; }
  .emp-table-scroll::-webkit-scrollbar { height: 6px; }
  .emp-table-scroll::-webkit-scrollbar-track { background: #f1f5f9; border-radius: 4px; }
  .emp-table-scroll::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 4px; }
  .emp-table-scroll::-webkit-scrollbar-thumb:hover { background: #94a3b8; }
  .emp-table { border-collapse: separate; border-spacing: 0; white-space: nowrap; width: 100%; font-family: 'Inter', sans-serif; font-size: 13px; }
  .emp-table td, .emp-table th { font-variant-numeric: tabular-nums; }

  .col-name { position: sticky; left: 0; z-index: 3; background: #ffffff; min-width: 240px; max-width: 280px; border-right: 1px solid #e2e8f0; }
  .col-name.head { background: #f8fafc; z-index: 4; padding: 12px 18px; text-align: left; font-size: 13px; font-weight: 600; color: #334155; border-bottom: 1px solid #e2e8f0; }

  .th-month { background: rgba(248,250,252,0.6); color: #334155; text-align: center; font-size: 13px; font-weight: 600; padding: 12px 8px; border-right: 1px solid #e2e8f0; border-bottom: 1px solid #e2e8f0; min-width: 150px; }
  .th-month.inactive-head { color: #cbd5e1; }
  .th-month.is-current { background: #eef2ff; color: #3730a3; }
  .th-month.th-total-head { background: #eef2ff; color: #4338ca; min-width: 200px; border-right: none; }

  .th-sub { text-align: center; font-size: 12px; font-weight: 500; padding: 7px 8px; border-bottom: 1px solid #e2e8f0; background: #ffffff; min-width: 75px; }
  .th-sub.amt  { color: rgba(180,83,9,0.85); }
  .th-sub.paid { color: rgba(4,120,87,0.85); border-right: 1px solid #e2e8f0; }
  .th-sub.is-current { background: rgba(238,242,255,0.55); }
  .th-sub.amt.amt-edit-mode { color: #4f46e5; background: #eef2ff; }
  .th-sub.th-total-sub { background: #f8fafc; min-width: 100px; }

  tr.data-row td { transition: background 0.12s; }
  tr.data-row:hover td        { background: rgba(248,250,252,0.9) !important; }
  tr.data-row:hover .col-name { background: #f8fafc !important; }
  .td-emp { padding: 12px 16px 12px 18px; border-bottom: 1px solid #f1f5f9; vertical-align: middle; }

  .td-amt { text-align: center; padding: 11px 8px; font-size: 13px; font-weight: 600; color: #1e293b; border-bottom: 1px solid #f1f5f9; vertical-align: middle; }
  .td-amt.td-amt-editable { cursor: pointer; }
  .td-amt.td-amt-editable:hover { background: #eef2ff !important; color: #4338ca !important; outline: 1.5px solid #c7d2fe; outline-offset: -1.5px; }
  .td-amt.td-amt-overridden { color: #4338ca; font-weight: 700; }
  .td-amt.is-current, .td-paid.is-current, .td-inactive.is-current { background: rgba(238,242,255,0.55); }

  .td-paid { text-align: center; padding: 11px 8px; font-size: 13px; font-weight: 500; color: #059669; border-bottom: 1px solid #f1f5f9; border-right: 1px solid #e2e8f0; cursor: pointer; vertical-align: middle; }
  .td-paid:hover { background: #ecfdf5 !important; }
  .td-paid.has-carry { color: #d97706; }
  .td-paid.saving { opacity: 0.5; cursor: wait; }
  .td-inactive { background: #ffffff; color: #cbd5e1; text-align: center; font-size: 13px; font-weight: 500; border-bottom: 1px solid #f1f5f9; padding: 12px 8px; }
  .td-inactive.td-inactive-end { border-right: 1px solid #e2e8f0; }

  .carry-note { font-size: 10.5px; font-weight: 500; color: #d97706; margin-top: 3px; }
  .carry-note.credit { color: #059669; }
  .carry-badge  { display: inline-block; margin-top: 3px; background: #fffbeb; border: 1px solid #fde68a; border-radius: 5px; padding: 1px 6px; font-size: 10.5px; font-weight: 600; color: #b45309; }
  .credit-badge { display: inline-block; margin-top: 3px; background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 5px; padding: 1px 6px; font-size: 10.5px; font-weight: 600; color: #047857; }
  .saving-badge { display: inline-block; margin-top: 3px; background: #eef2ff; border: 1px solid #e0e7ff; border-radius: 5px; padding: 1px 6px; font-size: 10.5px; color: #4338ca; }
  .edit-inp { width: 92px; background: #ffffff; border: 1px solid #4f46e5; border-radius: 7px; padding: 4px 8px; font-variant-numeric: tabular-nums; font-size: 13px; color: #0f172a; outline: none; text-align: center; box-shadow: 0 0 0 3px rgba(79,70,229,0.12); }

  .td-total-paid { text-align: center; padding: 11px 12px; font-size: 13px; font-weight: 700; color: #059669; border-bottom: 1px solid #f1f5f9; border-right: 1px solid #e2e8f0; background: #f0fdf4; }
  .td-total-amt  { text-align: center; padding: 11px 12px; font-size: 13px; font-weight: 600; color: #64748b; border-bottom: 1px solid #f1f5f9; background: #f8fafc; }

  tr.footer-row td { background: #f8fafc; border-top: 1px solid #e2e8f0; font-size: 13px; font-weight: 700; text-align: center; padding: 13px 8px; color: #334155; }
  tr.footer-row td.col-name { padding-left: 18px; }
  tr.footer-row td.ft-amt  { color: #b45309; }
  tr.footer-row td.ft-paid { color: #059669; border-right: 1px solid #e2e8f0; }
  tr.footer-row td.ft-amt.is-current  { background: rgba(238,242,255,0.8); color: #4338ca; }
  tr.footer-row td.ft-paid.is-current { background: rgba(238,242,255,0.8); border-right-color: #c7d2fe; }

  /* ── Recurring table: line-item look ── */
  .ry-legend { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; color: #64748b; margin-right: 4px; }
  .ry-legend i { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
  .ry-dots { width: 34px; height: 34px; border-radius: 9px; border: 1px solid #e2e8f0; background: #fff; color: #475569; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; transition: all 0.13s; }
  .ry-dots:hover, .ry-dots.open { background: #eef2ff; border-color: #c7d2fe; color: #4338ca; }
  .ry-menu { position: absolute; right: 0; top: calc(100% + 6px); z-index: 120; width: 268px; background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 6px; box-shadow: 0 16px 40px rgba(15,23,42,0.16); font-family: 'Inter', sans-serif; }
  .ry-menu-head { font-size: 10.5px; font-weight: 700; letter-spacing: 0.6px; text-transform: uppercase; color: #94a3b8; padding: 6px 10px 8px; border-bottom: 1px solid #f1f5f9; margin-bottom: 4px; }
  .ry-menu-item { width: 100%; display: flex; align-items: flex-start; gap: 10px; padding: 9px 10px; border: none; background: none; border-radius: 10px; cursor: pointer; text-align: left; font-family: inherit; }
  .ry-menu-item:hover { background: #f8fafc; }
  .ry-menu-item.on { background: #eef2ff; }
  .ry-menu-item .ic { width: 20px; text-align: center; font-size: 14px; margin-top: 1px; }
  .ry-menu-item .txt { flex: 1; font-size: 13.5px; font-weight: 600; color: #0f172a; }
  .ry-menu-item .txt small { display: block; font-size: 11.5px; font-weight: 500; color: #64748b; margin-top: 2px; }
  .ry-menu-item .chk { color: #4338ca; font-weight: 700; }

  .emp-table .col-name.ry-head { font-size: 11px; font-weight: 700; letter-spacing: 0.8px; text-transform: uppercase; color: #6366f1; background: #f5f6ff; }
  .emp-table .th-month { font-size: 11.5px; font-weight: 700; letter-spacing: 0.8px; text-transform: uppercase; color: #6366f1; background: #f8faff; min-width: 140px; }
  .emp-table .th-month.inactive-head { color: #cbd5e1; }
  .emp-table .th-month.is-current { background: #eef2ff; color: #3730a3; }
  .emp-table .th-sub { font-size: 10px; font-weight: 600; letter-spacing: 0.4px; text-transform: uppercase; padding: 5px 8px; background: #f8faff; }
  .emp-table .th-sub.amt { color: #d97706; }
  .emp-table .th-sub.paid { color: #4338ca; }
  .emp-table tr.data-row td { padding-top: 16px; padding-bottom: 16px; }
  .emp-table .td-amt { color: #d97706; font-weight: 600; font-size: 12.5px; }
  .emp-table .td-amt.td-amt-overridden { color: #b45309; }
  .emp-table .td-paid { color: #4338ca; font-weight: 700; font-size: 13px; }
  .emp-table .td-paid:hover { background: #eef2ff !important; box-shadow: inset 0 0 0 1.5px #c7d2fe; }
  .emp-table .td-paid.has-carry { color: #b45309; }
  .emp-table .edit-inp { border: 1.5px solid #4338ca; border-radius: 9px; font-weight: 700; color: #3730a3; box-shadow: 0 0 0 4px rgba(67,56,202,0.12); }
  .emp-table tr.footer-row td.ft-amt { color: #d97706; }
  .emp-table tr.footer-row td.ft-paid { color: #4338ca; }

  .ry-summary {
    display: flex; align-items: center; flex-wrap: wrap; gap: 8px 0; padding: 20px 10px; color: #fff;
    background: linear-gradient(100deg, #3730a3 0%, #4338ca 55%, #4f46e5 100%);
  }
  .ry-sum-item { flex: 0 1 auto; padding: 2px 26px; border-right: 1px solid rgba(255,255,255,0.18); }
  .ry-sum-item:nth-of-type(3) { border-right: none; }
  .ry-sum-lbl { font-size: 10.5px; font-weight: 700; letter-spacing: 1px; text-transform: uppercase; color: #c7d2fe; }
  .ry-sum-val { font-size: 22px; font-weight: 800; letter-spacing: -0.4px; margin-top: 4px; font-variant-numeric: tabular-nums; }
  .ry-sum-val.green { color: #a7f3d0; } .ry-sum-val.amber { color: #fcd34d; }
  .ry-sum-pills { margin-left: auto; display: flex; flex-wrap: wrap; gap: 8px; padding: 0 16px; justify-content: flex-end; }
  .ry-sum-pill { display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px; border-radius: 999px; font-size: 11px; font-weight: 700; letter-spacing: 0.5px; text-transform: uppercase; background: rgba(255,255,255,0.12); border: 1px solid rgba(255,255,255,0.22); color: #e0e7ff; white-space: nowrap; }
  .ry-sum-pill i { width: 7px; height: 7px; border-radius: 50%; background: #6ee7b7; display: inline-block; }
  .ry-sum-pill.on { background: rgba(252,211,77,0.18); border-color: rgba(252,211,77,0.45); color: #fde68a; }
  @media (max-width: 720px) { .ry-sum-item { flex-basis: 100%; border-right: none; padding: 6px 18px; } .ry-sum-pills { margin-left: 0; justify-content: flex-start; } .ry-legend { display: none; } }

  tr.lg-row:hover td { background: rgba(248,250,252,0.9); }

  .add-expense-btn { display: inline-flex; align-items: center; gap: 7px; padding: 8px 16px; border-radius: 10px; border: none; background: #0f172a; color: #fff; font-family: 'Inter', sans-serif; font-size: 13.5px; font-weight: 600; cursor: pointer; transition: background 0.15s, transform 0.12s; white-space: nowrap; flex-shrink: 0; box-shadow: 0 1px 2px rgba(15,23,42,0.15); }
  .add-expense-btn:hover  { background: #000; transform: translateY(-1px); }
  .add-expense-btn:active { transform: translateY(0); }
  .add-expense-btn-icon { font-size: 16px; line-height: 1; font-weight: 500; }
  ::-webkit-scrollbar { height: 6px; }
  ::-webkit-scrollbar-track { background: #f1f5f9; }
  ::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 3px; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @keyframes mvFade { from { opacity: 0 } to { opacity: 1 } }
  @keyframes mvPop { from { opacity: 0; transform: translateY(8px) scale(0.98) } to { opacity: 1; transform: none } }

  @media (max-width: 640px) {
    .col-name { min-width: 155px; max-width: 175px; }
    .col-name.head { padding: 10px 12px; }
    .td-emp { padding: 10px 10px 10px 12px; }
    .emp-page-actions { width: 100%; display: grid !important; grid-template-columns: 1fr 1fr; gap: 8px !important; }
    .emp-page-actions .add-expense-btn { grid-column: 1 / -1; justify-content: center; min-height: 42px; }
    .emp-page-actions > div { width: 100%; }
    .emp-page-actions > div > button { width: 100%; justify-content: space-between; min-height: 40px; }
    .emp-dropdown-menu { left: 0 !important; right: auto !important; max-width: calc(100vw - 28px); }
    .emp-kpi-pills { align-items: flex-start !important; flex-direction: row !important; flex-wrap: wrap; width: 100%; }
  }
`

if (typeof document !== 'undefined') {
  // Always refresh the text so style changes apply without a hard reload.
  let style = document.getElementById('employee-table-styles')
  if (!style) {
    style = document.createElement('style')
    style.id = 'employee-table-styles'
    document.head.appendChild(style)
  }
  style.textContent = GLOBAL_STYLES
}

// ─── Main component ───────────────────────────────────────────────────────────
const EmployeeTable = () => {
  const navigate = useNavigate()
  const { getToken } = useAuth()

  // Every request carries the Clerk sign-in token — the server requires it
  // (server.js: requireAuth + requireAdmin on /api/employee and /api/budget).
  const api = useCallback(async (path, options = {}) => {
    const token = await getToken()
    return fetch(`${API_BASE}${path}`, {
      ...options,
      headers: { ...(options.headers || {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    })
  }, [getToken])

  const [allExpenses,        setAllExpenses]        = useState([])
  const [monthData,          setMonthData]          = useState({})
  const [loading,            setLoading]            = useState(true)
  const [error,              setError]              = useState(null)
  const [savingCell,         setSavingCell]         = useState(null)
  const [editing,            setEditing]            = useState(null)
  const [editVal,            setEditVal]            = useState('')
  const inputRef = useRef(null)

  const [deleteTarget,       setDeleteTarget]       = useState(null)
  const [deleting,           setDeleting]           = useState(false)
  const [monthViewIndex,     setMonthViewIndex]     = useState(() => new Date().getMonth())

  const [overrideTarget,     setOverrideTarget]     = useState(null)
  const [savingOverride,     setSavingOverride]     = useState(false)

  const [savingCarryForwardId, setSavingCarryForwardId] = useState(null)
  const [carryForwardTarget,   setCarryForwardTarget]   = useState(null)

  const [convertTarget,      setConvertTarget]      = useState(null)
  const [savingConvertId,    setSavingConvertId]    = useState(null)

  const [editOneTimeTarget,  setEditOneTimeTarget]  = useState(null)
  const [savingEditOneTime,  setSavingEditOneTime]  = useState(false)

  const [savingPaidId, setSavingPaidId] = useState(null)
  const prePaidRef = useRef({})   // key: `${realId}::${calYr}::${month}` -> previous paid

  const [categoryFilter, setCategoryFilter] = useState('all')
  const [savingCategoryId, setSavingCategoryId] = useState(null)
  
  const [budgets, setBudgets] = useState([])
  const [transfers, setTransfers] = useState([])
    const [ledger, setLedger] = useState([])
  
  const [borrows, setBorrows] = useState([])
  const [lendings, setLendings] = useState([])


  const visibleExpenses = useMemo(() => {
    if (categoryFilter === 'all') return allExpenses
    return allExpenses.filter(e => (e.category || 'Office') === categoryFilter)
  }, [allExpenses, categoryFilter])

  const mergedRecurring = useMemo(
    () => mergeRecurringByName(visibleExpenses.filter(e => e.type === 'recurring')),
    [visibleExpenses]
  )

  const mergedById = useMemo(() => {
    const map = {}
    mergedRecurring.forEach(m => { map[m._id] = m })
    return map
  }, [mergedRecurring])

  const buildAllMonthData = useCallback((mergedList) => {
    const initial = {}
    mergedList.forEach(emp => {
      Object.assign(initial, buildChainedYears(emp))
    })
    return initial
  }, [])

  useEffect(() => {
    setMonthData(buildAllMonthData(mergedRecurring))
  }, [mergedRecurring, buildAllMonthData])

  useEffect(() => {
    const fetchExpenses = async () => {
      try {
        const cachedData = sessionStorage.getItem(CACHE_KEY)
        if (cachedData) {
          setAllExpenses(JSON.parse(cachedData))
          setLoading(false)
        }
        const res  = await api(`/employee/all`)
        const data = await res.json()
        if (!res.ok || !Array.isArray(data)) throw new Error(data?.message || data?.error || `Server responded ${res.status}`)
        sessionStorage.setItem(CACHE_KEY, JSON.stringify(data))
        setAllExpenses(data)
      } catch (err) {
        setError('Failed to fetch expenses')
      } finally {
        setLoading(false)
      }
    }
    fetchExpenses()
  }, [])

 useEffect(() => {
    const fetchBudgets = async () => {
      try {
        const [bRes, tRes, lRes] = await Promise.all([
          api(`/budget/all`),
          api(`/budget/transfers`),
          api(`/budget/ledger`),
        ])
        const bData = await bRes.json()
        const tData = await tRes.json()
        const lData = await lRes.json()
        ;[['budgets', bRes, bData], ['transfers', tRes, tData], ['ledger', lRes, lData]].forEach(([what, r, d]) => {
          if (!r.ok || !Array.isArray(d)) console.error(`Could not load ${what} (${r.status}):`, d)
        })
        setBudgets(Array.isArray(bData) ? bData : [])
        setTransfers(Array.isArray(tData) ? tData : [])
        setLedger(Array.isArray(lData) ? lData : [])
      } catch (err) {
        console.error('Failed to fetch budgets/transfers/ledger:', err)
      }
    }
    fetchBudgets()
  }, [])


  useEffect(() => {
    const fetchLoans = async () => {
      try {
        const [bRes, lRes] = await Promise.all([
          api(`/borrow`),
          api(`/lending`),
        ])
        const bData = await bRes.json()
        const lData = await lRes.json()
        setBorrows(Array.isArray(bData) ? bData : [])
        setLendings(Array.isArray(lData) ? lData : [])
      } catch (err) {
        console.error('Failed to fetch borrows/lendings:', err)
      }
    }
    fetchLoans()
  }, [])

  const resolveRealId = useCallback((mergedId, month, year) => {
    const merged = mergedById[mergedId]
    if (!merged) return mergedId
    const monthIdx = MONTHS.indexOf(month)
    const calYr = calYearForFYMonth(year, month)
    const rec = resolveRecordForMonth(merged, monthIdx, calYr)
    return rec?._id || null
  }, [mergedById])

  const handleEditStart = useCallback((empId, month, year, currentPaid) => {
    setEditing({ empId, month, year })
    setEditVal(String(currentPaid))
    setTimeout(() => { inputRef.current?.focus(); inputRef.current?.select() }, 20)
  }, [])

  const handleEditCommit = useCallback(async () => {
    if (!editing) return
    const { empId, month, year } = editing
    const newVal = Math.max(0, parseInt(editVal) || 0)
    const calYr  = calYearForFYMonth(year, month)

    const realId = resolveRealId(empId, month, year)
    setEditing(null)
    if (!realId) return

    setAllExpenses(exps => {
      const updatedExps = exps.map(e => {
        if (e._id !== realId) return e
        const existingPaymentIdx = (e.payments || []).findIndex(p => p.year === calYr && p.month === month)
        const updatedPayments = [...(e.payments || [])]
        if (existingPaymentIdx > -1) {
          updatedPayments[existingPaymentIdx] = { ...updatedPayments[existingPaymentIdx], paid: newVal }
        } else {
          updatedPayments.push({ year: calYr, month, paid: newVal })
        }
        return { ...e, payments: updatedPayments }
      })
      sessionStorage.setItem(CACHE_KEY, JSON.stringify(updatedExps))
      return updatedExps
    })

    setSavingCell({ empId, month, year })
    api(`/employee/update-payment/${realId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ year: calYr, month, paid: newVal }),
    }).catch(err => console.error('Failed to save payment:', err)).finally(() => setSavingCell(null))
  }, [editing, editVal, resolveRealId])

  const handleAmountOverrideRequest = useCallback((emp, month, year, currentAmt) => {
    setOverrideTarget({ emp, month, year, currentAmt })
  }, [])

const writePayment = useCallback(async (realId, calYr, monthName, poolPaid, source) => {
    const src = source || 'Office'
    const payVal = Math.max(0, parseInt(poolPaid) || 0)
    setAllExpenses(exps => {
      const updated = exps.map(e => {
        if (e._id !== realId) return e
        const payments = [...(e.payments || [])]
        const idx = payments.findIndex(p => p.year === calYr && p.month === monthName)
        if (idx > -1) {
          const cur = payments[idx]
          const splits = (Array.isArray(cur.splits) && cur.splits.length > 0)
            ? cur.splits.map(s => ({ ...s }))
            : (cur.paid > 0 ? [{ paid: cur.paid, source: cur.source || 'Office' }] : [])
          const sIdx = splits.findIndex(s => (s.source || 'Office') === src)
          if (payVal <= 0) { if (sIdx > -1) splits.splice(sIdx, 1) }
          else if (sIdx > -1) splits[sIdx].paid = payVal
          else splits.push({ paid: payVal, source: src })
          const total = splits.reduce((s, x) => s + (x.paid || 0), 0)
          payments[idx] = { ...cur, paid: total, source: src, splits }
        } else if (payVal > 0) {
          payments.push({ year: calYr, month: monthName, paid: payVal, source: src, splits: [{ paid: payVal, source: src }] })
        }
        return { ...e, payments }
      })
      sessionStorage.setItem(CACHE_KEY, JSON.stringify(updated))
      return updated
    })
    try {
      const res = await api(`/employee/update-payment/${realId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year: calYr, month: monthName, paid: payVal, source: src }),
      })
      if (!res.ok) throw new Error(`Server responded ${res.status}`)
    } catch (err) {
      console.error('Failed to save payment:', err)
    }
  }, [])

const payOneTime = useCallback(async (realId, paid, source) => {
    setAllExpenses(exps => {
      const updated = exps.map(e => {
        if (e._id !== realId) return e
        return { ...e, otPaid: paid, otSource: source || e.otSource || 'Office' }
      })
      sessionStorage.setItem(CACHE_KEY, JSON.stringify(updated))
      return updated
    })
    try {
      const res = await api(`/employee/pay-onetime/${realId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paid, source }),
      })
      if (!res.ok) throw new Error(`Server responded ${res.status}`)
    } catch (err) {
      console.error('Failed to save one-time payment:', err)
    }
  }, [])


const handleMarkPaid = useCallback((row, source) => {
    // ── One-time expenses ──
    if (row.kind === 'one-time') {
      if (!row._realId) return
      const nextPaid = !row._isPaid
      const src = source || row._paySource || 'Office'
      setSavingPaidId(row._id)
      payOneTime(row._realId, nextPaid, src)
        .finally(() => setSavingPaidId(null))
      return
    }

    // ── Recurring expenses ──
    if (row.kind !== 'recurring' || !row._realId) return
    const poolPaid = source === 'Home' ? (row._paidHome || 0) : (row._paidOffice || 0)
    if (poolPaid > 0) {
      setSavingPaidId(row._id)
      writePayment(row._realId, row._calYr, row._monthName, 0, source)
        .finally(() => setSavingPaidId(null))
    } else {
      const addAmount = Math.max(0, row.due || 0)
      if (addAmount <= 0) return
      setSavingPaidId(row._id)
      writePayment(row._realId, row._calYr, row._monthName, addAmount, source)
        .finally(() => setSavingPaidId(null))
    }
  }, [writePayment, payOneTime])



 
  const handleMonthPaidEdit = useCallback(async (row, newPaid) => {
    if (row.kind !== 'recurring' || !row._realId) return
    const val = Math.max(0, parseInt(newPaid) || 0)
    await writePayment(row._realId, row._calYr, row._monthName, val)
  }, [writePayment])

  const handleAddAmount = useCallback(async ({ expenseName, amount, expenseType, category, monthName, calYr }) => {
    const monthIdx = MONTHS.indexOf(monthName)
    // Date it to the 1st of the viewed month (noon avoids IST→UTC day drift)
    const date = new Date(Date.UTC(calYr, monthIdx, 1, 12, 0, 0)).toISOString()
    const payload = { expenseName, amount, expenseType, category, type: 'one-time', date }

    try {
      const res = await api(`/employee/add`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) throw new Error(`Server responded ${res.status}`)
      const data = await res.json()
      const newRec = data?.employee || data
      setAllExpenses(prev => {
        const updated = [...prev, newRec]
        sessionStorage.setItem(CACHE_KEY, JSON.stringify(updated))
        return updated
      })
    } catch (err) {
      console.error('Failed to add amount:', err)
    }
  }, [])

  const handleMonthAmountEdit = useCallback(async (row, newAmount) => {
    if (row.kind !== 'recurring' || !row._realId) return
    const amt = parseInt(newAmount)
    if (isNaN(amt) || amt <= 0) return
    const { _realId: realId, _calYr: calYr, _monthName: monthName } = row

    setAllExpenses(prev => {
      const updated = prev.map(e => {
        if (e._id !== realId) return e
        const overrides = [...(e.amountOverrides || [])]
        const idx = overrides.findIndex(ov => ov.year === calYr && ov.month === monthName)
        if (idx > -1) overrides[idx] = { year: calYr, month: monthName, amount: amt }
        else overrides.push({ year: calYr, month: monthName, amount: amt })
        return { ...e, amountOverrides: overrides }
      })
      sessionStorage.setItem(CACHE_KEY, JSON.stringify(updated))
      return updated
    })

    try {
      const res = await api(`/employee/update-amount-override/${realId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year: calYr, month: monthName, amount: amt }),
      })
      if (!res.ok) throw new Error(`Server responded ${res.status}`)
    } catch (err) {
      console.error('Failed to save amount override:', err)
    }
  }, [])

  // Put the server's saved Budget doc into state (replaces the optimistic copy)
  const storeBudget = useCallback((saved, fyStartYear, month) => {
    if (!saved) return
    setBudgets(prev => {
      const idx = prev.findIndex(b => Number(b.fyStartYear) === Number(fyStartYear) && b.month === month)
      if (idx > -1) { const copy = [...prev]; copy[idx] = saved; return copy }
      return [...prev, saved]
    })
  }, [])

  // ── Add / withdraw on a pool ──
  // Shows the change at once, then keeps the server's saved total. If the save
  // fails, the change is undone and the reason is shown (it used to fail silently).
  const handleAdjustBudget = useCallback(async (fyStartYear, month, year, pool, delta) => {
    const d = Number(delta) || 0
    if (d === 0) return
    const field = pool === 'Home' ? 'homeDeposit' : 'officeDeposit'
    let before = null
    setBudgets(prev => {
      before = prev
      const idx = prev.findIndex(b => Number(b.fyStartYear) === Number(fyStartYear) && b.month === month)
      if (idx > -1) {
        const copy = [...prev]
        copy[idx] = { ...copy[idx], [field]: Math.max(0, (copy[idx][field] || 0) + d), year }
        return copy
      }
      return [...prev, { fyStartYear, month, year, homeDeposit: 0, officeDeposit: 0, [field]: Math.max(0, d) }]
    })
    try {
      const res = await api(`/budget/adjust`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fyStartYear, month, year, pool, delta: d }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || data.message || `Server responded ${res.status}`)
      storeBudget(data.budget, fyStartYear, month)
      if (data.ledger) setLedger(prev => [...prev, data.ledger]) // shows in the pool's ••• history straight away
    } catch (err) {
      console.error('Failed to adjust budget:', err)
      if (before) setBudgets(before)
      window.alert(`Could not save the ${pool} pool amount: ${err.message}`)
    }
  }, [api, storeBudget])

  const handleSetBudget = useCallback(async (fyStartYear, month, year, pool, value) => {
    const val = Math.max(0, parseInt(value) || 0)
    const field = pool === 'Home' ? 'homeDeposit' : 'officeDeposit'
    let before = null
    setBudgets(prev => {
      before = prev
      const idx = prev.findIndex(b => Number(b.fyStartYear) === Number(fyStartYear) && b.month === month)
      if (idx > -1) {
        const copy = [...prev]
        copy[idx] = { ...copy[idx], [field]: val, year }
        return copy
      }
      return [...prev, { fyStartYear, month, year, homeDeposit: 0, officeDeposit: 0, [field]: val }]
    })

    try {
      const res = await api(`/budget/set`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fyStartYear, month, year, [field]: val }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || data.message || `Server responded ${res.status}`)
      storeBudget(data.budget, fyStartYear, month)
    } catch (err) {
      console.error('Failed to save budget:', err)
      if (before) setBudgets(before)
      window.alert(`Could not save the ${pool} pool amount: ${err.message}`)
    }
  }, [api, storeBudget])

  const handleTransfer = useCallback(async (fyStartYear, month, year, from, to, amount) => {
    const amt = Math.max(0, parseInt(amount) || 0)
    if (amt <= 0 || from === to) return
    try {
      const res = await api(`/budget/transfer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fyStartYear, month, year, from, to, amount: amt }),
      })
      if (!res.ok) throw new Error(`Server responded ${res.status}`)
      const data = await res.json()
      if (data?.transfer) setTransfers(prev => [...prev, data.transfer])
    } catch (err) {
      console.error('Failed to transfer:', err)
    }
  }, [])

  const handleDeleteTransfer = useCallback(async (transfer) => {
    // optimistic remove — budget chain recomputes immediately
    const prevTransfers = transfers
    setTransfers(prev => prev.filter(t => t._id !== transfer._id))
    try {
      const res = await api(`/budget/transfer/${transfer._id}`, {
        method: 'DELETE',
      })
      if (!res.ok) throw new Error(`Server responded ${res.status}`)
    } catch (err) {
      console.error('Failed to undo transfer:', err)
      setTransfers(prevTransfers)   // rollback on failure
    }
  }, [transfers])


  const handleAmountOverrideSave = useCallback(async (newAmount) => {
    if (!overrideTarget) return
    const { emp, month, year } = overrideTarget
    const calYr  = calYearForFYMonth(year, month)
    const realId = resolveRealId(emp._id, month, year)
    if (!realId) return
    setSavingOverride(true)
    try {
      await api(
        `/employee/update-amount-override/${realId}`,
        { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ year: calYr, month, amount: newAmount }) }
      )
      setAllExpenses(prev => {
        const updated = prev.map(e => {
          if (e._id !== realId) return e
          const overrides = [...(e.amountOverrides || [])]
          const idx = overrides.findIndex(ov => ov.year === calYr && ov.month === month)
          if (idx > -1) overrides[idx] = { year: calYr, month, amount: newAmount }
          else overrides.push({ year: calYr, month, amount: newAmount })
          return { ...e, amountOverrides: overrides }
        })
        sessionStorage.setItem(CACHE_KEY, JSON.stringify(updated))
        return updated
      })
      setOverrideTarget(null)
    } catch (err) {
      console.error('Failed to save amount override:', err)
    } finally {
      setSavingOverride(false)
    }
  }, [overrideTarget, resolveRealId])

  const handleAmountOverrideRemove = useCallback(async () => {
    if (!overrideTarget) return
    const { emp, month, year } = overrideTarget
    const calYr  = calYearForFYMonth(year, month)
    const realId = resolveRealId(emp._id, month, year)
    if (!realId) return
    setSavingOverride(true)
    try {
      await api(
        `/employee/remove-amount-override/${realId}`,
        { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ year: calYr, month }) }
      )
      setAllExpenses(prev => {
        const updated = prev.map(e => {
          if (e._id !== realId) return e
          const overrides = (e.amountOverrides || []).filter(ov => !(ov.year === calYr && ov.month === month))
          return { ...e, amountOverrides: overrides }
        })
        sessionStorage.setItem(CACHE_KEY, JSON.stringify(updated))
        return updated
      })
      setOverrideTarget(null)
    } catch (err) {
      console.error('Failed to remove amount override:', err)
    } finally {
      setSavingOverride(false)
    }
  }, [overrideTarget, resolveRealId])

  const handleCarryForwardRequest = useCallback((emp) => {
    setCarryForwardTarget(emp)
  }, [])

  const handleCarryForwardConfirm = useCallback(async () => {
    if (!carryForwardTarget) return
    const emp         = carryForwardTarget
    const previousVal = emp.carryForward !== false
    const newVal      = !previousVal
    const today        = new Date()
    const todayFY       = toFYStartYear(today)
    const todayMon      = MONTHS[today.getMonth()]
    const realId         = resolveRealId(emp._id, todayMon, todayFY)
    if (!realId) { setCarryForwardTarget(null); return }

    setSavingCarryForwardId(emp._id)

    setAllExpenses(prev => {
      const updated = prev.map(e => e._id === realId ? { ...e, carryForward: newVal } : e)
      sessionStorage.setItem(CACHE_KEY, JSON.stringify(updated))
      return updated
    })

    try {
      const res = await api(`/employee/update-carry-forward/${realId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ carryForward: newVal }),
      })
      if (!res.ok) throw new Error(`Server responded ${res.status}`)
      const data = await res.json()
      const serverVal = data?.employee?.carryForward ?? data?.carryForward
      const finalVal  = typeof serverVal === 'boolean' ? serverVal : newVal
      setAllExpenses(prev => {
        const updated = prev.map(e => e._id === realId ? { ...e, carryForward: finalVal } : e)
        sessionStorage.setItem(CACHE_KEY, JSON.stringify(updated))
        return updated
      })
    } catch (err) {
      console.error('Failed to update carry-forward:', err)
      setAllExpenses(prev => {
        const rolledBack = prev.map(e => e._id === realId ? { ...e, carryForward: previousVal } : e)
        sessionStorage.setItem(CACHE_KEY, JSON.stringify(rolledBack))
        return rolledBack
      })
    } finally {
      setSavingCarryForwardId(null)
      setCarryForwardTarget(null)
    }
  }, [carryForwardTarget, resolveRealId])

  const handleConvertRequest = useCallback((emp) => {
    setConvertTarget(emp)
  }, [])

  const handleConvertConfirm = useCallback(async (amount, date) => {
    if (!convertTarget) return
    const emp = convertTarget

    let realId = emp._id
    if (emp._merged) {
      const d = new Date(date)
      const rec = resolveRecordForMonth(emp, d.getMonth(), d.getFullYear())
        || emp._records[emp._records.length - 1]
      realId = rec?._id
    }
    if (!realId) { setConvertTarget(null); return }

    setSavingConvertId(emp._id)
    try {
      const res = await api(`/employee/convert-to-onetime/${realId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount, date }),
      })
      if (!res.ok) throw new Error(`Server responded ${res.status}`)
      const data = await res.json()
      const updatedRec = data?.employee

      setAllExpenses(prev => {
        const updated = prev.map(e =>
          e._id === realId
            ? (updatedRec || { ...e, type: 'one-time', amount, date, startDate: undefined, endDate: null, amountOverrides: [], payments: [], carryForward: true })
            : e
        )
        sessionStorage.setItem(CACHE_KEY, JSON.stringify(updated))
        return updated
      })
      setConvertTarget(null)
    } catch (err) {
      console.error('Failed to convert to one-time:', err)
    } finally {
      setSavingConvertId(null)
    }
  }, [convertTarget])

  const handleEditOneTimeRequest = useCallback((expense) => {
    setEditOneTimeTarget(expense)
  }, [])

  const handleEditOneTimeSave = useCallback(async (fields) => {
    if (!editOneTimeTarget) return
    const realId = editOneTimeTarget._id
    setSavingEditOneTime(true)

    setAllExpenses(prev => {
      const updated = prev.map(e => e._id === realId ? { ...e, ...fields } : e)
      sessionStorage.setItem(CACHE_KEY, JSON.stringify(updated))
      return updated
    })

    try {
      const res = await api(`/employee/update-onetime/${realId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fields),
      })
      if (!res.ok) throw new Error(`Server responded ${res.status}`)
      const data = await res.json()
      const updatedRec = data?.employee

      if (updatedRec) {
        setAllExpenses(prev => {
          const updated = prev.map(e => e._id === realId ? updatedRec : e)
          sessionStorage.setItem(CACHE_KEY, JSON.stringify(updated))
          return updated
        })
      }
      setEditOneTimeTarget(null)
    } catch (err) {
      console.error('Failed to edit one-time expense:', err)
      setAllExpenses(prev => {
        const rolledBack = prev.map(e => e._id === realId ? editOneTimeTarget : e)
        sessionStorage.setItem(CACHE_KEY, JSON.stringify(rolledBack))
        return rolledBack
      })
    } finally {
      setSavingEditOneTime(false)
    }
  }, [editOneTimeTarget])

  const handleCategoryChange = useCallback(async (expense, newCategory) => {
    const ids = expense._merged ? expense._records.map(r => r._id) : [expense._id]
    setSavingCategoryId(expense._id)

    setAllExpenses(prev => {
      const updated = prev.map(e => ids.includes(e._id) ? { ...e, category: newCategory } : e)
      sessionStorage.setItem(CACHE_KEY, JSON.stringify(updated))
      return updated
    })

    try {
      if (ids.length > 1) {
        const res = await api(`/employee/update-category-bulk`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids, category: newCategory }),
        })
        if (!res.ok) throw new Error(`Server responded ${res.status}`)
      } else {
        const res = await api(`/employee/update-category/${ids[0]}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ category: newCategory }),
        })
        if (!res.ok) throw new Error(`Server responded ${res.status}`)
      }
    } catch (err) {
      console.error('Failed to update category:', err)
      setAllExpenses(prev => {
        const rolledBack = prev.map(e => {
          if (!ids.includes(e._id)) return e
          const orig = expense._merged
            ? expense._records.find(r => r._id === e._id)
            : expense
          return { ...e, category: orig?.category || 'Office' }
        })
        sessionStorage.setItem(CACHE_KEY, JSON.stringify(rolledBack))
        return rolledBack
      })
    } finally {
      setSavingCategoryId(null)
    }
  }, [])

  const handleDeleteRequest = useCallback((expense) => { setDeleteTarget(expense) }, [])

  const handleDeleteConfirm = useCallback(async () => {
    if (!deleteTarget) return
    setDeleting(true)
    const idsToDelete = deleteTarget._merged
      ? deleteTarget._records.map(r => r._id)
      : [deleteTarget._id]
    try {
      await Promise.all(idsToDelete.map(id =>
        api(`/employee/delete/${id}`, { method: 'DELETE' })
      ))
      setAllExpenses(prev => {
        const remaining = prev.filter(e => !idsToDelete.includes(e._id))
        sessionStorage.setItem(CACHE_KEY, JSON.stringify(remaining))
        return remaining
      })
      setDeleteTarget(null)
    } catch (err) {
      console.error('Failed to delete expense:', err)
    } finally {
      setDeleting(false)
    }
  }, [deleteTarget])

  const handleDeleteCancel = useCallback(() => { if (!deleting) setDeleteTarget(null) }, [deleting])
    
  const { grouped, groupNames, totalRecurring, totalOneTime } = useMemo(() => {
    const oneTime = visibleExpenses.filter(e => e.type === 'one-time')
    const grouped = groupByExpenseType([...mergedRecurring, ...oneTime])
    const groupNames = Object.keys(grouped).sort((a, b) => a.localeCompare(b))
    return {
      grouped,
      groupNames,
      totalRecurring: mergedRecurring.length,
      totalOneTime: oneTime.length,
    }
  }, [visibleExpenses, mergedRecurring])

  // KPI ribbon figures for the current financial year
  const fyKpis = useMemo(() => {
    const today    = new Date()
    const fy       = toFYStartYear(today)
    const curMonth = MONTHS[today.getMonth()]
    let commitment = 0, paid = 0, balance = 0, activeRecurring = 0
    mergedRecurring.forEach(emp => {
      const data = monthData[`${emp._id}_${fy}`]
      if (!data) return
      FY_MONTHS.forEach(m => {
        const c = data[m]
        if (c?.active) { commitment += c.amt || 0; paid += c.paid || 0 }
      })
      const last = [...FY_MONTHS].reverse().find(m => data[m]?.active)
      if (last) balance += Math.max(0, data[last].carry || 0)
      if (data[curMonth]?.active) activeRecurring++
    })
    visibleExpenses.forEach(e => {
      if (e.type !== 'one-time' || !e.date) return
      if (toFYStartYear(parseUTCDate(e.date)) !== fy) return
      commitment += e.amount || 0
      if (e.otPaid) paid += e.amount || 0
      else balance += e.amount || 0
    })
    return { fy, commitment, paid, balance, activeRecurring }
  }, [mergedRecurring, monthData, visibleExpenses])

  if (loading) return (
    <div style={{ padding: 40, display: 'flex', alignItems: 'center', gap: 12, fontFamily: "'Inter', sans-serif", color: '#6b7280', background: '#f7f7f8', minHeight: '100vh' }}>
      <div style={{ width: 22, height: 22, border: '2.5px solid #ececec', borderTopColor: '#18181b', borderRadius: '50%', animation: 'spin 0.7s linear infinite' }} />
      Loading expenses…
    </div>
  )

  if (error) return (
    <div style={{ padding: 40, fontFamily: "'Inter', sans-serif", color: '#dc2626', background: '#f7f7f8', minHeight: '100vh' }}>{error}</div>
  )

  return (
    <div style={{ padding: 'clamp(16px, 2vw, 28px) clamp(14px, 2.2vw, 32px) 60px', background: '#f8fafc', minHeight: '100vh', width: '100%', color: '#1e293b', fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif" }}>
      {deleteTarget && (
        <DeleteModal expense={deleteTarget} onConfirm={handleDeleteConfirm} onCancel={handleDeleteCancel} deleting={deleting} />
      )}
      {monthViewIndex !== null && (
        <MonthViewModal
          monthIndex={monthViewIndex}
          mergedRecurring={mergedRecurring}
          allExpenses={visibleExpenses}
          monthData={monthData}
          onClose={() => setMonthViewIndex(null)}
          onMarkPaid={handleMarkPaid}
          savingPaidId={savingPaidId}
          onPaidEdit={handleMonthPaidEdit}
          onAmountEdit={handleMonthAmountEdit}
          budgets={budgets}
          transfers={transfers}
          borrows={borrows}
          lendings={lendings}
          onSetBudget={handleSetBudget}
          onAdjustBudget={handleAdjustBudget}
          onTransfer={handleTransfer}
          ledger={ledger}
          onAddExpense={() => { setMonthViewIndex(null); navigate('/employee') }}
          onAddAmount={handleAddAmount}
          onDeleteTransfer={handleDeleteTransfer}
          onCategory={() => { setMonthViewIndex(null); navigate('/employeetable') }}
        />
      )}
      {overrideTarget && (
        <AmountOverrideModal
          emp={overrideTarget.emp}
          month={overrideTarget.month}
          year={overrideTarget.year}
          currentAmt={overrideTarget.currentAmt}
          existingOverride={(() => {
            const realId = resolveRealId(overrideTarget.emp._id, overrideTarget.month, overrideTarget.year)
            const calYr  = calYearForFYMonth(overrideTarget.year, overrideTarget.month)
            const rec = allExpenses.find(e => e._id === realId)
            return rec?.amountOverrides?.find(ov => ov.year === calYr && ov.month === overrideTarget.month)
          })()}
          onSave={handleAmountOverrideSave}
          onRemove={handleAmountOverrideRemove}
          onCancel={() => { if (!savingOverride) setOverrideTarget(null) }}
          saving={savingOverride}
        />
      )}
      {carryForwardTarget && (
        <CarryForwardModal
          emp={carryForwardTarget}
          currentlyOn={carryForwardTarget.carryForward !== false}
          onConfirm={handleCarryForwardConfirm}
          onCancel={() => { if (!savingCarryForwardId) setCarryForwardTarget(null) }}
          saving={savingCarryForwardId === carryForwardTarget._id}
        />
      )}
      {convertTarget && (
        <ConvertToOneTimeModal
          emp={convertTarget}
          defaultAmount={convertTarget.amount}
          defaultDate={(() => {
            const d = convertTarget.startDate ? parseUTCDate(convertTarget.startDate) : new Date()
            return d.toISOString().slice(0, 10)
          })()}
          onConfirm={handleConvertConfirm}
          onCancel={() => { if (!savingConvertId) setConvertTarget(null) }}
          saving={savingConvertId === convertTarget._id}
        />
      )}
      {editOneTimeTarget && (
        <EditOneTimeModal
          expense={editOneTimeTarget}
          onSave={handleEditOneTimeSave}
          onCancel={() => { if (!savingEditOneTime) setEditOneTimeTarget(null) }}
          saving={savingEditOneTime}
        />
      )}

      
      {/* ── Page header ──────────────────────────────────────────────────── */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', marginBottom: 22 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 700, letterSpacing: 1.1, textTransform: 'uppercase', color: '#4f46e5' }}>
            <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#4f46e5', display: 'inline-block' }} />
            Expense Tracker / Annual Ledger
          </div>
          <h1 style={{ fontSize: 'clamp(24px, 2.2vw, 30px)', fontWeight: 700, color: '#0f172a', margin: '4px 0 0', letterSpacing: '-0.6px' }}>Expenditure</h1>
          <p style={{ fontSize: 13.5, color: '#64748b', margin: '5px 0 0' }}>
            {groupNames.length} group{groupNames.length !== 1 ? 's' : ''}
            {totalRecurring > 0 && <> · {totalRecurring} recurring</>}
            {totalOneTime > 0 && <> · {totalOneTime} one-time</>}
          </p>
        </div>
        <div className="emp-page-actions" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <CategoryFilterDropdown value={categoryFilter} onChange={setCategoryFilter} />
          <MonthPickerDropdown onSelect={(i) => setMonthViewIndex(i)} />
          <button className="add-expense-btn" onClick={() => navigate('/employee')}>
            <span className="add-expense-btn-icon">+</span>
            Add Expense
          </button>
        </div>
      </div>

      {/* ── KPI ribbon (current FY) ─────────────────────────────────────── */}
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 24, flexWrap: 'wrap',
        background: '#4f46e5', borderRadius: 14, padding: 'clamp(18px, 1.8vw, 26px) clamp(18px, 2vw, 30px)',
        color: '#ffffff', boxShadow: '0 6px 20px rgba(79,70,229,0.22)', marginBottom: 24,
      }}>
        <div style={{ flex: 1, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 18 }}>
          {[
            { label: 'Category Budget / Annual Commitment', value: fyKpis.commitment, color: '#ffffff' },
            { label: 'Spent YTD (Paid)',                     value: fyKpis.paid,       color: '#ffffff' },
            { label: 'Carry-Forward Balance (CF)',           value: fyKpis.balance,    color: fyKpis.balance > 0 ? '#fcd34d' : '#86efac' },
          ].map(k => (
            <div key={k.label}>
              <div style={{ fontSize: 12, fontWeight: 600, letterSpacing: 0.9, textTransform: 'uppercase', color: '#c7d2fe', lineHeight: 1.4 }}>{k.label}</div>
              <div style={{ fontSize: 'clamp(22px, 2vw, 30px)', fontWeight: 700, letterSpacing: '-0.5px', marginTop: 6, fontVariantNumeric: 'tabular-nums', color: k.color }}>{fmt(k.value)}</div>
            </div>
          ))}
        </div>
        <div className="emp-kpi-pills" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 8, flexShrink: 0 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, padding: '5px 13px', borderRadius: 999, fontSize: 11.5, fontWeight: 700, letterSpacing: 0.8, textTransform: 'uppercase', background: 'rgba(99,102,241,0.5)', border: '1px solid rgba(129,140,248,0.45)' }}>
            <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#34d399', display: 'inline-block' }} />
            {fyKpis.activeRecurring} Recurring Active
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', padding: '5px 13px', borderRadius: 999, fontSize: 11.5, fontWeight: 700, letterSpacing: 0.8, textTransform: 'uppercase', background: 'rgba(99,102,241,0.3)', border: '1px solid rgba(129,140,248,0.35)', color: '#e0e7ff' }}>
            {fyLabel(fyKpis.fy)} • {groupNames.length} Group{groupNames.length !== 1 ? 's' : ''}
          </span>
        </div>
      </div>

      {groupNames.length === 0 && (
        <div style={{ textAlign: 'center', padding: '60px 0', color: '#94a3b8', background: '#ffffff', border: '1px dashed #e2e8f0', borderRadius: 14 }}>
          <div style={{ fontSize: 40, marginBottom: 12 }}>📭</div>
          <div style={{ fontSize: 16, fontWeight: 600, color: '#475569' }}>No expenses yet</div>
          <div style={{ fontSize: 13, marginTop: 4 }}>Add your first expense to see it here.</div>
        </div>
      )}

      {groupNames.map((typeName, idx) => {
        const groupExps     = grouped[typeName]
        const recurringEmps = groupExps.filter(e => e.type === 'recurring')
        const oneTimeEmps   = groupExps.filter(e => e.type === 'one-time')
        return (
          <ExpenseTypeGroup
            key={typeName} typeName={typeName}
            recurringEmps={recurringEmps} oneTimeEmps={oneTimeEmps}
            monthData={monthData} editing={editing} editVal={editVal}
            inputRef={inputRef} setEditVal={setEditVal}
            handleEditStart={handleEditStart} handleEditCommit={handleEditCommit}
            setEditing={setEditing} savingCell={savingCell}
            onDeleteRequest={handleDeleteRequest}
            onAmountOverrideRequest={handleAmountOverrideRequest}
            onCarryForwardRequest={handleCarryForwardRequest}
            savingCarryForwardId={savingCarryForwardId}
            onConvertRequest={handleConvertRequest}
            savingConvertId={savingConvertId}
            onEditRequest={handleEditOneTimeRequest}
            onCategoryChange={handleCategoryChange}
            savingCategoryId={savingCategoryId}
            defaultOpen={idx === 0}
          />
        )
      })}

    </div>
  )
}

export default EmployeeTable