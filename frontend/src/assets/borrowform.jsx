import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'

const API_BASE = import.meta.env.VITE_API_BASE || 'http://localhost:5000/api'

// Borrowing is a personal account — it is NOT linked to the Home / Office pools.

const todayISO = () => {
  const d = new Date()
  const off = d.getTimezoneOffset()
  const local = new Date(d.getTime() - off * 60000)
  return local.toISOString().slice(0, 10)
}

const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']

const Borrowform = () => {
  const navigate = useNavigate()
  const [form, setForm] = useState({
    name: '',
    amount: '',
    rateOfInterest: '',
    tenure: '',
    date: todayISO(),
  })
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [toast, setToast] = useState(null)   // { type, msg }

  const showToast = (type, msg) => {
    setToast({ type, msg })
    setTimeout(() => setToast(null), 3000)
  }

  const handleChange = (e) => {
    const { name, value } = e.target
    setForm(prev => ({ ...prev, [name]: value }))
  }

  // live preview: every month = principal (amount/tenure) + interest (amount*rate%)
  const amt = Number(form.amount) || 0
  const rate = Number(form.rateOfInterest) || 0
  const ten = Number(form.tenure) || 0
  const monthlyPrincipal = ten > 0 ? amt / ten : 0
  const monthlyInterest = amt * (rate / 100)
  const monthlyTotal = monthlyPrincipal + monthlyInterest
  const totalInterest = monthlyInterest * ten
  const totalRepay = amt + totalInterest

  // Repayment period: from the borrow month, for `tenure` months
  const period = (() => {
    if (!form.date || ten <= 0) return ''
    const [y, m] = form.date.split('-').map(Number)
    if (!y || !m) return ''
    const end = new Date(y, m - 1 + ten - 1, 1)
    return `${MONTHS[m - 1]} ${y} → ${MONTHS[end.getMonth()]} ${end.getFullYear()}`
  })()

  const handleSubmit = async () => {
    setError('')
    if (!form.name.trim()) return setError('Name is required')
    if (form.amount === '' || Number(form.amount) < 0) return setError('Enter a valid amount')
    if (form.rateOfInterest === '' || Number(form.rateOfInterest) < 0) return setError('Enter a valid rate of interest')
    if (form.tenure === '' || Number(form.tenure) <= 0) return setError('Enter a valid tenure (at least 1 month)')
    if (!form.date) return setError('Date is required')

    setSubmitting(true)
    try {
      const res = await fetch(`${API_BASE}/borrow`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name.trim(),
          amount: Number(form.amount),
          rateOfInterest: Number(form.rateOfInterest),
          tenure: Number(form.tenure),
          date: form.date,
        }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || 'Failed to save borrow record')
      }
      showToast('success', 'Borrow record saved.')
      setTimeout(() => navigate('/borrow'), 1200)
    } catch (err) {
      setError(err.message)
      showToast('error', err.message || 'Something went wrong.')
      setSubmitting(false)
    }
  }

  const fmt = (n) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })
  const showPreview = amt > 0 && ten > 0 && rate >= 0

  return (
    <div className="bf-page">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
        .bf-page, .bf-page * { box-sizing: border-box; }
        .bf-page {
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif; color: #0f172a;
          width: 100%; min-height: 100vh; background: #f8fafc;
          padding: clamp(16px,2.2vw,32px) clamp(14px,2.4vw,36px) 60px;
        }
        .bf-wrap { max-width: 760px; margin: 0 auto; }
        .bf-back { display: inline-flex; align-items: center; gap: 6px; border: none; background: none; padding: 0; font-family: inherit; font-size: 13px; font-weight: 600; color: #64748b; cursor: pointer; margin-bottom: 14px; }
        .bf-back:hover { color: #4f46e5; }
        .bf-eyebrow { font-size: 11px; font-weight: 700; letter-spacing: .8px; text-transform: uppercase; color: #4f46e5; margin-bottom: 6px; }
        .bf-eyebrow span { color: #94a3b8; margin: 0 6px; }
        .bf-title { font-size: clamp(24px,2.4vw,30px); font-weight: 800; letter-spacing: -.6px; margin: 0 0 6px; }
        .bf-sub { font-size: 13.5px; color: #64748b; margin: 0 0 20px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .bf-personal { display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; border-radius: 999px; background: #eef2ff; border: 1px solid #e0e7ff; color: #4338ca; font-size: 11.5px; font-weight: 600; }

        .bf-card { position: relative; background: #fff; border: 1px solid #e2e8f0; border-radius: 22px; padding: 28px; box-shadow: 0 1px 3px rgba(15,23,42,.04); overflow: hidden; }
        .bf-card::before { content: ''; position: absolute; top: 0; left: 0; right: 0; height: 4px; background: linear-gradient(90deg,#4f46e5,#7c3aed,#6366f1); }
        .bf-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 18px 18px; }
        .bf-field.full { grid-column: 1 / -1; }
        .bf-label { display: flex; justify-content: space-between; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .6px; color: #475569; margin-bottom: 8px; }
        .bf-label em { font-style: normal; text-transform: none; letter-spacing: 0; color: #94a3b8; font-weight: 500; }
        .bf-in { position: relative; }
        .bf-pre { position: absolute; left: 14px; top: 50%; transform: translateY(-50%); font-size: 14px; font-weight: 600; color: #94a3b8; pointer-events: none; }
        .bf-suf { position: absolute; right: 14px; top: 50%; transform: translateY(-50%); font-size: 12px; font-weight: 600; color: #94a3b8; pointer-events: none; }
        .bf-input {
          width: 100%; height: 50px; padding: 0 14px; border: 1px solid #cbd5e1; border-radius: 12px; font-family: inherit; font-size: 15px;
          color: #0f172a; background: #fff; transition: border .15s, box-shadow .15s; outline: none;
        }
        .bf-input.pre { padding-left: 32px; }
        .bf-input.suf { padding-right: 82px; }
        .bf-input:focus { border-color: #6366f1; box-shadow: 0 0 0 4px rgba(99,102,241,.12); }
        .bf-hint { font-size: 11.5px; color: #94a3b8; margin-top: 6px; }
        .bf-err { display: flex; gap: 8px; align-items: center; background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; padding: 11px 14px; border-radius: 12px; font-size: 13px; font-weight: 500; margin-bottom: 18px; }

        /* Monthly split preview */
        .bf-preview { margin-top: 22px; border: 1px solid #e0e7ff; border-radius: 18px; padding: 18px; background: linear-gradient(135deg,#f8fafc,#eef2ff); }
        .bf-preview-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 14px; }
        .bf-preview-title { font-size: 11px; font-weight: 700; letter-spacing: .7px; text-transform: uppercase; color: #4f46e5; }
        .bf-preview-period { font-size: 12px; font-weight: 600; color: #334155; background: #fff; border: 1px solid #e2e8f0; border-radius: 999px; padding: 4px 11px; }
        .bf-preview-row { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
        .bf-preview-item { border-radius: 14px; padding: 12px 14px; background: #fff; border: 1px solid #e2e8f0; }
        .bf-preview-item.principal { border-color: #ddd6fe; }
        .bf-preview-item.interest { border-color: #fde68a; }
        .bf-preview-item.total { background: #0f172a; border-color: #0f172a; color: #fff; }
        .bf-preview-lbl { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .5px; }
        .bf-preview-item.principal .bf-preview-lbl { color: #6d28d9; }
        .bf-preview-item.interest .bf-preview-lbl { color: #b45309; }
        .bf-preview-item.total .bf-preview-lbl { color: #a5b4fc; }
        .bf-preview-val { font-size: 18px; font-weight: 800; margin-top: 4px; font-variant-numeric: tabular-nums; letter-spacing: -.3px; }
        .bf-preview-foot { display: flex; gap: 18px; flex-wrap: wrap; font-size: 12px; color: #64748b; margin-top: 12px; }
        .bf-preview-foot b { color: #0f172a; }

        .bf-actions { display: flex; gap: 12px; justify-content: flex-end; margin-top: 24px; padding-top: 20px; border-top: 1px solid #e2e8f0; }
        .bf-btn { height: 46px; padding: 0 24px; border-radius: 12px; font-family: inherit; font-size: 14px; font-weight: 600; cursor: pointer; transition: all .15s; }
        .bf-save { border: none; background: #0f172a; color: #fff; box-shadow: 0 6px 16px rgba(15,23,42,.18); }
        .bf-save:hover:not(:disabled) { background: #1e293b; transform: translateY(-1px); }
        .bf-save:disabled { opacity: .6; cursor: not-allowed; }
        .bf-cancel { border: 1px solid #cbd5e1; background: #fff; color: #334155; }
        .bf-cancel:hover { background: #f1f5f9; }

        /* Toast — bottom centre */
        .bf-toast {
          position: fixed; bottom: 28px; left: 50%; transform: translateX(-50%); padding: 12px 18px; border-radius: 14px;
          font-family: 'Inter', sans-serif; font-size: 13px; font-weight: 600; display: flex; align-items: center; gap: 10px; z-index: 9999;
          box-shadow: 0 12px 32px rgba(15,23,42,.18); background: #fff; animation: bfToastIn .28s ease; max-width: 380px;
        }
        .bf-toast.success { color: #15803d; border: 1px solid #bbf7d0; }
        .bf-toast.error { color: #dc2626; border: 1px solid #fecaca; }
        .bf-toast-ic { width: 22px; height: 22px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700; color: #fff; flex-shrink: 0; }
        .bf-toast-ic.success { background: #22c55e; } .bf-toast-ic.error { background: #ef4444; }
        @keyframes bfToastIn { from { opacity: 0; transform: translate(-50%, 14px); } to { opacity: 1; transform: translate(-50%, 0); } }
        @media (max-width: 620px) {
          .bf-grid { grid-template-columns: 1fr; } .bf-preview-row { grid-template-columns: 1fr; } .bf-card { padding: 22px 18px; }
          .bf-actions { flex-direction: column-reverse; } .bf-btn { width: 100%; }
        }
      `}</style>

      <div className="bf-wrap">
        <button className="bf-back" onClick={() => navigate('/borrow')}>← Back to Borrowings</button>
        <div className="bf-eyebrow">Personal Accounts<span>/</span>Borrowings</div>
        <h2 className="bf-title">Add Borrowing</h2>
        <p className="bf-sub">
          <span className="bf-personal">● Personal account · not linked to Home / Office pools</span>
          Rate of interest is per month.
        </p>

        <div className="bf-card">
          {error && <div className="bf-err">⚠ {error}</div>}

          <div className="bf-grid">
            <div className="bf-field full">
              <label className="bf-label">Borrowed from</label>
              <input
                className="bf-input" type="text" name="name"
                value={form.name} onChange={handleChange}
                placeholder="e.g. HDFC Loan, Rahul"
                autoFocus
              />
            </div>

            <div className="bf-field">
              <label className="bf-label">Amount</label>
              <div className="bf-in">
                <span className="bf-pre">₹</span>
                <input
                  className="bf-input pre" type="number" name="amount" min="0" step="any"
                  value={form.amount} onChange={handleChange}
                  placeholder="100000"
                />
              </div>
            </div>

            <div className="bf-field">
              <label className="bf-label">Date <em>borrowed on</em></label>
              <input
                className="bf-input" type="date" name="date"
                value={form.date} onChange={handleChange}
              />
            </div>

            <div className="bf-field">
              <label className="bf-label">Rate of interest <em>0 = interest-free</em></label>
              <div className="bf-in">
                <input
                  className="bf-input suf" type="number" name="rateOfInterest" min="0" step="any"
                  value={form.rateOfInterest} onChange={handleChange}
                  placeholder="e.g. 1.5"
                />
                <span className="bf-suf">% / month</span>
              </div>
            </div>

            <div className="bf-field">
              <label className="bf-label">Tenure</label>
              <div className="bf-in">
                <input
                  className="bf-input suf" type="number" name="tenure" min="1" step="1"
                  value={form.tenure} onChange={handleChange}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleSubmit() }}
                  placeholder="e.g. 12"
                />
                <span className="bf-suf">months</span>
              </div>
            </div>
          </div>

          {showPreview && (
            <div className="bf-preview">
              <div className="bf-preview-head">
                <span className="bf-preview-title">Every month for {ten} month{ten !== 1 ? 's' : ''}</span>
                {period && <span className="bf-preview-period">🗓 {period}</span>}
              </div>
              <div className="bf-preview-row">
                <div className="bf-preview-item principal">
                  <div className="bf-preview-lbl">Principal</div>
                  <div className="bf-preview-val">₹{fmt(monthlyPrincipal)}</div>
                </div>
                <div className="bf-preview-item interest">
                  <div className="bf-preview-lbl">Interest</div>
                  <div className="bf-preview-val">₹{fmt(monthlyInterest)}</div>
                </div>
                <div className="bf-preview-item total">
                  <div className="bf-preview-lbl">Monthly total</div>
                  <div className="bf-preview-val">₹{fmt(monthlyTotal)}</div>
                </div>
              </div>
              <div className="bf-preview-foot">
                <span>Total interest <b>₹{fmt(totalInterest)}</b></span>
                <span>Total to repay <b>₹{fmt(totalRepay)}</b></span>
                <span>Interest = {rate}% of ₹{fmt(amt)} every month</span>
              </div>
            </div>
          )}

          <div className="bf-actions">
            <button className="bf-btn bf-cancel" onClick={() => navigate('/borrow')} disabled={submitting}>
              Cancel
            </button>
            <button className="bf-btn bf-save" onClick={handleSubmit} disabled={submitting}>
              {submitting ? 'Saving…' : '✓ Save Borrowing'}
            </button>
          </div>
        </div>
      </div>

      {toast && (
        <div className={`bf-toast ${toast.type}`}>
          <span className={`bf-toast-ic ${toast.type}`}>{toast.type === 'success' ? '✓' : '!'}</span>
          {toast.msg}
        </div>
      )}
    </div>
  )
}

export default Borrowform