import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'

const API_BASE = import.meta.env.VITE_API_BASE || 'http://localhost:5000/api'

// Lending is a personal account — it is NOT linked to the Home / Office pools.

const todayISO = () => {
  const d = new Date()
  const off = d.getTimezoneOffset()
  const local = new Date(d.getTime() - off * 60000)
  return local.toISOString().slice(0, 10)
}

const Lendingform = () => {
  const navigate = useNavigate()
  const [form, setForm] = useState({
    name: '',
    amount: '',
    date: todayISO(),
  })
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)

  const handleChange = (e) => {
    const { name, value } = e.target
    setForm(prev => ({ ...prev, [name]: value }))
  }

  const handleSubmit = async () => {
    setError('')
    if (!form.name.trim()) return setError('Name is required')
    if (form.amount === '' || Number(form.amount) < 0) return setError('Enter a valid amount')
    if (!form.date) return setError('Date is required')

    setSubmitting(true)
    try {
      const res = await fetch(`${API_BASE}/lending`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name.trim(),
          amount: Number(form.amount),
          date: form.date,
        }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || 'Failed to save lending record')
      }
      setSuccess(true)
      setTimeout(() => {
        setSuccess(false)
        navigate('/lending')
      }, 2800)
    } catch (err) {
      setError(err.message)
      setSubmitting(false)
    }
  }

  const fmt = (n) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })
  const fmtDate = (iso) => {
    if (!iso) return '—'
    const d = new Date(iso + 'T00:00:00')
    return isNaN(d) ? '—' : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
  }

  return (
    <div className="lf-page">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
        .lf-page, .lf-page * { box-sizing: border-box; }
        .lf-page {
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif; color: #0f172a;
          width: 100%; min-height: 100vh; background: #f8fafc;
          padding: clamp(16px,2.2vw,32px) clamp(14px,2.4vw,36px) 60px;
        }
        .lf-wrap { max-width: 760px; margin: 0 auto; }
        .lf-back { display: inline-flex; align-items: center; gap: 6px; border: none; background: none; padding: 0; font-family: inherit; font-size: 13px; font-weight: 600; color: #64748b; cursor: pointer; margin-bottom: 14px; }
        .lf-back:hover { color: #4f46e5; }
        .lf-eyebrow { font-size: 11px; font-weight: 700; letter-spacing: .8px; text-transform: uppercase; color: #4f46e5; margin-bottom: 6px; }
        .lf-eyebrow span { color: #94a3b8; margin: 0 6px; }
        .lf-title { font-size: clamp(24px,2.4vw,30px); font-weight: 800; letter-spacing: -.6px; margin: 0 0 6px; }
        .lf-sub { font-size: 13.5px; color: #64748b; margin: 0 0 20px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .lf-personal { display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; border-radius: 999px; background: #eef2ff; border: 1px solid #e0e7ff; color: #4338ca; font-size: 11.5px; font-weight: 600; }

        .lf-card { position: relative; background: #fff; border: 1px solid #e2e8f0; border-radius: 22px; padding: 28px; box-shadow: 0 1px 3px rgba(15,23,42,.04); overflow: hidden; }
        .lf-card::before { content: ''; position: absolute; top: 0; left: 0; right: 0; height: 4px; background: linear-gradient(90deg,#4f46e5,#7c3aed,#6366f1); }
        .lf-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }
        .lf-field.full { grid-column: 1 / -1; }
        .lf-label { display: flex; justify-content: space-between; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .6px; color: #475569; margin-bottom: 8px; }
        .lf-label em { font-style: normal; text-transform: none; letter-spacing: 0; color: #94a3b8; font-weight: 500; }
        .lf-in { position: relative; }
        .lf-pre { position: absolute; left: 14px; top: 50%; transform: translateY(-50%); font-size: 14px; font-weight: 600; color: #94a3b8; pointer-events: none; }
        .lf-input {
          width: 100%; height: 50px; padding: 0 14px; border: 1px solid #cbd5e1; border-radius: 12px; font-family: inherit; font-size: 15px;
          color: #0f172a; background: #fff; transition: border .15s, box-shadow .15s; outline: none;
        }
        .lf-input.pre { padding-left: 32px; }
        .lf-input:focus { border-color: #6366f1; box-shadow: 0 0 0 4px rgba(99,102,241,.12); }
        .lf-err { display: flex; gap: 8px; align-items: center; background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; padding: 11px 14px; border-radius: 12px; font-size: 13px; font-weight: 500; margin-bottom: 18px; }

        /* Live summary strip */
        .lf-summary { margin-top: 22px; display: flex; align-items: center; gap: 14px; flex-wrap: wrap; border: 1px solid #e0e7ff; border-radius: 16px; padding: 14px 18px; background: linear-gradient(135deg,#f8fafc,#eef2ff); }
        .lf-summary-ic { width: 40px; height: 40px; border-radius: 12px; background: #fff; border: 1px solid #c7d2fe; display: flex; align-items: center; justify-content: center; font-size: 18px; flex-shrink: 0; }
        .lf-summary-main { flex: 1; min-width: 180px; }
        .lf-summary-lbl { font-size: 10.5px; font-weight: 700; letter-spacing: .6px; text-transform: uppercase; color: #4f46e5; }
        .lf-summary-txt { font-size: 14px; font-weight: 600; color: #334155; margin-top: 2px; }
        .lf-summary-txt b { color: #0f172a; }
        .lf-summary-amt { font-size: 22px; font-weight: 800; letter-spacing: -.4px; color: #0f172a; font-variant-numeric: tabular-nums; }

        .lf-actions { display: flex; gap: 12px; justify-content: flex-end; margin-top: 24px; padding-top: 20px; border-top: 1px solid #e2e8f0; }
        .lf-btn { height: 46px; padding: 0 24px; border-radius: 12px; font-family: inherit; font-size: 14px; font-weight: 600; cursor: pointer; transition: all .15s; }
        .lf-save { border: none; background: #0f172a; color: #fff; box-shadow: 0 6px 16px rgba(15,23,42,.18); }
        .lf-save:hover:not(:disabled) { background: #1e293b; transform: translateY(-1px); }
        .lf-save:disabled { opacity: .6; cursor: not-allowed; }
        .lf-cancel { border: 1px solid #cbd5e1; background: #fff; color: #334155; }
        .lf-cancel:hover { background: #f1f5f9; }
        @media (max-width: 620px) {
          .lf-grid { grid-template-columns: 1fr; } .lf-card { padding: 22px 18px; }
          .lf-actions { flex-direction: column-reverse; } .lf-btn { width: 100%; }
        }

        /* Full-screen success overlay */
        .lf-overlay {
          position: fixed; inset: 0; z-index: 10000;
          display: flex; align-items: center; justify-content: center;
          background: rgba(247,247,248,0.72);
          backdrop-filter: blur(10px) saturate(1.1);
          -webkit-backdrop-filter: blur(10px) saturate(1.1);
          animation: lfovFade 0.4s ease forwards;
          font-family: 'Inter', sans-serif;
        }
        @keyframes lfovFade { from { opacity: 0; } to { opacity: 1; } }
        .lf-ov-panel {
          position: relative;
          width: 100%; max-width: 380px; margin: 0 20px;
          background: rgba(255,255,255,0.85);
          border: 1px solid rgba(255,255,255,0.9);
          border-radius: 24px;
          padding: 40px 36px 32px;
          text-align: center;
          box-shadow: 0 24px 80px rgba(16,24,40,0.18), 0 2px 8px rgba(16,24,40,0.06);
          animation: lfpanelIn 0.5s cubic-bezier(0.18,0.89,0.32,1.28) forwards;
          overflow: hidden;
        }
        @keyframes lfpanelIn { from { opacity: 0; transform: translateY(18px) scale(0.95); } to { opacity: 1; transform: translateY(0) scale(1); } }
        .lf-ov-glow {
          position: absolute; top: -40px; left: 50%; transform: translateX(-50%);
          width: 260px; height: 260px; border-radius: 50%;
          background: radial-gradient(circle, rgba(34,197,94,0.16) 0%, rgba(34,197,94,0) 70%);
          pointer-events: none;
        }
        .lf-ov-check { position: relative; width: 76px; height: 76px; margin: 0 auto 22px; }
        .lf-ov-check > svg { width: 100%; height: 100%; transform: rotate(-90deg); }
        .lf-ov-ring {
          fill: none; stroke: #22c55e; stroke-width: 4; stroke-linecap: round;
          stroke-dasharray: 226; stroke-dashoffset: 226;
          animation: lfringDraw 0.7s ease forwards 0.15s;
        }
        @keyframes lfringDraw { to { stroke-dashoffset: 0; } }
        .lf-ov-disc {
          position: absolute; inset: 12px; border-radius: 50%;
          background: linear-gradient(135deg, #22c55e, #16a34a);
          display: flex; align-items: center; justify-content: center;
          transform: scale(0); animation: lfdiscPop 0.45s cubic-bezier(0.18,0.89,0.32,1.28) forwards 0.45s;
          box-shadow: 0 6px 18px rgba(34,197,94,0.35);
        }
        @keyframes lfdiscPop { from { transform: scale(0); } 60% { transform: scale(1.12); } to { transform: scale(1); } }
        .lf-ov-tick { width: 30px; height: 30px; transform: none !important; }
        .lf-ov-tick path {
          fill: none; stroke: #fff; stroke-width: 3; stroke-linecap: round; stroke-linejoin: round;
          stroke-dasharray: 40; stroke-dashoffset: 40;
          animation: lftickDraw 0.4s ease forwards 0.7s;
        }
        @keyframes lftickDraw { to { stroke-dashoffset: 0; } }
        .lf-ov-title {
          font-size: 21px; font-weight: 600; color: #18181b; letter-spacing: -0.3px;
          margin-bottom: 7px; opacity: 0; animation: lffadeUp 0.45s ease forwards 0.7s;
        }
        .lf-ov-sub {
          font-size: 13.5px; color: #6b7280; line-height: 1.5;
          opacity: 0; animation: lffadeUp 0.45s ease forwards 0.82s;
        }
        @keyframes lffadeUp { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
        .lf-ov-progress {
          margin-top: 24px; height: 4px; width: 100%;
          background: #eef0f2; border-radius: 99px; overflow: hidden;
          opacity: 0; animation: lffadeUp 0.4s ease forwards 0.95s;
        }
        .lf-ov-bar {
          height: 100%; width: 100%;
          background: linear-gradient(90deg, #22c55e, #16a34a);
          border-radius: 99px;
          transform-origin: left;
          transform: scaleX(0);
          animation: lfbarFill 1.8s linear forwards 1s;
        }
        @keyframes lfbarFill { from { transform: scaleX(0); } to { transform: scaleX(1); } }
        .lf-ov-foot {
          margin-top: 12px; font-size: 11.5px; color: #9ca3af;
          display: flex; align-items: center; justify-content: center; gap: 6px;
          opacity: 0; animation: lffadeUp 0.4s ease forwards 1s;
        }
        .lf-ov-dot { width: 5px; height: 5px; border-radius: 50%; background: #22c55e; animation: lfpulse 1s ease-in-out infinite; }
        @keyframes lfpulse { 0%,100% { opacity: 0.3; } 50% { opacity: 1; } }
      `}</style>

      <div className="lf-wrap">
        <button className="lf-back" onClick={() => navigate('/lending')}>← Back to Lending</button>
        <div className="lf-eyebrow">Personal Accounts<span>/</span>Lending</div>
        <h2 className="lf-title">Add Lending</h2>
        <p className="lf-sub">
          <span className="lf-personal">● Personal account · not linked to Home / Office pools</span>
          Record money you have lent out.
        </p>

        <div className="lf-card">
          {error && <div className="lf-err">⚠ {error}</div>}

          <div className="lf-grid">
            <div className="lf-field full">
              <label className="lf-label">Lent to</label>
              <input
                className="lf-input" type="text" name="name"
                value={form.name} onChange={handleChange}
                placeholder="e.g. Rahul"
                autoFocus
              />
            </div>

            <div className="lf-field">
              <label className="lf-label">Amount</label>
              <div className="lf-in">
                <span className="lf-pre">₹</span>
                <input
                  className="lf-input pre" type="number" name="amount" min="0" step="any"
                  value={form.amount} onChange={handleChange}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleSubmit() }}
                  placeholder="10000"
                />
              </div>
            </div>

            <div className="lf-field">
              <label className="lf-label">Date <em>lent on</em></label>
              <input
                className="lf-input" type="date" name="date"
                value={form.date} onChange={handleChange}
              />
            </div>
          </div>

          <div className="lf-summary">
            <div className="lf-summary-ic">🤝</div>
            <div className="lf-summary-main">
              <div className="lf-summary-lbl">Summary</div>
              <div className="lf-summary-txt">
                Lending to <b>{form.name.trim() || '—'}</b> on <b>{fmtDate(form.date)}</b>
              </div>
            </div>
            <div className="lf-summary-amt">₹{fmt(form.amount)}</div>
          </div>

          <div className="lf-actions">
            <button className="lf-btn lf-cancel" onClick={() => navigate('/lending')} disabled={submitting}>
              Cancel
            </button>
            <button className="lf-btn lf-save" onClick={handleSubmit} disabled={submitting}>
              {submitting ? 'Saving…' : '✓ Save Lending'}
            </button>
          </div>
        </div>
      </div>

      {/* Full-screen success overlay */}
      {success && (
        <div className="lf-overlay">
          <div className="lf-ov-panel">
            <div className="lf-ov-glow" />
            <div className="lf-ov-check">
              <svg viewBox="0 0 80 80">
                <circle className="lf-ov-ring" cx="40" cy="40" r="36" />
              </svg>
              <div className="lf-ov-disc">
                <svg className="lf-ov-tick" viewBox="0 0 24 24">
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              </div>
            </div>
            <div className="lf-ov-title">Lending recorded</div>
            <div className="lf-ov-sub">Your lending record has been saved successfully.</div>
            <div className="lf-ov-progress"><div className="lf-ov-bar" /></div>
            <div className="lf-ov-foot">
              <span className="lf-ov-dot" /> Redirecting to lending&hellip;
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default Lendingform