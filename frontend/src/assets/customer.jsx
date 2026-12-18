import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

// ─────────────────────────────────────────────────────────────
//  CUSTOMERS — who you send invoices to
//  Type a GSTIN and press Fetch: the GSTIN is checked, the state and PAN are
//  filled in, and (if a GST data provider is set up on the server) the legal
//  name, trade name, address and GST status too.
// ─────────────────────────────────────────────────────────────

const API_BASE = import.meta.env.VITE_API_BASE

export const GST_STATES = {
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
export const STATE_NAMES = [...new Set(Object.entries(GST_STATES)
  .filter(([code]) => !['25', '28', '97', '99'].includes(code))
  .map(([, name]) => name))].sort()

// Same GSTIN check as the server (format + check digit), so mistakes show while typing
const GSTIN_FORMAT = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/
const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'
export const parseGstin = (raw) => {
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

const TYPE_LABELS = {
  domestic: 'GST registered',
  unregistered: 'Unregistered',
  international: 'International',
}

const BLANK = {
  type: 'domestic',
  gstin: '', legalName: '', tradeName: '', pan: '',
  gstStatus: '', taxpayerType: '', registrationDate: '', source: 'manual',
  address: { line1: '', line2: '', city: '', district: '', state: '', stateCode: '', pincode: '', country: 'India' },
  contactPerson: '', email: '', phone: '', notes: '',
}

const customerToForm = (c) => ({
  ...BLANK,
  ...c,
  gstin: c.gstin || '',
  address: { ...BLANK.address, ...(c.address || {}) },
})

const addressText = (a = {}) =>
  [a.line1, a.line2, a.city, a.state && a.state !== a.city ? a.state : '', a.pincode, a.country && a.country !== 'India' ? a.country : '']
    .filter(Boolean).join(', ')

// ─── Billed amount helpers ───
// Billing is counted on the invoice date, by Indian financial year (April → March).
// Only issued and paid invoices count — drafts and cancelled invoices are left out.
const FY_MONTHS = ['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar']
const BILLED_STATUSES = ['issued', 'paid']
const ISO_DAY = /^\d{4}-\d{2}-\d{2}/
const fyOf = (iso) => { const [y, m] = String(iso).split('-').map(Number); return m >= 4 ? y : y - 1 }
const fyText = (fy) => `FY ${fy}-${String((fy + 1) % 100).padStart(2, '0')}`
const fyMonthIndex = (iso) => (Number(String(iso).slice(5, 7)) + 8) % 12 // Apr → 0 … Mar → 11
const todayIso = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10) // India time
const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`
// Amount of an invoice in ₹ (foreign-currency invoices use their exchange rate)
const invoiceInr = (inv, basis) => {
  const amount = Number(basis === 'subtotal' ? inv.subtotal : inv.total) || 0
  const fx = inv.currency && inv.currency !== 'INR' ? (Number(inv.fxRate) || 1) : 1
  return amount * fx
}

const Customers = () => {
  const [customers, setCustomers] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState('all')

  // Add / edit popup
  const [editing, setEditing] = useState(null) // null = closed, {} = new, customer = edit
  const [form, setForm] = useState(BLANK)
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const [lookup, setLookup] = useState(null) // { status: 'loading' | 'ok' | 'offline' | 'existing' | 'error', message, existing }
  const [toast, setToast] = useState(null)
  const [confirmDelete, setConfirmDelete] = useState(null)

  // Billed amount table
  const [invoices, setInvoices] = useState([])
  const [invLoading, setInvLoading] = useState(true)
  const [invError, setInvError] = useState('')
  const [billView, setBillView] = useState('month') // month = month-wise in one FY · year = year-wise
  const [billFy, setBillFy] = useState(() => fyOf(todayIso()))
  const [billBasis, setBillBasis] = useState('total') // total = with GST · subtotal = before GST
  const [showUnbilled, setShowUnbilled] = useState(false)

  const showToast = (type, msg) => {
    setToast({ type, msg })
    setTimeout(() => setToast(null), 2800)
  }

  // ─── Load ───
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/customers/all`)
        const data = await res.json().catch(() => [])
        if (!res.ok) throw new Error(data.error || 'Could not load customers')
        setCustomers(Array.isArray(data) ? data : [])
      } catch (err) {
        setError(err.message)
      } finally {
        setLoading(false)
      }
    })()
  }, [])

  // ─── Load invoices (for the Billed amount table) ───
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/invoices/all`)
        const data = await res.json().catch(() => [])
        if (!res.ok) throw new Error(data.error || 'Could not load invoices')
        setInvoices(Array.isArray(data) ? data : [])
      } catch (err) {
        setInvError(err.message)
      } finally {
        setInvLoading(false)
      }
    })()
  }, [])

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return customers.filter(c =>
      (typeFilter === 'all' || c.type === typeFilter) &&
      (!q || [c.legalName, c.tradeName, c.gstin, c.contactPerson, c.email, c.phone, c.address?.city, c.address?.state, c.address?.country]
        .filter(Boolean).join(' ').toLowerCase().includes(q))
    )
  }, [customers, search, typeFilter])

  // ─── Popup ───
  const openNew = () => { setEditing({}); setForm(BLANK); setFormError(''); setLookup(null) }

  // Navbar "Add New → Customer" opens this page as /customers?add=1 — open the Add popup
  const location = useLocation()
  const navigate = useNavigate()
  useEffect(() => {
    if (new URLSearchParams(location.search).get('add') === '1') {
      openNew()
      navigate('/customers', { replace: true }) // clear ?add=1 so a refresh doesn't reopen it
    }
  }, [location.search])
  const openEdit = (c) => { setEditing(c); setForm(customerToForm(c)); setFormError(''); setLookup(null) }
  const close = () => { if (!saving) setEditing(null) }

  useEffect(() => {
    if (!editing) return
    const onKey = (e) => { if (e.key === 'Escape') close() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })

  const set = (key, value) => setForm(f => ({ ...f, [key]: value }))
  const setAddr = (key, value) => setForm(f => ({ ...f, address: { ...f.address, [key]: value } }))

  const setType = (type) => {
    setLookup(null)
    setFormError('')
    setForm(f => ({
      ...f,
      type,
      address: {
        ...f.address,
        country: type === 'international' ? (f.address.country === 'India' ? '' : f.address.country) : 'India',
        state: type === 'international' ? f.address.state : f.address.state,
      },
    }))
  }

  const gstCheck = form.type === 'domestic' ? parseGstin(form.gstin) : null

  // When a valid GSTIN is typed, fill the state and PAN straight away
  const onGstinChange = (value) => {
    const clean = value.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 15)
    const p = parseGstin(clean)
    setLookup(null)
    latestLookup.current = '' // ignore any lookup still running for an older number
    setForm(f => ({
      ...f,
      gstin: clean,
      ...(p.valid ? { pan: p.pan, address: { ...f.address, state: p.state, stateCode: p.stateCode, country: 'India' } } : {}),
    }))
    // A complete, valid GSTIN → fetch the details straight away (not again for the customer's own saved GSTIN)
    if (p.valid && !(editing && editing.gstin === p.gstin)) fetchGst(p.gstin)
  }

  // Fetch the rest of the details from the GST records (through our server)
  const latestLookup = useRef('')
  const fetchGst = async (raw) => {
    const p = parseGstin(typeof raw === 'string' ? raw : form.gstin)
    latestLookup.current = p.gstin
    if (!p.valid) { setLookup({ status: 'error', message: p.error || 'Enter a valid GSTIN' }); return }
    setLookup({ status: 'loading', message: 'Checking GST records…' })
    try {
      const res = await fetch(`${API_BASE}/customers/gst/${p.gstin}`)
      const data = await res.json().catch(() => ({}))
      if (latestLookup.current !== p.gstin) return // the GSTIN was changed while this was loading
      if (!res.ok) throw new Error(data.error || 'Lookup failed')

      if (data.source === 'existing' && data.customer && (!editing || editing._id !== data.customer._id)) {
        setLookup({ status: 'existing', message: data.message, existing: data.customer })
        return
      }
      if (data.source === 'lookup' && data.details) {
        const d = data.details
        setForm(f => ({
          ...f,
          legalName: d.legalName || f.legalName,
          tradeName: d.tradeName || f.tradeName,
          gstStatus: d.gstStatus || '',
          taxpayerType: d.taxpayerType || '',
          registrationDate: d.registrationDate || '',
          pan: data.pan,
          source: 'lookup',
          address: { ...f.address, ...d.address, state: data.state, stateCode: data.stateCode, country: 'India' },
        }))
        setLookup({ status: 'ok', message: data.message })
        return
      }
      setLookup({ status: 'offline', message: data.message })
    } catch (err) {
      setLookup({ status: 'error', message: err.message })
    }
  }

  const handleSave = async (e) => {
    e.preventDefault()
    setFormError('')
    if (!form.legalName.trim()) { setFormError('Customer name is required'); return }
    if (form.type === 'domestic' && !gstCheck.valid) { setFormError(gstCheck.error || 'Enter a valid GSTIN'); return }
    if (form.type === 'international' && (!form.address.country.trim() || /^india$/i.test(form.address.country.trim()))) {
      setFormError("Enter the customer's country"); return
    }
    setSaving(true)
    try {
      const isEdit = Boolean(editing && editing._id)
      const res = await fetch(`${API_BASE}/customers/${isEdit ? `update/${editing._id}` : 'add'}`, {
        method: isEdit ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not save')
      setCustomers(list => {
        const next = isEdit ? list.map(c => (c._id === data._id ? data : c)) : [...list, data]
        return next.sort((a, b) => a.legalName.localeCompare(b.legalName))
      })
      setEditing(null)
      showToast('success', `${data.legalName} ${isEdit ? 'updated' : 'added'}`)
    } catch (err) {
      setFormError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const doDelete = async () => {
    const c = confirmDelete
    if (!c) return
    try {
      const res = await fetch(`${API_BASE}/customers/delete/${c._id}`, { method: 'DELETE' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not delete')
      setCustomers(list => list.filter(x => x._id !== c._id))
      showToast('success', `${c.legalName} deleted`)
    } catch (err) {
      showToast('error', err.message)
    } finally {
      setConfirmDelete(null)
    }
  }

  const statusClass = (s) => (/^active$/i.test(s) ? 'ok' : s ? 'bad' : '')
  const counts = useMemo(() => ({
    all: customers.length,
    domestic: customers.filter(c => c.type === 'domestic').length,
    unregistered: customers.filter(c => c.type === 'unregistered').length,
    international: customers.filter(c => c.type === 'international').length,
  }), [customers])

  // ─── Billed amount: per customer, per financial year, per month ───
  const billing = useMemo(() => {
    const rows = new Map() // customer id → { id, name, type, gstin, deleted, years: { fy: { months[12], total, count } }, total, count }
    const fys = new Set([fyOf(todayIso())])
    for (const c of customers) {
      rows.set(String(c._id), { id: String(c._id), name: c.legalName, type: c.type, gstin: c.gstin || '', deleted: false, years: {}, total: 0, count: 0 })
    }
    for (const inv of invoices) {
      if (!BILLED_STATUSES.includes(inv.status) || !ISO_DAY.test(inv.invoiceDate || '')) continue
      const id = String(inv.customerId || `name:${inv.buyer?.legalName || 'Unknown customer'}`)
      if (!rows.has(id)) {
        // The customer was deleted — keep their billing under the name on the invoice
        rows.set(id, { id, name: inv.buyer?.legalName || 'Unknown customer', type: inv.buyer?.type || '', gstin: inv.buyer?.gstin || '', deleted: true, years: {}, total: 0, count: 0 })
      }
      const row = rows.get(id)
      const fy = fyOf(inv.invoiceDate)
      fys.add(fy)
      const year = row.years[fy] || (row.years[fy] = { months: Array(12).fill(0), total: 0, count: 0 })
      const amount = invoiceInr(inv, billBasis)
      year.months[fyMonthIndex(inv.invoiceDate)] += amount
      year.total += amount
      year.count += 1
      row.total += amount
      row.count += 1
    }
    return { rows: [...rows.values()], fys: [...fys].sort((a, b) => a - b) }
  }, [customers, invoices, billBasis])

  // Rows shown: same search and type tabs as the customer list above
  const billRows = useMemo(() => {
    const q = search.trim().toLowerCase()
    const amountOf = (r) => (billView === 'month' ? (r.years[billFy]?.total || 0) : r.total)
    return billing.rows
      .filter(r => typeFilter === 'all' || r.type === typeFilter)
      .filter(r => !q || `${r.name} ${r.gstin}`.toLowerCase().includes(q))
      .filter(r => showUnbilled || amountOf(r) > 0)
      .sort((a, b) => amountOf(b) - amountOf(a) || a.name.localeCompare(b.name))
  }, [billing, search, typeFilter, showUnbilled, billView, billFy])

  // Column totals for the footer
  const billTotals = useMemo(() => {
    const months = Array(12).fill(0)
    const years = {}
    let fyTotal = 0, allTotal = 0
    for (const r of billRows) {
      const y = r.years[billFy]
      if (y) { y.months.forEach((v, i) => { months[i] += v }); fyTotal += y.total }
      for (const fy of billing.fys) years[fy] = (years[fy] || 0) + (r.years[fy]?.total || 0)
      allTotal += r.total
    }
    return { months, years, fyTotal, allTotal }
  }, [billRows, billFy, billing.fys])

  // Months of the chosen FY that haven't started yet (shown dimmed)
  const today = todayIso()
  const isFutureMonth = (i) => {
    const year = i <= 8 ? billFy : billFy + 1
    const month = ((i + 3) % 12) + 1
    return `${year}-${String(month).padStart(2, '0')}` > today.slice(0, 7)
  }
  const thisMonthIdx = fyOf(today) === billFy ? fyMonthIndex(today) : -1
  const billCell = (v) => (v > 0 ? inr(v) : <span className="cu-zero">—</span>)

  // ─── Form fields (plain JSX, so inputs keep focus while typing) ───
  const input = (label, value, onChange, opts = {}) => (
    <div className={`cu-field${opts.wide ? ' wide' : ''}`}>
      <div className="cu-label-row">
        <label>{label}{opts.required && <span className="cu-req"> *</span>}{opts.optional && <span className="cu-opt"> (optional)</span>}</label>
        {opts.aside && <span className="cu-aside">{opts.aside}</span>}
      </div>
      <input
        className={`cu-input${opts.mono ? ' mono' : ''}`}
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={opts.placeholder || ''}
        readOnly={opts.readOnly}
        tabIndex={opts.readOnly ? -1 : undefined}
        type={opts.type || 'text'}
        disabled={saving}
      />
      {opts.hint && <span className="cu-hint">{opts.hint}</span>}
    </div>
  )

  const initials = (name = '') => name.trim().split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase() || '?'
  const AV = [
    { bg: '#eef2ff', fg: '#4338ca' }, { bg: '#ecfdf5', fg: '#047857' }, { bg: '#f0f9ff', fg: '#0369a1' },
    { bg: '#faf5ff', fg: '#7e22ce' }, { bg: '#fff7ed', fg: '#c2410c' },
  ]
  const avatarStyle = (name = '') => {
    const c = AV[(name.charCodeAt(0) || 0) % AV.length]
    return { background: c.bg, color: c.fg }
  }

  return (
    <div className="cu-page">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@500&display=swap');
        .cu-page { font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif; width: 100%; min-height: 100vh; background: #f8fafc; padding: clamp(16px, 2.2vw, 32px) clamp(14px, 2.4vw, 36px) 60px; color: #0f172a; }
        .cu-page, .cu-page *, .cu-overlay * { box-sizing: border-box; }
        .cu-mono, .cu-input.mono { font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: 0.6px; }

        /* Header */
        .cu-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 14px; flex-wrap: wrap; margin-bottom: 22px; }
        .cu-eyebrow { font-size: 12px; font-weight: 600; letter-spacing: 1.2px; text-transform: uppercase; color: #4f46e5; margin-bottom: 6px; }
        .cu-title { font-size: clamp(26px, 2.4vw, 32px); font-weight: 700; margin: 0; letter-spacing: -0.7px; }
        .cu-sub { font-size: 14.5px; color: #64748b; margin: 6px 0 0; }
        .cu-add { display: inline-flex; align-items: center; gap: 8px; height: 44px; padding: 0 20px; border-radius: 12px; border: none; background: #0f172a; color: #fff; font: inherit; font-size: 15px; font-weight: 600; cursor: pointer; box-shadow: 0 2px 8px rgba(15,23,42,0.18); transition: background .15s, transform .1s; }
        .cu-add:hover { background: #000; transform: translateY(-1px); }

        /* Summary banner */
        .cu-kpi { display: flex; align-items: center; justify-content: space-between; gap: 20px; flex-wrap: wrap; border-radius: 18px; padding: clamp(18px, 2vw, 26px) clamp(20px, 2.2vw, 30px); margin-bottom: 22px; color: #fff; background: linear-gradient(90deg, #1e1b4b 0%, #312e81 55%, #3730a3 100%); box-shadow: 0 12px 28px rgba(30,27,75,0.2); }
        .cu-kpi-grid { flex: 1 1 560px; display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: clamp(16px, 2.6vw, 40px); }
        .cu-kpi-label { font-size: 12.5px; font-weight: 600; letter-spacing: 1px; text-transform: uppercase; color: rgba(199,210,254,0.85); }
        .cu-kpi-val { font-size: clamp(24px, 2.2vw, 30px); font-weight: 700; margin-top: 5px; font-variant-numeric: tabular-nums; }
        .cu-kpi-pill { display: inline-flex; align-items: center; gap: 8px; padding: 7px 16px; border-radius: 999px; font-size: 13.5px; font-weight: 600; letter-spacing: 0.5px; text-transform: uppercase; background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.16); color: #e0e7ff; white-space: nowrap; }
        .cu-kpi-pill .dot { width: 7px; height: 7px; border-radius: 50%; background: #34d399; }

        /* Tools */
        .cu-tools { display: flex; gap: 12px; flex-wrap: wrap; align-items: center; margin-bottom: 18px; }
        .cu-search-wrap { position: relative; flex: 1 1 320px; }
        .cu-search-wrap svg { position: absolute; left: 15px; top: 50%; transform: translateY(-50%); color: #94a3b8; pointer-events: none; }
        .cu-search { width: 100%; height: 46px; border: 1px solid #e2e8f0; border-radius: 12px; padding: 0 16px 0 44px; font: inherit; font-size: 15px; background: #fff; outline: none; box-shadow: 0 1px 2px rgba(15,23,42,0.04); transition: border-color .15s, box-shadow .15s; }
        .cu-search::placeholder { color: #94a3b8; }
        .cu-search:focus { border-color: #6366f1; box-shadow: 0 0 0 4px rgba(99,102,241,0.12); }
        .cu-tabs { display: flex; gap: 2px; background: #f1f5f9; border: 1px solid #e2e8f0; border-radius: 12px; padding: 4px; flex-wrap: wrap; }
        .cu-tab { border: none; background: transparent; height: 36px; padding: 0 14px; border-radius: 9px; font: inherit; font-size: 14px; font-weight: 500; color: #64748b; cursor: pointer; transition: all .15s; }
        .cu-tab:hover:not(.on) { color: #0f172a; }
        .cu-tab.on { background: #fff; color: #0f172a; font-weight: 600; box-shadow: 0 1px 2px rgba(15,23,42,0.08); }
        .cu-tab b { display: inline-block; min-width: 20px; margin-left: 7px; padding: 1px 6px; border-radius: 6px; background: #e2e8f0; font-size: 12px; font-weight: 600; color: #475569; }
        .cu-tab.on b { background: #eef2ff; color: #4338ca; }

        /* Table */
        .cu-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 18px; overflow: hidden; box-shadow: 0 1px 3px rgba(15,23,42,0.04); }
        .cu-scroll { overflow-x: auto; }
        .cu-table { width: 100%; border-collapse: collapse; min-width: 860px; }
        .cu-table th { text-align: left; font-size: 12.5px; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.9px; padding: 16px 22px; background: rgba(248,250,252,0.85); border-bottom: 1px solid #e2e8f0; white-space: nowrap; }
        .cu-table td { padding: 18px 22px; border-bottom: 1px solid #f1f5f9; font-size: 14.5px; color: #1e293b; vertical-align: top; }
        .cu-table tr:last-child td { border-bottom: none; }
        .cu-table tbody tr:hover td { background: #f8fafc; }
        .cu-who { display: flex; align-items: flex-start; gap: 14px; }
        .cu-avatar { width: 42px; height: 42px; flex-shrink: 0; border-radius: 12px; display: flex; align-items: center; justify-content: center; font-size: 14px; font-weight: 700; }
        .cu-name { font-weight: 600; font-size: 15px; color: #0f172a; }
        .cu-small { display: block; font-size: 13px; color: #94a3b8; margin-top: 4px; max-width: 340px; line-height: 1.45; }
        .cu-pill { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; font-weight: 600; padding: 3px 10px; border-radius: 999px; border: 1px solid; white-space: nowrap; }
        .cu-pill.domestic { background: #ecfdf5; color: #047857; border-color: #a7f3d0; }
        .cu-pill.unregistered { background: #f8fafc; color: #475569; border-color: #e2e8f0; }
        .cu-pill.international { background: #f0f9ff; color: #0369a1; border-color: #bae6fd; }
        .cu-pill.ok { background: #ecfdf5; color: #047857; border-color: #a7f3d0; }
        .cu-pill.bad { background: #fff1f2; color: #e11d48; border-color: #fecdd3; }
        .cu-actions { display: flex; gap: 8px; justify-content: flex-end; }
        .cu-btn { display: inline-flex; align-items: center; gap: 6px; height: 36px; border: 1px solid #e2e8f0; background: #fff; color: #334155; border-radius: 9px; padding: 0 13px; font: inherit; font-size: 13.5px; font-weight: 500; cursor: pointer; white-space: nowrap; transition: all .13s; }
        .cu-btn:hover { background: #f8fafc; border-color: #cbd5e1; }
        .cu-btn.del { color: #e11d48; border-color: #fecdd3; }
        .cu-btn.del:hover { background: #fff1f2; border-color: #fda4af; }
        .cu-empty { padding: 56px 20px; text-align: center; color: #94a3b8; font-size: 14.5px; }
        .cu-count { padding: 14px 22px; border-top: 1px solid #f1f5f9; font-size: 13.5px; color: #64748b; }
        .cu-count b { color: #0f172a; }

        /* Popup */
        @keyframes cuFade { from { opacity: 0 } to { opacity: 1 } }
        @keyframes cuPop { from { opacity: 0; transform: translateY(8px) scale(0.98) } to { opacity: 1; transform: none } }
        .cu-overlay { position: fixed; inset: 0; background: rgba(15,23,42,0.45); backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); display: flex; align-items: center; justify-content: center; padding: clamp(10px, 3vw, 32px); z-index: 1000; font-family: 'Inter', -apple-system, sans-serif; color: #0f172a; animation: cuFade .15s ease-out; }
        .cu-modal { background: #fff; border-radius: 22px; width: 100%; max-width: 860px; max-height: min(92vh, 980px); display: flex; flex-direction: column; box-shadow: 0 30px 80px rgba(15,23,42,0.3); border: 1px solid #e2e8f0; overflow: hidden; animation: cuPop .18s ease-out; }
        .cu-mhead { padding: 26px 32px 22px; border-bottom: 1px solid #e2e8f0; display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-shrink: 0; }
        .cu-mtitle { font-size: 24px; font-weight: 700; letter-spacing: -0.4px; }
        .cu-msub { font-size: 15.5px; color: #64748b; margin-top: 6px; }
        .cu-x { width: 40px; height: 40px; flex-shrink: 0; border: none; background: transparent; color: #64748b; cursor: pointer; border-radius: 10px; display: flex; align-items: center; justify-content: center; }
        .cu-x:hover { background: #f1f5f9; color: #0f172a; }
        .cu-mbody { padding: 4px 32px 26px; overflow-y: auto; flex: 1; min-height: 0; }
        .cu-mfoot { padding: 18px 32px; border-top: 1px solid #e2e8f0; background: #f8fafc; display: flex; justify-content: flex-end; gap: 12px; flex-shrink: 0; }
        .cu-block { padding: 24px 0; }
        .cu-block + .cu-block { border-top: 1px solid #e2e8f0; }
        .cu-section-row { display: flex; align-items: center; justify-content: space-between; margin-bottom: 16px; }
        .cu-section { font-size: 14px; font-weight: 700; text-transform: uppercase; letter-spacing: 1.2px; color: #64748b; }
        .cu-section-aside { font-size: 13.5px; color: #94a3b8; }
        .cu-types { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
        .cu-type { position: relative; text-align: left; padding: 18px 46px 18px 20px; border-radius: 14px; border: 1px solid #e2e8f0; background: #fff; cursor: pointer; font: inherit; transition: all .15s; }
        .cu-type:hover:not(.on) { border-color: #cbd5e1; background: #f8fafc; }
        .cu-type b { display: block; font-size: 16px; font-weight: 600; color: #0f172a; }
        .cu-type span.sub { display: block; font-size: 14px; color: #64748b; margin-top: 5px; }
        .cu-type .radio { position: absolute; top: 18px; right: 18px; width: 20px; height: 20px; border-radius: 50%; border: 1.5px solid #cbd5e1; background: #fff; display: flex; align-items: center; justify-content: center; }
        .cu-type.on { border: 2px solid #4f46e5; background: #fff; padding: 17px 45px 17px 19px; box-shadow: 0 0 0 4px rgba(79,70,229,0.08); }
        .cu-type.on span.sub { color: #4f46e5; }
        .cu-type.on .radio { border: none; background: #4f46e5; }
        .cu-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 20px 18px; }
        .cu-field { display: flex; flex-direction: column; min-width: 0; }
        .cu-field.wide { grid-column: 1 / -1; }
        .cu-label-row { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; margin-bottom: 8px; }
        .cu-label-row label, .cu-field > label { font-size: 15.5px; font-weight: 500; color: #1e293b; }
        .cu-aside { font-size: 13px; color: #94a3b8; white-space: nowrap; }
        .cu-opt { color: #94a3b8; font-weight: 400; }
        .cu-req { color: #f43f5e; }
        .cu-input, .cu-select, .cu-textarea { font: inherit; font-size: 15.5px; color: #0f172a; border: 1px solid #e2e8f0; border-radius: 11px; height: 48px; padding: 0 18px; background: #fff; outline: none; width: 100%; transition: border-color .15s, box-shadow .15s, background .15s; }
        .cu-input::placeholder, .cu-textarea::placeholder { color: #94a3b8; }
        .cu-input:hover:not(:focus):not([readonly]), .cu-select:hover:not(:focus), .cu-textarea:hover:not(:focus) { border-color: #cbd5e1; }
        .cu-input:focus, .cu-select:focus, .cu-textarea:focus { border-color: #6366f1; box-shadow: 0 0 0 4px rgba(99,102,241,0.12); }
        .cu-input[readonly] { background: #f8fafc; color: #334155; cursor: default; }
        .cu-input[readonly]:focus { border-color: #e2e8f0; box-shadow: none; }
        .cu-select { appearance: none; -webkit-appearance: none; cursor: pointer; padding-right: 42px; background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='%2364748b' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E"); background-repeat: no-repeat; background-position: right 16px center; }
        .cu-textarea { height: auto; resize: vertical; min-height: 84px; padding: 13px 18px; line-height: 1.5; }
        .cu-hint { font-size: 13px; color: #94a3b8; margin-top: 6px; }
        .cu-gst-row { display: flex; gap: 12px; }
        .cu-gst-row .cu-input { font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: 1.5px; text-transform: uppercase; background: #f8fafc; }
        .cu-gst-row .cu-input:focus { background: #fff; }
        .cu-gst-row .cu-input.good { border-color: #34d399; background: #fff; }
        .cu-gst-row .cu-input.badinp { border-color: #fb7185; background: #fff1f2; }
        .cu-fetch { display: inline-flex; align-items: center; gap: 9px; border: none; background: #0f172a; color: #fff; border-radius: 11px; height: 48px; padding: 0 22px; font: inherit; font-size: 15.5px; font-weight: 600; cursor: pointer; white-space: nowrap; box-shadow: 0 2px 6px rgba(15,23,42,0.18); transition: background .15s; }
        .cu-fetch:hover:not(:disabled) { background: #000; }
        .cu-fetch:disabled { opacity: 0.45; cursor: not-allowed; }
        .cu-fetch .spin { animation: cuSpin .8s linear infinite; }
        @keyframes cuSpin { to { transform: rotate(360deg); } }
        .cu-gst-msg { font-size: 14px; margin-top: 10px; color: #4f46e5; }
        .cu-gst-msg.err { color: #e11d48; }
        .cu-gst-msg.ok { color: #059669; }
        .cu-note { margin-top: 14px; padding: 12px 15px; border-radius: 12px; font-size: 14px; line-height: 1.5; display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
        .cu-note.loading { background: #f1f5f9; color: #475569; }
        .cu-note.ok { background: #ecfdf5; color: #166534; border: 1px solid #a7f3d0; }
        .cu-note.offline { background: #fffbeb; color: #92400e; border: 1px solid #fde68a; }
        .cu-note.error { background: #fef2f2; color: #b91c1c; border: 1px solid #fecaca; }
        .cu-note.existing { background: #eef2ff; color: #3730a3; border: 1px solid #c7d2fe; }
        .cu-ferr { margin-top: 18px; padding: 12px 15px; border-radius: 12px; background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; font-size: 14px; }
        .cu-primary { display: inline-flex; align-items: center; gap: 9px; background: #0f172a; color: #fff; border: 1px solid #0f172a; border-radius: 12px; height: 48px; padding: 0 24px; font: inherit; font-size: 16px; font-weight: 600; cursor: pointer; box-shadow: 0 4px 12px rgba(15,23,42,0.2); transition: background .15s; }
        .cu-primary:hover:not(:disabled) { background: #000; }
        .cu-primary.danger { background: #e11d48; border-color: #e11d48; box-shadow: 0 4px 12px rgba(225,29,72,0.25); }
        .cu-primary.danger:hover { background: #be123c; }
        .cu-primary:disabled { opacity: 0.55; cursor: not-allowed; }
        .cu-ghost { background: #fff; color: #334155; border: 1px solid #cbd5e1; border-radius: 12px; height: 48px; padding: 0 22px; font: inherit; font-size: 16px; font-weight: 500; cursor: pointer; }
        .cu-ghost:hover:not(:disabled) { background: #f8fafc; }
        .cu-toast { position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%); padding: 12px 18px; border-radius: 11px; font-size: 14px; font-weight: 500; z-index: 1100; box-shadow: 0 10px 30px rgba(15,23,42,0.25); }
        .cu-toast.success { background: #0f172a; color: #fff; }
        .cu-toast.error { background: #fff; color: #e11d48; border: 1px solid #fecdd3; }
        /* Billed amount */
        .cu-bill { margin-top: 30px; }
        .cu-bill-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 14px; flex-wrap: wrap; margin-bottom: 14px; }
        .cu-bill-title { font-size: 21px; font-weight: 700; letter-spacing: -0.4px; margin: 0; }
        .cu-bill-sub { font-size: 13.5px; color: #64748b; margin-top: 4px; }
        .cu-bill-tools { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
        .cu-bill-tools .cu-select { height: 40px; width: auto; min-width: 150px; font-size: 14px; padding-left: 14px; border-radius: 10px; }
        .cu-bill-tools .cu-tab { height: 32px; }
        .cu-check { display: inline-flex; align-items: center; gap: 7px; font-size: 13.5px; color: #475569; cursor: pointer; user-select: none; }
        .cu-check input { width: 16px; height: 16px; accent-color: #4f46e5; cursor: pointer; }
        .cu-bill-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; margin-bottom: 14px; }
        .cu-stat { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 14px 18px; }
        .cu-stat-label { font-size: 12px; font-weight: 600; letter-spacing: 0.8px; text-transform: uppercase; color: #64748b; }
        .cu-stat-val { font-size: 21px; font-weight: 700; margin-top: 4px; font-variant-numeric: tabular-nums; }
        .cu-stat-sub { font-size: 12.5px; color: #94a3b8; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .cu-bt { width: 100%; border-collapse: separate; border-spacing: 0; min-width: 980px; font-variant-numeric: tabular-nums; }
        .cu-bt th { font-size: 12px; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.7px; padding: 13px 12px; background: #f8fafc; border-bottom: 1px solid #e2e8f0; text-align: right; white-space: nowrap; }
        .cu-bt td { padding: 13px 12px; border-bottom: 1px solid #f1f5f9; font-size: 13.5px; color: #1e293b; text-align: right; white-space: nowrap; }
        .cu-bt th:first-child, .cu-bt td:first-child { text-align: left; position: sticky; left: 0; z-index: 1; background: #fff; min-width: 210px; max-width: 260px; white-space: normal; box-shadow: 1px 0 0 #e2e8f0; }
        .cu-bt th:first-child { background: #f8fafc; }
        .cu-bt td.tot, .cu-bt th.tot { font-weight: 700; background: #f5f3ff; color: #3730a3; }
        .cu-bt th.now { color: #4f46e5; }
        .cu-bt th.future, .cu-bt td.future { color: #cbd5e1; }
        .cu-bt tbody tr:hover td { background: #f8fafc; }
        .cu-bt tbody tr:hover td.tot { background: #ede9fe; }
        .cu-bt tfoot td { font-weight: 700; background: #f8fafc; border-top: 2px solid #e2e8f0; border-bottom: none; color: #0f172a; }
        .cu-bt tfoot td:first-child { background: #f8fafc; }
        .cu-bt tfoot td.tot { background: #ede9fe; }
        .cu-bt .cu-zero { color: #cbd5e1; }
        .cu-bt .nm { font-weight: 600; color: #0f172a; font-size: 14px; }
        .cu-bt .nm-sub { display: block; font-size: 12px; color: #94a3b8; font-weight: 400; margin-top: 2px; }
        @media (max-width: 720px) {
          .cu-bill-tools { width: 100%; }
          .cu-bill-tools .cu-select { flex: 1; }
          .cu-bill-stats { grid-template-columns: 1fr 1fr; }
          .cu-stat-val { font-size: 18px; }
          .cu-bt th:first-child, .cu-bt td:first-child { min-width: 150px; }
        }
        @media (max-width: 720px) {
          .cu-grid { grid-template-columns: 1fr; }
          .cu-types { grid-template-columns: 1fr; }
          .cu-mhead, .cu-mbody, .cu-mfoot { padding-left: 20px; padding-right: 20px; }
          .cu-gst-row { flex-direction: column; }
          .cu-mfoot > button { flex: 1; justify-content: center; }
        }
      `}</style>

      <div className="cu-head">
        <div>
          <div className="cu-eyebrow">Invoicing / Customers</div>
          <h1 className="cu-title">Customers</h1>
          <p className="cu-sub">{customers.length} customer{customers.length !== 1 ? 's' : ''} • Add a GSTIN and press Fetch details to fill in the rest</p>
        </div>
        <button className="cu-add" onClick={openNew}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          Add Customer
        </button>
      </div>

      {!loading && !error && customers.length > 0 && (
        <div className="cu-kpi">
          <div className="cu-kpi-grid">
            <div><div className="cu-kpi-label">Total Customers</div><div className="cu-kpi-val">{counts.all}</div></div>
            <div><div className="cu-kpi-label">GST Registered</div><div className="cu-kpi-val" style={{ color: '#6ee7b7' }}>{counts.domestic}</div></div>
            <div><div className="cu-kpi-label">Unregistered</div><div className="cu-kpi-val">{counts.unregistered}</div></div>
            <div><div className="cu-kpi-label">International</div><div className="cu-kpi-val" style={{ color: '#7dd3fc' }}>{counts.international}</div></div>
          </div>
          <span className="cu-kpi-pill"><span className="dot" />Ready to invoice</span>
        </div>
      )}

      <div className="cu-tools">
        <div className="cu-search-wrap">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.35-4.35" /></svg>
          <input className="cu-search" placeholder="Search name, GSTIN, city, email…" value={search} onChange={e => setSearch(e.target.value)} aria-label="Search customers" />
        </div>
        <div className="cu-tabs" role="tablist">
          {['all', 'domestic', 'unregistered', 'international'].map(t => (
            <button key={t} role="tab" aria-selected={typeFilter === t} className={`cu-tab${typeFilter === t ? ' on' : ''}`} onClick={() => setTypeFilter(t)}>
              {t === 'all' ? 'All' : TYPE_LABELS[t]}<b>{counts[t]}</b>
            </button>
          ))}
        </div>
      </div>

      <div className="cu-card">
        {loading ? (
          <div className="cu-empty">Loading…</div>
        ) : error ? (
          <div className="cu-empty" style={{ color: '#e11d48' }}>{error}</div>
        ) : customers.length === 0 ? (
          <div className="cu-empty">No customers yet. Click “Add Customer” to add your first one.</div>
        ) : shown.length === 0 ? (
          <div className="cu-empty">No customers match your search.</div>
        ) : (
          <>
            <div className="cu-scroll">
              <table className="cu-table">
                <thead>
                  <tr>
                    <th>Customer</th>
                    <th>GSTIN / Tax</th>
                    <th>Location</th>
                    <th>Contact</th>
                    <th style={{ textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map(c => (
                    <tr key={c._id}>
                      <td>
                        <div className="cu-who">
                          <span className="cu-avatar" style={avatarStyle(c.legalName)}>{initials(c.legalName)}</span>
                          <div style={{ minWidth: 0 }}>
                            <div className="cu-name">{c.legalName}</div>
                            {c.tradeName && c.tradeName.toLowerCase() !== c.legalName.toLowerCase() && <span className="cu-small">Trade name: {c.tradeName}</span>}
                            <span className="cu-small"><span className={`cu-pill ${c.type}`}>{TYPE_LABELS[c.type] || c.type}</span></span>
                          </div>
                        </div>
                      </td>
                      <td>
                        {c.gstin ? (
                          <>
                            <span className="cu-mono" style={{ fontSize: 14 }}>{c.gstin}</span>
                            {c.gstStatus && <span className="cu-small"><span className={`cu-pill ${statusClass(c.gstStatus)}`}>{c.gstStatus}</span></span>}
                          </>
                        ) : <span style={{ color: '#cbd5e1' }}>—</span>}
                        {c.pan && <span className="cu-small">PAN <span className="cu-mono">{c.pan}</span></span>}
                      </td>
                      <td>
                        <span style={{ fontWeight: 500 }}>{c.type === 'international' ? (c.address?.country || '—') : (c.address?.state || '—')}</span>
                        {c.address?.stateCode && <span className="cu-small">State code {c.address.stateCode}</span>}
                        {addressText(c.address) && <span className="cu-small">{addressText(c.address)}</span>}
                      </td>
                      <td>
                        {c.contactPerson || <span style={{ color: '#cbd5e1' }}>—</span>}
                        {c.email && <span className="cu-small">{c.email}</span>}
                        {c.phone && <span className="cu-small">{c.phone}</span>}
                      </td>
                      <td>
                        <div className="cu-actions">
                          <button className="cu-btn" onClick={() => openEdit(c)}>
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
                            Edit
                          </button>
                          <button className="cu-btn del" onClick={() => setConfirmDelete(c)}>
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="cu-count">Showing <b>{shown.length}</b> of <b>{customers.length}</b> customer{customers.length !== 1 ? 's' : ''}</div>
          </>
        )}
      </div>

      {/* ─── Billed amount: month-wise and year-wise, per customer ─── */}
      {!loading && !error && (
        <div className="cu-bill">
          <div className="cu-bill-head">
            <div>
              <h2 className="cu-bill-title">Billed amount</h2>
              <div className="cu-bill-sub">
                Issued and paid invoices, by invoice date{billBasis === 'total' ? ', including GST' : ', before GST'} · drafts and cancelled invoices are not counted
              </div>
            </div>
            <div className="cu-bill-tools">
              <div className="cu-tabs" role="tablist" aria-label="Billing view">
                <button type="button" role="tab" aria-selected={billView === 'month'} className={`cu-tab${billView === 'month' ? ' on' : ''}`} onClick={() => setBillView('month')}>Month-wise</button>
                <button type="button" role="tab" aria-selected={billView === 'year'} className={`cu-tab${billView === 'year' ? ' on' : ''}`} onClick={() => setBillView('year')}>Year-wise</button>
              </div>
              {billView === 'month' && (
                <select className="cu-select" value={billFy} onChange={e => setBillFy(Number(e.target.value))} aria-label="Financial year">
                  {[...billing.fys].reverse().map(fy => <option key={fy} value={fy}>{fyText(fy)}</option>)}
                </select>
              )}
              <select className="cu-select" value={billBasis} onChange={e => setBillBasis(e.target.value)} aria-label="Amount">
                <option value="total">With GST</option>
                <option value="subtotal">Before GST</option>
              </select>
              <label className="cu-check">
                <input type="checkbox" checked={showUnbilled} onChange={e => setShowUnbilled(e.target.checked)} />
                Show customers with no billing
              </label>
            </div>
          </div>

          {!invLoading && !invError && (() => {
            const top = billRows[0]
            const topAmount = top ? (billView === 'month' ? (top.years[billFy]?.total || 0) : top.total) : 0
            const thisMonth = thisMonthIdx >= 0 ? billTotals.months[thisMonthIdx] : null
            return (
              <div className="cu-bill-stats">
                {billView === 'month' ? (
                  <>
                    <div className="cu-stat"><div className="cu-stat-label">Billed in {fyText(billFy)}</div><div className="cu-stat-val">{inr(billTotals.fyTotal)}</div></div>
                    {thisMonth !== null && (
                      <div className="cu-stat"><div className="cu-stat-label">This month ({FY_MONTHS[thisMonthIdx]})</div><div className="cu-stat-val">{inr(thisMonth)}</div></div>
                    )}
                  </>
                ) : (
                  <div className="cu-stat"><div className="cu-stat-label">Billed — all years</div><div className="cu-stat-val">{inr(billTotals.allTotal)}</div></div>
                )}
                <div className="cu-stat">
                  <div className="cu-stat-label">Top customer</div>
                  <div className="cu-stat-val">{topAmount > 0 ? inr(topAmount) : '—'}</div>
                  <div className="cu-stat-sub">{topAmount > 0 ? top.name : 'No billing yet'}</div>
                </div>
              </div>
            )
          })()}

          <div className="cu-card">
            {invLoading ? (
              <div className="cu-empty">Loading invoices…</div>
            ) : invError ? (
              <div className="cu-empty" style={{ color: '#e11d48' }}>{invError}</div>
            ) : billRows.length === 0 ? (
              <div className="cu-empty">
                {billView === 'month' ? `No invoices billed in ${fyText(billFy)}` : 'No invoices billed yet'}
                {(search || typeFilter !== 'all') ? ' for the customers in this search.' : '.'}
              </div>
            ) : (
              <div className="cu-scroll">
                {billView === 'month' ? (
                  <table className="cu-bt">
                    <thead>
                      <tr>
                        <th>Customer</th>
                        {FY_MONTHS.map((m, i) => (
                          <th key={m} className={isFutureMonth(i) ? 'future' : i === thisMonthIdx ? 'now' : ''}>
                            {m} {String(i <= 8 ? billFy : billFy + 1).slice(2)}
                          </th>
                        ))}
                        <th className="tot">{fyText(billFy)}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {billRows.map(r => {
                        const y = r.years[billFy]
                        return (
                          <tr key={r.id}>
                            <td>
                              <span className="nm">{r.name}</span>
                              <span className="nm-sub">{r.deleted ? 'Deleted customer · ' : ''}{y?.count || 0} invoice{(y?.count || 0) !== 1 ? 's' : ''}</span>
                            </td>
                            {FY_MONTHS.map((m, i) => (
                              <td key={m} className={isFutureMonth(i) ? 'future' : ''}>{billCell(y ? y.months[i] : 0)}</td>
                            ))}
                            <td className="tot">{billCell(y?.total || 0)}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td>Total</td>
                        {billTotals.months.map((v, i) => <td key={i} className={isFutureMonth(i) ? 'future' : ''}>{billCell(v)}</td>)}
                        <td className="tot">{inr(billTotals.fyTotal)}</td>
                      </tr>
                    </tfoot>
                  </table>
                ) : (
                  <table className="cu-bt" style={{ minWidth: Math.max(560, 260 + billing.fys.length * 150) }}>
                    <thead>
                      <tr>
                        <th>Customer</th>
                        {billing.fys.map(fy => <th key={fy}>{fyText(fy)}</th>)}
                        <th className="tot">All years</th>
                      </tr>
                    </thead>
                    <tbody>
                      {billRows.map(r => (
                        <tr key={r.id}>
                          <td>
                            <span className="nm">{r.name}</span>
                            <span className="nm-sub">{r.deleted ? 'Deleted customer · ' : ''}{r.count} invoice{r.count !== 1 ? 's' : ''}</span>
                          </td>
                          {billing.fys.map(fy => <td key={fy}>{billCell(r.years[fy]?.total || 0)}</td>)}
                          <td className="tot">{billCell(r.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td>Total</td>
                        {billing.fys.map(fy => <td key={fy}>{billCell(billTotals.years[fy] || 0)}</td>)}
                        <td className="tot">{inr(billTotals.allTotal)}</td>
                      </tr>
                    </tfoot>
                  </table>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ─── Add / edit popup ─── */}
      {editing && (
        <div className="cu-overlay" onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
          <form className="cu-modal" onSubmit={handleSave} role="dialog" aria-modal="true">
            <div className="cu-mhead">
              <div>
                <div className="cu-mtitle">{editing._id ? 'Edit Customer' : 'Add Customer'}</div>
                <div className="cu-msub">{editing._id ? editing.legalName : 'Choose the customer type, then fill in the details'}</div>
              </div>
              <button type="button" className="cu-x" onClick={close} aria-label="Close">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M18 6L6 18M6 6l12 12" /></svg>
              </button>
            </div>

            <div className="cu-mbody">
              <div className="cu-block">
                <div className="cu-section-row"><span className="cu-section">Customer type</span></div>
                <div className="cu-types" role="radiogroup" aria-label="Customer type">
                  {[
                    ['domestic', 'GST registered', 'Indian business with a GSTIN'],
                    ['unregistered', 'Unregistered', 'Indian, no GSTIN'],
                    ['international', 'International', 'Outside India'],
                  ].map(([v, title, sub]) => (
                    <button key={v} type="button" role="radio" aria-checked={form.type === v} className={`cu-type${form.type === v ? ' on' : ''}`} onClick={() => setType(v)} disabled={saving}>
                      <b>{title}</b><span className="sub">{sub}</span>
                      <span className="radio" aria-hidden="true">
                        {form.type === v && <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>}
                      </span>
                    </button>
                  ))}
                </div>

                {form.type === 'domestic' && (
                  <div style={{ marginTop: 26 }}>
                    <div className="cu-section-row"><span className="cu-section">GSTIN</span></div>
                    <div className="cu-gst-row">
                      <input
                        className={`cu-input${gstCheck.valid ? ' good' : form.gstin.length === 15 ? ' badinp' : ''}`}
                        value={form.gstin}
                        onChange={e => onGstinChange(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); fetchGst() } }}
                        placeholder="e.g. 23ABCDE1234F1Z5"
                        maxLength={15}
                        disabled={saving}
                        autoFocus={!editing._id}
                        aria-label="GSTIN"
                      />
                      <button type="button" className="cu-fetch" onClick={fetchGst} disabled={!gstCheck.valid || saving || lookup?.status === 'loading'}>
                        <svg className={lookup?.status === 'loading' ? 'spin' : ''} width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a9 9 0 0 1-15.5 6.2M3 12a9 9 0 0 1 15.5-6.2" /><polyline points="21 3 21 9 15 9" /><polyline points="3 21 3 15 9 15" /></svg>
                        {lookup?.status === 'loading' ? 'Fetching…' : 'Fetch details'}
                      </button>
                    </div>
                    <div className={`cu-gst-msg${!form.gstin ? '' : gstCheck.valid ? ' ok' : form.gstin.length === 15 ? ' err' : ''}`}>
                      {!form.gstin
                        ? 'A valid GSTIN fills in the state and PAN, and fetches the legal name, trade name and address when available.'
                        : gstCheck.valid ? `✓ Valid GSTIN · ${gstCheck.state} · PAN ${gstCheck.pan}` : gstCheck.error}
                    </div>
                    {lookup && (
                      <div className={`cu-note ${lookup.status}`}>
                        <span>{lookup.status === 'ok' && '✓ '}{lookup.message}</span>
                        {lookup.status === 'existing' && lookup.existing && (
                          <button type="button" className="cu-btn" onClick={() => openEdit(lookup.existing)}>Open {lookup.existing.legalName}</button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="cu-block">
                <div className="cu-section-row"><span className="cu-section">Business details</span><span className="cu-section-aside"><span className="cu-req">*</span> Required field</span></div>
                <div className="cu-grid">
                  {input(form.type === 'international' ? 'Company / customer name' : 'Legal name', form.legalName, v => set('legalName', v), { required: true, wide: true, placeholder: 'As on GST registration / company name' })}
                  {input('Trade name', form.tradeName, v => set('tradeName', v), { optional: true, placeholder: 'Brand name' })}
                  {form.type === 'domestic'
                    ? input('PAN', form.pan, () => {}, { readOnly: true, mono: true, aside: 'Auto-derived from GSTIN' })
                    : form.type === 'unregistered'
                      ? input('PAN', form.pan, v => set('pan', v.toUpperCase()), { optional: true, mono: true, placeholder: 'ABCDE1234F' })
                      : input('Tax / VAT number', form.pan, v => set('pan', v.toUpperCase()), { optional: true, mono: true })}
                  {form.type === 'domestic' && form.gstStatus && (
                    <div className="cu-field">
                      <div className="cu-label-row"><label>GST status</label></div>
                      <div><span className={`cu-pill ${statusClass(form.gstStatus)}`}>{form.gstStatus}</span>
                        {form.taxpayerType && <span className="cu-hint" style={{ marginLeft: 8 }}>{form.taxpayerType}{form.registrationDate ? ` · since ${form.registrationDate}` : ''}</span>}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="cu-block">
                <div className="cu-section-row"><span className="cu-section">Billing address</span></div>
                <div className="cu-grid">
                  {input('Address line 1', form.address.line1, v => setAddr('line1', v), { wide: true, placeholder: 'Building, floor, street' })}
                  {input('Address line 2', form.address.line2, v => setAddr('line2', v), { wide: true, placeholder: 'Area, locality' })}
                  {input('City', form.address.city, v => setAddr('city', v))}
                  {form.type !== 'international' && input('Pincode', form.address.pincode, v => setAddr('pincode', v.replace(/\D/g, '').slice(0, 6)))}
                  {form.type === 'domestic' && input('State', form.address.state ? `${form.address.state} (${form.address.stateCode})` : '', () => {}, { readOnly: true, wide: true, aside: 'Decides CGST + SGST or IGST', placeholder: 'Filled in from the GSTIN' })}
                  {form.type === 'unregistered' && (
                    <div className="cu-field">
                      <div className="cu-label-row"><label>State</label><span className="cu-aside">Decides CGST + SGST or IGST</span></div>
                      <select className="cu-select" value={form.address.state} onChange={e => setAddr('state', e.target.value)} disabled={saving}>
                        <option value="">Select state…</option>
                        {STATE_NAMES.map(s => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </div>
                  )}
                  {form.type === 'international' && input('State / Region', form.address.state, v => setAddr('state', v))}
                  {form.type === 'international' && input('Postal code', form.address.pincode, v => setAddr('pincode', v))}
                  {form.type === 'international' && input('Country', form.address.country, v => setAddr('country', v), { required: true, placeholder: 'e.g. United States' })}
                </div>
              </div>

              <div className="cu-block">
                <div className="cu-section-row"><span className="cu-section">Contact</span></div>
                <div className="cu-grid">
                  {input('Contact person', form.contactPerson, v => set('contactPerson', v))}
                  {input('Phone', form.phone, v => set('phone', v), { type: 'tel' })}
                  {input('Email', form.email, v => set('email', v), { type: 'email', wide: true, aside: 'Invoices can be sent here later' })}
                  <div className="cu-field wide">
                    <div className="cu-label-row"><label>Notes <span className="cu-opt">(optional)</span></label></div>
                    <textarea className="cu-textarea" value={form.notes} onChange={e => set('notes', e.target.value)} disabled={saving} />
                  </div>
                </div>
              </div>

              {formError && <div className="cu-ferr">{formError}</div>}
            </div>

            <div className="cu-mfoot">
              <button type="button" className="cu-ghost" onClick={close} disabled={saving}>Cancel</button>
              <button type="submit" className="cu-primary" disabled={saving}>
                {!saving && (editing._id
                  ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                  : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>)}
                {saving ? 'Saving…' : editing._id ? 'Save Changes' : 'Add Customer'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ─── Delete confirmation ─── */}
      {confirmDelete && (
        <div className="cu-overlay" onMouseDown={e => { if (e.target === e.currentTarget) setConfirmDelete(null) }}>
          <div className="cu-modal" style={{ maxWidth: 460 }} role="dialog" aria-modal="true">
            <div className="cu-mhead">
              <div>
                <div className="cu-mtitle" style={{ fontSize: 21 }}>Delete customer?</div>
                <div className="cu-msub">This can't be undone.</div>
              </div>
            </div>
            <div className="cu-mbody" style={{ paddingTop: 20, fontSize: 15, color: '#475569', lineHeight: 1.6 }}>
              <b style={{ color: '#0f172a' }}>{confirmDelete.legalName}</b>{confirmDelete.gstin ? <> (<span className="cu-mono">{confirmDelete.gstin}</span>)</> : ''} will be removed.
            </div>
            <div className="cu-mfoot">
              <button className="cu-ghost" onClick={() => setConfirmDelete(null)}>Cancel</button>
              <button className="cu-primary danger" onClick={doDelete}>Delete</button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className={`cu-toast ${toast.type}`}>{toast.msg}</div>}
    </div>
  )
}

export default Customers