import React, { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'

const API_BASE = import.meta.env.VITE_API_BASE || 'http://localhost:5000/api'
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
const fmt = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })

const monthlyPrincipalOf = (r) => {
  const tenure = Number(r.tenure) || 1
  return Number(r.amount) / tenure
}
const monthlyInterestOf = (r) => Number(r.amount) * (Number(r.rateOfInterest) / 100)

const parseDate = (dateStr) => {
  const d = new Date(dateStr)
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
}
          
const toInputDate = (dateStr) => {
  if (!dateStr) return ''
  const d = new Date(dateStr)
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

const monthYearForInstalment = (startDate, i) => {
  const s = parseDate(startDate)
  const total = s.getMonth() + i
  const year = s.getFullYear() + Math.floor(total / 12)
  const monthIdx = ((total % 12) + 12) % 12
  return { monthIdx, year }
}

const paidKey = (year, monthName) => `${year}-${monthName}`

function buildSchedule(record) {
  const tenure = Number(record.tenure) || 0
  const pDue = monthlyPrincipalOf(record)
  const iDue = monthlyInterestOf(record)

  const paidMap = {}
  ;(record.payments || []).forEach(p => {
    paidMap[paidKey(p.year, p.month)] = {
      principalPaid: Number(p.principalPaid) || 0,
      interestPaid: Number(p.interestPaid) || 0,
    }
  })

  const schedule = []
  let pCarry = 0
  let iCarry = 0
  for (let i = 0; i < tenure; i++) {
    const { monthIdx, year } = monthYearForInstalment(record.date, i)
    const monthName = MONTHS[monthIdx]
    const paid = paidMap[paidKey(year, monthName)] || { principalPaid: 0, interestPaid: 0 }

    const principalTotalDue = pDue + pCarry
    const principalEnd = principalTotalDue - paid.principalPaid

    const interestTotalDue = iDue + iCarry
    const interestEnd = interestTotalDue - paid.interestPaid

    schedule.push({
      i, monthIdx, year, monthName,
      principalDue: pDue, principalPaid: paid.principalPaid, principalTotalDue, principalCarry: principalEnd,
      interestDue: iDue, interestPaid: paid.interestPaid, interestTotalDue, interestCarry: interestEnd,
    })

    pCarry = principalEnd
    iCarry = interestEnd
  }
  return schedule
}

function scheduleByYear(schedule) {
  const byYear = {}
  schedule.forEach(cell => {
    if (!byYear[cell.year]) byYear[cell.year] = {}
    byYear[cell.year][cell.monthName] = cell
  })
  return byYear
}

const Borrow = () => {
  const navigate = useNavigate()
  const [records, setRecords] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [toast, setToast] = useState(null)

  const showToast = (type, msg) => {
    setToast({ type, msg })
    setTimeout(() => setToast(null), 3000)
  }

  const [cellEdit, setCellEdit] = useState(null)
  const [cellForm, setCellForm] = useState({ principalPaid: '', interestPaid: '' })
  const [savingCell, setSavingCell] = useState(false)

  const [editRecord, setEditRecord] = useState(null)
  const [form, setForm] = useState({ name: '', amount: '', rateOfInterest: '', tenure: '', date: '' })
  const [savingRecord, setSavingRecord] = useState(false)

  const fetchRecords = async () => {
    setLoading(true)
    setError('')
    try {
      const res = await fetch(`${API_BASE}/borrow`)
      if (!res.ok) throw new Error('Failed to fetch borrow records')
      const data = await res.json()
      setRecords(Array.isArray(data) ? data : [])
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { fetchRecords() }, [])

  const openCellEdit = (record, year, month, cell) => {
    setCellEdit({ record, year, month, cell })
    setCellForm({
      principalPaid: String(cell.principalPaid || 0),
      interestPaid: String(cell.interestPaid || 0),
    })
  }

  const closeCellEdit = () => {
    if (savingCell) return
    setCellEdit(null)
  }

  const setCellField = (key, value) => setCellForm(f => ({ ...f, [key]: value }))

  const handleCellSave = async () => {
    if (!cellEdit) return
    const { record, year, month } = cellEdit
    const principalPaid = Math.max(0, Number(cellForm.principalPaid) || 0)
    const interestPaid = Math.max(0, Number(cellForm.interestPaid) || 0)
    const id = record._id

    setSavingCell(true)
    const prev = records
    setRecords(rs => rs.map(r => {
      if (r._id !== id) return r
      const payments = [...(r.payments || [])]
      const idx = payments.findIndex(p => p.year === year && p.month === month)
      if (idx > -1) payments[idx] = { ...payments[idx], principalPaid, interestPaid }
      else payments.push({ year, month, principalPaid, interestPaid })
      return { ...r, payments }
    }))

    try {
      const res = await fetch(`${API_BASE}/borrow/${id}/update-payment`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year, month, principalPaid, interestPaid }),
      })
      if (!res.ok) throw new Error('Failed to save payment')
      const saved = await res.json()
      setRecords(rs => rs.map(r => (r._id === saved._id ? saved : r)))
      setCellEdit(null)
      showToast('success', 'Payment updated.')
    } catch (err) {
      setRecords(prev)
      showToast('error', err.message || 'Something went wrong.')
    } finally {
      setSavingCell(false)
    }
  }

  const handleDelete = async (id) => {
    if (!window.confirm('Delete this borrow record?')) { return }
    const prev = records
    setRecords(records.filter(r => r._id !== id))
    try {
      const res = await fetch(`${API_BASE}/borrow/${id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('Delete failed')
      showToast('success', 'Borrow record deleted.')
    } catch (err) {
      setRecords(prev)
      showToast('error', err.message || 'Delete failed.')
    }
  }

  const openEditModal = (record) => {
    setEditRecord(record)
    setForm({
      name: record.name || '',
      amount: String(record.amount ?? ''),
      rateOfInterest: String(record.rateOfInterest ?? ''),
      tenure: String(record.tenure ?? ''),
      date: toInputDate(record.date),
    })
  }

  const closeEditModal = () => {
    if (savingRecord) return
    setEditRecord(null)
  }

  const setField = (key, value) => setForm(f => ({ ...f, [key]: value }))

  const handleRecordSave = async () => {
    if (!editRecord) return
    const name = form.name.trim()
    if (!name) { alert('Name is required'); return }
    const amount = Number(form.amount)
    const rateOfInterest = Number(form.rateOfInterest)
    const tenure = Number(form.tenure)
    if (isNaN(amount) || amount < 0) { alert('Enter a valid amount'); return }
    if (isNaN(rateOfInterest) || rateOfInterest < 0) { alert('Enter a valid rate of interest'); return }
    if (isNaN(tenure) || tenure < 1) { alert('Enter a valid tenure (at least 1)'); return }

    const payload = { name, amount, rateOfInterest, tenure }
    if (form.date) payload.date = form.date

    const id = editRecord._id
    setSavingRecord(true)
    const prev = records
    setRecords(rs => rs.map(r => (r._id === id ? { ...r, ...payload } : r)))

    try {
      const res = await fetch(`${API_BASE}/borrow/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) throw new Error('Failed to update record')
      const saved = await res.json()
      setRecords(rs => rs.map(r => (r._id === saved._id ? saved : r)))
      setEditRecord(null)
      showToast('success', 'Borrowing updated.')
    } catch (err) {
      setRecords(prev)
      showToast('error', err.message || 'Something went wrong.')
    } finally {
      setSavingRecord(false)
    }
  }

  const totalBorrowed = records.reduce((s, r) => s + Number(r.amount || 0), 0)

  // ── Split records into interest-bearing vs interest-free ──────────────
  const withInterest = records.filter(r => Number(r.rateOfInterest) > 0)
  const interestFree = records.filter(r => !(Number(r.rateOfInterest) > 0))

  // Build the year groups for a subset. Each group holds the borrowers (columns)
  // active in that year plus their per-month cell map (rows are months).
  const buildYearGroups = (recordSet) => {
    const yearMap = {}
    recordSet.forEach(r => {
      const schedule = buildSchedule(r)
      const byYear = scheduleByYear(schedule)
      const lastCell = schedule[schedule.length - 1]
      const outstanding = lastCell
        ? Math.max(0, lastCell.principalCarry) + Math.max(0, lastCell.interestCarry)
        : 0

      Object.keys(byYear).map(Number).forEach(y => {
        if (!yearMap[y]) yearMap[y] = []
        yearMap[y].push({ record: r, cells: byYear[y], outstanding })
      })
    })

    return Object.keys(yearMap)
      .map(Number)
      .sort((a, b) => a - b)
      .map(year => ({ year, columns: yearMap[year] }))
  }

  const withInterestYearGroups = buildYearGroups(withInterest)
  const interestFreeYearGroups = buildYearGroups(interestFree)

  // Per-borrower totals across the year (used in the Total row at the bottom).
  const colYearTotals = (cells) => {
    const list = Object.values(cells || {})
    let pDue = 0, pPaid = 0, iDue = 0, iPaid = 0
    list.forEach(c => { pDue += c.principalDue; pPaid += c.principalPaid; iDue += c.interestDue; iPaid += c.interestPaid })
    const last = list.slice().sort((a, b) => a.i - b.i)[list.length - 1]
    const outstanding = last ? Math.max(0, last.principalCarry) + Math.max(0, last.interestCarry) : 0
    return { pDue, pPaid, iDue, iPaid, outstanding }
  }

  // ── Transposed table renderer: months = rows, borrowers = columns. ──
  // Each borrowing has two columns: Amount (principal + interest due, incl. carry) and Paid.
  const renderYearGroups = (yearGroups) => (
    yearGroups.map(({ year, columns }) => (
      <div className="bw-card" key={year}>
        <div className="bw-year-head">
          <span className="bw-year-label">{year}</span>
          <span className="bw-year-count">{columns.length} borrowing{columns.length !== 1 ? 's' : ''} active</span>
        </div>
        <div className="bw-scroll">
          <table className="grid">
            <thead>
              <tr>
                <th className="month-head head" rowSpan={2} style={{ position: 'sticky', left: 0 }}>Month</th>
                {columns.map(({ record: r }) => (
                  <th key={r._id} colSpan={2} className="th-borrower borrower-group">
                    <div className="th-borrower-name">{r.name}</div>
                    <div className="th-borrower-meta">
                      {fmt(r.amount)} · {Number(r.rateOfInterest) > 0 ? `${r.rateOfInterest}%/mo` : 'interest-free'} · {r.tenure} mo
                    </div>
                    <div className="th-borrower-actions">
                      <button className="edit-btn" onClick={() => openEditModal(r)}>Edit</button>
                      <button className="del-btn" onClick={() => handleDelete(r._id)}>Delete</button>
                    </div>
                  </th>
                ))}
              </tr>
              <tr>
                {columns.map(({ record: r }) => (
                  <React.Fragment key={r._id}>
                    <th className="th-sub amt borrower-group">Amount</th>
                    <th className="th-sub paid">Paid</th>
                  </React.Fragment>
                ))}
              </tr>
            </thead>
            <tbody>
              {MONTHS.map((m) => {
                const anyActive = columns.some(col => col.cells?.[m])
                // Only show months where at least one borrowing is running
                if (!anyActive) return null
                return (
                  <tr key={m}>
                    <td className="month-cell">{m}</td>
                    {columns.map(({ record: r, cells }) => {
                      const cell = cells?.[m]
                      if (!cell) {
                        return <td key={r._id} className="td-inactive" colSpan={2}>—</td>
                      }
                      const amount = cell.principalTotalDue + cell.interestTotalDue
                      const paid = cell.principalPaid + cell.interestPaid
                      const carry = Math.max(0, cell.principalCarry) + Math.max(0, cell.interestCarry)
                      return (
                        <React.Fragment key={r._id}>
                          <td className="cell amt borrower-group">
                            <div>{fmt(amount)}</div>
                            {carry > 0.005 && <div className="carry">carry {fmt(carry)} →</div>}
                          </td>
                          <td
                            className="cell paid"
                            onClick={() => openCellEdit(r, year, m, cell)}
                            title="Click to record a payment"
                          >
                            {fmt(paid)}
                          </td>
                        </React.Fragment>
                      )
                    })}
                  </tr>
                )
              })}
              {/* Totals row (per borrower, across the year) */}
              <tr className="row-total">
                <td className="month-cell total-month">Total ({year})</td>
                {columns.map(({ record: r, cells, outstanding }) => {
                  const t = colYearTotals(cells)
                  return (
                    <React.Fragment key={r._id}>
                      <td className="cell amt total-cell borrower-group">
                        <div>{fmt(t.pDue + t.iDue)}</div>
                        <div className={`out-badge ${outstanding <= 0.005 ? 'clear' : 'owed'}`}>
                          {outstanding <= 0.005 ? '✓ Cleared' : `Out ${fmt(outstanding)}`}
                        </div>
                      </td>
                      <td className="cell paid total-cell">{fmt(t.pPaid + t.iPaid)}</td>
                    </React.Fragment>
                  )
                })}
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    ))
  )

  // ── KPI banner figures (from the same schedules as the tables) ──
  const kpi = records.reduce((acc, r) => {
    const s = buildSchedule(r)
    const last = s[s.length - 1]
    const out = last ? Math.max(0, last.principalCarry) + Math.max(0, last.interestCarry) : 0
    ;(r.payments || []).forEach(p => {
      acc.pPaid += Number(p.principalPaid) || 0
      acc.iPaid += Number(p.interestPaid) || 0
    })
    acc.outstanding += out
    if (out <= 0.005) acc.cleared++
    return acc
  }, { pPaid: 0, iPaid: 0, outstanding: 0, cleared: 0 })

  return (
    <div className="bw-page">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
        .bw-page, .bw-page *, .bw-ov * { box-sizing: border-box; }
        .bw-page {
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif; color: #0f172a;
          width: 100%; min-height: 100vh; background: #f8fafc;
          padding: clamp(16px,2.2vw,32px) clamp(14px,2.4vw,36px) 60px;
        }

        /* Header */
        .bw-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; margin-bottom: 22px; flex-wrap: wrap; }
        .bw-eyebrow { font-size: 11px; font-weight: 700; letter-spacing: .8px; text-transform: uppercase; color: #4f46e5; margin-bottom: 6px; }
        .bw-eyebrow span { color: #94a3b8; margin: 0 6px; }
        .bw-title { font-size: clamp(24px,2.4vw,32px); font-weight: 800; letter-spacing: -.6px; margin: 0 0 6px; }
        .bw-sub { font-size: 13.5px; color: #64748b; margin: 0; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .bw-personal { display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; border-radius: 999px; background: #eef2ff; border: 1px solid #e0e7ff; color: #4338ca; font-size: 11.5px; font-weight: 600; }
        .add-btn {
          display: inline-flex; align-items: center; gap: 8px; height: 44px; padding: 0 20px; border-radius: 12px; border: none;
          background: #0f172a; color: #fff; font-family: inherit; font-size: 13.5px; font-weight: 600; cursor: pointer;
          box-shadow: 0 6px 16px rgba(15,23,42,.18); transition: all .15s; white-space: nowrap;
        }
        .add-btn:hover { background: #1e293b; transform: translateY(-1px); }

        /* KPI banner */
        .bw-kpi {
          display: flex; align-items: stretch; gap: 0; flex-wrap: wrap; border-radius: 20px; padding: 22px 8px; margin-bottom: 26px;
          background: linear-gradient(90deg,#1e1b4b 0%,#312e81 55%,#3730a3 100%); color: #fff; box-shadow: 0 12px 30px rgba(49,46,129,.25);
        }
        .bw-kpi-item { flex: 1 1 170px; padding: 4px 22px; border-right: 1px solid rgba(255,255,255,.12); }
        .bw-kpi-item:last-of-type { border-right: none; }
        .bw-kpi-lbl { font-size: 10.5px; font-weight: 700; letter-spacing: .8px; text-transform: uppercase; color: #c7d2fe; }
        .bw-kpi-val { font-size: clamp(20px,2vw,26px); font-weight: 800; letter-spacing: -.5px; margin-top: 6px; font-variant-numeric: tabular-nums; }
        .bw-kpi-val.green { color: #86efac; } .bw-kpi-val.amber { color: #fcd34d; }
        .bw-kpi-note { font-size: 11.5px; color: #a5b4fc; margin-top: 3px; }
        .bw-kpi-pills { display: flex; flex-direction: column; justify-content: center; gap: 8px; padding: 0 22px; }
        .bw-kpi-pill { padding: 6px 12px; border-radius: 999px; background: rgba(255,255,255,.1); border: 1px solid rgba(255,255,255,.18); font-size: 12px; font-weight: 600; white-space: nowrap; }

        /* Sections */
        .bw-section-title { display: flex; align-items: center; gap: 10px; font-size: 15px; font-weight: 700; color: #0f172a; margin: 8px 0 14px; }
        .bw-section-title .dot { width: 9px; height: 9px; border-radius: 50%; background: #4f46e5; box-shadow: 0 0 0 4px #e0e7ff; }
        .bw-section-title.free .dot { background: #16a34a; box-shadow: 0 0 0 4px #dcfce7; }
        .bw-section-title .cnt { font-size: 11.5px; font-weight: 700; color: #4338ca; background: #eef2ff; border-radius: 999px; padding: 2px 9px; }
        .bw-section-title.free .cnt { color: #15803d; background: #f0fdf4; }

        .bw-card { margin-bottom: 24px; border-radius: 20px; border: 1px solid #e2e8f0; overflow: hidden; background: #fff; box-shadow: 0 1px 3px rgba(15,23,42,.04); }
        .bw-year-head { display: flex; align-items: center; gap: 12px; padding: 16px 22px; border-bottom: 1px solid #e2e8f0; }
        .bw-year-label { font-size: 18px; font-weight: 800; letter-spacing: -.3px; }
        .bw-year-count { font-size: 12px; font-weight: 600; color: #475569; background: #f1f5f9; border-radius: 999px; padding: 3px 10px; }
        .bw-scroll { overflow-x: auto; }
        .bw-scroll::-webkit-scrollbar { height: 8px; }
        .bw-scroll::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 4px; }
        .bw-page table.grid { border-collapse: collapse; white-space: nowrap; width: 100%; }
        .bw-page .grid th, .bw-page .grid td { border-right: 1px solid #f1f5f9; }

        .month-head {
          position: sticky; left: 0; z-index: 4; background: #f8fafc; color: #64748b; text-align: left; font-size: 10.5px; font-weight: 700;
          letter-spacing: .6px; text-transform: uppercase; padding: 10px 16px; border-right: 1px solid #e2e8f0; border-bottom: 1px solid #e2e8f0; min-width: 104px;
        }
        .month-cell {
          position: sticky; left: 0; z-index: 2; background: #fff; min-width: 104px; border-right: 1px solid #e2e8f0; padding: 10px 16px;
          font-size: 12.5px; font-weight: 700; color: #0f172a; border-bottom: 1px solid #f1f5f9;
        }
        .month-cell.total-month { background: #eef2ff; color: #4338ca; }
        .row-inactive .month-cell { color: #cbd5e1; }

        .th-borrower { background: #f8fafc; text-align: center; padding: 12px 10px; border-bottom: 1px solid #e2e8f0; vertical-align: top; min-width: 140px; }
        .th-borrower-name { font-size: 13px; font-weight: 700; color: #0f172a; white-space: normal; }
        .th-borrower-meta { font-size: 10.5px; color: #64748b; margin-top: 3px; white-space: normal; font-weight: 500; line-height: 1.4; }
        .th-borrower-actions { margin-top: 8px; display: flex; gap: 6px; justify-content: center; }
        .th-sub { text-align: center; font-size: 9px; font-weight: 700; letter-spacing: .4px; padding: 6px; border-bottom: 1px solid #e2e8f0; min-width: 70px; background: #f8fafc; text-transform: uppercase; }
        .th-sub.amt { color: #4338ca; } .th-sub.paid { color: #15803d; border-right: 1px solid #e2e8f0; }
        .borrower-group { border-left: 2px solid #e2e8f0; }

        .bw-page td.cell { text-align: right; padding: 9px 10px; font-variant-numeric: tabular-nums; font-size: 11.5px; border-bottom: 1px solid #f1f5f9; }
        .bw-page td.cell { font-size: 12.5px; padding: 11px 12px; min-width: 110px; }
        .bw-page td.amt { background: #f5f6ff; color: #312e81; font-weight: 600; }
        .bw-page td.paid { color: #15803d; font-weight: 700; cursor: pointer; border-right: 1px solid #e2e8f0; }
        .bw-page td.paid:hover { background: #f0fdf4; box-shadow: inset 0 0 0 1px #86efac; }
        .bw-page td.cell .carry { font-size: 10px; margin-top: 3px; font-weight: 500; color: #d97706; }
        .td-inactive { background: #f8fafc; color: #cbd5e1; text-align: center; font-size: 11px; border-bottom: 1px solid #f1f5f9; padding: 9px 6px; border-left: 2px solid #e2e8f0; }

        .edit-btn, .del-btn { border-radius: 8px; padding: 4px 10px; font-size: 11px; font-weight: 600; cursor: pointer; font-family: inherit; transition: all .13s; }
        .edit-btn { border: 1px solid #cbd5e1; background: #fff; color: #334155; }
        .edit-btn:hover { background: #eef2ff; border-color: #a5b4fc; color: #4338ca; }
        .del-btn { border: 1px solid #fecaca; background: #fff5f5; color: #dc2626; }
        .del-btn:hover { background: #fee2e2; border-color: #fca5a5; }
        .out-badge { display: inline-block; font-size: 9.5px; font-weight: 700; margin-top: 5px; padding: 2px 7px; border-radius: 999px; }
        .out-badge.owed { color: #b91c1c; background: #fef2f2; }
        .out-badge.clear { color: #15803d; background: #dcfce7; }

        .row-total td { border-top: 2px solid #c7d2fe; }
        .bw-page .cell.total-cell { background: #f8fafc; font-weight: 800; color: #0f172a; cursor: default; }
        .bw-page .cell.amt.total-cell { color: #312e81; }
        .bw-page .cell.paid.total-cell { color: #15803d; }
        .bw-page .cell.total-cell:hover { background: #f8fafc; box-shadow: none; }

        .bw-state { text-align: center; padding: 56px 20px; color: #64748b; font-size: 14px; background: #fff; border: 1px solid #e2e8f0; border-radius: 20px; }
        .bw-state.err { color: #dc2626; }
        .bw-legend { margin-top: 4px; font-size: 11.5px; color: #94a3b8; text-align: center; }

        /* Toast — bottom centre */
        .bw-toast {
          position: fixed; bottom: 28px; left: 50%; transform: translateX(-50%); padding: 12px 18px; border-radius: 14px;
          font-family: 'Inter', sans-serif; font-size: 13px; font-weight: 600; display: flex; align-items: center; gap: 10px; z-index: 9999;
          box-shadow: 0 12px 32px rgba(15,23,42,.18); background: #fff; animation: bwToast .28s ease; max-width: 380px;
        }
        .bw-toast.success { color: #15803d; border: 1px solid #bbf7d0; }
        .bw-toast.error { color: #dc2626; border: 1px solid #fecaca; }
        .bw-toast-ic { width: 22px; height: 22px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700; color: #fff; flex-shrink: 0; }
        .bw-toast-ic.success { background: #22c55e; } .bw-toast-ic.error { background: #ef4444; }
        @keyframes bwToast { from { opacity: 0; transform: translate(-50%, 14px); } to { opacity: 1; transform: translate(-50%, 0); } }

        /* Popups */
        .bw-ov { position: fixed; inset: 0; background: rgba(15,23,42,.45); backdrop-filter: blur(4px); display: flex; align-items: center; justify-content: center; padding: 20px; z-index: 100; animation: bwFade .15s ease; font-family: 'Inter', sans-serif; }
        .bw-modal { background: #fff; border-radius: 22px; width: 100%; max-width: 480px; box-shadow: 0 24px 60px rgba(15,23,42,.28); overflow: hidden; max-height: 92vh; display: flex; flex-direction: column; animation: bwPop .18s ease; color: #0f172a; }
        .bw-modal-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; padding: 20px 24px; background: linear-gradient(135deg,#f8fafc,#eef2ff); border-bottom: 1px solid #e2e8f0; }
        .bw-modal-eyebrow { font-size: 10.5px; font-weight: 700; letter-spacing: .7px; text-transform: uppercase; color: #4f46e5; }
        .bw-modal-title { font-size: 18px; font-weight: 800; letter-spacing: -.3px; margin: 3px 0 0; }
        .bw-modal-desc { font-size: 12.5px; color: #64748b; margin: 4px 0 0; }
        .bw-x { width: 34px; height: 34px; flex-shrink: 0; border-radius: 10px; border: 1px solid #e2e8f0; background: #fff; color: #475569; font-size: 15px; cursor: pointer; }
        .bw-x:hover { background: #f1f5f9; }
        .bw-modal-body { padding: 22px 24px; overflow-y: auto; }
        .bw-due-box { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 12px 14px; margin-bottom: 18px; border-radius: 12px; background: #eef2ff; border: 1px solid #e0e7ff; font-size: 12.5px; font-weight: 600; color: #3730a3; }
        .bw-due-box b { font-size: 16px; font-variant-numeric: tabular-nums; }
        .field { margin-bottom: 16px; }
        .field:last-child { margin-bottom: 0; }
        .field-label { display: flex; justify-content: space-between; align-items: baseline; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .6px; color: #475569; margin-bottom: 7px; }
        .field-hint { font-size: 11px; color: #6366f1; font-weight: 600; text-transform: none; letter-spacing: 0; }
        .field-input { width: 100%; height: 46px; border: 1px solid #cbd5e1; border-radius: 12px; padding: 0 14px; font-family: inherit; font-size: 14px; color: #0f172a; outline: none; transition: all .13s; background: #fff; }
        .field-input:focus { border-color: #6366f1; box-shadow: 0 0 0 4px rgba(99,102,241,.12); }
        .field-row { display: flex; gap: 14px; }
        .field-row .field { flex: 1; }
        .bw-modal-foot { padding: 16px 24px; display: flex; gap: 10px; justify-content: flex-end; border-top: 1px solid #e2e8f0; background: #f8fafc; }
        .btn-cancel { height: 42px; border: 1px solid #cbd5e1; background: #fff; color: #334155; border-radius: 12px; padding: 0 18px; font-family: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
        .btn-cancel:hover { background: #f1f5f9; }
        .btn-save { height: 42px; border: none; background: #0f172a; color: #fff; border-radius: 12px; padding: 0 22px; font-family: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
        .btn-save:hover { background: #1e293b; }
        .btn-save:disabled, .btn-cancel:disabled { opacity: .55; cursor: wait; }
        @keyframes bwFade { from { opacity: 0 } to { opacity: 1 } }
        @keyframes bwPop { from { opacity: 0; transform: translateY(8px) scale(.98) } to { opacity: 1; transform: none } }
        @media (max-width: 720px) { .bw-kpi-item { border-right: none; padding: 8px 18px; } .bw-kpi-pills { flex-direction: row; flex-wrap: wrap; padding: 8px 18px 0; } .field-row { flex-direction: column; gap: 0; } }
      `}</style>

      {/* ── Header ── */}
      <div className="bw-head">
        <div>
          <div className="bw-eyebrow">Personal Accounts<span>/</span>Borrowings</div>
          <h2 className="bw-title">Borrowings</h2>
          <p className="bw-sub">
            <span className="bw-personal">● Personal account · not linked to Home / Office pools</span>
            Click a green <b style={{ color: '#15803d' }}>Paid</b> cell to record a payment
          </p>
        </div>
        <button className="add-btn" onClick={() => navigate('/borrowform')}>
          <span style={{ fontSize: 17, lineHeight: 1 }}>+</span> Add Borrowing
        </button>
      </div>

      {/* ── KPI banner ── */}
      {!loading && !error && records.length > 0 && (
        <div className="bw-kpi">
          <div className="bw-kpi-item">
            <div className="bw-kpi-lbl">Total Borrowed</div>
            <div className="bw-kpi-val">{fmt(totalBorrowed)}</div>
            <div className="bw-kpi-note">{records.length} record{records.length !== 1 ? 's' : ''}</div>
          </div>
          <div className="bw-kpi-item">
            <div className="bw-kpi-lbl">Total Repaid</div>
            <div className="bw-kpi-val green">{fmt(kpi.pPaid + kpi.iPaid)}</div>
            <div className="bw-kpi-note">all payments made</div>
          </div>
          <div className="bw-kpi-item">
            <div className="bw-kpi-lbl">Outstanding</div>
            <div className="bw-kpi-val amber">{fmt(kpi.outstanding)}</div>
            <div className="bw-kpi-note">still to repay</div>
          </div>
          <div className="bw-kpi-pills">
            <span className="bw-kpi-pill">{records.length - kpi.cleared} active</span>
            <span className="bw-kpi-pill">✓ {kpi.cleared} cleared</span>
          </div>
        </div>
      )}

      {loading ? (
        <div className="bw-state">Loading…</div>
      ) : error ? (
        <div className="bw-state err">{error}</div>
      ) : records.length === 0 ? (
        <div className="bw-state">No borrow records yet. Click “Add Borrowing” to create one.</div>
      ) : (
        <>
          {withInterest.length > 0 && (
            <>
              <div className="bw-section-title">
                <span className="dot" /> With Interest <span className="cnt">{withInterest.length}</span>
              </div>
              {renderYearGroups(withInterestYearGroups)}
            </>
          )}

          {interestFree.length > 0 && (
            <>
              <div className="bw-section-title free">
                <span className="dot" /> Interest-Free <span className="cnt">{interestFree.length}</span>
              </div>
              {renderYearGroups(interestFreeYearGroups)}
            </>
          )}

          <p className="bw-legend">Amount = what's due that month (principal + interest, incl. anything unpaid from earlier) · unpaid amounts carry to the next month</p>
        </>
      )}

      {/* ── Record payment popup ── */}
      {cellEdit && (
        <div className="bw-ov" onClick={closeCellEdit}>
          <div className="bw-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 440 }}>
            <div className="bw-modal-head">
              <div>
                <div className="bw-modal-eyebrow">Record Payment</div>
                <h3 className="bw-modal-title">{cellEdit.record.name}</h3>
                <p className="bw-modal-desc">{cellEdit.month} {cellEdit.year}</p>
              </div>
              <button className="bw-x" onClick={closeCellEdit} disabled={savingCell} aria-label="Close">✕</button>
            </div>
            <div className="bw-modal-body">
              <div className="bw-due-box">
                <span>Amount due this month</span>
                <b>{fmt(cellEdit.cell.principalTotalDue + cellEdit.cell.interestTotalDue)}</b>
              </div>
              <div className="field">
                <label className="field-label">
                  Principal paid (₹)
                  <span className="field-hint">due {fmt(cellEdit.cell.principalTotalDue)}</span>
                </label>
                <input
                  className="field-input"
                  type="number"
                  step="0.01"
                  autoFocus
                  value={cellForm.principalPaid}
                  onChange={(e) => setCellField('principalPaid', e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !(Number(cellEdit.record.rateOfInterest) > 0)) handleCellSave() }}
                  placeholder="0"
                />
              </div>
              {Number(cellEdit.record.rateOfInterest) > 0 && (
                <div className="field">
                  <label className="field-label">
                    Interest paid (₹)
                    <span className="field-hint">due {fmt(cellEdit.cell.interestTotalDue)}</span>
                  </label>
                  <input
                    className="field-input"
                    type="number"
                    step="0.01"
                    value={cellForm.interestPaid}
                    onChange={(e) => setCellField('interestPaid', e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') handleCellSave() }}
                    placeholder="0"
                  />
                </div>
              )}
            </div>
            <div className="bw-modal-foot">
              <button className="btn-cancel" onClick={closeCellEdit} disabled={savingCell}>Cancel</button>
              <button className="btn-save" onClick={handleCellSave} disabled={savingCell}>
                {savingCell ? 'Saving…' : '✓ Save Payment'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Edit borrowing popup ── */}
      {editRecord && (
        <div className="bw-ov" onClick={closeEditModal}>
          <div className="bw-modal" onClick={(e) => e.stopPropagation()}>
            <div className="bw-modal-head">
              <div>
                <div className="bw-modal-eyebrow">Edit Borrowing</div>
                <h3 className="bw-modal-title">{editRecord.name}</h3>
                <p className="bw-modal-desc">Update the details for this borrow record.</p>
              </div>
              <button className="bw-x" onClick={closeEditModal} disabled={savingRecord} aria-label="Close">✕</button>
            </div>
            <div className="bw-modal-body">
              <div className="field">
                <label className="field-label">Name</label>
                <input className="field-input" value={form.name} onChange={(e) => setField('name', e.target.value)} placeholder="Lender / purpose" />
              </div>
              <div className="field-row">
                <div className="field">
                  <label className="field-label">Amount (₹)</label>
                  <input className="field-input" type="number" value={form.amount} onChange={(e) => setField('amount', e.target.value)} placeholder="0" />
                </div>
                <div className="field">
                  <label className="field-label">Rate (% / month)</label>
                  <input className="field-input" type="number" step="0.01" value={form.rateOfInterest} onChange={(e) => setField('rateOfInterest', e.target.value)} placeholder="0" />
                </div>
              </div>
              <div className="field-row">
                <div className="field">
                  <label className="field-label">Tenure (months)</label>
                  <input className="field-input" type="number" value={form.tenure} onChange={(e) => setField('tenure', e.target.value)} placeholder="1" />
                </div>
                <div className="field">
                  <label className="field-label">Borrow date</label>
                  <input className="field-input" type="date" value={form.date} onChange={(e) => setField('date', e.target.value)} />
                </div>
              </div>
            </div>
            <div className="bw-modal-foot">
              <button className="btn-cancel" onClick={closeEditModal} disabled={savingRecord}>Cancel</button>
              <button className="btn-save" onClick={handleRecordSave} disabled={savingRecord}>
                {savingRecord ? 'Saving…' : '✓ Save Changes'}
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className={`bw-toast ${toast.type}`}>
          <span className={`bw-toast-ic ${toast.type}`}>{toast.type === 'success' ? '✓' : '!'}</span>
          {toast.msg}
        </div>
      )}
    </div>
  )
}

export default Borrow