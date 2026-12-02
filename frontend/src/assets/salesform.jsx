import React, { useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'

const SALES_CACHE_KEY = 'local_sales_data_cache'
const API_BASE = import.meta.env.VITE_API_BASE
// Route where <Salestable /> is mounted — change this if yours is different
const SALES_TABLE_PATH = '/salestable'

const SOURCES = [
  { id: 'cash', label: 'Cash', icon: '💵', bg: '#f0fdf4', color: '#16834a', border: '#bbf7d0' },
  { id: 'upi',  label: 'UPI',  icon: '📱', bg: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe' },
  { id: 'card', label: 'Card', icon: '💳', bg: '#faf5ff', color: '#7c3aed', border: '#e9d5ff' },
]

const EMPTY = { name: '', contactNumber: '', amount: '', source: 'cash', billNumber: '', comment: '' }

const validate = (f) => {
  const e = {}
  if (!f.name.trim()) e.name = 'Customer name is required'
  if (!f.contactNumber.trim()) e.contactNumber = 'Contact number is required'
  else if (!/^[0-9]{10}$/.test(f.contactNumber.trim())) e.contactNumber = 'Enter a 10-digit mobile number'
  if (f.amount === '' || f.amount === null) e.amount = 'Amount is required'
  else if (!(Number(f.amount) > 0)) e.amount = 'Amount must be greater than 0'
  if (!f.billNumber.trim()) e.billNumber = 'Bill number is required'
  return e
}

const Salesform = () => {
  const navigate = useNavigate()
  const [form, setForm] = useState(EMPTY)
  const [errors, setErrors] = useState({})
  const [touched, setTouched] = useState({})
  const [saving, setSaving] = useState(false)
  const [serverError, setServerError] = useState('')

  const update = useCallback((key, value) => {
    setForm(f => {
      const next = { ...f, [key]: value }
      setErrors(validate(next))
      return next
    })
  }, [])

  const blur = (key) => setTouched(t => ({ ...t, [key]: true }))
  const showErr = (key) => touched[key] && errors[key]

  const submit = async (e) => {
    e.preventDefault()
    setServerError('')
    const errs = validate(form)
    setErrors(errs)
    setTouched({ name: true, contactNumber: true, amount: true, billNumber: true })
    if (Object.keys(errs).length) return

    setSaving(true)
    try {
      const res = await fetch(`${API_BASE}/sales`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name.trim(),
          contactNumber: form.contactNumber.trim(),
          amount: Number(form.amount),
          source: form.source,
          billNumber: form.billNumber.trim(),
          comment: form.comment.trim(),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not save the sale')

      // Put the new sale at the top of the table's cache so it shows instantly
      try {
        const cached = JSON.parse(sessionStorage.getItem(SALES_CACHE_KEY) || '[]')
        sessionStorage.setItem(SALES_CACHE_KEY, JSON.stringify([data, ...(Array.isArray(cached) ? cached : [])]))
      } catch (_) { sessionStorage.removeItem(SALES_CACHE_KEY) }

      navigate(SALES_TABLE_PATH)
    } catch (err) {
      setServerError(err.message)
      setSaving(false)
    }
  }

  const now = new Date()
  const fyStart = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1
  const fyText = `${fyStart}-${String((fyStart + 1) % 100).padStart(2, '0')}`
  const method = SOURCES.find(s => s.id === form.source) || SOURCES[0]
  const amountNum = Number(form.amount)
  const amountText = form.amount !== '' && amountNum > 0 ? '₹' + amountNum.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '₹0'

  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
        *, *::before, *::after { box-sizing: border-box; }
        input[type=number]::-webkit-inner-spin-button, input[type=number]::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
        input[type=number] { -moz-appearance: textfield; }
        .sf-page { width: 100%; min-height: 100vh; background: #f8fafc; padding: clamp(18px, 2.6vw, 40px) clamp(14px, 2.6vw, 40px) 64px; font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif; color: #0f172a; }
        .sf-wrap { max-width: 1120px; margin: 0 auto; }
        .sf-back { display: inline-flex; align-items: center; gap: 6px; border: none; background: transparent; font: inherit; font-size: 13px; font-weight: 600; color: #64748b; cursor: pointer; padding: 0; margin-bottom: 14px; }
        .sf-back svg { transition: transform .15s; }
        .sf-back:hover { color: #4f46e5; }
        .sf-back:hover svg { transform: translateX(-3px); }
        .sf-topbar { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-bottom: 26px; }
        .sf-eyebrow { font-size: 11px; font-weight: 700; letter-spacing: .8px; text-transform: uppercase; color: #4f46e5; margin-bottom: 6px; }
        .sf-eyebrow span { color: #94a3b8; margin: 0 6px; }
        .sf-heading { font-size: clamp(28px, 2.8vw, 38px); font-weight: 800; margin: 0; line-height: 1.15; letter-spacing: -0.9px; }
        .sf-sub { font-size: 15.5px; color: #64748b; margin-top: 8px; }
        .sf-ledger { display: inline-flex; align-items: center; gap: 9px; padding: 7px 15px; border-radius: 999px; background: #eef2ff; border: 1px solid #e0e7ff; color: #3730a3; font-size: 14px; font-weight: 500; white-space: nowrap; }
        .sf-ledger b { font-weight: 700; }
        .sf-ledger .dot { width: 8px; height: 8px; border-radius: 50%; background: #10b981; animation: sf-pulse 1.8s ease-in-out infinite; }
        @keyframes sf-pulse { 0%,100% { opacity: 1 } 50% { opacity: .35 } }

        .sf-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 22px; box-shadow: 0 1px 3px rgba(15,23,42,0.04); overflow: hidden; }
        .sf-body { padding: clamp(20px, 3vw, 40px); display: grid; grid-template-columns: 1fr 1fr; gap: 28px 26px; }
        .sf-field { display: flex; flex-direction: column; min-width: 0; }
        .sf-field.wide { grid-column: 1 / -1; }
        .sf-label-row { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
        .sf-label { font-size: 14.5px; font-weight: 600; color: #334155; letter-spacing: 1px; text-transform: uppercase; }
        .sf-req { color: #f43f5e; margin-left: 3px; }
        .sf-opt { font-size: 14px; color: #94a3b8; }
        .sf-input-wrap { position: relative; }
        .sf-input, .sf-textarea { font: inherit; font-size: 16.5px; color: #0f172a; border: 1px solid #cbd5e1; border-radius: 13px; height: 54px; padding: 0 18px; background: #fff; outline: none; width: 100%; box-shadow: 0 1px 2px rgba(15,23,42,0.04); transition: border-color .15s, box-shadow .15s; }
        .sf-input::placeholder, .sf-textarea::placeholder { color: #94a3b8; }
        .sf-input:hover:not(:focus):not(:disabled), .sf-textarea:hover:not(:focus):not(:disabled) { border-color: #94a3b8; }
        .sf-input:focus, .sf-textarea:focus { border-color: #6366f1; box-shadow: 0 0 0 4px rgba(99,102,241,0.12); }
        .sf-input.err, .sf-textarea.err { border-color: #fb7185; background: #fff1f2; }
        .sf-input:disabled, .sf-textarea:disabled { background: #f8fafc; color: #94a3b8; }
        .sf-input.has-right { padding-right: 46px; }
        .sf-input.has-cc { padding-left: 62px; }
        .sf-input.money { padding-left: 42px; height: 58px; font-size: 19px; font-weight: 600; font-variant-numeric: tabular-nums; }
        .sf-textarea { height: auto; min-height: 140px; padding: 16px 18px; resize: vertical; line-height: 1.5; }
        .sf-ic-right { position: absolute; right: 16px; top: 50%; transform: translateY(-50%); color: #94a3b8; pointer-events: none; display: flex; }
        .sf-cc { position: absolute; left: 18px; top: 50%; transform: translateY(-50%); font-size: 14.5px; font-weight: 500; color: #94a3b8; pointer-events: none; }
        .sf-rupee { position: absolute; left: 18px; top: 50%; transform: translateY(-50%); font-size: 19px; font-weight: 600; color: #475569; pointer-events: none; }
        .sf-error { font-size: 13.5px; color: #e11d48; margin-top: 8px; font-weight: 500; }

        .sf-methods { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 16px; }
        .sf-method { position: relative; display: flex; align-items: center; justify-content: center; gap: 10px; height: 64px; border-radius: 14px; border: 1px solid #e2e8f0; background: #fff; font: inherit; font-size: 17px; font-weight: 600; color: #1e293b; cursor: pointer; box-shadow: 0 1px 2px rgba(15,23,42,0.04); transition: all .15s; }
        .sf-method .ic { font-size: 20px; }
        .sf-method:hover:not(:disabled) { border-color: #cbd5e1; background: #f8fafc; }
        .sf-method:disabled { cursor: not-allowed; opacity: .6; }
        .sf-method .check { position: absolute; top: 8px; right: 8px; display: flex; }

        .sf-summary { grid-column: 1 / -1; display: flex; align-items: center; justify-content: space-between; gap: 14px; flex-wrap: wrap; padding: 18px 22px; border-radius: 16px; background: #f8fafc; border: 1px solid #e2e8f0; }
        .sf-summary-left { display: flex; align-items: center; gap: 16px; min-width: 0; }
        .sf-summary-ic { width: 42px; height: 42px; flex-shrink: 0; border-radius: 11px; background: #fff; border: 1px solid #e2e8f0; display: flex; align-items: center; justify-content: center; color: #4f46e5; box-shadow: 0 1px 2px rgba(15,23,42,0.05); }
        .sf-summary-title { font-size: 16px; font-weight: 600; color: #0f172a; }
        .sf-summary-sub { font-size: 14px; color: #64748b; margin-top: 3px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .sf-summary-chip { padding: 7px 14px; border-radius: 9px; background: #f1f5f9; color: #334155; font-size: 15px; font-weight: 500; white-space: nowrap; font-variant-numeric: tabular-nums; }
        .sf-summary-chip b { font-weight: 700; color: #0f172a; }

        .sf-ferr { grid-column: 1 / -1; padding: 12px 16px; border-radius: 12px; background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; font-size: 14px; }
        .sf-foot { margin: 0 clamp(20px, 3vw, 40px); padding: 26px 0 clamp(20px, 3vw, 40px); border-top: 1px solid #f1f5f9; display: flex; justify-content: flex-end; gap: 14px; }
        .sf-cancel { height: 52px; padding: 0 28px; background: #fff; color: #334155; border: 1px solid #cbd5e1; border-radius: 13px; font: inherit; font-size: 16.5px; font-weight: 500; cursor: pointer; transition: background .15s; }
        .sf-cancel:hover:not(:disabled) { background: #f8fafc; }
        .sf-submit { display: inline-flex; align-items: center; gap: 10px; height: 52px; padding: 0 28px; background: #0f172a; color: #fff; border: none; border-radius: 13px; font: inherit; font-size: 16.5px; font-weight: 700; cursor: pointer; box-shadow: 0 4px 12px rgba(15,23,42,0.2); transition: background .15s, transform .1s; }
        .sf-submit:hover:not(:disabled) { background: #000; transform: translateY(-1px); }
        .sf-submit:disabled, .sf-cancel:disabled { opacity: .55; cursor: not-allowed; }
        .sf-spinner { width: 15px; height: 15px; border: 2px solid rgba(255,255,255,.35); border-top-color: #fff; border-radius: 50%; animation: sf-spin .7s linear infinite; }
        @keyframes sf-spin { to { transform: rotate(360deg); } }
        @media (max-width: 640px) {
          .sf-body { grid-template-columns: 1fr; }
          .sf-methods { grid-template-columns: 1fr 1fr 1fr; gap: 10px; }
          .sf-method { flex-direction: column; gap: 4px; height: 72px; font-size: 15px; }
          .sf-foot { flex-direction: column-reverse; }
          .sf-foot > button { width: 100%; justify-content: center; }
          .sf-ledger { display: none; }
        }
      `}</style>

      <div className="sf-page">
        <div className="sf-wrap">
          <button type="button" className="sf-back" onClick={() => navigate(SALES_TABLE_PATH)}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M19 12H5M12 19l-7-7 7-7" /></svg>
            Back to Transactions
          </button>
          <div className="sf-topbar">
            <div>
              <div className="sf-eyebrow">Sales Records<span>/</span>New Transaction</div>
              <h1 className="sf-heading">Add Sale</h1>
              <div className="sf-sub">Record a new transaction — it will appear in your transaction log right away.</div>
            </div>
            <span className="sf-ledger"><span className="dot" />Financial year: <b>FY {fyText}</b></span>
          </div>

          <form className="sf-card" onSubmit={submit} noValidate>
            <div className="sf-body">
              <div className="sf-field">
                <div className="sf-label-row"><label className="sf-label" htmlFor="sf-name">Customer name<span className="sf-req">*</span></label></div>
                <div className="sf-input-wrap">
                  <input id="sf-name" className={`sf-input has-right${showErr('name') ? ' err' : ''}`} value={form.name}
                    onChange={e => update('name', e.target.value)} onBlur={() => blur('name')}
                    placeholder="e.g. Rahul Sharma" disabled={saving} autoFocus />
                  <span className="sf-ic-right"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="4" /><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1" /></svg></span>
                </div>
                {showErr('name') && <span className="sf-error">{errors.name}</span>}
              </div>

              <div className="sf-field">
                <div className="sf-label-row"><label className="sf-label" htmlFor="sf-contact">Contact number<span className="sf-req">*</span></label></div>
                <div className="sf-input-wrap">
                  <span className="sf-cc">+91</span>
                  <input id="sf-contact" className={`sf-input has-cc${showErr('contactNumber') ? ' err' : ''}`} value={form.contactNumber}
                    onChange={e => update('contactNumber', e.target.value.replace(/\D/g, '').slice(0, 10))} onBlur={() => blur('contactNumber')}
                    placeholder="10-digit mobile number" inputMode="numeric" disabled={saving} />
                </div>
                {showErr('contactNumber') && <span className="sf-error">{errors.contactNumber}</span>}
              </div>

              <div className="sf-field">
                <div className="sf-label-row"><label className="sf-label" htmlFor="sf-amount">Amount<span className="sf-req">*</span></label></div>
                <div className="sf-input-wrap">
                  <span className="sf-rupee">₹</span>
                  <input id="sf-amount" className={`sf-input money${showErr('amount') ? ' err' : ''}`} type="number" min="0" step="0.01" value={form.amount}
                    onChange={e => update('amount', e.target.value)} onBlur={() => blur('amount')}
                    placeholder="0.00" inputMode="decimal" disabled={saving} />
                </div>
                {showErr('amount') && <span className="sf-error">{errors.amount}</span>}
              </div>

              <div className="sf-field">
                <div className="sf-label-row"><label className="sf-label" htmlFor="sf-bill">Bill number<span className="sf-req">*</span></label></div>
                <div className="sf-input-wrap">
                  <input id="sf-bill" className={`sf-input has-right${showErr('billNumber') ? ' err' : ''}`} value={form.billNumber}
                    onChange={e => update('billNumber', e.target.value)} onBlur={() => blur('billNumber')}
                    placeholder="e.g. 1042" disabled={saving} />
                  <span className="sf-ic-right" style={{ fontSize: 18, fontWeight: 500 }}>#</span>
                </div>
                {showErr('billNumber') && <span className="sf-error">{errors.billNumber}</span>}
              </div>

              <div className="sf-field wide">
                <div className="sf-label-row"><label className="sf-label">Payment method<span className="sf-req">*</span></label></div>
                <div className="sf-methods" role="radiogroup" aria-label="Payment method">
                  {SOURCES.map(s => {
                    const active = form.source === s.id
                    return (
                      <button key={s.id} type="button" role="radio" aria-checked={active} className="sf-method" disabled={saving}
                        onClick={() => update('source', s.id)}
                        style={active ? { background: s.bg, color: s.color, border: `2px solid ${s.color}`, boxShadow: `0 2px 8px ${s.color}22` } : undefined}>
                        <span className="ic">{s.icon}</span>{s.label}
                        {active && (
                          <span className="check" aria-hidden="true">
                            <svg width="18" height="18" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill={s.color} /><path d="M7.5 12.5l3 3 6-6.5" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="sf-field wide">
                <div className="sf-label-row">
                  <label className="sf-label" htmlFor="sf-comment">Comment</label>
                  <span className="sf-opt">Optional</span>
                </div>
                <textarea id="sf-comment" className="sf-textarea" value={form.comment} onChange={e => update('comment', e.target.value)}
                  placeholder="Optional note about this sale" disabled={saving} />
              </div>

              {/* Live summary of what will be saved */}
              <div className="sf-summary" aria-live="polite">
                <div className="sf-summary-left">
                  <span className="sf-summary-ic">
                    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 2h12v20l-3-2-3 2-3-2-3 2z" /><line x1="9" y1="7" x2="15" y2="7" /><line x1="9" y1="11" x2="15" y2="11" /><line x1="9" y1="15" x2="13" y2="15" /></svg>
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div className="sf-summary-title">{form.billNumber.trim() ? `Bill #${form.billNumber.trim()}` : 'New sale'}</div>
                    <div className="sf-summary-sub">
                      {form.name.trim() || 'Customer'}{form.contactNumber ? ` · +91 ${form.contactNumber}` : ''} · {now.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                    </div>
                  </div>
                </div>
                <span className="sf-summary-chip"><b>{amountText}</b> via {method.icon} {method.label}</span>
              </div>

              {serverError && <div className="sf-ferr">{serverError}</div>}
            </div>

            <div className="sf-foot">
              <button type="button" className="sf-cancel" onClick={() => navigate(SALES_TABLE_PATH)} disabled={saving}>Cancel</button>
              <button type="submit" className="sf-submit" disabled={saving}>
                {saving
                  ? <span className="sf-spinner" />
                  : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>}
                {saving ? 'Saving…' : 'Save Sale'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </>
  )
}

export default Salesform