import React, { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'

const API_BASE = import.meta.env.VITE_API_BASE || 'http://localhost:5000/api'

// Lending is a personal account — it is NOT linked to the Home / Office pools.

const AVATAR_COLORS = [
  ['#eef2ff', '#4338ca'], ['#f0fdf4', '#15803d'], ['#fff7ed', '#c2410c'],
  ['#fdf2f8', '#be185d'], ['#ecfeff', '#0e7490'], ['#f5f3ff', '#6d28d9'],
]
const initialsOf = (name) =>
  String(name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?'
const avatarOf = (name) => {
  const s = String(name || '')
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0
  return AVATAR_COLORS[h % AVATAR_COLORS.length]
}

const Lending = () => {
  const navigate = useNavigate()
  const [records, setRecords] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  // Local draft values for the "new payment" inputs, keyed by record id
  const [drafts, setDrafts] = useState({})
  const [savingId, setSavingId] = useState(null)
  const [tab, setTab] = useState('all') // all | open | cleared
  const [toast, setToast] = useState(null)

  const showToast = (type, msg) => {
    setToast({ type, msg })
    setTimeout(() => setToast(null), 3000)
  }

  const fetchRecords = async () => {
    setLoading(true)
    setError('')
    try {
      const res = await fetch(`${API_BASE}/lending`)
      if (!res.ok) throw new Error('Failed to fetch lending records')
      const data = await res.json()
      const list = Array.isArray(data) ? data : []
      setRecords(list)
      // start every new-payment input blank
      const seed = {}
      list.forEach(r => { seed[r._id] = '' })
      setDrafts(seed)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchRecords()
  }, [])

  const handleDraftChange = (id, value) => {
    setDrafts(prev => ({ ...prev, [id]: value }))
  }

  const handleSaveReceived = async (record) => {
    const raw = drafts[record._id]
    if (raw === '' || raw === undefined) {
      alert('Enter an amount to add')
      return
    }
    const value = Number(raw)
    if (isNaN(value) || value <= 0) {
      alert('Enter a valid positive amount')
      return
    }

    const alreadyReceived = Number(record.receivedAmount || 0)
    const remaining = Number(record.amount) - alreadyReceived
    if (value > remaining) {
      alert(`Payment cannot exceed the remaining amount (₹${remaining})`)
      return
    }

    setSavingId(record._id)
    const prev = records
    const newTotal = alreadyReceived + value
    // optimistic update — add to the running total
    setRecords(records.map(r =>
      r._id === record._id
        ? { ...r, receivedAmount: newTotal, receivedDate: new Date().toISOString() }
        : r
    ))

    try {
      const res = await fetch(`${API_BASE}/lending/${record._id}/receive`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ received: value }),
      })
      if (!res.ok) throw new Error('Failed to update received amount')
      const saved = await res.json()
      setRecords(rs => rs.map(r => (r._id === saved._id ? saved : r)))
      // clear the input after a successful payment
      setDrafts(d => ({ ...d, [saved._id]: '' }))
      showToast('success', `₹${formatAmount(value)} received from ${record.name}.`)
    } catch (err) {
      setRecords(prev) // rollback
      showToast('error', err.message || 'Something went wrong.')
    } finally {
      setSavingId(null)
    }
  }

  const handleDelete = async (id) => {
    if (!window.confirm('Delete this lending record?')) { return }
    const prev = records
    setRecords(records.filter(r => r._id !== id)) // optimistic
    try {
      const res = await fetch(`${API_BASE}/lending/${id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('Delete failed')
      showToast('success', 'Lending record deleted.')
    } catch (err) {
      setRecords(prev) // rollback
      showToast('error', err.message || 'Delete failed.')
    }
  }

  const formatDate = (d) => {
    if (!d) return '—'
    return new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
  }

  function formatAmount(n) {
    return Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })
  }

  const totalLent = records.reduce((s, r) => s + Number(r.amount || 0), 0)
  const totalReceived = records.reduce((s, r) => s + Number(r.receivedAmount || 0), 0)
  const totalRemaining = totalLent - totalReceived

  const isCleared = (r) => Number(r.amount) - Number(r.receivedAmount || 0) <= 0
  const clearedCount = records.filter(isCleared).length
  const openCount = records.length - clearedCount
  const shown = records.filter(r => (tab === 'all' ? true : tab === 'cleared' ? isCleared(r) : !isCleared(r)))
  const recoveredPct = totalLent > 0 ? Math.round((totalReceived / totalLent) * 100) : 0

  return (
    <div className="ld-page">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
        .ld-page, .ld-page * { box-sizing: border-box; }
        .ld-page {
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif; color: #0f172a;
          width: 100%; min-height: 100vh; background: #f8fafc;
          padding: clamp(16px,2.2vw,32px) clamp(14px,2.4vw,36px) 60px;
        }

        /* Header */
        .ld-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; margin-bottom: 22px; flex-wrap: wrap; }
        .ld-eyebrow { font-size: 11px; font-weight: 700; letter-spacing: .8px; text-transform: uppercase; color: #4f46e5; margin-bottom: 6px; }
        .ld-eyebrow span { color: #94a3b8; margin: 0 6px; }
        .ld-title { font-size: clamp(24px,2.4vw,32px); font-weight: 800; letter-spacing: -.6px; margin: 0 0 6px; }
        .ld-sub { font-size: 13.5px; color: #64748b; margin: 0; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .ld-personal { display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; border-radius: 999px; background: #eef2ff; border: 1px solid #e0e7ff; color: #4338ca; font-size: 11.5px; font-weight: 600; }
        .ld-add {
          display: inline-flex; align-items: center; gap: 8px; height: 44px; padding: 0 20px; border-radius: 12px; border: none;
          background: #0f172a; color: #fff; font-family: inherit; font-size: 13.5px; font-weight: 600; cursor: pointer;
          box-shadow: 0 6px 16px rgba(15,23,42,.18); transition: all .15s; white-space: nowrap;
        }
        .ld-add:hover { background: #1e293b; transform: translateY(-1px); }

        /* KPI banner */
        .ld-kpi {
          display: flex; align-items: stretch; flex-wrap: wrap; border-radius: 20px; padding: 22px 8px; margin-bottom: 22px;
          background: linear-gradient(90deg,#1e1b4b 0%,#312e81 55%,#3730a3 100%); color: #fff; box-shadow: 0 12px 30px rgba(49,46,129,.25);
        }
        .ld-kpi-item { flex: 1 1 170px; padding: 4px 22px; border-right: 1px solid rgba(255,255,255,.12); }
        .ld-kpi-item:last-of-type { border-right: none; }
        .ld-kpi-lbl { font-size: 10.5px; font-weight: 700; letter-spacing: .8px; text-transform: uppercase; color: #c7d2fe; }
        .ld-kpi-val { font-size: clamp(20px,2vw,26px); font-weight: 800; letter-spacing: -.5px; margin-top: 6px; font-variant-numeric: tabular-nums; }
        .ld-kpi-val.green { color: #86efac; } .ld-kpi-val.amber { color: #fcd34d; }
        .ld-kpi-note { font-size: 11.5px; color: #a5b4fc; margin-top: 3px; }
        .ld-kpi-bar { height: 6px; border-radius: 99px; background: rgba(255,255,255,.15); margin-top: 8px; overflow: hidden; max-width: 200px; }
        .ld-kpi-bar i { display: block; height: 100%; background: #86efac; border-radius: 99px; }
        .ld-kpi-pills { display: flex; flex-direction: column; justify-content: center; gap: 8px; padding: 0 22px; }
        .ld-kpi-pill { padding: 6px 12px; border-radius: 999px; background: rgba(255,255,255,.1); border: 1px solid rgba(255,255,255,.18); font-size: 12px; font-weight: 600; white-space: nowrap; }

        /* Table card */
        .ld-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 20px; overflow: hidden; box-shadow: 0 1px 3px rgba(15,23,42,.04); }
        .ld-card-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 14px 20px; border-bottom: 1px solid #e2e8f0; flex-wrap: wrap; }
        .ld-card-title { font-size: 15px; font-weight: 700; }
        .ld-tabs { display: inline-flex; gap: 4px; padding: 4px; background: #f1f5f9; border-radius: 12px; }
        .ld-tab { border: none; background: transparent; font-family: inherit; font-size: 12.5px; font-weight: 600; color: #64748b; padding: 7px 12px; border-radius: 9px; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
        .ld-tab b { font-size: 10.5px; padding: 1px 7px; border-radius: 99px; background: #e2e8f0; color: #475569; }
        .ld-tab.on { background: #fff; color: #0f172a; box-shadow: 0 1px 3px rgba(15,23,42,.1); }
        .ld-tab.on b { background: #eef2ff; color: #4338ca; }
        .ld-scroll { overflow-x: auto; }
        .ld-page table { width: 100%; border-collapse: collapse; }
        .ld-page th {
          text-align: left; font-size: 10.5px; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: .6px;
          padding: 12px 18px; border-bottom: 1px solid #e2e8f0; background: #f8fafc; white-space: nowrap;
        }
        .ld-page th.r, .ld-page td.r { text-align: right; }
        .ld-page td { padding: 14px 18px; font-size: 13.5px; color: #334155; border-bottom: 1px solid #f1f5f9; vertical-align: middle; font-variant-numeric: tabular-nums; }
        .ld-page tbody tr:last-child td { border-bottom: none; }
        .ld-page tbody tr:hover td { background: #fafbff; }
        .ld-who { display: flex; align-items: center; gap: 12px; min-width: 180px; }
        .ld-av { width: 40px; height: 40px; border-radius: 12px; display: flex; align-items: center; justify-content: center; font-size: 13px; font-weight: 800; flex-shrink: 0; }
        .ld-name { font-weight: 700; color: #0f172a; }
        .ld-date { font-size: 11.5px; color: #94a3b8; margin-top: 2px; }
        .ld-pill { display: inline-block; font-size: 10.5px; font-weight: 700; padding: 2px 9px; border-radius: 999px; margin-left: 8px; vertical-align: middle; }
        .ld-pill.done { background: #dcfce7; color: #15803d; }
        .ld-amt { font-weight: 700; color: #0f172a; }
        .ld-rec { font-weight: 700; color: #15803d; }
        .ld-rec-sub { display: block; font-size: 11px; color: #94a3b8; font-weight: 500; margin-top: 3px; }
        .ld-prog { width: 120px; height: 6px; border-radius: 99px; background: #f1f5f9; overflow: hidden; margin-top: 6px; }
        .ld-prog i { display: block; height: 100%; background: linear-gradient(90deg,#22c55e,#16a34a); border-radius: 99px; }
        .ld-rem { font-weight: 700; color: #b45309; }
        .ld-rem.clear { color: #15803d; }
        .ld-pay { display: flex; align-items: center; gap: 6px; }
        .ld-pay-in { position: relative; }
        .ld-pay-in span { position: absolute; left: 11px; top: 50%; transform: translateY(-50%); font-size: 13px; color: #94a3b8; pointer-events: none; }
        .ld-input {
          width: 120px; height: 38px; padding: 0 10px 0 26px; border: 1px solid #cbd5e1; border-radius: 10px; font-family: inherit; font-size: 13px;
          color: #0f172a; background: #fff; outline: none; transition: border .15s, box-shadow .15s;
        }
        .ld-input:focus { border-color: #6366f1; box-shadow: 0 0 0 4px rgba(99,102,241,.12); }
        .ld-input:disabled { background: #f8fafc; color: #cbd5e1; }
        .ld-save {
          display: inline-flex; align-items: center; justify-content: center; gap: 5px; height: 38px; padding: 0 12px; border-radius: 10px;
          border: none; background: #0f172a; color: #fff; font-family: inherit; font-size: 12px; font-weight: 600; cursor: pointer; transition: all .13s; flex-shrink: 0;
        }
        .ld-save:hover:not(:disabled) { background: #1e293b; }
        .ld-save:disabled { opacity: .35; cursor: not-allowed; }
        .ld-del {
          width: 36px; height: 36px; display: inline-flex; align-items: center; justify-content: center; border-radius: 10px;
          border: 1px solid #fecaca; background: #fff5f5; color: #dc2626; cursor: pointer; transition: all .13s;
        }
        .ld-del:hover { background: #fee2e2; border-color: #fca5a5; }
        .ld-state { text-align: center; padding: 56px 20px; color: #64748b; font-size: 14px; }
        .ld-state.err { color: #dc2626; }
        .ld-foot { padding: 12px 20px; border-top: 1px solid #e2e8f0; background: #f8fafc; font-size: 12px; color: #64748b; }

        /* Toast — bottom centre */
        .ld-toast {
          position: fixed; bottom: 28px; left: 50%; transform: translateX(-50%); padding: 12px 18px; border-radius: 14px;
          font-family: 'Inter', sans-serif; font-size: 13px; font-weight: 600; display: flex; align-items: center; gap: 10px; z-index: 9999;
          box-shadow: 0 12px 32px rgba(15,23,42,.18); background: #fff; animation: ldToast .28s ease; max-width: 400px;
        }
        .ld-toast.success { color: #15803d; border: 1px solid #bbf7d0; }
        .ld-toast.error { color: #dc2626; border: 1px solid #fecaca; }
        .ld-toast-ic { width: 22px; height: 22px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700; color: #fff; flex-shrink: 0; }
        .ld-toast-ic.success { background: #22c55e; } .ld-toast-ic.error { background: #ef4444; }
        @keyframes ldToast { from { opacity: 0; transform: translate(-50%, 14px); } to { opacity: 1; transform: translate(-50%, 0); } }
        @media (max-width: 720px) { .ld-kpi-item { border-right: none; padding: 8px 18px; } .ld-kpi-pills { flex-direction: row; flex-wrap: wrap; padding: 8px 18px 0; } }
      `}</style>

      {/* ── Header ── */}
      <div className="ld-head">
        <div>
          <div className="ld-eyebrow">Personal Accounts<span>/</span>Lending</div>
          <h2 className="ld-title">Lending</h2>
          <p className="ld-sub">
            <span className="ld-personal">● Personal account · not linked to Home / Office pools</span>
            Money you lent and what has come back
          </p>
        </div>
        <button className="ld-add" onClick={() => navigate('/lendingform')}>
          <span style={{ fontSize: 17, lineHeight: 1 }}>+</span> Add Lending
        </button>
      </div>

      {/* ── KPI banner ── */}
      {!loading && !error && records.length > 0 && (
        <div className="ld-kpi">
          <div className="ld-kpi-item">
            <div className="ld-kpi-lbl">Total Lent</div>
            <div className="ld-kpi-val">₹{formatAmount(totalLent)}</div>
            <div className="ld-kpi-note">{records.length} record{records.length !== 1 ? 's' : ''}</div>
          </div>
          <div className="ld-kpi-item">
            <div className="ld-kpi-lbl">Received Back</div>
            <div className="ld-kpi-val green">₹{formatAmount(totalReceived)}</div>
            <div className="ld-kpi-bar"><i style={{ width: `${Math.min(100, recoveredPct)}%` }} /></div>
            <div className="ld-kpi-note">{recoveredPct}% recovered</div>
          </div>
          <div className="ld-kpi-item">
            <div className="ld-kpi-lbl">Remaining</div>
            <div className="ld-kpi-val amber">₹{formatAmount(totalRemaining)}</div>
            <div className="ld-kpi-note">still to come back</div>
          </div>
          <div className="ld-kpi-pills">
            <span className="ld-kpi-pill">{openCount} open</span>
            <span className="ld-kpi-pill">✓ {clearedCount} cleared</span>
          </div>
        </div>
      )}

      <div className="ld-card">
        <div className="ld-card-head">
          <div className="ld-card-title">Lending records</div>
          <div className="ld-tabs">
            <button className={`ld-tab${tab === 'all' ? ' on' : ''}`} onClick={() => setTab('all')}>All <b>{records.length}</b></button>
            <button className={`ld-tab${tab === 'open' ? ' on' : ''}`} onClick={() => setTab('open')}>Open <b>{openCount}</b></button>
            <button className={`ld-tab${tab === 'cleared' ? ' on' : ''}`} onClick={() => setTab('cleared')}>Cleared <b>{clearedCount}</b></button>
          </div>
        </div>

        {loading ? (
          <div className="ld-state">Loading…</div>
        ) : error ? (
          <div className="ld-state err">{error}</div>
        ) : records.length === 0 ? (
          <div className="ld-state">No lending records yet. Click “Add Lending” to create one.</div>
        ) : shown.length === 0 ? (
          <div className="ld-state">No {tab} records.</div>
        ) : (
          <>
            <div className="ld-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Lent to</th>
                    <th className="r">Amount</th>
                    <th>Received</th>
                    <th>Add Payment</th>
                    <th className="r">Remaining</th>
                    <th className="r"></th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => {
                    const received = Number(r.receivedAmount || 0)
                    const remaining = Number(r.amount) - received
                    const cleared = remaining <= 0
                    const pct = Number(r.amount) > 0 ? Math.min(100, (received / Number(r.amount)) * 100) : 0
                    const [bg, fg] = avatarOf(r.name)
                    return (
                      <tr key={r._id}>
                        <td>
                          <div className="ld-who">
                            <div className="ld-av" style={{ background: bg, color: fg }}>{initialsOf(r.name)}</div>
                            <div>
                              <div className="ld-name">
                                {r.name}
                                {cleared && <span className="ld-pill done">✓ Cleared</span>}
                              </div>
                              <div className="ld-date">Lent on {formatDate(r.date)}</div>
                            </div>
                          </div>
                        </td>
                        <td className="r ld-amt">₹{formatAmount(r.amount)}</td>
                        <td>
                          <span className="ld-rec">₹{formatAmount(received)}</span>
                          <div className="ld-prog"><i style={{ width: `${pct}%` }} /></div>
                          {r.receivedDate && <span className="ld-rec-sub">last on {formatDate(r.receivedDate)}</span>}
                        </td>
                        <td>
                          <div className="ld-pay">
                            <div className="ld-pay-in">
                              <span>₹</span>
                              <input
                                className="ld-input"
                                type="number"
                                min="0"
                                step="any"
                                value={drafts[r._id] ?? ''}
                                onChange={(e) => handleDraftChange(r._id, e.target.value)}
                                onKeyDown={(e) => { if (e.key === 'Enter') handleSaveReceived(r) }}
                                placeholder={cleared ? '—' : '0'}
                                disabled={cleared}
                              />
                            </div>
                            <button
                              className="ld-save"
                              onClick={() => handleSaveReceived(r)}
                              disabled={savingId === r._id || cleared}
                              title="Add payment"
                            >
                              {savingId === r._id ? '…' : '✓ Add'}
                            </button>
                          </div>
                        </td>
                        <td className={`r ld-rem${cleared ? ' clear' : ''}`}>
                          ₹{formatAmount(remaining < 0 ? 0 : remaining)}
                        </td>
                        <td className="r">
                          <button className="ld-del" onClick={() => handleDelete(r._id)} title="Delete" aria-label="Delete">
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6M14 11v6" /><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                            </svg>
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <div className="ld-foot">Showing {shown.length} of {records.length} records</div>
          </>
        )}
      </div>

      {toast && (
        <div className={`ld-toast ${toast.type}`}>
          <span className={`ld-toast-ic ${toast.type}`}>{toast.type === 'success' ? '✓' : '!'}</span>
          {toast.msg}
        </div>
      )}
    </div>
  )
}

export default Lending