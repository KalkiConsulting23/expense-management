import React, { useEffect, useState, useCallback, useMemo, memo } from 'react'
import { useNavigate } from 'react-router-dom'

const SALES_CACHE_KEY = 'local_sales_data_cache';
const API_BASE = import.meta.env.VITE_API_BASE;


const SOURCE_CONFIG = {
  cash: { label: 'Cash', bg: '#f0fdf4', color: '#15803d', border: '#bbf7d0', icon: '💵' },
  upi:  { label: 'UPI',  bg: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe', icon: '📱' },
  card: { label: 'Card', bg: '#faf5ff', color: '#7c3aed', border: '#e9d5ff', icon: '💳' },
}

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
const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })

// ─── Memoized Table Row ───────────────────────────────────────────────────────
const SaleRow = memo(({ sale, index, deletingId, onDelete }) => {
  const src  = SOURCE_CONFIG[sale.source] || SOURCE_CONFIG.cash
  const date = useMemo(() =>
    new Date(sale.createdAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
    [sale.createdAt]
  )
  const time = useMemo(() =>
    new Date(sale.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
    [sale.createdAt]
  )
  const amount = useMemo(() =>
    '₹' + Number(sale.amount).toLocaleString('en-IN'),
    [sale.amount]
  )
  const [bg, fg] = avatarOf(sale.name)

  return (
    <tr>
      <td className="st-num">{index + 1}</td>
      <td>
        <div className="st-who">
          <div className="st-av" style={{ background: bg, color: fg }}>{initialsOf(sale.name)}</div>
          <div style={{ minWidth: 0 }}>
            <div className="st-name">{sale.name}</div>
            <div className="st-contact">{sale.contactNumber ? `+91 ${sale.contactNumber}` : '—'}</div>
          </div>
        </div>
      </td>
      <td className="st-amount">{amount}</td>
      <td>
        <span className="st-source-badge" style={{ background: src.bg, color: src.color, borderColor: src.border }}>
          {src.icon} {src.label}
        </span>
      </td>
      <td><span className="st-bill">#{sale.billNumber}</span></td>
      <td><div className="st-comment" title={sale.comment}>{sale.comment || <span className="st-dash">—</span>}</div></td>
      <td>
        <div className="st-date">{date}</div>
        <div className="st-time">{time}</div>
      </td>
      <td className="st-act">
        <button
          className="st-btn-delete"
          title="Delete"
          aria-label="Delete"
          disabled={deletingId === sale._id}
          onClick={() => onDelete(sale._id)}
        >
          {deletingId === sale._id
            ? <div className="st-mini-spinner" />
            : <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                <path d="M10 11v6M14 11v6M9 6V4h6v2" />
              </svg>
          }
        </button>
      </td>
    </tr>
  )
})

// ─── Memoized KPI banner ──────────────────────────────────────────────────────
const StatsBar = memo(({ sales }) => {
  const totalAmount = useMemo(() => sales.reduce((s, x) => s + (Number(x.amount) || 0), 0), [sales])
  const methodTotals = useMemo(() => {
    const t = { cash: { n: 0, amt: 0 }, upi: { n: 0, amt: 0 }, card: { n: 0, amt: 0 } }
    sales.forEach(s => { if (t[s.source]) { t[s.source].n++; t[s.source].amt += Number(s.amount) || 0 } })
    return t
  }, [sales])
  const avg = sales.length ? totalAmount / sales.length : 0

  return (
    <div className="st-kpi">
      <div className="st-kpi-item">
        <div className="st-kpi-lbl">Total Revenue</div>
        <div className="st-kpi-val green">{inr(totalAmount)}</div>
        <div className="st-kpi-note">from all recorded sales</div>
      </div>
      <div className="st-kpi-item">
        <div className="st-kpi-lbl">Total Sales</div>
        <div className="st-kpi-val">{sales.length}</div>
        <div className="st-kpi-note">records</div>
      </div>
      <div className="st-kpi-item">
        <div className="st-kpi-lbl">Average Sale</div>
        <div className="st-kpi-val amber">{inr(Math.round(avg))}</div>
        <div className="st-kpi-note">per transaction</div>
      </div>
      <div className="st-kpi-pills">
        {['cash', 'upi', 'card'].map(src => (
          <span key={src} className="st-kpi-pill">
            {SOURCE_CONFIG[src].icon} {SOURCE_CONFIG[src].label} · {methodTotals[src].n}
            <b>{inr(methodTotals[src].amt)}</b>
          </span>
        ))}
      </div>
    </div>
  )
})

// ─── Main Component ───────────────────────────────────────────────────────────
const Salestable = () => {
  const navigate = useNavigate()

  const [sales, setSales] = useState(() => {
    const cached = sessionStorage.getItem(SALES_CACHE_KEY);
    return cached ? JSON.parse(cached) : [];
  })

  const [loading, setLoading]       = useState(() => !sessionStorage.getItem(SALES_CACHE_KEY))
  const [deletingId, setDeletingId] = useState(null)
  const [toast, setToast]           = useState(null)
  const [search, setSearch]         = useState('')
  const [method, setMethod]         = useState('all') // all | cash | upi | card

  const showToast = useCallback((type, msg) => {
    setToast({ type, msg })
    setTimeout(() => setToast(null), 3000)
  }, [])

  useEffect(() => {
    const load = async () => {
      const cachedData = sessionStorage.getItem(SALES_CACHE_KEY)
      if (cachedData) {
        setSales(JSON.parse(cachedData))
        setLoading(false)
      }

      try {
        const res  = await fetch(`${API_BASE}/sales`)
        const data = await res.json()

        sessionStorage.setItem(SALES_CACHE_KEY, JSON.stringify(data))
        setSales(data)
      } catch (err) {
        if (!cachedData) showToast('error', 'Failed to load sales.')
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [showToast])

  const handleDelete = useCallback(async (id) => {
    if (!window.confirm('Delete this sale record?')) return

    setSales(prev => {
      const updatedSales = prev.filter(s => s._id !== id);
      sessionStorage.setItem(SALES_CACHE_KEY, JSON.stringify(updatedSales));
      return updatedSales;
    })
    setDeletingId(id)

    try {
      await fetch(`${API_BASE}/sales/${id}`, { method: 'DELETE' })
      showToast('success', 'Sale deleted successfully.')
    } catch (err) {
      showToast('error', 'Failed to delete sale.')
      try {
        const res  = await fetch(`${API_BASE}/sales`)
        const data = await res.json()
        sessionStorage.setItem(SALES_CACHE_KEY, JSON.stringify(data))
        setSales(data)
      } catch (_) {}
    } finally {
      setDeletingId(null)
    }
  }, [showToast])

  const list = Array.isArray(sales) ? sales : []

  // Search (name / contact / bill / comment) + payment-method filter
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return list.filter(s => {
      if (method !== 'all' && s.source !== method) return false
      if (!q) return true
      return [s.name, s.contactNumber, s.billNumber, s.comment].some(v => String(v || '').toLowerCase().includes(q))
    })
  }, [list, search, method])

  const counts = useMemo(() => ({
    all: list.length,
    cash: list.filter(s => s.source === 'cash').length,
    upi: list.filter(s => s.source === 'upi').length,
    card: list.filter(s => s.source === 'card').length,
  }), [list])

  const shownTotal = shown.reduce((s, x) => s + (Number(x.amount) || 0), 0)

  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@500;600&display=swap');
        .st-page, .st-page *, .st-toast { box-sizing: border-box; }
        .st-page {
          width: 100%; min-height: 100vh; background: #f8fafc; color: #0f172a;
          padding: clamp(16px,2.2vw,32px) clamp(14px,2.4vw,36px) 60px;
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
        }

        /* Header */
        .st-topbar { display: flex; align-items: flex-end; justify-content: space-between; margin-bottom: 22px; flex-wrap: wrap; gap: 14px; }
        .st-eyebrow { font-size: 11px; font-weight: 700; letter-spacing: .8px; text-transform: uppercase; color: #4f46e5; margin-bottom: 6px; }
        .st-eyebrow span { color: #94a3b8; margin: 0 6px; }
        .st-heading { font-size: clamp(24px,2.4vw,32px); font-weight: 800; letter-spacing: -.6px; margin: 0 0 6px; }
        .st-sub { font-size: 13.5px; color: #64748b; }
        .st-add-btn {
          display: inline-flex; align-items: center; gap: 8px; height: 44px; padding: 0 20px; border-radius: 12px; border: none;
          background: #0f172a; color: #fff; font-family: inherit; font-size: 13.5px; font-weight: 600; cursor: pointer;
          box-shadow: 0 6px 16px rgba(15,23,42,.18); transition: all .15s; white-space: nowrap;
        }
        .st-add-btn:hover { background: #1e293b; transform: translateY(-1px); }

        /* KPI banner */
        .st-kpi {
          display: flex; align-items: stretch; flex-wrap: wrap; border-radius: 20px; padding: 22px 8px; margin-bottom: 22px;
          background: linear-gradient(90deg,#1e1b4b 0%,#312e81 55%,#3730a3 100%); color: #fff; box-shadow: 0 12px 30px rgba(49,46,129,.25);
        }
        .st-kpi-item { flex: 1 1 170px; padding: 4px 22px; border-right: 1px solid rgba(255,255,255,.12); }
        .st-kpi-lbl { font-size: 10.5px; font-weight: 700; letter-spacing: .8px; text-transform: uppercase; color: #c7d2fe; }
        .st-kpi-val { font-size: clamp(20px,2vw,26px); font-weight: 800; letter-spacing: -.5px; margin-top: 6px; font-variant-numeric: tabular-nums; }
        .st-kpi-val.green { color: #86efac; } .st-kpi-val.amber { color: #fcd34d; }
        .st-kpi-note { font-size: 11.5px; color: #a5b4fc; margin-top: 3px; }
        .st-kpi-pills { display: flex; flex-direction: column; justify-content: center; gap: 6px; padding: 0 22px; }
        .st-kpi-pill { display: flex; justify-content: space-between; gap: 14px; padding: 5px 12px; border-radius: 999px; background: rgba(255,255,255,.1); border: 1px solid rgba(255,255,255,.18); font-size: 12px; font-weight: 600; white-space: nowrap; }
        .st-kpi-pill b { font-weight: 700; color: #e0e7ff; font-variant-numeric: tabular-nums; }

        /* Table card */
        .st-table-wrap { background: #fff; border: 1px solid #e2e8f0; border-radius: 20px; overflow: hidden; box-shadow: 0 1px 3px rgba(15,23,42,.04); }
        .st-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 20px; border-bottom: 1px solid #e2e8f0; flex-wrap: wrap; }
        .st-search { position: relative; flex: 1 1 260px; max-width: 420px; }
        .st-search svg { position: absolute; left: 14px; top: 50%; transform: translateY(-50%); color: #94a3b8; pointer-events: none; }
        .st-search input {
          width: 100%; height: 42px; padding: 0 14px 0 40px; border: 1px solid #cbd5e1; border-radius: 12px; font-family: inherit; font-size: 13.5px;
          color: #0f172a; background: #fff; outline: none; transition: border .15s, box-shadow .15s;
        }
        .st-search input:focus { border-color: #6366f1; box-shadow: 0 0 0 4px rgba(99,102,241,.12); }
        .st-tabs { display: inline-flex; gap: 4px; padding: 4px; background: #f1f5f9; border-radius: 12px; flex-wrap: wrap; }
        .st-tab { border: none; background: transparent; font-family: inherit; font-size: 12.5px; font-weight: 600; color: #64748b; padding: 7px 12px; border-radius: 9px; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
        .st-tab b { font-size: 10.5px; padding: 1px 7px; border-radius: 99px; background: #e2e8f0; color: #475569; }
        .st-tab.on { background: #fff; color: #0f172a; box-shadow: 0 1px 3px rgba(15,23,42,.1); }
        .st-tab.on b { background: #eef2ff; color: #4338ca; }

        .st-scroll { overflow-x: auto; }
        .st-table { width: 100%; border-collapse: collapse; }
        .st-table th {
          padding: 12px 18px; text-align: left; font-size: 10.5px; font-weight: 700; color: #64748b; letter-spacing: .6px;
          text-transform: uppercase; white-space: nowrap; background: #f8fafc; border-bottom: 1px solid #e2e8f0;
        }
        .st-table tbody tr { border-bottom: 1px solid #f1f5f9; transition: background .12s; }
        .st-table tbody tr:last-child { border-bottom: none; }
        .st-table tbody tr:hover { background: #fafbff; }
        .st-table td { padding: 14px 18px; font-size: 13.5px; color: #334155; white-space: nowrap; vertical-align: middle; }
        .st-num { color: #cbd5e1; font-size: 12px; font-weight: 600; width: 40px; }
        .st-who { display: flex; align-items: center; gap: 12px; min-width: 190px; }
        .st-av { width: 40px; height: 40px; border-radius: 12px; display: flex; align-items: center; justify-content: center; font-size: 13px; font-weight: 800; flex-shrink: 0; }
        .st-name { font-weight: 700; color: #0f172a; font-size: 14px; }
        .st-contact { font-size: 12px; color: #94a3b8; margin-top: 2px; font-variant-numeric: tabular-nums; }
        .st-amount { font-weight: 800; color: #0f172a; font-size: 14.5px; font-variant-numeric: tabular-nums; }
        .st-bill { font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 12px; font-weight: 600; color: #475569; background: #f1f5f9; border-radius: 7px; padding: 3px 8px; }
        .st-source-badge { display: inline-flex; align-items: center; gap: 5px; padding: 4px 11px; border-radius: 999px; font-size: 11.5px; font-weight: 600; border: 1px solid; }
        .st-comment { max-width: 200px; overflow: hidden; text-overflow: ellipsis; color: #64748b; font-size: 12.5px; }
        .st-dash { color: #cbd5e1; }
        .st-date { font-size: 12.5px; font-weight: 600; color: #334155; }
        .st-time { font-size: 11px; color: #94a3b8; margin-top: 2px; }
        .st-act { text-align: right; }
        .st-btn-delete {
          display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; border-radius: 10px;
          border: 1px solid #fecaca; background: #fff5f5; color: #dc2626; cursor: pointer; transition: all .15s;
        }
        .st-btn-delete:hover { background: #fee2e2; border-color: #fca5a5; }
        .st-btn-delete:disabled { opacity: .4; cursor: not-allowed; }
        .st-mini-spinner { width: 13px; height: 13px; border: 2px solid #fecaca; border-top-color: #dc2626; border-radius: 50%; animation: stSpin .7s linear infinite; }
        .st-empty { padding: 60px 20px; text-align: center; color: #64748b; font-size: 14px; }
        .st-empty-icon { font-size: 36px; margin-bottom: 12px; }
        .st-spinner { width: 28px; height: 28px; border: 2.5px solid #e2e8f0; border-top-color: #4f46e5; border-radius: 50%; animation: stSpin .7s linear infinite; margin: 0 auto 12px; }
        .st-foot { display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; padding: 12px 20px; border-top: 1px solid #e2e8f0; background: #f8fafc; font-size: 12.5px; color: #64748b; }
        .st-foot b { color: #0f172a; }
        @keyframes stSpin { to { transform: rotate(360deg); } }

        /* Toast — bottom centre */
        .st-toast {
          position: fixed; bottom: 28px; left: 50%; transform: translateX(-50%); padding: 12px 18px; border-radius: 14px; background: #fff;
          font-family: 'Inter', sans-serif; font-size: 13px; font-weight: 600; display: flex; align-items: center; gap: 10px; z-index: 9999;
          box-shadow: 0 12px 32px rgba(15,23,42,.18); animation: stToast .28s ease; max-width: 380px;
        }
        .st-toast.success { color: #15803d; border: 1px solid #bbf7d0; }
        .st-toast.error { color: #dc2626; border: 1px solid #fecaca; }
        .st-toast-ic { width: 22px; height: 22px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700; color: #fff; flex-shrink: 0; }
        .st-toast-ic.success { background: #22c55e; } .st-toast-ic.error { background: #ef4444; }
        @keyframes stToast { from { opacity: 0; transform: translate(-50%, 14px); } to { opacity: 1; transform: translate(-50%, 0); } }
        @media (max-width: 720px) {
          .st-kpi-item { border-right: none; padding: 8px 18px; }
          .st-kpi-pills { padding: 8px 18px 0; width: 100%; }
          .st-search { max-width: none; }
        }
      `}</style>

      <div className="st-page">
        <div className="st-topbar">
          <div>
            <div className="st-eyebrow">Sales Records<span>/</span>Transactions</div>
            <h1 className="st-heading">All Transactions</h1>
            <div className="st-sub">Browse and manage every recorded sale</div>
          </div>
          <button className="st-add-btn" onClick={() => navigate('/salesform')}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            Add Sale
          </button>
        </div>

        <StatsBar sales={list} />

        <div className="st-table-wrap">
          <div className="st-toolbar">
            <div className="st-search">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>
              <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search name, contact, bill no. or comment" />
            </div>
            <div className="st-tabs" role="tablist" aria-label="Payment method">
              {[['all', 'All'], ['cash', '💵 Cash'], ['upi', '📱 UPI'], ['card', '💳 Card']].map(([id, label]) => (
                <button key={id} className={`st-tab${method === id ? ' on' : ''}`} onClick={() => setMethod(id)} role="tab" aria-selected={method === id}>
                  {label} <b>{counts[id]}</b>
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="st-empty"><div className="st-spinner" />Loading sales...</div>
          ) : list.length === 0 ? (
            <div className="st-empty"><div className="st-empty-icon">📋</div>No sales recorded yet.</div>
          ) : shown.length === 0 ? (
            <div className="st-empty"><div className="st-empty-icon">🔍</div>No sales match your search.</div>
          ) : (
            <>
              <div className="st-scroll">
                <table className="st-table">
                  <thead>
                    <tr>
                      <th>#</th><th>Customer</th><th>Amount</th><th>Method</th>
                      <th>Bill No.</th><th>Comment</th><th>Date</th><th style={{ textAlign: 'right' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((sale, index) => (
                      <SaleRow
                        key={sale._id}
                        sale={sale}
                        index={index}
                        deletingId={deletingId}
                        onDelete={handleDelete}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="st-foot">
                <span>Showing <b>{shown.length}</b> of <b>{list.length}</b> sales</span>
                <span>Total shown <b>{inr(shownTotal)}</b></span>
              </div>
            </>
          )}
        </div>
      </div>

      {toast && (
        <div className={`st-toast ${toast.type}`}>
          <span className={`st-toast-ic ${toast.type}`}>{toast.type === 'success' ? '✓' : '!'}</span>
          {toast.msg}
        </div>
      )}
    </>
  )
}

export default Salestable