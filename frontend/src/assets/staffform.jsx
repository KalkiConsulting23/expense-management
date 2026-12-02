import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'

const API_BASE = import.meta.env.VITE_API_BASE || 'http://localhost:5000/api'

const REQUIRED_FIELDS = ['firstName', 'lastName']

const BLANK_FORM = {
  firstName: '',
  lastName: '',
  department: '',
  email: '',
  designation: '',
  workPhoneNumber: '',
  dateOfJoining: '',
  reportingManager: '',
  dateOfBirth: '',
  personalMobileNumber: '',
  personalEmailAddress: '',
  dateOfExit: '',
  gender: '',
  maritalStatus: '',
  sourceOfHire: '',
  employeeStatus: '',
  employmentType: '',
  age: '',
  salary: '',
  currentExperience: '',
  totalExperience: '',
  permanentAddress: '',
  aadhaar: '',
  pan: '',
  fatherName: '',
  paymentMode: '',
  bankHolderName: '',
  bankName: '',
  accountNumber: '',
  ifscCode: '',
  bankAccountType: '',
}

// Compute whole-year age from a YYYY-MM-DD date-of-birth string.
const calcAge = (dob) => {
  if (!dob) return ''
  const b = new Date(dob)
  if (isNaN(b)) return ''
  const now = new Date()
  let age = now.getFullYear() - b.getFullYear()
  const m = now.getMonth() - b.getMonth()
  if (m < 0 || (m === 0 && now.getDate() < b.getDate())) age--
  return age >= 0 ? age : ''
}

// Human-readable experience from joining date to today, e.g. "1 yr 8 mo".
// Returns both the friendly text (for display) and a decimal-years value
// (for the numeric schema field, e.g. 1.7).
const calcExperience = (doj) => {
  if (!doj) return { text: '', years: '' }
  const start = new Date(doj)
  if (isNaN(start)) return { text: '', years: '' }
  const now = new Date()
  if (start > now) return { text: '', years: '' }

  let months = (now.getFullYear() - start.getFullYear()) * 12 + (now.getMonth() - start.getMonth())
  if (now.getDate() < start.getDate()) months -= 1
  if (months < 0) months = 0

  const y = Math.floor(months / 12)
  const m = months % 12
  const parts = []
  if (y > 0) parts.push(`${y} yr${y !== 1 ? 's' : ''}`)
  if (m > 0) parts.push(`${m} mo`)
  const text = parts.length ? parts.join(' ') : '0 mo'

  const years = Math.round((months / 12) * 10) / 10
  return { text, years }
}

const Field = ({ label, name, type = 'text', options, value, error, onChange, readOnly, placeholder, prefix, mono, computed, hint, full }) => (
  <div className={`sf-field${full ? ' full' : ''}`}>
    <label className="sf-label" htmlFor={`sf-${name}`}>
      {label}
      {REQUIRED_FIELDS.includes(name) && <span className="sf-required"> *</span>}
      {hint && <span className="sf-label-hint"> {hint}</span>}
    </label>
    {type === 'select' ? (
      <div className="sf-select-wrap">
        <select
          id={`sf-${name}`}
          className={`sf-input sf-select${error ? ' err' : ''}${value ? '' : ' empty'}`}
          name={name}
          value={value}
          onChange={onChange}
        >
          <option value="">Select…</option>
          {options.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
        <svg className="sf-caret" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
      </div>
    ) : type === 'textarea' ? (
      <textarea
        id={`sf-${name}`}
        className={`sf-input sf-textarea${error ? ' err' : ''}`}
        name={name}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        rows={3}
      />
    ) : (
      <div className="sf-input-wrap">
        {prefix && <span className="sf-prefix">{prefix}</span>}
        <input
          id={`sf-${name}`}
          className={`sf-input${error ? ' err' : ''}${readOnly ? ' sf-readonly' : ''}${prefix ? (String(prefix).length > 1 ? ' has-prefix' : ' has-prefix short') : ''}${mono ? ' mono' : ''}`}
          type={type}
          name={name}
          value={value}
          onChange={onChange}
          readOnly={readOnly}
          tabIndex={readOnly ? -1 : undefined}
          placeholder={placeholder}
        />
        {computed && <span className="sf-computed">Computed</span>}
      </div>
    )}
    {error && <div className="sf-err">⚠ {error}</div>}
  </div>
)

const Staffform = () => {
  const navigate = useNavigate()
  const [form, setForm] = useState({ ...BLANK_FORM })
  const [currentExpText, setCurrentExpText] = useState('')
  const [errors, setErrors] = useState({})
  const [submitting, setSubmitting] = useState(false)
  const [toast, setToast] = useState(null)

  const showToast = (type, msg) => {
    setToast({ type, msg })
    setTimeout(() => setToast(null), 3000)
  }

  const handleChange = (e) => {
    const { name, value } = e.target
    if (name === 'dateOfBirth') {
      // Auto-fill age whenever DOB changes.
      setForm(prev => ({ ...prev, dateOfBirth: value, age: calcAge(value) }))
    } else if (name === 'dateOfJoining') {
      // Auto-fill current experience whenever joining date changes.
      const exp = calcExperience(value)
      setCurrentExpText(exp.text)
      setForm(prev => ({ ...prev, dateOfJoining: value, currentExperience: exp.years }))
    } else {
      setForm(prev => ({ ...prev, [name]: value }))
    }
    if (errors[name]) setErrors(prev => ({ ...prev, [name]: undefined }))
  }

  const validate = () => {
    const e = {}
    if (!form.firstName.trim()) e.firstName = 'First name is required'
    if (!form.lastName.trim()) e.lastName = 'Last name is required'
    return e
  }

  const handleSubmit = async () => {
    const errs = validate()
    if (Object.keys(errs).length) {
      setErrors(errs)
      showToast('error', 'Please fix the highlighted fields.')
      return
    }

    const payload = { ...form }
    ;['age', 'salary', 'currentExperience', 'totalExperience'].forEach((f) => {
      payload[f] = payload[f] === '' ? undefined : Number(payload[f])
    })
    ;['dateOfJoining', 'dateOfBirth', 'dateOfExit'].forEach((f) => {
      if (payload[f] === '') payload[f] = undefined
    })

    setSubmitting(true)
    try {
      const res = await fetch(`${API_BASE}/staff/add`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.message || 'Failed to save staff record')
      }
      showToast('success', 'Staff added successfully.')
      setTimeout(() => navigate('/staff'), 1200)
    } catch (err) {
      showToast('error', err.message || 'Something went wrong.')
      setSubmitting(false)
    }
  }

  const field = (label, name, extra = {}) => (
    <Field
      label={label}
      name={name}
      value={form[name]}
      error={errors[name]}
      onChange={handleChange}
      {...extra}
    />
  )

  const Section = ({ n, title, right, children }) => (
    <section className="sf-card">
      <div className="sf-card-head">
        <div className="sf-card-title"><span className="sf-num">{n}</span>{title}</div>
        {right && <span className="sf-card-right">{right}</span>}
      </div>
      <div className="sf-grid">{children}</div>
    </section>
  )

  return (
    <div className="sf-page">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@500&display=swap');
        .sf-page, .sf-page * { box-sizing: border-box; }
        .sf-page {
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif; color: #0f172a;
          width: 100%; min-height: 100vh; background: #f8fafc;
          padding: clamp(18px, 2.6vw, 40px) clamp(14px, 2.6vw, 40px) 64px;
        }
        .sf-wrap { max-width: 1120px; margin: 0 auto; }
        .sf-topline { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 18px; }
        .sf-crumb { display: flex; align-items: center; gap: 9px; font-size: 13px; font-weight: 600; letter-spacing: 1px; text-transform: uppercase; color: #4f46e5; }
        .sf-crumb .sep { color: #cbd5e1; }
        .sf-crumb .muted { color: #64748b; }
        .sf-auto { display: inline-flex; align-items: center; gap: 7px; padding: 5px 13px; border-radius: 999px; background: #ecfdf5; border: 1px solid #a7f3d0; color: #047857; font-size: 13px; font-weight: 500; }
        .sf-auto .dot { width: 7px; height: 7px; border-radius: 50%; background: #10b981; animation: sfPulse 1.8s ease-in-out infinite; }
        @keyframes sfPulse { 0%,100% { opacity: 1 } 50% { opacity: .35 } }
        .sf-header { padding-bottom: 22px; margin-bottom: 26px; border-bottom: 1px solid #e2e8f0; }
        .sf-title { font-size: clamp(26px, 2.6vw, 34px); font-weight: 800; color: #0f172a; letter-spacing: -0.8px; }
        .sf-sub { font-size: 15px; color: #64748b; margin-top: 6px; }

        .sf-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 18px; box-shadow: 0 1px 2px rgba(15,23,42,0.04); margin-bottom: 26px; overflow: hidden; }
        .sf-card-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 20px 28px; background: rgba(248,250,252,0.6); border-bottom: 1px solid #e2e8f0; }
        .sf-card-title { display: flex; align-items: center; gap: 13px; font-size: 18px; font-weight: 700; color: #0f172a; }
        .sf-num { width: 30px; height: 30px; border-radius: 8px; background: #eef2ff; color: #4f46e5; font-size: 14px; font-weight: 700; display: flex; align-items: center; justify-content: center; }
        .sf-card-right { font-size: 14px; color: #94a3b8; font-weight: 500; }
        .sf-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 22px 22px; padding: 28px; }
        .sf-field { display: flex; flex-direction: column; min-width: 0; }
        .sf-field.full { grid-column: 1 / -1; }
        .sf-label { font-size: 15px; font-weight: 600; color: #1e293b; margin-bottom: 8px; }
        .sf-label-hint { font-weight: 400; color: #94a3b8; }
        .sf-required { color: #f43f5e; }
        .sf-input-wrap, .sf-select-wrap { position: relative; }
        .sf-input {
          width: 100%; height: 46px; padding: 0 15px; border: 1px solid #cbd5e1; border-radius: 10px;
          font-family: inherit; font-size: 15px; color: #0f172a; background: #fff;
          box-shadow: 0 1px 2px rgba(15,23,42,0.04); transition: border-color 0.15s, box-shadow 0.15s; outline: none;
        }
        .sf-input::placeholder { color: #94a3b8; }
        .sf-input:hover:not(:focus):not(.sf-readonly) { border-color: #94a3b8; }
        .sf-input:focus { border-color: #6366f1; box-shadow: 0 0 0 4px rgba(99,102,241,0.12); }
        .sf-input.err { border-color: #fb7185; background: #fff1f2; }
        .sf-input.has-prefix { padding-left: 50px; }
        .sf-input.has-prefix.short { padding-left: 34px; }
        .sf-input.mono { font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 14px; letter-spacing: 0.5px; }
        .sf-input.mono::placeholder { letter-spacing: 1px; }
        .sf-prefix { position: absolute; left: 15px; top: 50%; transform: translateY(-50%); font-size: 14px; color: #94a3b8; pointer-events: none; }
        .sf-input.sf-readonly { background: #f1f5f9; border-color: #e2e8f0; color: #475569; cursor: default; box-shadow: none; padding-right: 100px; }
        .sf-input.sf-readonly:focus { border-color: #e2e8f0; box-shadow: none; }
        .sf-computed { position: absolute; right: 14px; top: 50%; transform: translateY(-50%); font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 11px; letter-spacing: 0.6px; text-transform: uppercase; color: #94a3b8; pointer-events: none; }
        .sf-select { appearance: none; -webkit-appearance: none; padding-right: 40px; cursor: pointer; }
        .sf-select.empty { color: #334155; }
        .sf-caret { position: absolute; right: 14px; top: 50%; transform: translateY(-50%); color: #475569; pointer-events: none; }
        .sf-textarea { height: auto; min-height: 96px; padding: 13px 15px; resize: vertical; line-height: 1.5; }
        .sf-err { font-size: 13px; color: #e11d48; font-weight: 500; margin-top: 6px; }

        .sf-actions { display: flex; gap: 14px; justify-content: flex-end; padding-top: 4px; }
        .sf-btn { height: 48px; padding: 0 26px; border-radius: 11px; font-family: inherit; font-size: 16px; font-weight: 600; cursor: pointer; transition: all 0.15s; display: inline-flex; align-items: center; justify-content: center; gap: 9px; }
        .sf-save { border: none; background: #4f46e5; color: #fff; box-shadow: 0 4px 12px rgba(79,70,229,0.28); }
        .sf-save:hover:not(:disabled) { background: #4338ca; transform: translateY(-1px); }
        .sf-save:disabled { opacity: 0.6; cursor: not-allowed; }
        .sf-cancel { border: 1px solid #cbd5e1; background: #fff; color: #334155; font-weight: 500; }
        .sf-cancel:hover:not(:disabled) { background: #f8fafc; color: #0f172a; }
        .sf-spin { width: 15px; height: 15px; border: 2px solid rgba(255,255,255,.35); border-top-color: #fff; border-radius: 50%; animation: sfSpin .7s linear infinite; }
        @keyframes sfSpin { to { transform: rotate(360deg); } }

        .sf-toast {
          position: fixed; bottom: 26px; left: 50%; transform: translateX(-50%); padding: 13px 18px; border-radius: 12px;
          font-family: inherit; font-size: 14px; font-weight: 500; display: flex; align-items: center;
          gap: 10px; z-index: 9999; box-shadow: 0 10px 30px rgba(15,23,42,0.18); background: #fff;
          animation: sfToastIn 0.28s cubic-bezier(0.18,0.89,0.32,1.28); max-width: 380px;
        }
        .sf-toast.success { color: #059669; border: 1px solid #a7f3d0; }
        .sf-toast.error { color: #e11d48; border: 1px solid #fecdd3; }
        .sf-toast-ic { width: 22px; height: 22px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700; color: #fff; flex-shrink: 0; }
        .sf-toast-ic.success { background: #10b981; }
        .sf-toast-ic.error { background: #f43f5e; }
        @keyframes sfToastIn { from { opacity: 0; transform: translate(-50%, 16px) scale(0.96); } to { opacity: 1; transform: translate(-50%, 0) scale(1); } }
        @media (max-width: 680px) {
          .sf-grid { grid-template-columns: 1fr; padding: 20px; }
          .sf-card-head { padding: 16px 20px; }
          .sf-actions { flex-direction: column-reverse; }
          .sf-btn { width: 100%; }
          .sf-toast { left: 16px; right: 16px; transform: none; max-width: none; animation: none; }
        }
      `}</style>

      <div className="sf-wrap">
        <div className="sf-topline">
          <div className="sf-crumb">
            <span>Staff Directory</span>
            <span className="sep">/</span>
            <span className="muted">Add Staff</span>
          </div>
          <span className="sf-auto"><span className="dot" />Employee ID generated on save</span>
        </div>

        <div className="sf-header">
          <h1 className="sf-title">Add Staff</h1>
          <div className="sf-sub">Fill in the staff member's details below. An Employee ID is generated automatically on save.</div>
        </div>

        {Section({ n: 1, title: 'Personal Details', right: '* Required fields', children: <>
          {field('First Name', 'firstName', { placeholder: 'Enter first name' })}
          {field('Last Name', 'lastName', { placeholder: 'Enter last name' })}
          {field('Father Name', 'fatherName', { placeholder: "Enter father's full name" })}
          {field('Date of Birth', 'dateOfBirth', { type: 'date' })}
          {field('Gender', 'gender', { type: 'select', options: ['Male', 'Female', 'Other'] })}
          {field('Marital Status', 'maritalStatus', { type: 'select', options: ['Single', 'Married', 'Other'] })}
          {field('Age', 'age', { type: 'number', readOnly: true, placeholder: 'Auto from DOB', computed: true })}
          {field('Aadhaar Number', 'aadhaar', { placeholder: 'XXXX - XXXX - XXXX', mono: true })}
          {field('PAN', 'pan', { placeholder: 'ABCDE1234F', mono: true })}
          {field('Permanent Address', 'permanentAddress', { type: 'textarea', full: true, placeholder: 'Enter complete residential address with PIN code…' })}
        </> })}

        {Section({ n: 2, title: 'Employment Details', right: 'Role, pay & tenure', children: <>
          {field('Department', 'department', { placeholder: 'e.g. Consulting' })}
          {field('Designation', 'designation', { placeholder: 'e.g. Senior Consultant' })}
          {field('Salary (₹ / month)', 'salary', { type: 'number', prefix: '₹', placeholder: '50,000' })}
          {field('Reporting Manager', 'reportingManager', { placeholder: 'Manager name' })}
          {field('Date of Joining', 'dateOfJoining', { type: 'date' })}
          {field('Date of Exit', 'dateOfExit', { type: 'date', hint: '(leave blank if active)' })}
          {field('Employee Status', 'employeeStatus', { type: 'select', options: ['Active', 'Inactive'] })}
          {field('Employment Type', 'employmentType', { type: 'select', options: ['Full-time', 'Part-time', 'Contract', 'Intern'] })}
          {field('Source of Hire', 'sourceOfHire', { placeholder: 'e.g. Referral, LinkedIn' })}
          <Field
            label="Current Experience"
            name="currentExperience"
            type="text"
            value={currentExpText}
            error={errors.currentExperience}
            onChange={() => {}}
            readOnly
            computed
            placeholder="Auto from joining date"
          />
          {field('Total Experience (yrs)', 'totalExperience', { type: 'number', placeholder: 'e.g. 5' })}
        </> })}

        {Section({ n: 3, title: 'Contact Details', right: 'Work & personal', children: <>
          {field('Work Email Address', 'email', { type: 'email', placeholder: 'name@company.com' })}
          {field('Work Phone Number', 'workPhoneNumber', { type: 'tel', prefix: '+91', placeholder: '98765 43210' })}
          {field('Personal Mobile Number', 'personalMobileNumber', { type: 'tel', prefix: '+91', placeholder: '98765 43210' })}
          {field('Personal Email Address', 'personalEmailAddress', { type: 'email', placeholder: 'name@gmail.com' })}
        </> })}

        {Section({ n: 4, title: 'Bank Details', right: 'For salary payouts', children: <>
          {field('Payment Mode', 'paymentMode', { type: 'select', options: ['Bank Transfer', 'Cash', 'Cheque'] })}
          {field('Bank Account Type', 'bankAccountType', { type: 'select', options: ['Savings', 'Current'] })}
          {field('Bank Holder Name', 'bankHolderName', { placeholder: 'Name as on bank account' })}
          {field('Bank Name', 'bankName', { placeholder: 'e.g. HDFC Bank' })}
          {field('Account Number', 'accountNumber', { placeholder: 'Account number', mono: true })}
          {field('IFSC Code', 'ifscCode', { placeholder: 'HDFC0001234', mono: true })}
        </> })}

        <div className="sf-actions">
          <button type="button" className="sf-btn sf-cancel" onClick={() => navigate('/staff')} disabled={submitting}>
            Cancel
          </button>
          <button type="button" className="sf-btn sf-save" onClick={handleSubmit} disabled={submitting}>
            {submitting
              ? <span className="sf-spin" />
              : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>}
            {submitting ? 'Saving…' : 'Save Staff Member'}
          </button>
        </div>
      </div>

      {toast && (
        <div className={`sf-toast ${toast.type}`}>
          <span className={`sf-toast-ic ${toast.type}`}>{toast.type === 'success' ? '✓' : '!'}</span>
          {toast.msg}
        </div>
      )}
    </div>
  )
}

export default Staffform