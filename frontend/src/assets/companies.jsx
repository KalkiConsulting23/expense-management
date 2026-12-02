import React, { useEffect, useState } from 'react'
import { TemplatePicker, TEMPLATES } from './invoices'

// ─── GSTIN check + state codes (same rules as the server) ───
const GST_STATES = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh',
  '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh',
  '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur',
  '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal',
  '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat',
  '25': 'Daman and Diu', '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra',
  '28': 'Andhra Pradesh (Old)', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala',
  '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman and Nicobar Islands', '36': 'Telangana',
  '37': 'Andhra Pradesh', '38': 'Ladakh', '97': 'Other Territory', '99': 'Centre Jurisdiction',
}
const STATE_NAMES = [...new Set(Object.entries(GST_STATES)
  .filter(([code]) => !['25', '28', '97', '99'].includes(code))
  .map(([, name]) => name))].sort()

// Same GSTIN check as the server (format + check digit), so mistakes show while typing
const GSTIN_FORMAT = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/
const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const parseGstin = (raw) => {
  const gstin = String(raw || '').trim().toUpperCase().replace(/\s+/g, '')
  if (gstin.length !== 15) return { valid: false, gstin, error: gstin ? `${gstin.length}/15 characters` : '' }
  if (!GSTIN_FORMAT.test(gstin)) return { valid: false, gstin, error: 'Not in GSTIN format (e.g. 23ABCDE1234F1Z5)' }
  if (!GST_STATES[gstin.slice(0, 2)]) return { valid: false, gstin, error: `Unknown state code ${gstin.slice(0, 2)}` }
  let sum = 0
  for (let i = 0; i < 14; i++) {
    const p = GSTIN_CHARS.indexOf(gstin[i]) * (i % 2 === 0 ? 1 : 2)
    sum += Math.floor(p / 36) + (p % 36)
  }
  if (GSTIN_CHARS[(36 - (sum % 36)) % 36] !== gstin[14]) {
    return { valid: false, gstin, error: 'Check digit does not match — please re-check the number' }
  }
  return { valid: true, gstin, stateCode: gstin.slice(0, 2), state: GST_STATES[gstin.slice(0, 2)], pan: gstin.slice(2, 12) }
}


// ─────────────────────────────────────────────────────────────
//  COMPANIES — your own business(es) that raise invoices
//  Logo, GSTIN, address, bank details and the invoice number series.
// ─────────────────────────────────────────────────────────────

const API_BASE = import.meta.env.VITE_API_BASE

// This financial year, e.g. "2026-27"
const CURRENT_FY = (() => {
  const d = new Date()
  const fy = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1
  return `${fy}-${String((fy + 1) % 100).padStart(2, '0')}`
})()

const BLANK = {
  name: '', tradeName: '', gstin: '', pan: '', email: '', phone: '', website: '', logo: '', signature: '',
  address: { line1: '', line2: '', city: '', state: '', stateCode: '', pincode: '', country: 'India' },
  bank: { accountName: '', bankName: '', accountNumber: '', ifsc: '', branch: '', swift: '', upi: '' },
  invoicePrefix: 'INV', lutNumber: '', arn: '', purposeCode: '', defaultSac: '998311', paymentTermsDays: 15,
  notes: '', terms: '', termsInternational: '', signatory: '', accentColor: '#18181b', isDefault: false, invoiceTemplate: 'modern',
}
const toForm = (c) => ({
  ...BLANK, ...c,
  address: { ...BLANK.address, ...(c.address || {}) },
  bank: { ...BLANK.bank, ...(c.bank || {}) },
})

// Shrinks an uploaded logo so it stays small in the database and the PDF
const readLogo = (file, maxW = 480, maxH = 200) => new Promise((resolve, reject) => {
  if (!file) return resolve('')
  if (!/^image\/(png|jpe?g|webp|svg\+xml)$/.test(file.type)) return reject(new Error('Use a PNG, JPG, WEBP or SVG image'))
  const reader = new FileReader()
  reader.onerror = () => reject(new Error('Could not read the image'))
  reader.onload = () => {
    const src = reader.result
    if (file.type === 'image/svg+xml') {
      if (src.length > 300 * 1024) return reject(new Error('SVG logo is too large'))
      return resolve(src)
    }
    const img = new Image()
    img.onerror = () => reject(new Error('Could not read the image'))
    img.onload = () => {
      const scale = Math.min(1, maxW / img.width, maxH / img.height)
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(img.width * scale))
      canvas.height = Math.max(1, Math.round(img.height * scale))
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height)
      resolve(canvas.toDataURL('image/png'))
    }
    img.src = src
  }
  reader.readAsDataURL(file)
})

const Companies = () => {
  const [companies, setCompanies] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null) // null = closed, {} = new, company = edit
  const [form, setForm] = useState(BLANK)
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(null)
  const [toast, setToast] = useState(null)

  const showToast = (type, msg) => { setToast({ type, msg }); setTimeout(() => setToast(null), 2800) }

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/companies/all`)
        const data = await res.json().catch(() => [])
        if (!res.ok) throw new Error(data.error || 'Could not load companies')
        setCompanies(Array.isArray(data) ? data : [])
      } catch (err) { setError(err.message) } finally { setLoading(false) }
    })()
  }, [])

  const openNew = () => { setEditing({}); setForm({ ...BLANK, isDefault: companies.length === 0 }); setFormError('') }
  const openEdit = (c) => { setEditing(c); setForm(toForm(c)); setFormError('') }
  const close = () => { if (!saving) setEditing(null) }

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  const setAddr = (k, v) => setForm(f => ({ ...f, address: { ...f.address, [k]: v } }))
  const setBank = (k, v) => setForm(f => ({ ...f, bank: { ...f.bank, [k]: v } }))

  const gst = form.gstin ? parseGstin(form.gstin) : null
  const onGstin = (v) => {
    const clean = v.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 15)
    const p = parseGstin(clean)
    setForm(f => ({
      ...f, gstin: clean,
      ...(p.valid ? { pan: p.pan, address: { ...f.address, state: p.state, stateCode: p.stateCode, country: 'India' } } : {}),
    }))
  }

  // Signature: kept wide and short, PNG so a transparent background stays transparent
  const onSignature = async (e) => {
    const file = e.target.files && e.target.files[0]
    e.target.value = ''
    try { const sig = await readLogo(file, 520, 180); if (sig) set('signature', sig) } catch (err) { setFormError(err.message) }
  }

  const onLogo = async (e) => {
    const file = e.target.files && e.target.files[0]
    e.target.value = ''
    try { const logo = await readLogo(file); if (logo) set('logo', logo) } catch (err) { setFormError(err.message) }
  }

  const save = async (e) => {
    e.preventDefault()
    setFormError('')
    if (!form.name.trim()) { setFormError('Company name is required'); return }
    if (form.gstin && !gst.valid) { setFormError(gst.error || 'GSTIN is not valid'); return }
    setSaving(true)
    try {
      const isEdit = Boolean(editing && editing._id)
      const body = { ...form }
      if (!body.gstin) body.address = { ...body.address, stateCode: Object.keys(GST_STATES).find(c => GST_STATES[c] === body.address.state) || '' }
      const res = await fetch(`${API_BASE}/companies/${isEdit ? `update/${editing._id}` : 'add'}`, {
        method: isEdit ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not save')
      setCompanies(list => {
        let next = isEdit ? list.map(c => (c._id === data._id ? data : c)) : [...list, data]
        if (data.isDefault) next = next.map(c => (c._id === data._id ? c : { ...c, isDefault: false }))
        return next.sort((a, b) => (b.isDefault - a.isDefault) || a.name.localeCompare(b.name))
      })
      setEditing(null)
      showToast('success', `${data.name} ${isEdit ? 'updated' : 'added'}`)
    } catch (err) { setFormError(err.message) } finally { setSaving(false) }
  }

  const doDelete = async () => {
    const c = confirmDelete
    try {
      const res = await fetch(`${API_BASE}/companies/delete/${c._id}`, { method: 'DELETE' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not delete')
      // The server makes another company the default if needed — reload the list
      const list = await (await fetch(`${API_BASE}/companies/all`)).json().catch(() => null)
      setCompanies(Array.isArray(list) ? list : companies.filter(x => x._id !== c._id))
      showToast('success', `${c.name} deleted`)
    } catch (err) { showToast('error', err.message) } finally { setConfirmDelete(null) }
  }

  // Numbers for the summary banner
  const defaultCompany = companies.find(c => c.isDefault)
  const gstCount = companies.filter(c => c.gstin).length
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

  const field = (label, value, onChange, opts = {}) => (
    <div className={`co-field${opts.wide ? ' wide' : ''}`}>
      <label>{label}{opts.required && <span className="co-req"> *</span>}</label>
      <input className="co-input" value={value ?? ''} onChange={e => onChange(e.target.value)} placeholder={opts.placeholder || ''}
        readOnly={opts.readOnly} type={opts.type || 'text'} disabled={saving} min={opts.min} max={opts.max} />
      {opts.hint && <span className="co-hint">{opts.hint}</span>}
    </div>
  )

  return (
    <div className="co-page">
      <style>{`
        .co-page, .co-overlay { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; -webkit-font-smoothing: antialiased; }
        .co-page { background: #f8fafc; width: 100%; max-width: none; min-height: 100vh; margin: 0; padding: 40px 32px 64px; color: #0f172a; }
        .co-page *, .co-overlay * { box-sizing: border-box; }

        /* Header */
        .co-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-bottom: 24px; }
        .co-eyebrow { font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #4f46e5; margin-bottom: 4px; }
        .co-title { font-size: 30px; font-weight: 700; margin: 0; letter-spacing: -0.02em; color: #0f172a; line-height: 1.2; }
        .co-sub { font-size: 14px; color: #64748b; margin: 4px 0 0; }
        .co-add { display: inline-flex; align-items: center; gap: 8px; padding: 10px 16px; border-radius: 8px; border: none; background: #0f172a; color: #fff; font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; box-shadow: 0 1px 2px rgba(15,23,42,0.1); transition: background .15s; }
        .co-add:hover { background: #1e293b; }

        /* KPI banner */
        .co-kpis { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; background: linear-gradient(90deg, #312e81, #3730a3 50%, #4338ca); color: #fff; border-radius: 12px; padding: 20px; margin-bottom: 32px; box-shadow: 0 1px 2px rgba(15,23,42,0.1); }
        .co-kpi-row { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 24px; flex: 1; min-width: 0; }
        .co-kpi { display: flex; flex-direction: column; min-width: 0; }
        .co-kpi + .co-kpi { border-left: 1px solid rgba(79,70,229,0.6); padding-left: 24px; }
        .co-kpi-label { font-size: 11px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: #c7d2fe; }
        .co-kpi-value { font-size: 18px; font-weight: 700; margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .co-fy { display: inline-flex; padding: 4px 12px; border-radius: 999px; font-size: 12px; font-weight: 600; background: rgba(255,255,255,0.15); border: 1px solid rgba(255,255,255,0.2); }

        /* Cards */
        .co-grid-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(420px, 1fr)); gap: 24px; }
        .co-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px; box-shadow: 0 1px 2px rgba(15,23,42,0.05); display: flex; flex-direction: column; justify-content: space-between; transition: box-shadow .15s; }
        .co-card:hover { box-shadow: 0 4px 12px rgba(15,23,42,0.08); }
        .co-card-top { display: flex; gap: 16px; align-items: flex-start; margin-bottom: 20px; }
        .co-logo { width: 48px; height: 48px; border-radius: 8px; border: 1px solid #c7d2fe; background: #eef2ff; display: flex; align-items: center; justify-content: center; overflow: hidden; flex-shrink: 0; font-weight: 800; color: #4f46e5; font-size: 20px; }
        .co-logo.has-img { background: #fff; border-color: #e2e8f0; }
        .co-logo img { max-width: 100%; max-height: 100%; object-fit: contain; }
        .co-name-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .co-name { font-weight: 700; font-size: 16px; color: #0f172a; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .co-id { font-size: 12px; font-weight: 500; color: #64748b; margin-top: 4px; }
        .co-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
        .co-id.co-mono { color: #475569; }
        .co-pill { display: inline-flex; align-items: center; font-size: 12px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; }
        .co-meta { border-top: 1px solid #f1f5f9; padding-top: 16px; display: flex; flex-direction: column; gap: 8px; font-size: 14px; color: #475569; }
        .co-meta p { margin: 0; }
        .co-meta b { color: #1e293b; font-weight: 600; }
        .co-meta .addr { color: #334155; font-weight: 500; }
        .co-meta .ok { color: #047857; font-weight: 500; }
        .co-actions { display: flex; gap: 10px; margin-top: 24px; padding-top: 16px; border-top: 1px solid #f1f5f9; }
        .co-btn { border: 1px solid #cbd5e1; background: #fff; color: #334155; border-radius: 8px; padding: 6px 14px; font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; transition: background .15s; }
        .co-btn:hover { background: #f8fafc; }
        .co-btn.del { border-color: #fecdd3; background: #fff1f2; color: #e11d48; }
        .co-btn.del:hover { background: #ffe4e6; }
        .co-empty { background: #fff; border: 1px dashed #cbd5e1; border-radius: 12px; padding: 48px 20px; text-align: center; color: #64748b; font-size: 14px; }

        /* Modal */
        .co-overlay { position: fixed; inset: 0; background: rgba(15,23,42,0.5); backdrop-filter: blur(3px); display: flex; align-items: center; justify-content: center; padding: 24px 14px; z-index: 1000; }
        .co-modal { background: #fff; border-radius: 16px; width: 100%; max-width: 720px; max-height: calc(100vh - 48px); display: flex; flex-direction: column; box-shadow: 0 24px 60px rgba(15,23,42,0.25); overflow: hidden; color: #0f172a; }
        .co-mhead { padding: 20px 24px 14px; border-bottom: 1px solid #f1f5f9; display: flex; justify-content: space-between; gap: 12px; flex-shrink: 0; }
        .co-mtitle { font-size: 17px; font-weight: 700; }
        .co-x { border: none; background: transparent; font-size: 22px; color: #94a3b8; cursor: pointer; line-height: 1; }
        .co-x:hover { color: #475569; }
        .co-mbody { padding: 6px 24px 18px; overflow-y: auto; flex: 1; min-height: 0; }
        .co-mfoot { padding: 14px 24px; border-top: 1px solid #f1f5f9; display: flex; justify-content: flex-end; gap: 8px; flex-shrink: 0; background: #f8fafc; }
        .co-section { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: #4f46e5; margin: 20px 0 10px; }
        .co-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px 14px; }
        .co-field { display: flex; flex-direction: column; min-width: 0; }
        .co-field.wide { grid-column: 1 / -1; }
        .co-field label { font-size: 12px; font-weight: 600; color: #475569; margin-bottom: 5px; }
        .co-req { color: #e11d48; }
        .co-input, .co-select, .co-textarea { font: inherit; font-size: 14px; color: #0f172a; border: 1px solid #cbd5e1; border-radius: 8px; padding: 8px 10px; background: #fff; outline: none; width: 100%; }
        .co-input:focus, .co-select:focus, .co-textarea:focus { border-color: #4f46e5; box-shadow: 0 0 0 3px rgba(79,70,229,0.15); }
        .co-input[readonly] { background: #f8fafc; color: #475569; }
        .co-textarea { resize: vertical; min-height: 56px; }
        .co-hint { font-size: 11px; color: #94a3b8; margin-top: 4px; }
        .co-hint.ok { color: #047857; } .co-hint.err { color: #e11d48; }
        .co-logo-row { display: flex; align-items: center; gap: 14px; }
        .co-logo-row .co-logo { width: 96px; height: 64px; font-size: 13px; font-weight: 600; color: #94a3b8; background: #f8fafc; border-color: #e2e8f0; }
        .co-check { display: flex; align-items: center; gap: 8px; font-size: 14px; margin-top: 16px; cursor: pointer; color: #334155; }
        .co-check input { accent-color: #4f46e5; }
        .co-ferr { margin-top: 14px; padding: 9px 12px; border-radius: 8px; background: #fff1f2; border: 1px solid #fecdd3; color: #be123c; font-size: 13px; }
        .co-primary { background: #0f172a; color: #fff; border: 1px solid #0f172a; border-radius: 8px; padding: 9px 18px; font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; }
        .co-primary:hover { background: #1e293b; }
        .co-primary:disabled { opacity: 0.55; }
        .co-ghost { background: #fff; color: #334155; border: 1px solid #cbd5e1; border-radius: 8px; padding: 9px 16px; font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; }
        .co-ghost:hover { background: #f8fafc; }
        .co-toast { position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%); padding: 11px 16px; border-radius: 8px; font-size: 14px; font-weight: 500; z-index: 1100; box-shadow: 0 8px 24px rgba(0,0,0,0.18); background: #0f172a; color: #fff; }
        .co-toast.error { background: #fff; color: #e11d48; border: 1px solid #fecdd3; }

        @media (max-width: 768px) {
          .co-page { padding: 24px 16px 48px; }
          .co-grid-cards { grid-template-columns: 1fr; }
          .co-title { font-size: 24px; }
        }
        @media (max-width: 600px) {
          .co-grid { grid-template-columns: 1fr; }
          .co-overlay { padding: 10px; }
          .co-kpi-row { grid-template-columns: 1fr; gap: 14px; }
          .co-kpi + .co-kpi { border-left: none; padding-left: 0; }
        }
      `}</style>

      <div className="co-head">
        <div>
          <div className="co-eyebrow">Invoicing / Business Profiles</div>
          <h2 className="co-title">Your Companies</h2>
          <p className="co-sub">The business details printed at the top of your invoices</p>
        </div>
        <button className="co-add" onClick={openNew}>+ Add Company</button>
      </div>

      {!loading && !error && companies.length > 0 && (
        <div className="co-kpis">
          <div className="co-kpi-row">
            <div className="co-kpi">
              <span className="co-kpi-label">Registered Entities</span>
              <span className="co-kpi-value">{plural(companies.length, 'Company', 'Companies')}</span>
            </div>
            <div className="co-kpi">
              <span className="co-kpi-label">Default Entity</span>
              <span className="co-kpi-value">{defaultCompany ? defaultCompany.name : '—'}</span>
            </div>
            <div className="co-kpi">
              <span className="co-kpi-label">GST Registered</span>
              <span className="co-kpi-value">{plural(gstCount, 'Entity', 'Entities')}</span>
            </div>
          </div>
          <span className="co-fy">FY {CURRENT_FY}</span>
        </div>
      )}

      {loading ? <div className="co-empty">Loading…</div>
        : error ? <div className="co-empty" style={{ color: '#e11d48' }}>{error}</div>
        : companies.length === 0 ? <div className="co-empty">Add your company first — its logo, GSTIN, address and bank details appear on every invoice.</div>
        : (
          <div className="co-grid-cards">
            {companies.map(c => (
              <article key={c._id} className="co-card">
                <div>
                  <div className="co-card-top">
                    <div className={`co-logo${c.logo ? ' has-img' : ''}`}>{c.logo ? <img src={c.logo} alt="" /> : (c.name || '?').charAt(0).toUpperCase()}</div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="co-name-row">
                        <h3 className="co-name">{c.name}</h3>
                        {c.isDefault && <span className="co-pill">Default</span>}
                      </div>
                      {c.gstin ? <div className="co-id co-mono">{c.gstin}</div> : <div className="co-id">Not GST registered</div>}
                    </div>
                  </div>
                  <div className="co-meta">
                    <p className="addr">{[c.address?.line1, c.address?.city, c.address?.state].filter(Boolean).join(', ') || 'No address yet'}</p>
                    <p>Invoices: <b>{c.invoicePrefix}/{CURRENT_FY}/001</b> • due in {c.paymentTermsDays} days</p>
                    <p>Template: <b>{(TEMPLATES.find(t => t.id === c.invoiceTemplate) || TEMPLATES[0]).name}</b></p>
                    {c.signature && <p className="ok">✓ Signature added</p>}
                    {c.bank?.accountNumber && <p>Bank: <b>{c.bank.bankName || 'Account'} ····{String(c.bank.accountNumber).slice(-4)}</b></p>}
                  </div>
                </div>
                <div className="co-actions">
                  <button className="co-btn" onClick={() => openEdit(c)}>Edit</button>
                  <button className="co-btn del" onClick={() => setConfirmDelete(c)}>Delete</button>
                </div>
              </article>
            ))}
          </div>
        )}

      {editing && (
        <div className="co-overlay" onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
          <form className="co-modal" onSubmit={save} role="dialog" aria-modal="true">
            <div className="co-mhead">
              <div className="co-mtitle">{editing._id ? `Edit ${editing.name}` : 'Add Company'}</div>
              <button type="button" className="co-x" onClick={close} aria-label="Close">×</button>
            </div>
            <div className="co-mbody">
              <div className="co-section">Logo</div>
              <div className="co-logo-row">
                <div className="co-logo">{form.logo ? <img src={form.logo} alt="Logo" /> : 'Logo'}</div>
                <label className="co-btn" style={{ display: 'inline-block' }}>
                  {form.logo ? 'Change' : 'Upload'} logo
                  <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={onLogo} hidden disabled={saving} />
                </label>
                {form.logo && <button type="button" className="co-btn del" onClick={() => set('logo', '')}>Remove</button>}
              </div>

              <div className="co-section">Signature (printed above "Authorized Signature")</div>
              <div className="co-logo-row">
                <div className="co-logo" style={{ width: 180, height: 64, background: '#fff' }}>{form.signature ? <img src={form.signature} alt="Signature" /> : <span style={{ fontSize: 11, fontWeight: 500 }}>No signature</span>}</div>
                <label className="co-btn" style={{ display: 'inline-block' }}>
                  {form.signature ? 'Change' : 'Upload'} signature
                  <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={onSignature} hidden disabled={saving} />
                </label>
                {form.signature && <button type="button" className="co-btn del" onClick={() => set('signature', '')}>Remove</button>}
              </div>
              <span className="co-hint">Sign on white paper and take a photo or scan, or use a PNG with a transparent background. It appears on every invoice from this company.</span>

              <div className="co-section">Business</div>
              <div className="co-grid">
                {field('Legal name', form.name, v => set('name', v), { required: true, wide: true, placeholder: 'e.g. Kalki Consulting' })}
                {field('Trade name', form.tradeName, v => set('tradeName', v), { placeholder: 'Optional' })}
                <div className="co-field">
                  <label>GSTIN</label>
                  <input className="co-input co-mono" value={form.gstin} onChange={e => onGstin(e.target.value)} placeholder="Leave empty if not registered" disabled={saving} />
                  {form.gstin && <span className={`co-hint ${gst.valid ? 'ok' : 'err'}`}>{gst.valid ? `✓ ${gst.state}` : gst.error}</span>}
                </div>
                {field('PAN', form.pan, v => set('pan', v.toUpperCase()), { readOnly: Boolean(gst && gst.valid), hint: gst && gst.valid ? 'From the GSTIN' : '' })}
                {field('Email', form.email, v => set('email', v), { type: 'email' })}
                {field('Phone', form.phone, v => set('phone', v))}
                {field('Website', form.website, v => set('website', v))}
              </div>

              <div className="co-section">Address</div>
              <div className="co-grid">
                {field('Address line 1', form.address.line1, v => setAddr('line1', v), { wide: true })}
                {field('Address line 2', form.address.line2, v => setAddr('line2', v), { wide: true })}
                {field('City', form.address.city, v => setAddr('city', v))}
                {field('Pincode', form.address.pincode, v => setAddr('pincode', v.replace(/\D/g, '').slice(0, 6)))}
                {gst && gst.valid
                  ? field('State', `${form.address.state} (${form.address.stateCode})`, () => {}, { readOnly: true, hint: 'From the GSTIN — decides CGST + SGST or IGST' })
                  : (
                    <div className="co-field">
                      <label>State</label>
                      <select className="co-select" value={form.address.state} onChange={e => setAddr('state', e.target.value)} disabled={saving}>
                        <option value="">Select state…</option>
                        {STATE_NAMES.map(s => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </div>
                  )}
              </div>

              <div className="co-section">Bank details (printed on the invoice)</div>
              <div className="co-grid">
                {field('Account name', form.bank.accountName, v => setBank('accountName', v))}
                {field('Bank name', form.bank.bankName, v => setBank('bankName', v))}
                {field('Account number', form.bank.accountNumber, v => setBank('accountNumber', v.replace(/\s/g, '')))}
                {field('IFSC', form.bank.ifsc, v => setBank('ifsc', v.toUpperCase()), { placeholder: 'e.g. HDFC0001234' })}
                {field('Branch', form.bank.branch, v => setBank('branch', v))}
                {field('SWIFT code', form.bank.swift, v => setBank('swift', v.toUpperCase()), { hint: 'Printed on international invoices only' })}
                {field('UPI ID', form.bank.upi, v => setBank('upi', v))}
              </div>

              <div className="co-section">Invoice settings</div>
              <div className="co-grid">
                {field('Invoice prefix', form.invoicePrefix, v => set('invoicePrefix', v.toUpperCase().replace(/[^A-Z0-9-]/g, '')), { hint: `Numbers look like ${form.invoicePrefix || 'INV'}/${CURRENT_FY}/001` })}
                {field('Payment due (days)', form.paymentTermsDays, v => set('paymentTermsDays', v), { type: 'number', min: 0, max: 365 })}
                {field('Default SAC code', form.defaultSac, v => set('defaultSac', v), { hint: '998311 = management consulting' })}
                {field('ARN', form.arn, v => set('arn', v.toUpperCase()), { placeholder: 'e.g. AD2304260102000', hint: 'Printed on international invoices only' })}
                {field('Purpose code', form.purposeCode, v => set('purposeCode', v.toUpperCase().replace(/\s+/g, '')), { placeholder: 'e.g. P0802', hint: 'Printed on international invoices only' })}
                {field('LUT number (exports)', form.lutNumber, v => set('lutNumber', v), { hint: 'For invoices to international customers without GST' })}
                {field('Authorised signatory', form.signatory, v => set('signatory', v))}
                <div className="co-field">
                  <label>Accent colour</label>
                  <input type="color" className="co-input" style={{ height: 38, padding: 3 }} value={form.accentColor} onChange={e => set('accentColor', e.target.value)} disabled={saving} />
                </div>
                <div className="co-field wide">
                  <label>Notes (printed on every invoice)</label>
                  <textarea className="co-textarea" value={form.notes} onChange={e => set('notes', e.target.value)} disabled={saving} placeholder="e.g. Thank you for your business." />
                </div>
                <div className="co-field wide">
                  <label>🏠 Terms for domestic invoices</label>
                  <textarea className="co-textarea" style={{ minHeight: 80 }} value={form.terms} onChange={e => set('terms', e.target.value)} disabled={saving} placeholder="e.g. Payment within 15 days. Interest @18% p.a. on late payments." />
                  <span className="co-hint">Used on invoices for domestic projects billed to Indian customers</span>
                </div>
                <div className="co-field wide">
                  <label>🌍 Terms for international invoices</label>
                  <textarea className="co-textarea" style={{ minHeight: 80 }} value={form.termsInternational} onChange={e => set('termsInternational', e.target.value)} disabled={saving} placeholder="e.g. Payment within 30 days by wire transfer. Bank charges are borne by the client." />
                  <span className="co-hint">Used on invoices for international projects or customers outside India (left empty → the domestic terms are used)</span>
                </div>
              </div>
              <div className="co-section">Default invoice template</div>
              <TemplatePicker value={form.invoiceTemplate} onChange={v => set('invoiceTemplate', v)} accent={form.accentColor} disabled={saving} />
              <span className="co-hint">New invoices from this company start with this design — you can still switch it in the Raise Invoice popup.</span>

              <label className="co-check">
                <input type="checkbox" checked={form.isDefault} onChange={e => set('isDefault', e.target.checked)} disabled={saving} />
                Use this company by default for new invoices
              </label>

              {formError && <div className="co-ferr">{formError}</div>}
            </div>
            <div className="co-mfoot">
              <button type="button" className="co-ghost" onClick={close} disabled={saving}>Cancel</button>
              <button type="submit" className="co-primary" disabled={saving}>{saving ? 'Saving…' : editing._id ? 'Save Changes' : 'Add Company'}</button>
            </div>
          </form>
        </div>
      )}

      {confirmDelete && (
        <div className="co-overlay" onMouseDown={e => { if (e.target === e.currentTarget) setConfirmDelete(null) }}>
          <div className="co-modal" style={{ maxWidth: 400 }}>
            <div className="co-mhead"><div className="co-mtitle">Delete company?</div></div>
            <div className="co-mbody" style={{ paddingTop: 14, fontSize: 14, color: '#475569' }}>
              <b style={{ color: '#0f172a' }}>{confirmDelete.name}</b> will be removed. Invoices already raised keep its details and still download.
            </div>
            <div className="co-mfoot">
              <button className="co-ghost" onClick={() => setConfirmDelete(null)}>Cancel</button>
              <button className="co-primary" style={{ background: '#e11d48', borderColor: '#e11d48' }} onClick={doDelete}>Delete</button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className={`co-toast ${toast.type}`}>{toast.msg}</div>}
    </div>
  )
}

export default Companies