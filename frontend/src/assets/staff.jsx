import React, { useState, useEffect, useMemo } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'

const API_BASE = import.meta.env.VITE_API_BASE || 'http://localhost:5000/api'

// Every call to the server carries the signed-in user's Clerk token (Authorization: Bearer …).
// Without it a server that checks the header answers "Missing or invalid Clerk authentication token"
// — e.g. when the browser doesn't send the Clerk cookie to the API's domain.
const getClerkToken = async () => {
  try { return (await window.Clerk?.session?.getToken()) || null } catch { return null }
}
const apiFetch = async (url, options = {}) => {
  const token = await getClerkToken()
  const headers = { ...(options.headers || {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }
  return fetch(url, { ...options, headers })
}

const DETAIL_FIELDS = [
  ['fatherName', "Father's Name"],
  ['dateOfBirth', 'Date of Birth'],
  ['gender', 'Gender'],
  ['maritalStatus', 'Marital Status'],
  ['age', 'Age'],
  ['salary', 'Current Salary'],
  ['salaryHistory', 'Salary History'],
  ['aadhaar', 'Aadhaar'],
  ['pan', 'PAN'],
  ['permanentAddress', 'Permanent Address'],
  ['reportingManager', 'Reporting Manager'],
  ['dateOfExit', 'Date of Exit'],
  ['sourceOfHire', 'Source of Hire'],
  ['currentExperience', 'Current Experience (yrs)'],
  ['totalExperience', 'Total Experience (yrs)'],
  ['personalMobileNumber', 'Personal Mobile Number'],
  ['personalEmailAddress', 'Personal Email Address'],
  ['paymentMode', 'Payment Mode'],
  ['bankHolderName', 'Bank Holder Name'],
  ['bankName', 'Bank Name'],
  ['accountNumber', 'Account Number'],
  ['ifscCode', 'IFSC Code'],
  ['bankAccountType', 'Bank Account Type'],
]

const DATE_FIELDS = new Set(['dateOfBirth', 'dateOfExit', 'dateOfJoining'])

// ─── Edit form layout ───
// type: text | email | tel | date | number | textarea | choice (text box with suggestions)
const EDIT_SECTIONS = [
  {
    title: 'Work Details',
    fields: [
      { key: 'firstName', label: 'First Name', required: true },
      { key: 'lastName', label: 'Last Name' },
      { key: 'department', label: 'Department', type: 'choice' },
      { key: 'designation', label: 'Designation', type: 'choice' },
      { key: 'email', label: 'Work Email', type: 'email' },
      { key: 'workPhoneNumber', label: 'Work Phone Number', type: 'tel' },
      { key: 'dateOfJoining', label: 'Date of Joining', type: 'date' },
      // Picked from your staff — leave requests go to this person for approval
      { key: 'managerId', label: 'Reporting Manager', type: 'manager' },
      { key: 'reportingManager', hidden: true }, // the manager's name, filled in from the picker
      { key: 'employeeStatus', label: 'Employee Status', type: 'choice' },
      { key: 'employmentType', label: 'Employment Type', type: 'choice' },
      // Contractors only: leave / absent days and half days come off their project pay in Monthly Payroll
      { key: 'deductLeave', label: 'Deduct leave & half days from project pay', type: 'toggle', wide: true, showIf: (f) => /contract/i.test(String(f.employmentType || '')) },
      { key: 'sourceOfHire', label: 'Source of Hire', type: 'choice' },
      { key: 'dateOfExit', label: 'Date of Exit', type: 'date' },
    ],
  },
  {
    title: 'Personal Details',
    fields: [
      { key: 'fatherName', label: "Father's Name" },
      { key: 'dateOfBirth', label: 'Date of Birth', type: 'date' },
      { key: 'gender', label: 'Gender', type: 'choice' },
      { key: 'maritalStatus', label: 'Marital Status', type: 'choice' },
      { key: 'personalMobileNumber', label: 'Personal Mobile Number', type: 'tel' },
      { key: 'personalEmailAddress', label: 'Personal Email Address', type: 'email' },
      { key: 'aadhaar', label: 'Aadhaar' },
      { key: 'pan', label: 'PAN', upper: true },
      { key: 'permanentAddress', label: 'Permanent Address', type: 'textarea', wide: true },
    ],
  },
  {
    title: 'Salary & Experience',
    fields: [
      // Current salary + earlier / upcoming revisions (e.g. ₹10,000 from 18 May 2026, ₹35,000 from 1 Jan 2027)
      { key: 'salaryHistory', label: 'Salary', type: 'salaryHistory', wide: true },
      { key: 'currentExperience', label: 'Current Experience (yrs)', type: 'number' },
      { key: 'totalExperience', label: 'Total Experience (yrs)', type: 'number' },
    ],
  },
  {
    title: 'Bank Details',
    fields: [
      { key: 'paymentMode', label: 'Payment Mode', type: 'choice' },
      { key: 'bankHolderName', label: 'Bank Holder Name' },
      { key: 'bankName', label: 'Bank Name', type: 'choice' },
      { key: 'accountNumber', label: 'Account Number' },
      { key: 'ifscCode', label: 'IFSC Code', upper: true },
      { key: 'bankAccountType', label: 'Bank Account Type', type: 'choice' },
    ],
  },
]

const EDIT_FIELDS = EDIT_SECTIONS.flatMap(s => s.fields)

// Starting suggestions for the "choice" boxes. Values already used on your
// staff list are added automatically, and you can still type anything else.
const DEFAULT_CHOICES = {
  employeeStatus: ['Active', 'Inactive'],
  employmentType: ['Full-time', 'Part-time', 'Contract', 'Intern'],
  gender: ['Male', 'Female', 'Other'],
  maritalStatus: ['Single', 'Married', 'Divorced', 'Widowed'],
  paymentMode: ['Bank Transfer', 'Cash', 'Cheque', 'UPI'],
  bankAccountType: ['Savings', 'Current'],
  sourceOfHire: ['Referral', 'Job Portal', 'LinkedIn', 'Direct', 'Campus'],
}

// Compute whole-year age from a date-of-birth so the shown value never goes stale.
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

// Saved date → "YYYY-MM-DD" for a date input
const toInputDate = (d) => {
  if (!d) return ''
  const s = String(d)
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  const dt = new Date(d)
  return isNaN(dt) ? '' : dt.toISOString().slice(0, 10)
}

// ─── Salary history ───
// [{ amount, from: "YYYY-MM-DD" | "", note }] — "" = from the date of joining.
// The salary on a day is the latest revision that has started by then.
const todayIso = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10)
const historyOf = (r) => {
  const list = (r.salaryHistory || []).map(h => ({ amount: Number(h.amount) || 0, from: toInputDate(h.from), note: h.note || '' }))
  if (list.length) return list.sort((a, b) => a.from.localeCompare(b.from))
  if (r.salary !== undefined && r.salary !== null && r.salary !== '') {
    return [{ amount: Number(r.salary) || 0, from: toInputDate(r.dateOfJoining), note: 'Starting salary' }]
  }
  return []
}
const salaryOn = (hist, day) => {
  let amount = hist.length ? hist[0].amount : 0
  hist.forEach(h => { if (!h.from || h.from <= day) amount = h.amount })
  return amount
}
const currentSalaryOf = (r) => { const h = historyOf(r); return h.length ? salaryOn(h, todayIso()) : (Number(r.salary) || 0) }
const dayBefore = (iso) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10) }
const shortDate = (iso) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '')
const rupees = (n) => '₹' + (Number(n) || 0).toLocaleString('en-IN')
// Each revision with its period and whether it is previous / current / upcoming
const salaryPeriods = (hist, joining) => {
  const today = todayIso()
  const current = hist.reduce((cur, h, i) => (!h.from || h.from <= today ? i : cur), hist.length ? 0 : -1)
  return hist.map((h, i) => {
    const next = hist[i + 1]
    const start = h.from || joining || ''
    const end = next && next.from ? dayBefore(next.from) : ''
    return {
      ...h,
      state: i === current ? 'current' : i < current ? 'previous' : 'upcoming',
      period: `${start ? shortDate(start) : 'From joining'} – ${end ? shortDate(end) : 'onwards'}`,
    }
  })
}

// Staff record → form values (every value as a string)
const recordToForm = (r) => {
  const form = {}
  EDIT_FIELDS.forEach(({ key, type }) => {
    const v = r[key]
    if (type === 'salaryHistory') form[key] = JSON.stringify(historyOf(r).map(h => ({ amount: String(h.amount), from: h.from, note: h.note })))
    else if (type === 'date') form[key] = toInputDate(v)
    else form[key] = v === undefined || v === null ? '' : String(v)
  })
  return form
}

// ─── Look helpers ───
const initialsOf = (r) => {
  const s = `${r.firstName || ''} ${r.lastName || ''}`.trim() || r.employeeId || '?'
  return s.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase()
}
const DEPT_PALETTE = [
  { bg: '#eef2ff', border: '#e0e7ff', text: '#4338ca', dot: '#4f46e5' },
  { bg: '#ecfdf5', border: '#d1fae5', text: '#047857', dot: '#10b981' },
  { bg: '#fffbeb', border: '#fde68a', text: '#b45309', dot: '#f59e0b' },
  { bg: '#f5f3ff', border: '#ede9fe', text: '#6d28d9', dot: '#8b5cf6' },
  { bg: '#f0f9ff', border: '#e0f2fe', text: '#0369a1', dot: '#0ea5e9' },
  { bg: '#fff1f2', border: '#ffe4e6', text: '#be123c', dot: '#f43f5e' },
]
const deptColor = (name = '') => {
  let h = 0
  for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return DEPT_PALETTE[h % DEPT_PALETTE.length]
}
const AVATAR_PALETTE = [
  { bg: '#eef2ff', border: '#c7d2fe', text: '#4338ca' },
  { bg: '#faf5ff', border: '#e9d5ff', text: '#7e22ce' },
  { bg: '#ecfdf5', border: '#a7f3d0', text: '#047857' },
  { bg: '#f0f9ff', border: '#bae6fd', text: '#0369a1' },
]
const avatarColor = (r) => AVATAR_PALETTE[(String(r.firstName || r.employeeId || '?').charCodeAt(0) || 0) % AVATAR_PALETTE.length]

const Icon = {
  search: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/></svg>,
  down:   <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 9l-7 7-7-7"/></svg>,
  dl:     <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"/></svg>,
  plus:   <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>,
  list:   <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 6h16M4 12h16M4 18h16"/></svg>,
  grid:   <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/></svg>,
  doc:    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>,
  mail:   <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/></svg>,
  phone:  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 16.92v3a2 2 0 01-2.18 2 19.8 19.8 0 01-8.63-3.07 19.5 19.5 0 01-6-6A19.8 19.8 0 012.12 4.18 2 2 0 014.11 2h3a2 2 0 012 1.72c.13.96.36 1.9.7 2.81a2 2 0 01-.45 2.11L8.09 9.91a16 16 0 006 6l1.27-1.27a2 2 0 012.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0122 16.92z"/></svg>,
  edit:   <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z"/></svg>,
  trash:  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>,
  chev:   <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 5l7 7-7 7"/></svg>,
}

const STF_STYLES = `
  @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@500;600&family=Plus+Jakarta+Sans:wght@600;700&display=swap');
  .stf-page, .stf-page * , .stf-overlay * { box-sizing: border-box; }
  .stf-page {
    font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif; color: #1e293b;
    width: 100%; min-height: 100vh; background: #f8fafc;
    padding: clamp(16px, 2.2vw, 32px) clamp(14px, 2.4vw, 36px) 60px;
  }
  .stf-mono, .stf-id, .stf-contact span, .stf-date, .stf-kpi-mono { font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace; }
  .stf-muted { color: #cbd5e1; }

  /* Header */
  .stf-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-bottom: 22px; }
  .stf-crumb { display: flex; align-items: center; gap: 8px; font-size: 12px; font-weight: 700; letter-spacing: 1px; text-transform: uppercase; color: #4338ca; }
  .stf-crumb .dot { width: 8px; height: 8px; border-radius: 50%; background: #4f46e5; display: inline-block; }
  .stf-crumb.small { font-size: 11px; margin-bottom: 3px; }
  .stf-crumb.small .dot { width: 6px; height: 6px; }
  .stf-title { font-size: clamp(26px, 2.4vw, 34px); font-weight: 800; color: #0f172a; letter-spacing: -0.8px; margin: 6px 0 0; }
  .stf-count { font-size: 14px; color: #64748b; margin-top: 4px; }
  .stf-head-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .stf-btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 7px; height: 40px; padding: 0 16px;
    border-radius: 10px; font-family: inherit; font-size: 14px; font-weight: 600; cursor: pointer;
    transition: background 0.15s, transform 0.1s, border-color 0.15s; white-space: nowrap;
  }
  .stf-btn.small { height: 34px; padding: 0 12px; font-size: 13px; font-weight: 500; }
  .stf-btn.ghost { background: #fff; border: 1px solid #e2e8f0; color: #334155; box-shadow: 0 1px 2px rgba(15,23,42,0.05); font-weight: 500; }
  .stf-btn.ghost svg { color: #64748b; }
  .stf-btn.ghost:hover:not(:disabled) { background: #f8fafc; border-color: #cbd5e1; }
  .stf-btn.primary { background: #0f172a; border: 1px solid #0f172a; color: #fff; box-shadow: 0 2px 6px rgba(15,23,42,0.18); }
  .stf-btn.primary:hover:not(:disabled) { background: #000; transform: translateY(-1px); }
  .stf-btn:disabled { opacity: 0.5; cursor: not-allowed; }

  /* KPI banner */
  .stf-kpi {
    position: relative; overflow: hidden; display: flex; align-items: center; justify-content: space-between; gap: 24px; flex-wrap: wrap;
    border-radius: 20px; padding: clamp(22px, 2.2vw, 32px) clamp(22px, 2.4vw, 34px); margin-bottom: 26px; color: #fff;
    background: linear-gradient(90deg, #312e81 0%, #3730a3 50%, #1e1b4b 100%);
    box-shadow: 0 12px 30px rgba(30,27,75,0.18);
  }
  .stf-kpi-glow { position: absolute; right: 0; top: 0; bottom: 0; width: 35%; background: radial-gradient(circle at 80% 50%, rgba(255,255,255,0.07), transparent 70%); pointer-events: none; }
  .stf-kpi-grid { position: relative; flex: 1 1 560px; display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: clamp(18px, 3vw, 44px); }
  .stf-kpi-label { font-size: 12.5px; font-weight: 600; letter-spacing: 1px; text-transform: uppercase; color: #c7d2fe; }
  .stf-kpi-value { font-size: clamp(26px, 2.6vw, 38px); font-weight: 800; letter-spacing: -0.8px; margin-top: 6px; font-variant-numeric: tabular-nums; }
  .stf-kpi-note { font-size: 13.5px; color: #a5b4fc; font-weight: 500; margin-top: 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .stf-kpi-pills { position: relative; display: flex; flex-direction: column; align-items: flex-end; gap: 10px; }
  .stf-kpi-pill {
    display: inline-flex; align-items: center; gap: 8px; padding: 6px 14px; border-radius: 999px; white-space: nowrap;
    background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.16); backdrop-filter: blur(4px);
    font-size: 13px; font-weight: 700; letter-spacing: 0.4px; text-transform: uppercase;
  }
  .stf-kpi-pill .pulse { width: 8px; height: 8px; border-radius: 50%; background: #34d399; animation: stfPulse 1.8s ease-in-out infinite; }
  @keyframes stfPulse { 0%,100% { opacity: 1 } 50% { opacity: 0.35 } }
  .stf-kpi-mono { font-size: 12px; letter-spacing: 1px; color: #c7d2fe; background: rgba(30,27,75,0.4); border: 1px solid rgba(67,56,202,0.5); padding: 5px 12px; border-radius: 7px; white-space: nowrap; }
  @media (max-width: 900px) { .stf-kpi-pills { flex-direction: row; flex-wrap: wrap; align-items: flex-start; width: 100%; } }

  /* Controls */
  .stf-controls { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 18px; }
  .stf-search { position: relative; flex: 0 1 400px; min-width: 220px; }
  .stf-search .ico { position: absolute; left: 13px; top: 50%; transform: translateY(-50%); color: #94a3b8; display: flex; }
  .stf-search input {
    width: 100%; height: 42px; padding: 0 34px 0 38px; border: 1px solid #e2e8f0; border-radius: 10px; background: #fff;
    font-family: inherit; font-size: 14px; color: #0f172a; outline: none; box-shadow: 0 1px 2px rgba(15,23,42,0.04);
    transition: border-color 0.15s, box-shadow 0.15s;
  }
  .stf-search input::placeholder { color: #94a3b8; }
  .stf-search input:focus { border-color: #4f46e5; box-shadow: 0 0 0 3px rgba(79,70,229,0.14); }
  .stf-search .clear { position: absolute; right: 8px; top: 50%; transform: translateY(-50%); border: none; background: #f1f5f9; color: #64748b; width: 22px; height: 22px; border-radius: 6px; cursor: pointer; font-size: 15px; line-height: 1; }
  .stf-toggle { display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px; border: 1px solid #e2e8f0; border-radius: 10px; background: #f8fafc; cursor: pointer; font-size: 13.5px; color: #0f172a; }
  .stf-toggle.changed { border-color: #f59e0b; }
  .stf-toggle input { width: 18px; height: 18px; margin-top: 1px; accent-color: #4f46e5; flex-shrink: 0; }
  .stf-sort { all: unset; cursor: pointer; font: inherit; color: inherit; letter-spacing: inherit; text-transform: inherit; white-space: nowrap; }
  .stf-sort:hover { color: #4338ca; }
  .stf-sort:focus-visible { outline: 2px solid #a5b4fc; border-radius: 4px; }
  .stf-controls-right { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .stf-select-wrap { position: relative; display: inline-flex; }
  .stf-select {
    appearance: none; -webkit-appearance: none; height: 42px; padding: 0 36px 0 14px; border: 1px solid #e2e8f0; border-radius: 10px;
    background: #fff; font-family: inherit; font-size: 14px; color: #334155; cursor: pointer; outline: none;
    box-shadow: 0 1px 2px rgba(15,23,42,0.04); max-width: 240px;
  }
  .stf-select:focus { border-color: #4f46e5; box-shadow: 0 0 0 3px rgba(79,70,229,0.14); }
  .stf-select-wrap .caret { position: absolute; right: 12px; top: 50%; transform: translateY(-50%); pointer-events: none; color: #64748b; display: flex; }
  .stf-view-toggle { display: inline-flex; padding: 3px; gap: 2px; background: #f1f5f9; border: 1px solid #e2e8f0; border-radius: 10px; }
  .stf-view-toggle button { width: 34px; height: 34px; border: none; border-radius: 8px; background: transparent; color: #64748b; cursor: pointer; display: flex; align-items: center; justify-content: center; }
  .stf-view-toggle button.on { background: #fff; color: #4338ca; box-shadow: 0 1px 2px rgba(15,23,42,0.08); }

  /* Card + table */
  .stf-card { background: #fff; border: 1px solid rgba(226,232,240,0.9); border-radius: 20px; overflow: hidden; box-shadow: 0 1px 3px rgba(15,23,42,0.04); }
  .stf-card-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 16px 26px; background: rgba(248,250,252,0.6); border-bottom: 1px solid #f1f5f9; }
  .stf-card-title { display: inline-flex; align-items: center; gap: 9px; font-size: 14.5px; font-weight: 600; color: #334155; }
  .stf-card-title svg { color: #94a3b8; }
  .stf-card-meta { font-size: 14px; color: #64748b; font-weight: 500; }
  .stf-table-wrap { overflow-x: auto; }
  .stf-table { width: 100%; border-collapse: collapse; }
  .stf-table th {
    text-align: left; font-size: 12.5px; font-weight: 700; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.8px;
    padding: 18px 16px; border-bottom: 1px solid #f1f5f9; background: #fff; white-space: nowrap;
  }
  .stf-table th.num, .stf-table td.num { padding-left: 26px; width: 64px; }
  .stf-table th.right, .stf-table td.right { text-align: right; padding-right: 26px; }
  .stf-table td { padding: 18px 16px; font-size: 14px; color: #334155; border-bottom: 1px solid #f1f5f9; vertical-align: middle; }
  .stf-table td.num { color: #94a3b8; font-family: 'JetBrains Mono', ui-monospace, monospace; white-space: nowrap; }
  tr.stf-row { cursor: pointer; transition: background 0.12s; }
  tr.stf-row:hover td, tr.stf-row.open td { background: rgba(248,250,252,0.85); }
  tr.stf-row:hover .stf-name { color: #4338ca; }
  .stf-chev { display: inline-flex; margin-right: 6px; color: #cbd5e1; transition: transform 0.15s; vertical-align: -2px; }
  .stf-chev.open { transform: rotate(90deg); color: #4f46e5; }
  .stf-id { display: inline-block; padding: 5px 11px; border-radius: 6px; background: #f1f5f9; border: 1px solid rgba(226,232,240,0.6); color: #334155; font-size: 13px; font-weight: 600; letter-spacing: 0.5px; white-space: nowrap; }
  .stf-person { display: flex; align-items: center; gap: 12px; }
  .stf-avatar { display: inline-flex; align-items: center; justify-content: center; border-radius: 50%; border: 1px solid; font-weight: 700; flex-shrink: 0; }
  .stf-name { font-weight: 700; color: #0f172a; font-size: 14.5px; transition: color 0.12s; }
  .stf-sub { font-size: 13px; color: #94a3b8; margin-top: 2px; }
  .stf-dept { display: inline-flex; align-items: center; gap: 7px; padding: 5px 11px; border-radius: 7px; border: 1px solid; font-size: 13.5px; font-weight: 500; max-width: 190px; }
  .stf-dept .dot { width: 6px; height: 6px; border-radius: 50%; flex-shrink: 0; }
  .stf-desig { color: #334155; font-weight: 500; }
  .stf-contact { display: flex; align-items: center; gap: 7px; color: #334155; font-size: 13px; min-width: 0; }
  .stf-contact svg { color: #94a3b8; flex-shrink: 0; }
  .stf-contact span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .stf-contact.sub { margin-top: 5px; color: #64748b; font-size: 12.5px; }
  .stf-contact.plain { font-family: inherit; color: #64748b; }
  .stf-date { font-size: 13px; color: #475569; white-space: nowrap; }
  .stf-pill { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 600; padding: 4px 12px; border-radius: 999px; border: 1px solid; white-space: nowrap; }
  .stf-pill .dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
  .stf-pill.active   { background: #ecfdf5; border-color: #a7f3d0; color: #059669; }
  .stf-pill.inactive { background: #fff1f2; border-color: #fecdd3; color: #e11d48; }
  .stf-pill.default  { background: #f8fafc; border-color: #e2e8f0; color: #64748b; }
  .stf-actions { display: inline-flex; gap: 4px; justify-content: flex-end; }
  .stf-icon-btn { width: 32px; height: 32px; border-radius: 8px; border: 1px solid transparent; background: transparent; color: #94a3b8; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: all 0.13s; }
  .stf-icon-btn:hover { background: #eef2ff; border-color: #c7d2fe; color: #4338ca; }
  .stf-icon-btn.danger:hover { background: #fff1f2; border-color: #fecdd3; color: #e11d48; }
  .stf-state { text-align: center; padding: 56px 20px; color: #94a3b8; font-size: 14px; display: flex; align-items: center; justify-content: center; gap: 10px; flex-wrap: wrap; }
  .stf-err { color: #dc2626; }
  .stf-spin { width: 18px; height: 18px; border: 2.5px solid #e2e8f0; border-top-color: #4f46e5; border-radius: 50%; animation: stfSpin 0.7s linear infinite; }
  @keyframes stfSpin { to { transform: rotate(360deg); } }
  .stf-link { border: none; background: none; padding: 0; font-family: inherit; font-size: 13.5px; font-weight: 600; color: #4338ca; cursor: pointer; }
  .stf-link:hover { text-decoration: underline; }

  /* Expanded details */
  .stf-detail-row td { background: #f8fafc; padding: 0; border-bottom: 1px solid #e2e8f0; }
  .stf-detail { padding: 20px 26px 22px 64px; }
  .stf-detail-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 16px 28px; }
  .stf-detail-item { display: flex; flex-direction: column; min-width: 0; }
  .stf-detail-label { font-size: 11.5px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.7px; color: #94a3b8; margin-bottom: 4px; }
  .stf-detail-value { font-size: 14px; color: #0f172a; font-weight: 500; word-break: break-word; }
  .stf-detail-foot { margin-top: 18px; }

  /* Grid view */
  .stf-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr)); gap: 16px; padding: 20px 22px; }
  .stf-tile { border: 1px solid #e2e8f0; border-radius: 16px; padding: 18px; background: #fff; transition: box-shadow 0.15s, border-color 0.15s; }
  .stf-tile:hover { border-color: #c7d2fe; box-shadow: 0 6px 18px rgba(67,56,202,0.08); }
  .stf-tile.open { grid-column: 1 / -1; }
  .stf-tile-top { display: flex; align-items: flex-start; gap: 12px; }
  .stf-tile-meta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 14px; }
  .stf-tile-lines { display: flex; flex-direction: column; gap: 6px; margin-top: 14px; }
  .stf-tile-foot { display: flex; align-items: center; justify-content: space-between; margin-top: 14px; padding-top: 12px; border-top: 1px solid #f1f5f9; }
  .stf-tile .stf-detail { padding: 16px 0 0; margin-top: 14px; border-top: 1px dashed #e2e8f0; }

  /* Pager */
  .stf-pager { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 18px 26px; border-top: 1px solid #f1f5f9; }
  .stf-pager-text { font-size: 14px; color: #64748b; }
  .stf-pager-text b { color: #0f172a; }
  .stf-pager-btns { display: flex; align-items: center; gap: 6px; }
  .stf-page-btn { height: 36px; min-width: 36px; padding: 0 13px; border-radius: 8px; border: 1px solid #e2e8f0; background: #fff; color: #334155; font-family: inherit; font-size: 13.5px; font-weight: 500; cursor: pointer; }
  .stf-page-btn.num { padding: 0; }
  .stf-page-btn:hover:not(:disabled):not(.on) { background: #f8fafc; }
  .stf-page-btn.on { background: #4f46e5; border-color: #4f46e5; color: #fff; font-weight: 700; box-shadow: 0 2px 6px rgba(79,70,229,0.3); }
  .stf-page-btn:disabled { color: #cbd5e1; cursor: default; }
  .stf-page-gap { color: #94a3b8; padding: 0 2px; }

  /* ─── Edit popup ─── */
  .stf-overlay {
    position: fixed; inset: 0; z-index: 1000; display: flex; align-items: center; justify-content: center;
    padding: clamp(10px, 3vw, 32px); background: rgba(15,23,42,0.45);
    backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); animation: stfFade 0.15s ease-out;
  }
  @keyframes stfFade { from { opacity: 0 } to { opacity: 1 } }
  @keyframes stfPop { from { opacity: 0; transform: translateY(8px) scale(0.98) } to { opacity: 1; transform: none } }
  .stf-modal {
    background: #fff; border-radius: 22px; width: 100%; max-width: 900px; border: 1px solid #e2e8f0;
    box-shadow: 0 30px 80px rgba(15,23,42,0.28); display: flex; flex-direction: column;
    max-height: min(92vh, 920px); overflow: hidden; animation: stfPop 0.18s ease-out;
    font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
  }
  .stf-modal-head {
    flex-shrink: 0; display: flex; align-items: center; justify-content: space-between; gap: 12px;
    padding: 20px 26px; border-bottom: 1px solid #e2e8f0; background: linear-gradient(135deg, #f8fafc 0%, #eef2ff 100%);
  }
  .stf-modal-title { font-size: 20px; font-weight: 700; color: #0f172a; letter-spacing: -0.3px; }
  .stf-modal-sub { font-size: 13.5px; color: #64748b; margin-top: 2px; }
  .stf-x { width: 38px; height: 38px; flex-shrink: 0; border: 1px solid #e2e8f0; background: #fff; font-size: 22px; line-height: 1; color: #64748b; cursor: pointer; border-radius: 10px; }
  .stf-x:hover { background: #f8fafc; color: #0f172a; }
  .stf-modal-body { padding: 4px 26px 22px; overflow-y: auto; flex: 1; min-height: 0; }
  .stf-section { padding-top: 20px; }
  .stf-section + .stf-section { border-top: 1px solid #f1f5f9; margin-top: 20px; }
  .stf-section-title { display: flex; align-items: center; gap: 8px; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: #4338ca; margin-bottom: 14px; }
  .stf-section-title::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: #4f46e5; }
  .stf-form-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px 18px; }
  .stf-field { display: flex; flex-direction: column; position: relative; min-width: 0; }
  .stf-field.wide { grid-column: 1 / -1; }
  .stf-field label { font-size: 12.5px; font-weight: 600; color: #475569; margin-bottom: 6px; }
  .stf-req { color: #e11d48; }
  .stf-input {
    font-family: inherit; font-size: 14px; color: #0f172a; height: 42px;
    border: 1px solid #e2e8f0; border-radius: 10px; padding: 0 12px;
    background: #f8fafc; outline: none; transition: border-color 0.13s, box-shadow 0.13s, background 0.13s;
    width: 100%;
  }
  textarea.stf-input { resize: vertical; min-height: 64px; height: auto; padding: 10px 12px; }
  .stf-input:focus { border-color: #4f46e5; background: #fff; box-shadow: 0 0 0 3px rgba(79,70,229,0.14); }
  .stf-input.changed { border-color: #f59e0b; background: #fffbeb; }
  .stf-input:disabled { background: #f1f5f9; color: #64748b; }
  .stf-field-hint { font-size: 11.5px; color: #b45309; margin-top: 5px; line-height: 1.4; }
  .stf-clear { position: absolute; top: 0; right: 0; border: none; background: none; font-size: 12px; font-weight: 500; color: #64748b; cursor: pointer; padding: 0; font-family: inherit; }
  .stf-clear:hover { color: #e11d48; text-decoration: underline; }
  .stf-save-err { margin: 16px 0 0; padding: 11px 14px; border-radius: 10px; background: #fef2f2; color: #b91c1c; font-size: 13.5px; border: 1px solid #fecaca; }
  .stf-modal-foot { flex-shrink: 0; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 16px 26px; border-top: 1px solid #f1f5f9; background: #f8fafc; }
  .stf-changes { font-size: 13.5px; color: #64748b; }
  .stf-changes b { color: #b45309; }
  .stf-foot-btns { display: flex; gap: 8px; }
  .stf-toast {
    position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%);
    background: #0f172a; color: #fff; font-size: 13.5px; font-weight: 500;
    padding: 11px 18px; border-radius: 11px; box-shadow: 0 10px 30px rgba(15,23,42,0.25); z-index: 1100;
  }
  @media (max-width: 760px) {
    .stf-form-grid { grid-template-columns: 1fr 1fr; }
    .stf-search { flex: 1 1 100%; }
    .stf-detail { padding-left: 26px; }
  }
  @media (max-width: 480px) {
    .stf-form-grid { grid-template-columns: 1fr; }
    .stf-modal-foot { flex-direction: column; align-items: stretch; }
    .stf-foot-btns .stf-btn { flex: 1; }
  }

  /* ─── Salary history (edit popup + details) ─── */
  .stf-sal { border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden; background: #fff; }
  .stf-sal-row { display: grid; grid-template-columns: 1.1fr 1.1fr 1.6fr auto; gap: 10px; align-items: end; padding: 12px 14px; border-bottom: 1px solid #f1f5f9; }
  .stf-sal-row .stf-input { height: 38px; }
  .stf-sal-row label { font-size: 11.5px; font-weight: 600; color: #64748b; margin-bottom: 4px; display: block; }
  .stf-sal-top { grid-column: 1 / -1; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12.5px; color: #64748b; margin-bottom: -2px; }
  .stf-sal-tag { display: inline-flex; padding: 2px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 600; border: 1px solid; }
  .stf-sal-tag.current { background: #ecfdf5; border-color: #a7f3d0; color: #047857; }
  .stf-sal-tag.previous { background: #f8fafc; border-color: #e2e8f0; color: #64748b; }
  .stf-sal-tag.upcoming { background: #eff6ff; border-color: #bfdbfe; color: #1d4ed8; }
  .stf-sal-x { height: 38px; width: 38px; border: 1px solid #e2e8f0; border-radius: 10px; background: #fff; color: #94a3b8; font-size: 18px; cursor: pointer; }
  .stf-sal-x:hover:not(:disabled) { color: #e11d48; border-color: #fecdd3; background: #fff1f2; }
  .stf-sal-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; padding: 10px 14px; background: #f8fafc; font-size: 13px; color: #64748b; }
  .stf-sal-foot b { color: #0f172a; }
  .stf-sal-list { display: flex; flex-direction: column; gap: 4px; }
  .stf-sal-line { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 13.5px; }
  .stf-sal-line .per { color: #64748b; font-size: 12.5px; font-weight: 400; }
  @media (max-width: 640px) {
    .stf-sal-row { grid-template-columns: 1fr 1fr; }
    .stf-sal-row .note { grid-column: 1 / 2; }
  }

  /* ─── Tabs: Staff directory / Monthly payroll ─── */
  .stf-tabs { display: inline-flex; gap: 4px; padding: 4px; margin: -8px 0 22px; background: #eef2ff; border: 1px solid #e0e7ff; border-radius: 12px; }
  .stf-tabs button { height: 36px; padding: 0 16px; border: none; border-radius: 9px; background: transparent; font-family: inherit; font-size: 14px; font-weight: 600; color: #4338ca; cursor: pointer; white-space: nowrap; }
  .stf-tabs button.on { background: #fff; color: #0f172a; box-shadow: 0 1px 3px rgba(15,23,42,0.12); }

  /* ─── Monthly payroll ─── */
  .stf-pr-bar { display: flex; align-items: center; justify-content: flex-start; gap: 18px clamp(20px, 3vw, 40px); flex-wrap: wrap; margin-bottom: 18px; padding: 18px 22px; border-radius: 18px; color: #fff; background: linear-gradient(90deg, #312e81 0%, #3730a3 50%, #1e1b4b 100%); box-shadow: 0 12px 30px rgba(30,27,75,0.18); }
  .stf-pr-month { display: flex; align-items: center; gap: 8px; }
  .stf-pr-month .stf-btn.small { font-size: 18px; width: 38px; padding: 0; height: 42px; }
  .stf-pr-month .stf-select { min-width: 170px; font-weight: 600; }
  /* Figures spread across the bar from left to right, each taking an equal share */
  .stf-pr-stats { flex: 1 1 560px; display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 14px clamp(16px, 2.4vw, 32px); }
  .stf-pr-stats > div { display: flex; flex-direction: column; min-width: 0; padding-left: 16px; border-left: 2px solid rgba(165,180,252,0.35); }
  .stf-pr-stats span { font-size: 11.5px; font-weight: 600; letter-spacing: 1px; text-transform: uppercase; color: #c7d2fe; }
  .stf-pr-stats b { font-size: clamp(18px, 1.8vw, 24px); font-weight: 800; margin-top: 3px; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .stf-pr-stats b.ok { color: #6ee7b7; }
  .stf-pr-stats b.warn { color: #fcd34d; }
  .stf-pr-stats i { font-style: normal; font-size: 12.5px; color: #a5b4fc; margin-top: 2px; }
  .stf-pr-carry { margin-bottom: 18px; border: 1px solid #fde68a; background: #fffdf5; border-radius: 16px; overflow: hidden; }
  .stf-pr-carry-head { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; padding: 12px 18px; background: #fffbeb; border-bottom: 1px solid #fde68a; }
  .stf-pr-carry-head b { color: #92400e; font-size: 14.5px; }
  .stf-pr-carry-head span { color: #a16207; font-size: 12.5px; }
  .stf-pr-carry-row { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; padding: 10px 18px; border-top: 1px solid #fef3c7; font-size: 13.5px; }
  .stf-pr-carry-row:first-of-type { border-top: 0; }
  .stf-pr-carry-row .mon { flex: 0 0 82px; font-weight: 700; color: #0f172a; }
  .stf-pr-carry-row .who { flex: 1 1 220px; min-width: 0; color: #64748b; }
  .stf-pr-carry-row .who b { color: #0f172a; }
  .stf-pr-carry-row .amt { font-weight: 700; color: #b45309; font-variant-numeric: tabular-nums; }
  .stf-pr-tools { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 18px; }
  .stf-pr-date { display: inline-flex; align-items: center; gap: 8px; height: 42px; padding: 0 10px 0 12px; border: 1px solid #e2e8f0; border-radius: 10px; background: #fff; font-size: 13px; color: #64748b; }
  .stf-pr-date input { border: none; outline: none; font-family: inherit; font-size: 13.5px; color: #0f172a; background: transparent; }
  .stf-pr-num { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .stf-pill.pr-pending { background: #fffbeb; border-color: #fde68a; color: #b45309; }
  .stf-pr-total td { background: #f8fafc; font-weight: 600; color: #0f172a; border-bottom: none; }
  .stf-pr-modal { max-width: 760px; }
  .stf-pr-calc { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 16px; margin-top: 20px; padding: 14px 16px; border-radius: 12px; background: #eef2ff; border: 1px solid #e0e7ff; font-size: 13.5px; color: #475569; }
  .stf-pr-calc .net { margin-left: auto; font-size: 15px; color: #0f172a; }
  .stf-pr-calc .net b { font-size: 18px; color: #4338ca; }
  @media (max-width: 640px) {
    .stf-tabs { display: flex; margin: 0 0 18px; }
    .stf-tabs button { flex: 1; }
    .stf-pr-bar { padding: 16px; border-radius: 12px; }
    .stf-pr-stats { flex-basis: 100%; grid-template-columns: 1fr 1fr; }
    .stf-pr-month { width: 100%; }
    .stf-pr-month .stf-select-wrap { flex: 1; }
    .stf-pr-month .stf-select { width: 100%; max-width: none; }
    .stf-pr-tools .stf-search { flex: 1 1 100%; }
    .stf-pr-tools .stf-controls-right { width: 100%; }
    .stf-pr-calc .net { margin-left: 0; width: 100%; }
    .stf-pr-modal .stf-field[style] { grid-column: 1 / -1 !important; }
  }

  /* ═════════ MOBILE VIEW (phones only, ≤ 640px) — laptop layout is untouched ═════════ */
  .stf-page.stf-m-page { background: #f8f9ff; padding: 20px 16px 96px; }
  .stf-m-h { font-family: 'Plus Jakarta Sans', 'Inter', sans-serif; }
  .stf-m-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 20px; }
  .stf-m-title { font-size: 20px; font-weight: 700; color: #0b1c30; margin: 0; letter-spacing: -0.2px; }
  .stf-m-head-btns { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
  .stf-m-btn {
    display: inline-flex; align-items: center; gap: 5px; height: 34px; padding: 0 11px; border-radius: 8px;
    font-family: inherit; font-size: 12.5px; font-weight: 500; cursor: pointer; white-space: nowrap;
  }
  .stf-m-btn.ghost { background: #fff; border: 1px solid #c7c4d7; color: #0b1c30; }
  .stf-m-btn.ghost svg { color: #464554; }
  .stf-m-btn.dark { background: #000; border: 1px solid #000; color: #fff; }
  .stf-m-btn:disabled { opacity: 0.5; }

  .stf-m-strip {
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;
    background: #4338ca; color: #fff; border-radius: 12px; padding: 14px 20px; margin-bottom: 20px;
  }
  .stf-m-strip-text { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; font-size: 13px; line-height: 18px; }
  .stf-m-strip-text b { font-weight: 600; }
  .stf-m-strip-text .sep, .stf-m-strip-text .soft { color: #c1beff; }
  .stf-m-fy { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; background: rgba(255,255,255,0.1); font-size: 11px; font-weight: 600; }
  .stf-m-fy i { width: 6px; height: 6px; border-radius: 50%; background: #4edea3; display: inline-block; }

  .stf-m-search { position: relative; margin-bottom: 20px; }
  .stf-m-search .ico { position: absolute; left: 14px; top: 50%; transform: translateY(-50%); color: #464554; display: flex; pointer-events: none; }
  .stf-m-search input {
    width: 100%; height: 44px; padding: 0 36px 0 42px; border: 1px solid #c7c4d7; border-radius: 12px; background: #fff;
    font-family: inherit; font-size: 14px; color: #0b1c30; outline: none; -webkit-appearance: none;
  }
  .stf-m-search input::placeholder { color: #777586; }
  .stf-m-search input:focus { border-color: #4338ca; box-shadow: 0 0 0 3px rgba(67,56,202,0.14); }
  .stf-m-search .clear { position: absolute; right: 8px; top: 50%; transform: translateY(-50%); width: 24px; height: 24px; border: none; border-radius: 6px; background: #eff4ff; color: #464554; font-size: 15px; line-height: 1; cursor: pointer; }

  .stf-m-chips { display: flex; gap: 8px; overflow-x: auto; margin: 0 -16px 20px; padding: 0 16px 2px; scrollbar-width: none; }
  .stf-m-chips::-webkit-scrollbar { display: none; }
  .stf-m-chip {
    flex-shrink: 0; height: 34px; padding: 0 14px; border-radius: 999px; border: 1px solid #c7c4d7; background: #fff;
    color: #0b1c30; font-family: inherit; font-size: 13px; font-weight: 500; cursor: pointer; white-space: nowrap;
  }
  .stf-m-chip.on { background: #4338ca; border-color: #4338ca; color: #fff; font-weight: 600; }

  .stf-m-list { display: grid; grid-template-columns: 1fr; gap: 16px; }
  .stf-m-card { background: #fff; border: 1px solid #c7c4d7; border-radius: 12px; padding: 20px; }
  .stf-m-card:active { background: #fafbff; }
  .stf-m-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
  .stf-m-who { display: flex; align-items: center; gap: 12px; min-width: 0; }
  .stf-m-avatar { width: 44px; height: 44px; border-radius: 50%; background: #e3dfff; color: #4338ca; display: flex; align-items: center; justify-content: center; font-size: 16px; font-weight: 700; flex-shrink: 0; }
  .stf-m-name-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
  .stf-m-name { font-size: 16px; font-weight: 600; line-height: 22px; color: #0b1c30; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
  .stf-m-id { padding: 2px 8px; border-radius: 4px; background: #eff4ff; color: #464554; font-size: 11px; font-weight: 600; letter-spacing: 0.3px; white-space: nowrap; }
  .stf-m-role { font-size: 13px; line-height: 20px; color: #464554; margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .stf-m-status { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 600; flex-shrink: 0; white-space: nowrap; }
  .stf-m-status i { width: 6px; height: 6px; border-radius: 50%; display: inline-block; }
  .stf-m-status.active { background: rgba(111,251,190,0.4); color: #005236; }
  .stf-m-status.active i { background: #005e3f; }
  .stf-m-status.inactive { background: #ffdad6; color: #93000a; }
  .stf-m-status.inactive i { background: #ba1a1a; }
  .stf-m-status.default { background: #eff4ff; color: #464554; }
  .stf-m-status.default i { background: #777586; }

  .stf-m-rows { padding-top: 12px; border-top: 1px solid rgba(199,196,215,0.5); display: flex; flex-direction: column; gap: 8px; }
  .stf-m-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 22px; }
  .stf-m-row .k { font-size: 12px; color: #464554; flex-shrink: 0; }
  .stf-m-row .v { font-size: 12.5px; color: #0b1c30; text-align: right; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .stf-m-row a.v { color: #4338ca; text-decoration: none; }
  .stf-m-dept { padding: 2px 10px; border-radius: 999px; background: rgba(218,226,253,0.6); color: #3f465c; font-size: 11px; font-weight: 600; max-width: 60%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  .stf-m-foot { display: flex; align-items: center; justify-content: space-between; margin-top: 14px; padding-top: 10px; border-top: 1px solid rgba(199,196,215,0.5); }
  .stf-m-foot .stf-link { font-size: 13px; }
  .stf-m-card .stf-detail { padding: 14px 0 0; margin-top: 12px; border-top: 1px dashed #c7c4d7; }
  .stf-m-card .stf-detail-grid { grid-template-columns: 1fr 1fr; gap: 12px 16px; }

  .stf-m-state { background: #fff; border: 1px solid #c7c4d7; border-radius: 12px; }
  .stf-m-pager { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 20px; }
  .stf-m-pager span { font-size: 13px; color: #464554; }
  .stf-m-pager span b { color: #0b1c30; }

  /* Edit popup slides up from the bottom on phones */
  @media (max-width: 640px) {
    .stf-overlay { align-items: flex-end; padding: 0; }
    .stf-modal { max-height: 94vh; border-radius: 20px 20px 0 0; }
    .stf-modal-head { padding: 16px 18px; }
    .stf-modal-body { padding: 4px 18px 18px; }
    .stf-modal-foot { padding: 14px 18px calc(14px + env(safe-area-inset-bottom)); }
    .stf-input { font-size: 16px; } /* stops iOS zooming into the field */
    .stf-toast { bottom: calc(20px + env(safe-area-inset-bottom)); max-width: calc(100% - 32px); }
  }
`

// Phones only. Laptops and tablets keep the original layout.
const MOBILE_QUERY = '(max-width: 640px)'
const useIsMobile = () => {
  const [isMobile, setIsMobile] = useState(
    () => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(MOBILE_QUERY).matches
  )
  useEffect(() => {
    if (!window.matchMedia) return undefined
    const mq = window.matchMedia(MOBILE_QUERY)
    const update = () => setIsMobile(mq.matches)
    update()
    mq.addEventListener ? mq.addEventListener('change', update) : mq.addListener(update)
    return () => { mq.removeEventListener ? mq.removeEventListener('change', update) : mq.removeListener(update) }
  }, [])
  return isMobile
}

// ═════════════════════════════════════════════════════════════
//  MONTHLY PAYROLL  (tab on the Staff page)
//  One row per person for the chosen month. Rows start from the staff member's
//  salary (calendar days, joined / left mid-month counted) and are saved once you
//  edit them or mark them paid. Saved months keep their figures even if the salary changes later.
// ═════════════════════════════════════════════════════════════
const PR_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const prMoney = (n) => '₹' + (Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })
const prToday = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10)
const prDate = (iso) => {
  if (!iso) return ''
  let str = String(iso)
  // A full timestamp (e.g. 2024-02-29T18:30:00.000Z) → its date in India time, without the time
  if (str.length > 10) { const t = new Date(str).getTime(); if (Number.isFinite(t)) str = new Date(t + 5.5 * 3600 * 1000).toISOString().slice(0, 10) }
  const [y, m, d] = str.slice(0, 10).split('-').map(Number)
  return y && m && d ? `${String(d).padStart(2, '0')} ${PR_MONTHS[m - 1].slice(0, 3)} ${y}` : iso
}
const prNet = (f) => {
  const salary = Math.max(0, Number(f.salary) || 0)
  const eligible = Number(f.eligibleDays) || 0
  const lop = Math.min(Math.max(0, Number(f.lopDays) || 0), eligible)
  const paidDays = Math.round((eligible - lop) * 100) / 100
  const earned = f.daysInMonth > 0 ? Math.round(salary * paidDays / f.daysInMonth * 100) / 100 : 0
  const net = Math.round((earned + Math.max(0, Number(f.bonus) || 0) - Math.max(0, Number(f.deductions) || 0)) * 100) / 100
  return { paidDays, earned, net }
}
const PR_MODES = ['Bank Transfer', 'UPI', 'Cash', 'Cheque']

const Avatar = ({ r, size = 36 }) => {
  const c = avatarColor(r)
  return (
    <span className="stf-avatar" style={{ width: size, height: size, background: c.bg, borderColor: c.border, color: c.text, fontSize: size > 40 ? 15 : 12.5 }}>
      {initialsOf(r)}
    </span>
  )
}

// ═════════════════════════════════════════════════════════════
//  YEARLY PAYROLL — what was paid over a year, to everyone or to one person
//  Built from each month's payroll (the same figures as the Monthly view):
//    Net payable = net pay for the month · Paid = months marked paid · Pending = the rest
//  Financial year (Apr → Mar) or calendar year (Jan → Dec).
// ═════════════════════════════════════════════════════════════
const FY_MONTHS = [3, 4, 5, 6, 7, 8, 9, 10, 11, 0, 1, 2]
// Sort payroll rows by Emp ID (1001, 1002 …), name A→Z or date of joining — ascending or descending.
// Rows with no ID / no joining date go last either way; ties fall back to Emp ID, then name.
const prIdNum = (r) => { const n = parseInt(String(r.employeeId || '').replace(/\D/g, ''), 10); return Number.isFinite(n) ? n : Infinity }
const prNameOf = (r) => String(r.name || '').replace(/\s+/g, ' ').trim().toLowerCase()
const prJoinOf = (r) => { const t = r.dateOfJoining ? new Date(r.dateOfJoining).getTime() : NaN; return Number.isFinite(t) ? t : Infinity }
const prSortRows = (list, sortBy) => {
  const dir = sortBy.dir === 'desc' ? -1 : 1
  const num = (x, y) => (x === y ? 0 : x === Infinity ? 1 : y === Infinity ? -1 : (x - y) * dir)
  return [...list].sort((a, b) => {
    const d = sortBy.key === 'name' ? prNameOf(a).localeCompare(prNameOf(b), 'en', { sensitivity: 'base' }) * dir
      : sortBy.key === 'joining' ? num(prJoinOf(a), prJoinOf(b))
      : num(prIdNum(a), prIdNum(b))
    return d || (prIdNum(a) - prIdNum(b) || 0) || prNameOf(a).localeCompare(prNameOf(b))
  })
}
const PR_SORT_OPTIONS = [
  ['employeeId:asc', 'Sort: Emp ID ↑ (1001 first)'], ['employeeId:desc', 'Sort: Emp ID ↓'],
  ['name:asc', 'Sort: Name A → Z'], ['name:desc', 'Sort: Name Z → A'],
  ['joining:asc', 'Sort: Joining date (oldest first)'], ['joining:desc', 'Sort: Joining date (newest first)'],
]

const PayrollYearly = ({ isMobile }) => {
  const now = new Date()
  const thisFy = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1
  const [mode, setMode] = useState('fy')               // 'fy' | 'cal'
  const [year, setYear] = useState(thisFy)             // FY start year, or the calendar year
  const [who, setWho] = useState('all')                // 'all' or a staffId
  const [byMonth, setByMonth] = useState([])           // [{ y, m, rows, error }]
  const [loading, setLoading] = useState(true)

  const months = useMemo(() => (mode === 'fy'
    ? FY_MONTHS.map(m => ({ y: m >= 3 ? year : year + 1, m }))
    : Array.from({ length: 12 }, (_, m) => ({ y: year, m }))), [mode, year])
  const label = mode === 'fy' ? `FY ${year}-${String((year + 1) % 100).padStart(2, '0')}` : `Jan–Dec ${year}`

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    // One request for the whole year; a server without that route yet → one request per month (slower)
    const oneByOne = () => Promise.all(months.map(async ({ y, m }) => {
      try {
        const res = await apiFetch(`${API_BASE}/staff/payroll/month?year=${y}&month=${m}`)
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.message || 'Could not load')
        return { y, m, rows: Array.isArray(data.rows) ? data.rows : [] }
      } catch (err) { return { y, m, rows: [], error: err.message } }
    }))
    const together = async () => {
      const res = await apiFetch(`${API_BASE}/staff/payroll/months?list=${months.map(({ y, m }) => `${y}-${m}`).join(',')}`)
      if (res.status === 404) return oneByOne()
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !Array.isArray(data.months)) return months.map(({ y, m }) => ({ y, m, rows: [], error: data.message || 'Could not load' }))
      return months.map(({ y, m }) => {
        const got = data.months.find(x => x.year === y && x.month === m)
        return got ? { y, m, rows: Array.isArray(got.rows) ? got.rows : [], ...(got.error ? { error: got.error } : {}) } : { y, m, rows: [], error: 'Not loaded' }
      })
    }
    together().catch(() => oneByOne()).then(list => { if (!cancelled) { setByMonth(list); setLoading(false) } })
    return () => { cancelled = true }
  }, [months])

  // Everyone on the payroll at some point in the year
  const people = useMemo(() => {
    const map = new Map()
    byMonth.forEach(mo => mo.rows.forEach(r => { if (!map.has(r.staffId)) map.set(r.staffId, { staffId: r.staffId, name: r.name, employeeId: r.employeeId, designation: r.designation }) }))
    return [...map.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)))
  }, [byMonth])
  const person = people.find(p => p.staffId === who) || null
  const failed = byMonth.filter(mo => mo.error).length
  // ─── Mark the whole year paid: every pending month (with something to pay) for this person, or everyone ───
  const [yearPaidOn, setYearPaidOn] = useState(prToday())
  const [yearBusy, setYearBusy] = useState(false)
  const [yearMsg, setYearMsg] = useState('')
  const pendingInYear = useMemo(() => byMonth.map(mo => ({
    y: mo.y, m: mo.m,
    rows: mo.rows.filter(r => r.status !== 'paid' && Number(r.netPay) > 0 && (who === 'all' || r.staffId === who)),
  })).filter(mo => mo.rows.length), [byMonth, who])
  const yearPendingCount = pendingInYear.reduce((t, mo) => t + mo.rows.length, 0)
  const yearPendingAmt = pendingInYear.reduce((t, mo) => t + mo.rows.reduce((a, r) => a + (Number(r.netPay) || 0), 0), 0)
  const payWholeYear = async () => {
    if (!yearPendingCount) return
    const whoText = person ? person.name : `${new Set(pendingInYear.flatMap(mo => mo.rows.map(r => r.staffId))).size} employees`
    if (!window.confirm(`Mark ${yearPendingCount} pending salar${yearPendingCount === 1 ? 'y' : 'ies'} in ${label} (${whoText}, ${prMoney(yearPendingAmt)}) as paid on ${prDate(yearPaidOn || prToday())}?`)) return
    setYearBusy(true); setYearMsg('')
    let done = 0, failedMonths = 0
    for (const mo of pendingInYear) {
      try {
        const res = await apiFetch(`${API_BASE}/staff/payroll-month/pay`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ year: mo.y, month: mo.m, paidDate: yearPaidOn || prToday(), ids: mo.rows.map(r => r.staffId) }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.message || 'Could not mark as paid')
        const got = new Map((data.rows || []).map(r => [r.staffId, r]))
        done += got.size
        setByMonth(list => list.map(x => (x.y === mo.y && x.m === mo.m ? { ...x, rows: x.rows.map(r => got.get(r.staffId) || r) } : x)))
      } catch (err) { failedMonths++ }
    }
    setYearBusy(false)
    setYearMsg(failedMonths ? `${done} marked paid · ${failedMonths} month${failedMonths !== 1 ? 's' : ''} failed, try again` : `${done} salar${done === 1 ? 'y' : 'ies'} marked paid`)
    setTimeout(() => setYearMsg(''), 3500)
  }

  const add = (t, r) => {
    t.net += r.netPay || 0; t.bonus += r.bonus || 0; t.deductions += r.deductions || 0; t.earned += r.earned || 0
    if (r.status === 'paid') { t.paid += r.netPay || 0; t.paidMonths++ } else { t.pending += r.netPay || 0; t.pendingMonths++ }
    t.months++
  }
  const blank = () => ({ net: 0, paid: 0, pending: 0, bonus: 0, deductions: 0, earned: 0, months: 0, paidMonths: 0, pendingMonths: 0 })

  // All employees → one row per person · one employee → one row per month
  const perPerson = useMemo(() => {
    const map = new Map()
    byMonth.forEach(mo => mo.rows.forEach(r => {
      const e = map.get(r.staffId) || { ...people.find(p => p.staffId === r.staffId), ...blank() }
      add(e, r); map.set(r.staffId, e)
    }))
    return prSortRows([...map.values()], { key: 'employeeId', dir: 'asc' }) // Emp ID order, like the staff list
  }, [byMonth, people])
  const perMonth = useMemo(() => byMonth.map(mo => {
    const r = mo.rows.find(x => x.staffId === who)
    return { y: mo.y, m: mo.m, r, error: mo.error }
  }), [byMonth, who])
  const totals = useMemo(() => {
    const t = blank()
    if (person) perMonth.forEach(x => { if (x.r) add(t, x.r) })
    else byMonth.forEach(mo => mo.rows.forEach(r => add(t, r)))
    return t
  }, [byMonth, perMonth, person])

  const yearChoices = useMemo(() => {
    const base = mode === 'fy' ? thisFy : now.getFullYear()
    const list = []
    for (let y = base + 1; y >= base - 5; y--) list.push(y)
    if (!list.includes(year)) list.push(year)
    return list
  }, [mode, year]) // eslint-disable-line react-hooks/exhaustive-deps
  const switchMode = (m) => {
    if (m === mode) return
    setYear(m === 'fy' ? (now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1) : now.getFullYear())
    setMode(m)
  }

  const exportCSV = () => {
    const esc = (v) => { const x = String(v ?? ''); return /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x }
    let lines
    if (person) {
      lines = [['Month', 'Monthly Salary', 'Paid Days', 'Earned', 'Bonus', 'Deductions', 'Net Pay', 'Status', 'Paid On', 'Payment Mode']]
      perMonth.forEach(({ y, m, r }) => lines.push(r
        ? [`${PR_MONTHS[m]} ${y}`, r.salary, `${r.paidDays}/${r.daysInMonth}`, r.earned, r.bonus, r.deductions, r.netPay, r.status === 'paid' ? 'Paid' : 'Pending', r.paidDate, r.paymentMode]
        : [`${PR_MONTHS[m]} ${y}`, '', '', '', '', '', '', 'Not on payroll', '', '']))
      lines.push(['Total', '', '', totals.earned, totals.bonus, totals.deductions, totals.net, `Paid ${totals.paid}`, '', ''])
    } else {
      lines = [['Employee ID', 'Name', 'Designation', 'Months on Payroll', 'Months Paid', 'Bonus', 'Deductions', 'Net Payable', 'Paid', 'Pending']]
      perPerson.forEach(e => lines.push([e.employeeId, e.name, e.designation, e.months, e.paidMonths, e.bonus, e.deductions, e.net, e.paid, e.pending]))
      lines.push(['', 'Total', '', '', '', totals.bonus, totals.deductions, totals.net, totals.paid, totals.pending])
    }
    const blob = new Blob(['\ufeff' + lines.map(l => l.map(esc).join(',')).join('\n')], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a'); a.href = url
    a.download = `Payroll_${label.replace(/[^a-z0-9]+/gi, '_')}${person ? `_${String(person.name).replace(/[^a-z0-9]+/gi, '_')}` : '_All'}.csv`
    a.click(); URL.revokeObjectURL(url)
  }

  return (
    <div className="stf-pr">
      <div className="stf-pr-bar">
        <div className="stf-pr-month" style={{ flexWrap: 'wrap' }}>
          <div className="stf-view-toggle" role="group" aria-label="Year type" style={{ background: 'rgba(255,255,255,0.12)', borderColor: 'rgba(255,255,255,0.2)' }}>
            <button type="button" className={mode === 'fy' ? 'on' : ''} style={{ width: 'auto', padding: '0 12px', fontWeight: 600, color: mode === 'fy' ? '#4338ca' : '#e0e7ff' }} onClick={() => switchMode('fy')}>FY</button>
            <button type="button" className={mode === 'cal' ? 'on' : ''} style={{ width: 'auto', padding: '0 12px', fontWeight: 600, color: mode === 'cal' ? '#4338ca' : '#e0e7ff' }} onClick={() => switchMode('cal')}>Calendar</button>
          </div>
          <div className="stf-select-wrap">
            <select className="stf-select" value={year} onChange={e => setYear(Number(e.target.value))} aria-label="Year">
              {yearChoices.map(y => <option key={y} value={y}>{mode === 'fy' ? `FY ${y}-${String((y + 1) % 100).padStart(2, '0')}` : y}</option>)}
            </select>
            <span className="caret">{Icon.down}</span>
          </div>
        </div>
        <div className="stf-pr-stats">
          <div><span>Net payable</span><b>{prMoney(totals.net)}</b><i>{label}</i></div>
          <div><span>Paid</span><b className="ok">{prMoney(totals.paid)}</b><i>{person ? `${totals.paidMonths} month${totals.paidMonths !== 1 ? 's' : ''}` : `${totals.paidMonths} salaries`}</i></div>
          <div><span>Pending</span><b className="warn">{prMoney(totals.pending)}</b><i>{person ? `${totals.pendingMonths} month${totals.pendingMonths !== 1 ? 's' : ''}` : `${totals.pendingMonths} salaries`}</i></div>
          {!isMobile && <div><span>Bonus / Deductions</span><b>{prMoney(totals.bonus)} / {prMoney(totals.deductions)}</b><i>{person ? person.name : `${people.length} staff`}</i></div>}
        </div>
      </div>

      <div className="stf-pr-tools">
        <div className="stf-select-wrap">
          <select className="stf-select" style={{ maxWidth: 320 }} value={who} onChange={e => setWho(e.target.value)} aria-label="Employee">
            <option value="all">All employees ({people.length})</option>
            {people.map(p => <option key={p.staffId} value={p.staffId}>{p.name}{p.employeeId ? ` · ${p.employeeId}` : ''}</option>)}
          </select>
          <span className="caret">{Icon.down}</span>
        </div>
        <div className="stf-controls-right">
          {failed > 0 && <span style={{ fontSize: 13, color: '#dc2626' }}>{failed} month{failed !== 1 ? 's' : ''} couldn't load</span>}
          {yearMsg && <span style={{ fontSize: 13, color: '#047857', fontWeight: 600 }}>{yearMsg}</span>}
          <label className="stf-pr-date" title="Date used when marking the year paid">
            Paid on <input type="date" value={yearPaidOn} onChange={e => setYearPaidOn(e.target.value)} />
          </label>
          <button className="stf-btn primary small" onClick={payWholeYear} disabled={loading || yearBusy || !yearPendingCount}
            title={person ? `Mark every pending month of ${label} paid for ${person.name}` : `Mark every pending month of ${label} paid for all employees`}>
            {yearBusy ? 'Saving…' : yearPendingCount ? `Mark full year paid (${yearPendingCount})` : 'Full year paid ✓'}
          </button>
          <button className="stf-btn ghost small" onClick={exportCSV} disabled={loading || (person ? false : perPerson.length === 0)}>{Icon.dl} CSV</button>
        </div>
      </div>

      <div className="stf-card">
        <div className="stf-card-head">
          <div className="stf-card-title">{Icon.doc} {label} • {person ? `${person.name} — month-wise` : 'All employees — yearly'}</div>
          <div className="stf-card-meta">{person ? `${totals.months} month${totals.months !== 1 ? 's' : ''} on payroll` : `${perPerson.length} staff`}</div>
        </div>
        {loading ? <div className="stf-state"><span className="stf-spin" /> Loading the year…</div>
          : !person && perPerson.length === 0 ? <div className="stf-state">No one was on the payroll in {label}.</div>
          : (
          <div className="stf-table-wrap">
            {person ? (
              <table className="stf-table">
                <thead><tr><th className="num">Month</th><th className="right">Salary</th><th>Paid days</th><th className="right">Bonus</th><th className="right">Deductions</th><th className="right">Net pay</th><th>Status</th></tr></thead>
                <tbody>
                  {perMonth.map(({ y, m, r, error }) => (
                    <tr key={`${y}-${m}`}>
                      <td className="num" style={{ width: 'auto', color: '#0f172a', fontFamily: 'inherit', fontWeight: 600 }}>{PR_MONTHS[m].slice(0, 3)} {y}</td>
                      {!r ? <td colSpan={6} style={{ color: error ? '#dc2626' : '#94a3b8' }}>{error ? "Couldn't load" : 'Not on the payroll'}</td> : (<>
                        <td className="right stf-pr-num">{prMoney(r.salary)}</td>
                        <td className="stf-pr-num">{r.paidDays} / {r.daysInMonth}{r.lopDays > 0 && <div className="stf-sub">{r.lopDays} LOP</div>}</td>
                        <td className="right stf-pr-num">{r.bonus > 0 ? '+' + prMoney(r.bonus) : <span className="stf-muted">—</span>}</td>
                        <td className="right stf-pr-num">{r.deductions > 0 ? '−' + prMoney(r.deductions) : <span className="stf-muted">—</span>}</td>
                        <td className="right stf-pr-num"><b>{prMoney(r.netPay)}</b></td>
                        <td>
                          <span className={`stf-pill ${r.status === 'paid' ? 'active' : 'pr-pending'}`}><span className="dot" />{r.status === 'paid' ? 'Paid' : 'Pending'}</span>
                          {r.status === 'paid' && <div className="stf-sub">{prDate(r.paidDate)}{r.paymentMode ? ` · ${r.paymentMode}` : ''}</div>}
                        </td>
                      </>)}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="stf-pr-total">
                    <td className="num" style={{ width: 'auto', fontFamily: 'inherit' }}>Total</td>
                    <td /><td />
                    <td className="right stf-pr-num">{prMoney(totals.bonus)}</td>
                    <td className="right stf-pr-num">{prMoney(totals.deductions)}</td>
                    <td className="right stf-pr-num"><b>{prMoney(totals.net)}</b></td>
                    <td>Paid <b style={{ color: '#059669' }}>{prMoney(totals.paid)}</b>{totals.pending > 0 && <> · pending <b style={{ color: '#b45309' }}>{prMoney(totals.pending)}</b></>}</td>
                  </tr>
                </tfoot>
              </table>
            ) : (
              <table className="stf-table">
                <thead><tr><th className="num">#</th><th>Emp Code</th><th>Employee</th><th>Months</th><th className="right">Bonus</th><th className="right">Deductions</th><th className="right">Net payable</th><th className="right">Paid</th><th className="right">Pending</th></tr></thead>
                <tbody>
                  {perPerson.map((e, i) => (
                    <tr key={e.staffId} className="stf-row" onClick={() => setWho(e.staffId)} title="See this person month by month">
                      <td className="num">{i + 1}</td>
                      <td><span className="stf-id">{e.employeeId || '—'}</span></td>
                      <td>
                        <div className="stf-person">
                          <Avatar r={{ firstName: e.name }} />
                          <div style={{ minWidth: 0 }}>
                            <div className="stf-name">{e.name}</div>
                            <div className="stf-sub">{e.designation || '—'}</div>
                          </div>
                        </div>
                      </td>
                      <td className="stf-pr-num">{e.months}<div className="stf-sub">{e.paidMonths} paid</div></td>
                      <td className="right stf-pr-num">{e.bonus > 0 ? '+' + prMoney(e.bonus) : <span className="stf-muted">—</span>}</td>
                      <td className="right stf-pr-num">{e.deductions > 0 ? '−' + prMoney(e.deductions) : <span className="stf-muted">—</span>}</td>
                      <td className="right stf-pr-num"><b>{prMoney(e.net)}</b></td>
                      <td className="right stf-pr-num" style={{ color: '#059669', fontWeight: 600 }}>{prMoney(e.paid)}</td>
                      <td className="right stf-pr-num" style={{ color: e.pending > 0 ? '#b45309' : '#cbd5e1' }}>{e.pending > 0 ? prMoney(e.pending) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="stf-pr-total">
                    <td className="num" />
                    <td />
                    <td>Total · {perPerson.length} staff</td>
                    <td />
                    <td className="right stf-pr-num">{prMoney(totals.bonus)}</td>
                    <td className="right stf-pr-num">{prMoney(totals.deductions)}</td>
                    <td className="right stf-pr-num"><b>{prMoney(totals.net)}</b></td>
                    <td className="right stf-pr-num" style={{ color: '#059669' }}><b>{prMoney(totals.paid)}</b></td>
                    <td className="right stf-pr-num" style={{ color: '#b45309' }}>{prMoney(totals.pending)}</td>
                  </tr>
                </tfoot>
              </table>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

// Monthly / Yearly switch on the payroll tab
const PayrollPanel = ({ isMobile }) => {
  const [view, setView] = useState('monthly')
  return (
    <>
      <div className="stf-tabs" role="tablist" aria-label="Payroll view" style={{ margin: '0 0 16px', background: '#f1f5f9', borderColor: '#e2e8f0' }}>
        <button role="tab" aria-selected={view === 'monthly'} className={view === 'monthly' ? 'on' : ''} onClick={() => setView('monthly')}>Monthly</button>
        <button role="tab" aria-selected={view === 'yearly'} className={view === 'yearly' ? 'on' : ''} onClick={() => setView('yearly')}>Yearly · paid per employee</button>
      </div>
      {view === 'yearly' ? <PayrollYearly isMobile={isMobile} /> : <PayrollMonthly isMobile={isMobile} />}
    </>
  )
}

const PayrollMonthly = ({ isMobile }) => {
  const now = new Date()
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() })
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('all')
  const [sortBy, setSortBy] = useState({ key: 'employeeId', dir: 'asc' }) // 'employeeId' | 'name' | 'joining'
  const [empStatus, setEmpStatus] = useState('all')   // 'all' | 'Active' | 'Inactive' (from the staff details)
  const [perPage, setPerPage] = useState('all')        // 'all' | '10' | '5'
  const [prPage, setPrPage] = useState(1)
  const sortValue = `${sortBy.key}:${sortBy.dir}`
  const setSortValue = (v) => { const [key, dir] = v.split(':'); setSortBy({ key, dir }) }
  // Click a column header: same column flips the order, another column starts ascending
  const sortOn = (key) => setSortBy(cur => (cur.key === key ? { key, dir: cur.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }))
  const sortArrow = (key) => (sortBy.key === key ? (sortBy.dir === 'asc' ? ' ▲' : ' ▼') : '')
  const [busy, setBusy] = useState('')
  const [edit, setEdit] = useState(null) // { row, form }
  const [editErr, setEditErr] = useState('')
  const [bulkDate, setBulkDate] = useState(prToday())
  const [toast, setToast] = useState('')
  const say = (t) => { setToast(t); setTimeout(() => setToast(''), 2500) }

  const load = async () => {
    setLoading(true); setError('')
    try {
      const res = await apiFetch(`${API_BASE}/staff/payroll/month?year=${ym.y}&month=${ym.m}`)
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(res.status === 404 ? 'The server does not have payroll yet — replace routes/staffRoutes.js and models/staff.js and restart it' : (data.message || 'Could not load payroll'))
      setRows(Array.isArray(data.rows) ? data.rows : [])
    } catch (err) { setError(err.message === 'Failed to fetch' ? 'Could not reach the server' : err.message) } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [ym.y, ym.m]) // eslint-disable-line react-hooks/exhaustive-deps

  // ─── Salary not paid in earlier months → shown in this month until it's paid ───
  const [carried, setCarried] = useState([])
  const loadCarried = async () => {
    try {
      const res = await apiFetch(`${API_BASE}/staff/payroll/carried?year=${ym.y}&month=${ym.m}`)
      const data = await res.json().catch(() => ({}))
      setCarried(res.ok && Array.isArray(data.rows) ? data.rows : [])
    } catch { setCarried([]) }
  }
  useEffect(() => { loadCarried() }, [ym.y, ym.m]) // eslint-disable-line react-hooks/exhaustive-deps
  const carriedTotal = carried.reduce((t, r) => t + (Number(r.netPay) || 0), 0)
  const payCarried = async (r) => {
    const key = `c-${r.staffId}-${r.year}-${r.month}`
    setBusy(key)
    try {
      const res = await apiFetch(`${API_BASE}/staff/payroll/${r.staffId}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year: r.year, month: r.month, status: 'paid', paidDate: bulkDate || prToday() }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || 'Could not mark as paid')
      setCarried(list => list.filter(x => !(x.staffId === r.staffId && x.year === r.year && x.month === r.month)))
      say(`${r.name} — ${PR_MONTHS[r.month]} ${r.year} marked paid`)
    } catch (err) { say(err.message) } finally { setBusy('') }
  }

  const shift = (d) => setYm(({ y, m }) => { const k = y * 12 + m + d; return { y: Math.floor(k / 12), m: k % 12 } })
  // Month picker: the last 24 months and the next 2
  const monthChoices = useMemo(() => {
    const base = now.getFullYear() * 12 + now.getMonth()
    const list = []
    for (let k = base + 2; k >= base - 24; k--) list.push({ y: Math.floor(k / 12), m: k % 12 })
    if (!list.some(o => o.y === ym.y && o.m === ym.m)) list.push(ym)
    return list
  }, [ym]) // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    // No status saved on a person counts as Active
    const empOf = (r) => (String(r.employeeStatus || '').trim() || 'Active').toLowerCase()
    return prSortRows(rows.filter(r => (status === 'all' || r.status === status) &&
      (empStatus === 'all' || empOf(r) === empStatus.toLowerCase()) &&
      (!q || [r.name, r.employeeId, r.designation, r.department].filter(Boolean).join(' ').toLowerCase().includes(q))), sortBy)
  }, [rows, search, status, empStatus, sortBy])
  // Pages: everyone on one page, or 10 / 5 per page
  const pageSize = perPage === 'all' ? Infinity : Number(perPage)
  const prPageCount = Number.isFinite(pageSize) ? Math.max(1, Math.ceil(shown.length / pageSize)) : 1
  const curPage = Math.min(prPage, prPageCount)
  const firstIdx = Number.isFinite(pageSize) ? (curPage - 1) * pageSize : 0
  const pageRows = Number.isFinite(pageSize) ? shown.slice(firstIdx, firstIdx + pageSize) : shown
  useEffect(() => { setPrPage(1) }, [search, status, empStatus, sortBy, perPage, ym.y, ym.m])

  const totals = useMemo(() => {
    const t = { count: rows.length, net: 0, paid: 0, paidCount: 0, pending: 0, pendingCount: 0, deductions: 0, bonus: 0 }
    rows.forEach(r => {
      t.net += r.netPay; t.deductions += r.deductions || 0; t.bonus += r.bonus || 0
      if (r.status === 'paid') { t.paid += r.netPay; t.paidCount++ } else { t.pending += r.netPay; t.pendingCount++ }
    })
    return t
  }, [rows])
  const monthName = `${PR_MONTHS[ym.m]} ${ym.y}`

  const putRow = (row) => setRows(rs => rs.map(r => (r.staffId === row.staffId ? row : r)))
  const save = async (row, body) => {
    const res = await apiFetch(`${API_BASE}/staff/payroll/${row.staffId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ year: ym.y, month: ym.m, ...body }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.message || 'Could not save')
    putRow(data.row)
    return data.row
  }
  const togglePaid = async (row) => {
    setBusy(row.staffId)
    try {
      const r = await save(row, row.status === 'paid' ? { status: 'pending' } : { status: 'paid', paidDate: bulkDate || prToday() })
      say(r.status === 'paid' ? `${r.name} marked paid` : `${r.name} marked pending`)
    } catch (err) { say(err.message) } finally { setBusy('') }
  }
  const payAll = async () => {
    const ids = shown.filter(r => r.status !== 'paid' && r.netPay > 0).map(r => r.staffId)
    if (!ids.length) return
    if (!window.confirm(`Mark ${ids.length} salar${ids.length === 1 ? 'y' : 'ies'} for ${monthName} as paid on ${prDate(bulkDate || prToday())}?`)) return
    setBusy('all')
    try {
      const res = await apiFetch(`${API_BASE}/staff/payroll-month/pay`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year: ym.y, month: ym.m, paidDate: bulkDate || prToday(), ids }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || 'Could not mark as paid')
      ;(data.rows || []).forEach(putRow)
      say(`${ids.length} marked paid`)
    } catch (err) { say(err.message) } finally { setBusy('') }
  }

  const openEdit = (row) => {
    setEditErr('')
    setEdit({ row, form: {
      salary: String(row.salary ?? ''), lopDays: String(row.lopDays || 0), bonus: String(row.bonus || 0), deductions: String(row.deductions || 0),
      deductionNote: row.deductionNote || '', paymentMode: row.paymentMode || row.defaultPaymentMode || '', status: row.status,
      paidDate: row.paidDate || prToday(), note: row.note || '',
    } })
  }
  const setF = (k, v) => setEdit(e => ({ ...e, form: { ...e.form, [k]: v } }))
  const submitEdit = async (ev) => {
    ev.preventDefault()
    const { row, form } = edit
    if (prNet({ ...row, ...form }).net < 0) { setEditErr('Deductions are more than the pay for the month.'); return }
    setBusy(row.staffId); setEditErr('')
    try {
      await save(row, { ...form, paidDate: form.status === 'paid' ? form.paidDate : '' })
      setEdit(null); say(`${row.name} — ${monthName} saved`)
    } catch (err) { setEditErr(err.message) } finally { setBusy('') }
  }
  const resetRow = async () => {
    const { row } = edit
    if (!window.confirm(`Clear the saved ${monthName} figures for ${row.name} and start again from the salary?`)) return
    setBusy(row.staffId)
    try {
      const res = await apiFetch(`${API_BASE}/staff/payroll/${row.staffId}?year=${ym.y}&month=${ym.m}`, { method: 'DELETE' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || 'Could not reset')
      putRow(data.row); setEdit(null); say('Reset to the salary')
    } catch (err) { setEditErr(err.message) } finally { setBusy('') }
  }

  const exportCSV = () => {
    const esc = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
    const head = ['Employee ID', 'Name', 'Designation', 'Monthly Salary', 'Days in Month', 'Days on Payroll', 'LOP Days', 'Paid Days', 'Earned', 'Bonus', 'Deductions', 'Deduction Note', 'Net Pay', 'Status', 'Paid On', 'Payment Mode', 'Bank', 'Account No.', 'IFSC']
    const lines = [head.join(',')]
    shown.forEach(r => lines.push([r.employeeId, r.name, r.designation, r.salary, r.daysInMonth, r.eligibleDays, r.lopDays, r.paidDays, r.earned, r.bonus, r.deductions, r.deductionNote, r.netPay,
      r.status === 'paid' ? 'Paid' : 'Pending', r.paidDate, r.paymentMode, r.bankName, r.accountNumber, r.ifscCode].map(esc).join(',')))
    const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a'); a.href = url; a.download = `Payroll_${PR_MONTHS[ym.m]}_${ym.y}.csv`; a.click()
    URL.revokeObjectURL(url)
  }

  const pendingShown = shown.filter(r => r.status !== 'paid' && r.netPay > 0).length
  const daysText = (r) => `${r.paidDays} / ${r.daysInMonth}`
  const daysSub = (r) => [r.eligibleDays < r.daysInMonth ? `on payroll ${r.eligibleDays} days` : '', r.lopDays > 0 ? `${r.lopDays} LOP` : ''].filter(Boolean).join(' · ')
  const StatusPill = ({ r }) => (
    <span className={`stf-pill ${r.status === 'paid' ? 'active' : 'pr-pending'}`}><span className="dot" />{r.status === 'paid' ? 'Paid' : 'Pending'}</span>
  )
  const live = edit ? prNet({ ...edit.row, ...edit.form }) : null

  return (
    <div className="stf-pr">
      {/* Month + summary */}
      <div className="stf-pr-bar">
        <div className="stf-pr-month">
          <button className="stf-btn ghost small" onClick={() => shift(-1)} aria-label="Previous month">‹</button>
          <div className="stf-select-wrap">
            <select className="stf-select" value={`${ym.y}-${ym.m}`} onChange={e => { const [y, m] = e.target.value.split('-').map(Number); setYm({ y, m }) }} aria-label="Payroll month">
              {monthChoices.map(o => <option key={`${o.y}-${o.m}`} value={`${o.y}-${o.m}`}>{PR_MONTHS[o.m]} {o.y}</option>)}
            </select>
            <span className="caret">{Icon.down}</span>
          </div>
          <button className="stf-btn ghost small" onClick={() => shift(1)} aria-label="Next month">›</button>
        </div>
        <div className="stf-pr-stats">
          <div><span>Net payable</span><b>{prMoney(totals.net)}</b><i>{totals.count} staff</i></div>
          <div><span>Paid</span><b className="ok">{prMoney(totals.paid)}</b><i>{totals.paidCount} of {totals.count}</i></div>
          <div><span>Pending</span><b className="warn">{prMoney(totals.pending)}</b><i>{totals.pendingCount} to pay</i></div>
          {carried.length > 0 && <div><span>Due from earlier</span><b className="warn">{prMoney(carriedTotal)}</b><i>{carried.length} unpaid · total to pay {prMoney(totals.pending + carriedTotal)}</i></div>}
          {!isMobile && <div><span>Bonus / Deductions</span><b>{prMoney(totals.bonus)} / {prMoney(totals.deductions)}</b><i>{monthName}</i></div>}
        </div>
      </div>

      {/* Salary from earlier months not paid yet — shown here until it is paid */}
      {carried.length > 0 && (
        <div className="stf-pr-carry">
          <div className="stf-pr-carry-head">
            <b>Salary not paid from earlier months ({carried.length})</b>
            <span>{prMoney(carriedTotal)} still to pay · marked paid on the "Paid on" date below</span>
          </div>
          {carried.map(r => {
            const key = `c-${r.staffId}-${r.year}-${r.month}`
            return (
              <div key={key} className="stf-pr-carry-row">
                <span className="mon">{PR_MONTHS[r.month]} {r.year}</span>
                <span className="who"><b>{r.name}</b>{r.employeeId ? ` · ${r.employeeId}` : ''}{r.designation ? ` · ${r.designation}` : ''}</span>
                <span className="amt">{prMoney(r.netPay)}</span>
                <button className="stf-btn primary small" onClick={() => payCarried(r)} disabled={busy === key}>{busy === key ? 'Saving…' : 'Mark paid'}</button>
              </div>
            )
          })}
        </div>
      )}

      {/* Tools */}
      <div className="stf-pr-tools">
        <div className="stf-search">
          <span className="ico">{Icon.search}</span>
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search name, ID, designation…" aria-label="Search payroll" />
          {search && <button className="clear" onClick={() => setSearch('')} aria-label="Clear search">×</button>}
        </div>
        <div className="stf-controls-right">
          <div className="stf-select-wrap">
            <select className="stf-select" value={sortValue} onChange={e => setSortValue(e.target.value)} aria-label="Sort payroll">
              {PR_SORT_OPTIONS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
            </select>
            <span className="caret">{Icon.down}</span>
          </div>
          <div className="stf-select-wrap">
            <select className="stf-select" value={empStatus} onChange={e => setEmpStatus(e.target.value)} aria-label="Filter by employee status">
              <option value="all">Employees: All</option>
              <option value="Active">Employees: Active</option>
              <option value="Inactive">Employees: Inactive</option>
            </select>
            <span className="caret">{Icon.down}</span>
          </div>
          <div className="stf-select-wrap">
            <select className="stf-select" value={status} onChange={e => setStatus(e.target.value)} aria-label="Filter by payment status">
              <option value="all">Payment: All</option>
              <option value="pending">Payment: Pending</option>
              <option value="paid">Payment: Paid</option>
            </select>
            <span className="caret">{Icon.down}</span>
          </div>
          <div className="stf-select-wrap">
            <select className="stf-select" value={perPage} onChange={e => setPerPage(e.target.value)} aria-label="Employees per page">
              <option value="all">Show: All on one page</option>
              <option value="10">Show: 10 per page</option>
              <option value="5">Show: 5 per page</option>
            </select>
            <span className="caret">{Icon.down}</span>
          </div>
          <label className="stf-pr-date" title="Date used when marking salaries paid">
            Paid on <input type="date" value={bulkDate} onChange={e => setBulkDate(e.target.value)} />
          </label>
          <button className="stf-btn primary small" onClick={payAll} disabled={!pendingShown || busy === 'all'}>
            {busy === 'all' ? 'Saving…' : `Mark ${pendingShown || ''} paid`.replace('  ', ' ')}
          </button>
          <button className="stf-btn ghost small" onClick={exportCSV} disabled={!shown.length}>{Icon.dl} CSV</button>
        </div>
      </div>

      <div className={isMobile ? '' : 'stf-card'}>
        {!isMobile && (
          <div className="stf-card-head">
            <div className="stf-card-title">{Icon.doc} {monthName} • Monthly Payroll</div>
            <div className="stf-card-meta">{shown.length} of {rows.length} staff</div>
          </div>
        )}
        {loading ? <div className={`stf-state${isMobile ? ' stf-m-state' : ''}`}><span className="stf-spin" /> Loading payroll…</div>
          : error ? <div className={`stf-state stf-err${isMobile ? ' stf-m-state' : ''}`}>{error} <button className="stf-btn ghost small" onClick={load}>Try again</button></div>
          : rows.length === 0 ? <div className={`stf-state${isMobile ? ' stf-m-state' : ''}`}>No staff on the payroll in {monthName}. Staff show here from their date of joining, with the salary from their staff details.</div>
          : shown.length === 0 ? <div className={`stf-state${isMobile ? ' stf-m-state' : ''}`}>No one matches. <button className="stf-link" onClick={() => { setSearch(''); setStatus('all'); setEmpStatus('all') }}>Clear filters</button></div>
          : isMobile ? (
            <div className="stf-m-list">
              {pageRows.map(r => (
                <article key={r.staffId} className="stf-m-card">
                  <div className="stf-m-top">
                    <div className="stf-m-who">
                      <span className="stf-m-avatar stf-m-h">{initialsOf({ firstName: r.name })}</span>
                      <div style={{ minWidth: 0 }}>
                        <div className="stf-m-name-row"><span className="stf-m-name stf-m-h">{r.name}</span>{r.employeeId && <span className="stf-m-id">{r.employeeId}</span>}</div>
                        <div className="stf-m-role">{r.designation || '—'}</div>
                      </div>
                    </div>
                    <StatusPill r={r} />
                  </div>
                  <div className="stf-m-rows">
                    <div className="stf-m-row"><span className="k">{r.contractor && (r.projectPay || []).length ? 'Project pay' : 'Salary'}</span><span className="v">{prMoney(r.salary)}</span></div>
                    {r.contractor && (r.projectPay || []).length > 0 && <div className="stf-m-row"><span className="k">Leave</span><span className="v">{r.deductLeave ? `Deducted${r.autoDeduction ? ` (−${prMoney(r.autoDeduction)})` : ''}` : 'Not deducted'}</span></div>}
                    <div className="stf-m-row"><span className="k">Paid days</span><span className="v">{daysText(r)}{daysSub(r) ? ` · ${daysSub(r)}` : ''}</span></div>
                    {(r.bonus > 0 || r.deductions > 0) && <div className="stf-m-row"><span className="k">Bonus / Deductions</span><span className="v">+{prMoney(r.bonus)} / −{prMoney(r.deductions)}</span></div>}
                    <div className="stf-m-row"><span className="k">Net pay</span><span className="v" style={{ fontWeight: 700 }}>{prMoney(r.netPay)}</span></div>
                    {r.status === 'paid' && <div className="stf-m-row"><span className="k">Paid on</span><span className="v">{prDate(r.paidDate)}{r.paymentMode ? ` · ${r.paymentMode}` : ''}</span></div>}
                  </div>
                  <div className="stf-m-foot">
                    <button className="stf-link" onClick={() => openEdit(r)}>Edit</button>
                    <button className={`stf-m-btn ${r.status === 'paid' ? 'ghost' : 'dark'}`} onClick={() => togglePaid(r)} disabled={busy === r.staffId}>
                      {busy === r.staffId ? '…' : r.status === 'paid' ? 'Mark pending' : 'Mark paid'}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="stf-table-wrap">
              <table className="stf-table">
                <thead>
                  <tr>
                    <th className="num">#</th>
                    <th><button type="button" className="stf-sort" onClick={() => sortOn('employeeId')} aria-label="Sort by employee code">Emp Code{sortArrow('employeeId')}</button></th>
                    <th><button type="button" className="stf-sort" onClick={() => sortOn('name')} aria-label="Sort by name">Employee{sortArrow('name')}</button></th>
                    <th><button type="button" className="stf-sort" onClick={() => sortOn('joining')} aria-label="Sort by date of joining">Joined{sortArrow('joining')}</button></th>
                    <th className="right">Salary</th><th>Paid days</th>
                    <th className="right">Bonus</th><th className="right">Deductions</th><th className="right">Net pay</th><th>Status</th><th className="right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((r, i) => (
                    <tr key={r.staffId}>
                      <td className="num">{firstIdx + i + 1}</td>
                      <td><span className="stf-id">{r.employeeId || '—'}</span></td>
                      <td>
                        <div className="stf-person">
                          <Avatar r={{ firstName: r.name }} />
                          <div style={{ minWidth: 0 }}>
                            <div className="stf-name">{r.name}</div>
                            <div className="stf-sub">{r.designation || '—'}</div>
                          </div>
                        </div>
                      </td>
                      <td className="stf-pr-num">{r.dateOfJoining ? prDate(r.dateOfJoining) : <span className="stf-muted">—</span>}</td>
                      <td className="right stf-pr-num">
                        {prMoney(r.salary)}
                        {r.contractor && (r.projectPay || []).length > 0 && (
                          <div className="stf-sub" title="Contractor: pay set on each project">
                            {(r.projectPay || []).map(l => <span key={l.projectId} style={{ display: 'block' }}>{l.projectName}: {prMoney(l.pay)}</span>)}
                            <span style={{ display: 'block', color: r.deductLeave ? '#b45309' : '#94a3b8' }}>{r.deductLeave ? 'Leave deducted' : 'Leave not deducted'}</span>
                          </div>
                        )}
                      </td>
                      <td>
                        <div className="stf-pr-num">{daysText(r)}</div>
                        {daysSub(r) && <div className="stf-sub">{daysSub(r)}</div>}
                      </td>
                      <td className="right stf-pr-num">{r.bonus > 0 ? '+' + prMoney(r.bonus) : <span className="stf-muted">—</span>}</td>
                      <td className="right stf-pr-num" title={r.deductionNote || ''}>
                        {r.deductions > 0 ? '−' + prMoney(r.deductions) : <span className="stf-muted">—</span>}
                        {r.deductionNote && <div className="stf-sub">{r.deductionNote}</div>}
                      </td>
                      <td className="right stf-pr-num"><b>{prMoney(r.netPay)}</b></td>
                      <td>
                        <StatusPill r={r} />
                        {r.status === 'paid' && <div className="stf-sub">{prDate(r.paidDate)}{r.paymentMode ? ` · ${r.paymentMode}` : ''}</div>}
                      </td>
                      <td className="right">
                        <div className="stf-actions" style={{ gap: 6 }}>
                          <button className="stf-btn ghost small" onClick={() => openEdit(r)}>{Icon.edit} Edit</button>
                          <button className={`stf-btn small ${r.status === 'paid' ? 'ghost' : 'primary'}`} onClick={() => togglePaid(r)} disabled={busy === r.staffId}>
                            {busy === r.staffId ? '…' : r.status === 'paid' ? 'Mark pending' : 'Mark paid'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="stf-pr-total">
                    <td className="num" />
                    <td />
                    <td>Total · {shown.length} staff{pageRows.length < shown.length ? ' (all pages)' : ''}</td>
                    <td />
                    <td className="right stf-pr-num">{prMoney(shown.reduce((s, r) => s + (r.salary || 0), 0))}</td>
                    <td />
                    <td className="right stf-pr-num">{prMoney(shown.reduce((s, r) => s + (r.bonus || 0), 0))}</td>
                    <td className="right stf-pr-num">{prMoney(shown.reduce((s, r) => s + (r.deductions || 0), 0))}</td>
                    <td className="right stf-pr-num"><b>{prMoney(shown.reduce((s, r) => s + (r.netPay || 0), 0))}</b></td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        {!loading && !error && prPageCount > 1 && (
          <div className="stf-pager">
            <div className="stf-pager-text">
              Showing <b>{firstIdx + 1}</b> to <b>{firstIdx + pageRows.length}</b> of <b>{shown.length}</b> staff
            </div>
            <div className="stf-pager-btns">
              <button className="stf-page-btn" disabled={curPage <= 1} onClick={() => setPrPage(curPage - 1)}>Previous</button>
              {Array.from({ length: prPageCount }, (_, i) => i + 1)
                .filter(n => n === 1 || n === prPageCount || Math.abs(n - curPage) <= 1)
                .map((n, i, arr) => (
                  <React.Fragment key={n}>
                    {i > 0 && n - arr[i - 1] > 1 && <span className="stf-muted">…</span>}
                    <button className={`stf-page-btn num${n === curPage ? ' on' : ''}`} onClick={() => setPrPage(n)}>{n}</button>
                  </React.Fragment>
                ))}
              <button className="stf-page-btn" disabled={curPage >= prPageCount} onClick={() => setPrPage(curPage + 1)}>Next</button>
            </div>
          </div>
        )}
      </div>

      {edit && (
        <div className="stf-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) setEdit(null) }}>
          <form className="stf-modal stf-pr-modal" onSubmit={submitEdit} role="dialog" aria-modal="true" aria-labelledby="stf-pr-title">
            <div className="stf-modal-head">
              <div style={{ minWidth: 0 }}>
                <div className="stf-crumb small"><span className="dot" />Payroll · {monthName}</div>
                <div className="stf-modal-title" id="stf-pr-title">{edit.row.name}</div>
                <div className="stf-modal-sub">{[edit.row.employeeId, edit.row.designation].filter(Boolean).join(' · ')} · {edit.row.eligibleDays} of {edit.row.daysInMonth} days on the payroll</div>
              </div>
              <button type="button" className="stf-x" aria-label="Close" onClick={() => setEdit(null)}>×</button>
            </div>
            <div className="stf-modal-body">
              <div className="stf-section">
                <div className="stf-section-title">Pay</div>
                <div className="stf-form-grid">
                  <div className="stf-field"><label htmlFor="pr-salary">Monthly salary (₹)</label><input id="pr-salary" className="stf-input" type="number" min="0" step="any" value={edit.form.salary} onChange={e => setF('salary', e.target.value)} /></div>
                  <div className="stf-field"><label htmlFor="pr-lop">Unpaid leave (LOP days)</label><input id="pr-lop" className="stf-input" type="number" min="0" max={edit.row.eligibleDays} step="0.5" value={edit.form.lopDays} onChange={e => setF('lopDays', e.target.value)} /></div>
                  <div className="stf-field"><label htmlFor="pr-bonus">Bonus / allowances (₹)</label><input id="pr-bonus" className="stf-input" type="number" min="0" step="any" value={edit.form.bonus} onChange={e => setF('bonus', e.target.value)} /></div>
                  <div className="stf-field"><label htmlFor="pr-ded">Deductions (₹)</label><input id="pr-ded" className="stf-input" type="number" min="0" step="any" value={edit.form.deductions} onChange={e => setF('deductions', e.target.value)} /></div>
                  <div className="stf-field" style={{ gridColumn: 'span 2' }}><label htmlFor="pr-dednote">Deduction details</label><input id="pr-dednote" className="stf-input" placeholder="e.g. PF ₹1,800 + TDS ₹2,000" value={edit.form.deductionNote} onChange={e => setF('deductionNote', e.target.value)} /></div>
                </div>
              </div>
              <div className="stf-section">
                <div className="stf-section-title">Payment</div>
                <div className="stf-form-grid">
                  <div className="stf-field">
                    <label htmlFor="pr-status">Status</label>
                    <select id="pr-status" className="stf-input" value={edit.form.status} onChange={e => setF('status', e.target.value)}>
                      <option value="pending">Pending</option><option value="paid">Paid</option>
                    </select>
                  </div>
                  <div className="stf-field"><label htmlFor="pr-date">Paid on</label><input id="pr-date" className="stf-input" type="date" value={edit.form.paidDate} disabled={edit.form.status !== 'paid'} onChange={e => setF('paidDate', e.target.value)} /></div>
                  <div className="stf-field">
                    <label htmlFor="pr-mode">Payment mode</label>
                    <input id="pr-mode" className="stf-input" list="pr-mode-list" value={edit.form.paymentMode} onChange={e => setF('paymentMode', e.target.value)} />
                    <datalist id="pr-mode-list">{PR_MODES.map(m => <option key={m} value={m} />)}</datalist>
                  </div>
                  <div className="stf-field wide"><label htmlFor="pr-note">Note</label><input id="pr-note" className="stf-input" value={edit.form.note} onChange={e => setF('note', e.target.value)} /></div>
                </div>
              </div>
              <div className="stf-pr-calc">
                <span>{prMoney(edit.form.salary)} × {live.paidDays} ÷ {edit.row.daysInMonth} days = <b>{prMoney(live.earned)}</b></span>
                <span>+ bonus {prMoney(edit.form.bonus)} − deductions {prMoney(edit.form.deductions)}</span>
                <span className="net">Net pay <b>{prMoney(live.net)}</b></span>
              </div>
              {editErr && <div className="stf-save-err">{editErr}</div>}
            </div>
            <div className="stf-modal-foot">
              <div>{edit.row.saved && <button type="button" className="stf-link" onClick={resetRow} disabled={!!busy}>Reset to salary</button>}</div>
              <div className="stf-foot-btns">
                <button type="button" className="stf-btn ghost" onClick={() => setEdit(null)} disabled={!!busy}>Cancel</button>
                <button type="submit" className="stf-btn primary" disabled={!!busy}>{busy ? 'Saving…' : 'Save'}</button>
              </div>
            </div>
          </form>
        </div>
      )}
      {toast && <div className="stf-toast">{toast}</div>}
    </div>
  )
}

const Staff = () => {
  const navigate = useNavigate()
  const location = useLocation()
  // Tab: 'directory' (staff list) or 'payroll' (monthly payroll) — the navbar's "Staff Payroll" opens the payroll tab
  const tab = location.state && location.state.staffTab === 'payroll' ? 'payroll' : 'directory'
  const setTab = (t) => navigate('/staff', { replace: true, state: { staffTab: t } })
  const isMobile = useIsMobile()
  const [records, setRecords] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [expandedId, setExpandedId] = useState(null)

  // Edit popup state
  const [editing, setEditing] = useState(null)   // the record being edited
  const [form, setForm] = useState({})
  const [initialForm, setInitialForm] = useState({})
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [toast, setToast] = useState('')

  // ─── List controls (search · department · status · view · page) ───
  const [search, setSearch] = useState('')
  const [deptFilter, setDeptFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [viewMode, setViewMode] = useState('list')   // 'list' | 'grid'
  // Sort: by employee ID, name or date of joining, ascending or descending
  const [sortBy, setSortBy] = useState({ key: 'employeeId', dir: 'asc' }) // key: 'employeeId' | 'name' | 'joining'
  const sortValue = `${sortBy.key}:${sortBy.dir}`
  const setSortValue = (v) => { const [key, dir] = v.split(':'); setSortBy({ key, dir }) }
  // Click a column header: same column flips the order, another column starts ascending
  const sortOn = (key) => setSortBy(cur => (cur.key === key ? { key, dir: cur.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }))
  const sortArrow = (key) => (sortBy.key === key ? (sortBy.dir === 'asc' ? ' ▲' : ' ▼') : '')
  const [page, setPage] = useState(1)
  const PAGE_SIZE = 10

  const departments = useMemo(() => {
    const counts = {}
    records.forEach(r => {
      const d = String(r.department || '').trim()
      if (d) counts[d] = (counts[d] || 0) + 1
    })
    return Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count }))
  }, [records])

  const statuses = useMemo(() => {
    const set = new Set(['Active', 'Inactive'])
    records.forEach(r => { if (r.employeeStatus) set.add(String(r.employeeStatus).trim()) })
    return [...set]
  }, [records])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = records.filter(r => {
      if (deptFilter !== 'all' && String(r.department || '').trim() !== deptFilter) return false
      if (statusFilter !== 'all' && String(r.employeeStatus || '').trim() !== statusFilter) return false
      if (!q) return true
      const hay = [r.firstName, r.lastName, r.employeeId, r.email, r.workPhoneNumber, r.designation, r.department]
        .filter(Boolean).join(' ').toLowerCase()
      return hay.includes(q)
    })
    // Sorted: employee ID (1001, 1002 …) / name A→Z / date of joining — or the other way round
    const idNum = (r) => { const n = parseInt(String(r.employeeId || '').replace(/\D/g, ''), 10); return Number.isFinite(n) ? n : Infinity }
    const nameOf = (r) => `${r.firstName || ''} ${r.lastName || ''}`.replace(/\s+/g, ' ').trim().toLowerCase()
    const joinOf = (r) => { const t = r.dateOfJoining ? new Date(r.dateOfJoining).getTime() : NaN; return Number.isFinite(t) ? t : Infinity }
    const dir = sortBy.dir === 'desc' ? -1 : 1
    const cmp = (a, b) => {
      let d = 0
      if (sortBy.key === 'name') d = nameOf(a).localeCompare(nameOf(b), 'en', { sensitivity: 'base' })
      else if (sortBy.key === 'joining') { const x = joinOf(a), y = joinOf(b); d = x === y ? 0 : x === Infinity ? 1 : y === Infinity ? -1 : (x - y) * dir }
      else { const x = idNum(a), y = idNum(b); d = x === y ? 0 : x === Infinity ? 1 : y === Infinity ? -1 : (x - y) * dir }
      if (sortBy.key === 'name') d *= dir
      // Ties: by employee ID, then name (always ascending)
      return d || (idNum(a) - idNum(b) || 0) || nameOf(a).localeCompare(nameOf(b))
    }
    return list.sort(cmp)
  }, [records, search, deptFilter, statusFilter, sortBy])

  useEffect(() => { setPage(1) }, [search, deptFilter, statusFilter, sortBy])

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const safePage  = Math.min(page, pageCount)
  const pageRows  = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)

  // Banner figures
  const kpi = useMemo(() => {
    const active = records.filter(r => String(r.employeeStatus || '').trim() === 'Active')
    const payroll = active.reduce((s, r) => s + currentSalaryOf(r), 0)
    const withSalary = active.filter(r => currentSalaryOf(r) > 0).length
    return {
      total: records.length,
      active: active.length,
      activePct: records.length ? Math.round((active.length / records.length) * 100) : 0,
      payroll, withSalary,
    }
  }, [records])

  const now = new Date()
  const fyStart = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1
  const fyText = `FY ${fyStart}-${String((fyStart + 1) % 100).padStart(2, '0')}`
  const monthText = now.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })

  // Every staff detail (opens in Excel). Long numbers (Aadhaar, account no., phones) are kept as text
  // so Excel doesn't turn them into 1.23E+15 or drop leading zeros.
  const exportCSV = () => {
    const TEXT = 'text', DATE = 'date'
    const cols = [
      ['employeeId', 'Employee ID'], ['firstName', 'First Name'], ['lastName', 'Last Name'],
      ['department', 'Department'], ['designation', 'Designation'], ['email', 'Work Email'],
      ['workPhoneNumber', 'Work Phone Number', TEXT], ['dateOfJoining', 'Date of Joining', DATE],
      ['employeeStatus', 'Employee Status'], ['employmentType', 'Employment Type'],
      ['reportingManager', 'Reporting Manager'], ['sourceOfHire', 'Source of Hire'], ['dateOfExit', 'Date of Exit', DATE],
      ['fatherName', "Father's Name"], ['dateOfBirth', 'Date of Birth', DATE], ['age', 'Age'],
      ['gender', 'Gender'], ['maritalStatus', 'Marital Status'],
      ['personalMobileNumber', 'Personal Mobile Number', TEXT], ['personalEmailAddress', 'Personal Email Address'],
      ['permanentAddress', 'Permanent Address'], ['aadhaar', 'Aadhaar', TEXT], ['pan', 'PAN'],
      ['currentSalary', 'Current Salary'], ['salaryFrom', 'Current Salary From'],
      ['previousSalary', 'Previous Salary'], ['upcomingSalary', 'Upcoming Salary'], ['salaryHistoryText', 'Salary History'],
      ['currentExperience', 'Current Experience (yrs)'], ['totalExperience', 'Total Experience (yrs)'],
      ['paymentMode', 'Payment Mode'], ['bankHolderName', 'Bank Holder Name'], ['bankName', 'Bank Name'],
      ['accountNumber', 'Account Number', TEXT], ['ifscCode', 'IFSC Code'], ['bankAccountType', 'Bank Account Type'],
      ['createdAt', 'Added On', DATE], ['updatedAt', 'Last Updated', DATE],
    ]
    const esc = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
    const valueOf = (r, key, kind) => {
      const periods = salaryPeriods(historyOf(r), toInputDate(r.dateOfJoining))
      const cur = periods.find(p => p.state === 'current')
      const prev = periods.filter(p => p.state === 'previous').pop()
      const next = periods.find(p => p.state === 'upcoming')
      const derived = {
        age: calcAge(r.dateOfBirth),
        currentSalary: cur ? cur.amount : '',
        salaryFrom: cur ? (cur.from || toInputDate(r.dateOfJoining)) : '',
        previousSalary: prev ? prev.amount : '',
        upcomingSalary: next ? `${next.amount} from ${next.from}` : '',
        salaryHistoryText: periods.map(p => `${rupees(p.amount)} (${p.period})${p.note ? ` ${p.note}` : ''}`).join('; '),
      }
      const v = key in derived ? derived[key] : r[key]
      if (v === undefined || v === null || v === '') return ''
      if (kind === DATE) return toInputDate(v)
      if (kind === TEXT && /^\+?\d[\d\s-]{5,}$/.test(String(v))) return `="${String(v).trim()}"`
      return v
    }
    const lines = [cols.map(c => c[1]).join(',')]
    filtered.forEach(r => lines.push(cols.map(([k, , kind]) => esc(valueOf(r, k, kind))).join(',')))
    const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `Staff_${toInputDate(new Date())}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const fetchRecords = async () => {
    setLoading(true)
    setError('')
    try {
      const res = await apiFetch(`${API_BASE}/staff/all`)
      if (!res.ok) throw new Error('Failed to fetch staff records')
      const data = await res.json()
      setRecords(Array.isArray(data) ? data : [])
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchRecords()
  }, [])

  const handleDelete = async (id) => {
    if (!window.confirm('Delete this staff record?')) return
    const prev = records
    setRecords(records.filter(r => r._id !== id))
    if (expandedId === id) setExpandedId(null)
    try {
      const res = await apiFetch(`${API_BASE}/staff/delete/${id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('Delete failed')
    } catch (err) {
      setRecords(prev)
      alert(err.message)
    }
  }

  // ─── Edit ───
  const openEdit = (record) => {
    const f = recordToForm(record)
    setEditing(record)
    setForm(f)
    setInitialForm(f)
    setSaveError('')
  }

  // Fields whose value is different from when the popup opened
  const changedKeys = useMemo(
    () => EDIT_FIELDS.map(f => f.key).filter(k => (form[k] ?? '') !== (initialForm[k] ?? '')),
    [form, initialForm]
  )
  const isDirty = changedKeys.length > 0

  const closeEdit = (force = false) => {
    if (saving) return
    if (!force && isDirty && !window.confirm('Discard your changes?')) return
    setEditing(null)
    setSaveError('')
  }

  // Close on Esc and stop the page behind from scrolling while the popup is open
  useEffect(() => {
    if (!editing) return
    const onKey = (e) => { if (e.key === 'Escape') closeEdit() }
    document.addEventListener('keydown', onKey)
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow
    }
  })

  const setField = (key, value, upper) => {
    setForm(f => ({ ...f, [key]: upper ? value.toUpperCase() : value }))
  }

  // Suggestions for each "choice" box: defaults + values already on your staff list
  const choiceOptions = useMemo(() => {
    const out = {}
    EDIT_FIELDS.filter(f => f.type === 'choice').forEach(({ key }) => {
      const set = new Set(DEFAULT_CHOICES[key] || [])
      records.forEach(r => {
        const v = r[key]
        if (v !== undefined && v !== null && String(v).trim() !== '') set.add(String(v).trim())
      })
      out[key] = [...set]
    })
    return out
  }, [records])

  const handleSave = async (e) => {
    e.preventDefault()
    if (!editing) return
    if (!isDirty) { closeEdit(true); return }
    if (!String(form.firstName || '').trim()) {
      setSaveError('First name is required.')
      return
    }

    // Send only what changed
    const payload = {}
    changedKeys.forEach(k => {
      const field = EDIT_FIELDS.find(f => f.key === k)
      const v = typeof form[k] === 'string' ? form[k].trim() : form[k]
      if (field.type === 'number') payload[k] = v === '' ? '' : Number(v)
      else if (field.type === 'toggle') payload[k] = v === 'true'
      else if (field.type === 'salaryHistory') {
        payload[k] = JSON.parse(form[k] || '[]').map(h => ({ amount: Number(h.amount), from: h.from || null, note: String(h.note || '').trim() }))
      }
      else payload[k] = v
    })
    if (payload.salaryHistory) {
      const list = payload.salaryHistory
      if (list.some(h => !Number.isFinite(h.amount) || h.amount < 0 || String(h.amount) === '')) { setSaveError('Enter an amount for every salary.'); return }
      const raw = JSON.parse(form.salaryHistory || '[]')
      if (raw.some(h => String(h.amount).trim() === '')) { setSaveError('Enter an amount for every salary.'); return }
      if (list.filter(h => !h.from).length > 1) { setSaveError('Only the first salary can be left without a "from" date.'); return }
      const dates = list.map(h => h.from).filter(Boolean)
      if (new Set(dates).size !== dates.length) { setSaveError('Two salaries start on the same date.'); return }
    }
    // Keep the saved age in step with a changed date of birth
    if ('dateOfBirth' in payload) payload.age = calcAge(payload.dateOfBirth)

    setSaving(true)
    setSaveError('')
    try {
      const res = await apiFetch(`${API_BASE}/staff/update/${editing._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || 'Failed to update staff')
      const updated = data.staff || { ...editing, ...payload }
      setRecords(rs => rs.map(r => (r._id === editing._id ? updated : r)))
      setEditing(null)
      setToast(`${updated.firstName || 'Staff'} ${updated.lastName || ''}`.trim() + ' updated')
      setTimeout(() => setToast(''), 2500)
    } catch (err) {
      setSaveError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const formatDate = (d) => {
    if (!d) return '—'
    return new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
  }

  const formatValue = (key, value, record) => {
    // Age is always derived live from DOB, so it stays correct after birthdays.
    if (key === 'age') {
      const a = calcAge(record.dateOfBirth)
      return a === '' ? '—' : a
    }
    if (key === 'salary') {
      const hist = historyOf(record)
      if (!hist.length) return '—'
      const cur = salaryPeriods(hist, toInputDate(record.dateOfJoining)).find(p => p.state === 'current')
      return cur ? <>{rupees(cur.amount)} <span style={{ color: '#64748b', fontWeight: 400, fontSize: 12.5 }}>since {cur.from ? shortDate(cur.from) : 'joining'}</span></> : '—'
    }
    if (key === 'salaryHistory') {
      const periods = salaryPeriods(historyOf(record), toInputDate(record.dateOfJoining))
      if (periods.length < 2) return periods.length ? <span style={{ color: '#94a3b8' }}>No revisions yet</span> : '—'
      return (
        <span className="stf-sal-list">
          {[...periods].reverse().map((p, i) => (
            <span key={i} className="stf-sal-line">
              <b>{rupees(p.amount)}</b>
              <span className={`stf-sal-tag ${p.state}`}>{p.state === 'current' ? 'Current' : p.state === 'previous' ? 'Previous' : 'Upcoming'}</span>
              <span className="per">{p.period}{p.note ? ` · ${p.note}` : ''}</span>
            </span>
          ))}
        </span>
      )
    }
    if (value === undefined || value === null || value === '') return '—'
    if (DATE_FIELDS.has(key)) return formatDate(value)
    return value
  }

  const renderInput = (field) => {
    if (field.hidden) return null
    if (field.showIf && !field.showIf(form)) return null
    const { key, label, type = 'text', required, upper } = field
    if (type === 'toggle') {
      const on = form[key] === 'true'
      return (
        <div className="stf-field wide" key={key}>
          <label className={'stf-toggle' + (changedKeys.includes(key) ? ' changed' : '')}>
            <input type="checkbox" checked={on} disabled={saving} onChange={e => setForm(f => ({ ...f, [key]: e.target.checked ? 'true' : 'false' }))} />
            <span><b>{label}</b>
              <span className="stf-field-hint" style={{ display: 'block', marginTop: 2 }}>
                {on ? 'On — pay ÷ the project’s working days × (leave + absent days + ½ for each half day) is taken off, e.g. ₹20,000 ÷ 20 days, 3 leave + 1 half day → ₹3,500 off.'
                  : 'Off — the full project pay is paid whatever the attendance.'}
              </span>
            </span>
          </label>
        </div>
      )
    }
    if (type === 'salaryHistory') {
      const list = (() => { try { return JSON.parse(form[key] || '[]') } catch { return [] } })()
      const put = (next) => setForm(f => ({ ...f, [key]: JSON.stringify(next) }))
      const edit = (i, k, v) => put(list.map((h, j) => (j === i ? { ...h, [k]: v } : h)))
      const joining = form.dateOfJoining || ''
      // Tags and periods follow the dates, whatever order the rows are in
      const order = list.map((h, i) => ({ ...h, amount: Number(h.amount) || 0, i })).sort((a, b) => (a.from || '').localeCompare(b.from || ''))
      const periods = salaryPeriods(order, joining)
      const infoOf = (i) => periods[order.findIndex(o => o.i === i)] || {}
      const now = periods.find(p => p.state === 'current')
      const nextMonth = (() => { const d = new Date(`${todayIso()}T00:00:00Z`); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 10) })()
      return (
        <div className="stf-field wide" key={key}>
          <label>{label} <span style={{ fontWeight: 400, color: '#94a3b8' }}>· monthly, in ₹ — add a revision when the salary changes; earlier salaries are kept</span></label>
          <div className={'stf-sal' + (changedKeys.includes(key) ? ' changed' : '')} style={changedKeys.includes(key) ? { borderColor: '#f59e0b' } : undefined}>
            {list.length === 0 && <div style={{ padding: '12px 14px', fontSize: 13, color: '#94a3b8' }}>No salary set yet.</div>}
            {list.map((h, i) => {
              const info = infoOf(i)
              return (
                <div className="stf-sal-row" key={i}>
                  <div className="stf-sal-top">
                    {info.state && <span className={`stf-sal-tag ${info.state}`}>{info.state === 'current' ? 'Current' : info.state === 'previous' ? 'Previous' : 'Upcoming'}</span>}
                    <span>{info.period}</span>
                  </div>
                  <div>
                    <label htmlFor={`sal-amt-${i}`}>Monthly salary (₹)</label>
                    <input id={`sal-amt-${i}`} className="stf-input" type="number" min="0" step="any" value={h.amount} onChange={e => edit(i, 'amount', e.target.value)} disabled={saving} />
                  </div>
                  <div>
                    <label htmlFor={`sal-from-${i}`}>From</label>
                    <input id={`sal-from-${i}`} className="stf-input" type="date" value={h.from || ''} onChange={e => edit(i, 'from', e.target.value)} disabled={saving} title={h.from ? '' : 'Empty = from the date of joining'} />
                  </div>
                  <div className="note">
                    <label htmlFor={`sal-note-${i}`}>Note</label>
                    <input id={`sal-note-${i}`} className="stf-input" placeholder={i === 0 ? 'Starting salary' : 'e.g. Annual increment'} value={h.note || ''} onChange={e => edit(i, 'note', e.target.value)} disabled={saving} />
                  </div>
                  <button type="button" className="stf-sal-x" aria-label="Remove this salary" title="Remove this salary" onClick={() => put(list.filter((_, j) => j !== i))} disabled={saving}>×</button>
                </div>
              )
            })}
            <div className="stf-sal-foot">
              <span>{now ? <>Current salary <b>{rupees(now.amount)}</b>{periods.some(p => p.state === 'upcoming') ? <> · next: <b>{rupees(periods.find(p => p.state === 'upcoming').amount)}</b> from {shortDate(periods.find(p => p.state === 'upcoming').from)}</> : ''}</> : 'Add the starting salary'}</span>
              <button type="button" className="stf-btn ghost small" disabled={saving}
                onClick={() => put([...list, list.length === 0
                  ? { amount: '', from: joining, note: 'Starting salary' }
                  : { amount: '', from: nextMonth, note: '' }])}>
                {Icon.plus} {list.length === 0 ? 'Add salary' : 'Add salary revision'}
              </button>
            </div>
          </div>
        </div>
      )
    }
    if (type === 'manager') {
      const id = `stf-edit-${key}`
      const others = records.filter(r => editing && r._id !== editing._id)
        .slice().sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`))
      const legacy = !form.managerId && form.reportingManager // typed before managers were linked
      return (
        <div className="stf-field" key={key}>
          <label htmlFor={id}>{label}</label>
          <select
            id={id}
            className={'stf-input' + (changedKeys.includes(key) ? ' changed' : '')}
            value={form.managerId || ''}
            disabled={saving}
            onChange={(e) => {
              const v = e.target.value
              const m = records.find(r => r._id === v)
              setForm(f => ({ ...f, managerId: v, reportingManager: m ? `${m.firstName || ''} ${m.lastName || ''}`.trim() : '' }))
            }}
          >
            <option value="">No manager (leave goes to admin)</option>
            {others.map(r => (
              <option key={r._id} value={r._id}>{`${r.firstName || ''} ${r.lastName || ''}`.trim()}{r.designation ? ` · ${r.designation}` : ''}</option>
            ))}
          </select>
          {legacy && <div className="stf-field-hint">Was typed as “{form.reportingManager}” — pick them from the list so leave requests reach them.</div>}
        </div>
      )
    }
    const id = `stf-edit-${key}`
    const common = {
      id,
      name: key,
      value: form[key] ?? '',
      onChange: (e) => setField(key, e.target.value, upper),
      className: 'stf-input' + (changedKeys.includes(key) ? ' changed' : ''),
      disabled: saving,
    }
    let input
    if (type === 'textarea') {
      input = <textarea {...common} rows={2} />
    } else if (type === 'choice') {
      input = (
        <>
          <input {...common} type="text" list={`${id}-list`} autoComplete="off" />
          <datalist id={`${id}-list`}>
            {(choiceOptions[key] || []).map(opt => <option key={opt} value={opt} />)}
          </datalist>
        </>
      )
    } else {
      input = (
        <input
          {...common}
          type={type}
          required={required}
          min={type === 'number' ? 0 : undefined}
          step={type === 'number' ? 'any' : undefined}
        />
      )
    }
    return (
      <div className={'stf-field' + (field.wide ? ' wide' : '')} key={key}>
        <label htmlFor={id}>
          {label}{required && <span className="stf-req"> *</span>}
        </label>
        {input}
        {type === 'date' && form[key] && (
          <button type="button" className="stf-clear" onClick={() => setField(key, '')} disabled={saving}>
            Clear
          </button>
        )}
      </div>
    )
  }

  const statusClass = (s) => (s === 'Active' ? 'active' : s === 'Inactive' ? 'inactive' : 'default')
  const filtersOn = search.trim() || deptFilter !== 'all' || statusFilter !== 'all'

  const DeptPill = ({ name }) => {
    if (!name) return <span className="stf-muted">—</span>
    const c = deptColor(name)
    return (
      <span className="stf-dept" style={{ background: c.bg, borderColor: c.border, color: c.text }}>
        <span className="dot" style={{ background: c.dot }} />{name}
      </span>
    )
  }
  const RowActions = ({ r }) => (
    <div className="stf-actions">
      <button className="stf-icon-btn" title="Edit staff" onClick={(e) => { e.stopPropagation(); openEdit(r) }}>{Icon.edit}</button>
      <button className="stf-icon-btn danger" title="Delete staff" onClick={(e) => { e.stopPropagation(); handleDelete(r._id) }}>{Icon.trash}</button>
    </div>
  )
  const Details = ({ r }) => (
    <div className="stf-detail">
      <div className="stf-detail-grid">
        {DETAIL_FIELDS.map(([key, label]) => (
          <div className="stf-detail-item" key={key} style={key === 'salaryHistory' ? { gridColumn: 'span 2' } : undefined}>
            <span className="stf-detail-label">{label}</span>
            <span className="stf-detail-value">{formatValue(key, r[key], r)}</span>
          </div>
        ))}
      </div>
      <div className="stf-detail-foot">
        <button className="stf-btn ghost small" onClick={() => openEdit(r)}>{Icon.edit} Edit these details</button>
      </div>
    </div>
  )

  // ─── Mobile view (phones only) ───
  const mobileView = !isMobile ? null : (
    <>
      <div className="stf-m-head">
        <h1 className="stf-m-title stf-m-h">Staff</h1>
        <div className="stf-m-head-btns">
          <button className="stf-m-btn ghost" onClick={exportCSV} disabled={filtered.length === 0} title="Download the staff shown below as CSV">
            {Icon.dl} Export
          </button>
          <button className="stf-m-btn dark" onClick={() => navigate('/staffform')}>+ Add Staff</button>
        </div>
      </div>

      <div className="stf-tabs" role="tablist" aria-label="Staff sections">
        <button role="tab" aria-selected={tab === 'directory'} className={tab === 'directory' ? 'on' : ''} onClick={() => setTab('directory')}>Staff Directory</button>
        <button role="tab" aria-selected={tab === 'payroll'} className={tab === 'payroll' ? 'on' : ''} onClick={() => setTab('payroll')}>Monthly Payroll</button>
      </div>
      {tab === 'payroll' ? <PayrollPanel isMobile /> : (<>
      <div className="stf-m-strip">
        <div className="stf-m-strip-text">
          <b>{kpi.total} Member{kpi.total !== 1 ? 's' : ''}</b>
          <span className="sep">•</span>
          <b>{departments.length} Department{departments.length !== 1 ? 's' : ''}</b>
          <span className="sep">•</span>
          <span className="soft">Payroll {'₹' + kpi.payroll.toLocaleString('en-IN')}/mo</span>
        </div>
        <span className="stf-m-fy"><i />{fyText.replace('-', '–')}</span>
      </div>

      <div className="stf-m-search">
        <span className="ico">{Icon.search}</span>
        <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search by name, ID, role, department, or email..." aria-label="Search staff" />
        {search && <button className="clear" onClick={() => setSearch('')} aria-label="Clear search">×</button>}
      </div>

      <div className="stf-select-wrap" style={{ margin: '0 0 12px' }}>
        <select className="stf-select" style={{ width: '100%' }} value={sortValue} onChange={e => setSortValue(e.target.value)} aria-label="Sort staff">
          <option value="employeeId:asc">Sort: Emp ID ↑ (1001 first)</option>
          <option value="employeeId:desc">Sort: Emp ID ↓</option>
          <option value="name:asc">Sort: Name A → Z</option>
          <option value="name:desc">Sort: Name Z → A</option>
          <option value="joining:asc">Sort: Joining — oldest first</option>
          <option value="joining:desc">Sort: Joining — newest first</option>
        </select>
        <span className="caret">{Icon.down}</span>
      </div>

      {departments.length > 0 && (
        <div className="stf-m-chips" role="group" aria-label="Filter by department">
          <button className={`stf-m-chip${deptFilter === 'all' ? ' on' : ''}`} onClick={() => setDeptFilter('all')}>All</button>
          {departments.map(d => (
            <button key={d.name} className={`stf-m-chip${deptFilter === d.name ? ' on' : ''}`} onClick={() => setDeptFilter(deptFilter === d.name ? 'all' : d.name)}>
              {d.name}
            </button>
          ))}
        </div>
      )}

      {loading ? (
        <div className="stf-state stf-m-state"><span className="stf-spin" /> Loading staff…</div>
      ) : error ? (
        <div className="stf-state stf-m-state stf-err">{error} <button className="stf-btn ghost small" onClick={fetchRecords}>Try again</button></div>
      ) : records.length === 0 ? (
        <div className="stf-state stf-m-state">No staff added yet. Tap "+ Add Staff" to create one.</div>
      ) : filtered.length === 0 ? (
        <div className="stf-state stf-m-state">
          No staff match.{' '}
          <button className="stf-link" onClick={() => { setSearch(''); setDeptFilter('all'); setStatusFilter('all') }}>Clear filters</button>
        </div>
      ) : (
        <div className="stf-m-list">
          {pageRows.map(r => {
            const isOpen = expandedId === r._id
            return (
              <article key={r._id} className="stf-m-card">
                <div className="stf-m-top">
                  <div className="stf-m-who">
                    <span className="stf-m-avatar stf-m-h">{initialsOf(r)}</span>
                    <div style={{ minWidth: 0 }}>
                      <div className="stf-m-name-row">
                        <span className="stf-m-name stf-m-h">{`${r.firstName || ''} ${r.lastName || ''}`.trim() || '—'}</span>
                        {r.employeeId && <span className="stf-m-id">{r.employeeId}</span>}
                      </div>
                      <div className="stf-m-role">{r.designation || r.employmentType || '—'}</div>
                    </div>
                  </div>
                  {r.employeeStatus && <span className={`stf-m-status ${statusClass(r.employeeStatus)}`}><i />{r.employeeStatus}</span>}
                </div>
                <div className="stf-m-rows">
                  <div className="stf-m-row">
                    <span className="k">Department</span>
                    {r.department ? <span className="stf-m-dept">{r.department}</span> : <span className="v stf-muted">—</span>}
                  </div>
                  <div className="stf-m-row">
                    <span className="k">Email</span>
                    {r.email ? <a className="v" href={`mailto:${r.email}`}>{r.email}</a> : <span className="v stf-muted">—</span>}
                  </div>
                  {r.workPhoneNumber && (
                    <div className="stf-m-row">
                      <span className="k">Phone</span>
                      <a className="v" href={`tel:${r.workPhoneNumber}`}>{r.workPhoneNumber}</a>
                    </div>
                  )}
                  <div className="stf-m-row">
                    <span className="k">Joined</span>
                    <span className="v">{formatDate(r.dateOfJoining)}</span>
                  </div>
                </div>
                <div className="stf-m-foot">
                  <button className="stf-link" onClick={() => setExpandedId(isOpen ? null : r._id)}>{isOpen ? 'Hide details' : 'All details'}</button>
                  <RowActions r={r} />
                </div>
                {isOpen && <Details r={r} />}
              </article>
            )
          })}
        </div>
      )}

      {!loading && !error && filtered.length > PAGE_SIZE && (
        <div className="stf-m-pager">
          <button className="stf-page-btn" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>Previous</button>
          <span>Page <b>{safePage}</b> of <b>{pageCount}</b></span>
          <button className="stf-page-btn" disabled={safePage >= pageCount} onClick={() => setPage(safePage + 1)}>Next</button>
        </div>
      )}
      </>)}
    </>
  )

  return (
    <div className={`stf-page${isMobile ? ' stf-m-page' : ''}`}>
      <style>{STF_STYLES}</style>

      {isMobile ? mobileView : (<>
      {/* ─── Header ─── */}
      <div className="stf-head">
        <div>
          <div className="stf-crumb">
            <span className="dot" />
            Staff Directory / {statusFilter === 'all' ? 'All Members' : `${statusFilter} Members`}
          </div>
          <h1 className="stf-title">Staff</h1>
          <div className="stf-count">
            {kpi.active} staff member{kpi.active !== 1 ? 's' : ''} active
            {kpi.total !== kpi.active && <> · {kpi.total} in total</>} • {fyText} roster
          </div>
        </div>
        <div className="stf-head-actions">
          <button className="stf-btn ghost" onClick={exportCSV} disabled={filtered.length === 0} title="Download the staff shown below as CSV">
            {Icon.dl} Export CSV
          </button>
          <button className="stf-btn primary" onClick={() => navigate('/staffform')}>
            {Icon.plus} Add Staff
          </button>
        </div>
      </div>

      <div className="stf-tabs" role="tablist" aria-label="Staff sections">
        <button role="tab" aria-selected={tab === 'directory'} className={tab === 'directory' ? 'on' : ''} onClick={() => setTab('directory')}>Staff Directory</button>
        <button role="tab" aria-selected={tab === 'payroll'} className={tab === 'payroll' ? 'on' : ''} onClick={() => setTab('payroll')}>Monthly Payroll</button>
      </div>

      {tab === 'payroll' ? <PayrollPanel isMobile={false} /> : (<>
      {/* ─── KPI banner ─── */}
      <div className="stf-kpi">
        <div className="stf-kpi-glow" />
        <div className="stf-kpi-grid">
          <div>
            <div className="stf-kpi-label">Total Staff</div>
            <div className="stf-kpi-value">{kpi.total} Member{kpi.total !== 1 ? 's' : ''}</div>
            <div className="stf-kpi-note">{kpi.activePct}% active roster</div>
          </div>
          <div>
            <div className="stf-kpi-label">Departments</div>
            <div className="stf-kpi-value">{departments.length} Assigned</div>
            <div className="stf-kpi-note" title={departments.map(d => d.name).join(', ')}>
              {departments.length === 0 ? 'None set yet'
                : departments.slice(0, 2).map(d => d.name).join(' & ') + (departments.length > 2 ? ` +${departments.length - 2} more` : '')}
            </div>
          </div>
          <div>
            <div className="stf-kpi-label">Monthly Payroll</div>
            <div className="stf-kpi-value">{'₹' + kpi.payroll.toLocaleString('en-IN')}</div>
            <div className="stf-kpi-note">{kpi.withSalary} active staff with salary on file</div>
          </div>
        </div>
        <div className="stf-kpi-pills">
          <span className="stf-kpi-pill"><span className="pulse" />{kpi.active} Active Member{kpi.active !== 1 ? 's' : ''}</span>
          <span className="stf-kpi-mono">{fyText} • {now.toLocaleDateString('en-IN', { month: 'long' }).toUpperCase()}</span>
        </div>
      </div>

      {/* ─── Controls ─── */}
      <div className="stf-controls">
        <div className="stf-search">
          <span className="ico">{Icon.search}</span>
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search staff, ID, or email…" aria-label="Search staff" />
          {search && <button className="clear" onClick={() => setSearch('')} aria-label="Clear search">×</button>}
        </div>
        <div className="stf-controls-right">
          <div className="stf-select-wrap">
            <select className="stf-select" value={deptFilter} onChange={e => setDeptFilter(e.target.value)} aria-label="Filter by department">
              <option value="all">All Departments</option>
              {departments.map(d => <option key={d.name} value={d.name}>{d.name} ({d.count})</option>)}
            </select>
            <span className="caret">{Icon.down}</span>
          </div>
          <div className="stf-select-wrap">
            <select className="stf-select" value={statusFilter} onChange={e => setStatusFilter(e.target.value)} aria-label="Filter by status">
              <option value="all">Status: All</option>
              {statuses.map(s => <option key={s} value={s}>Status: {s}</option>)}
            </select>
            <span className="caret">{Icon.down}</span>
          </div>
          <div className="stf-select-wrap">
            <select className="stf-select" value={sortValue} onChange={e => setSortValue(e.target.value)} aria-label="Sort staff">
              <option value="employeeId:asc">Sort: Emp ID ↑ (1001 first)</option>
              <option value="employeeId:desc">Sort: Emp ID ↓</option>
              <option value="name:asc">Sort: Name A → Z</option>
              <option value="name:desc">Sort: Name Z → A</option>
              <option value="joining:asc">Sort: Joining — oldest first</option>
              <option value="joining:desc">Sort: Joining — newest first</option>
            </select>
            <span className="caret">{Icon.down}</span>
          </div>
          <div className="stf-view-toggle" role="group" aria-label="View">
            <button className={viewMode === 'list' ? 'on' : ''} onClick={() => setViewMode('list')} aria-label="List view" title="List view">{Icon.list}</button>
            <button className={viewMode === 'grid' ? 'on' : ''} onClick={() => setViewMode('grid')} aria-label="Grid view" title="Grid view">{Icon.grid}</button>
          </div>
        </div>
      </div>

      {/* ─── Roster ─── */}
      <div className="stf-card">
        <div className="stf-card-head">
          <div className="stf-card-title">{Icon.doc} {monthText} • {fyText} • Staff Members Roster</div>
          <div className="stf-card-meta">
            {filtersOn ? <>{filtered.length} of {records.length} entries</> : <>{records.length} total entr{records.length === 1 ? 'y' : 'ies'}</>}
          </div>
        </div>

        {loading ? (
          <div className="stf-state"><span className="stf-spin" /> Loading staff…</div>
        ) : error ? (
          <div className="stf-state stf-err">{error} <button className="stf-btn ghost small" onClick={fetchRecords}>Try again</button></div>
        ) : records.length === 0 ? (
          <div className="stf-state">No staff added yet. Click "Add Staff" to create one.</div>
        ) : filtered.length === 0 ? (
          <div className="stf-state">
            No staff match these filters.{' '}
            <button className="stf-link" onClick={() => { setSearch(''); setDeptFilter('all'); setStatusFilter('all') }}>Clear filters</button>
          </div>
        ) : viewMode === 'list' ? (
          <div className="stf-table-wrap">
            <table className="stf-table">
              <thead>
                <tr>
                  <th className="num">#</th>
                  <th><button type="button" className="stf-sort" onClick={() => sortOn('employeeId')} aria-label="Sort by employee ID">Employee ID{sortArrow('employeeId')}</button></th>
                  <th><button type="button" className="stf-sort" onClick={() => sortOn('name')} aria-label="Sort by name">Name{sortArrow('name')}</button></th>
                  <th>Department</th>
                  <th>Designation</th>
                  <th>Work Email / Phone</th>
                  <th><button type="button" className="stf-sort" onClick={() => sortOn('joining')} aria-label="Sort by date of joining">Date of Joining{sortArrow('joining')}</button></th>
                  <th>Status</th>
                  <th className="right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((r, i) => {
                  const isOpen = expandedId === r._id
                  return (
                    <React.Fragment key={r._id}>
                      <tr className={`stf-row${isOpen ? ' open' : ''}`} onClick={() => setExpandedId(isOpen ? null : r._id)} title={isOpen ? 'Hide details' : 'Show all details'}>
                        <td className="num"><span className={`stf-chev${isOpen ? ' open' : ''}`}>{Icon.chev}</span>{(safePage - 1) * PAGE_SIZE + i + 1}</td>
                        <td><span className="stf-id">{r.employeeId || '—'}</span></td>
                        <td>
                          <div className="stf-person">
                            <Avatar r={r} />
                            <div style={{ minWidth: 0 }}>
                              <div className="stf-name">{r.firstName} {r.lastName}</div>
                              {(r.employmentType || r.reportingManager) && (
                                <div className="stf-sub">{[r.employmentType, r.reportingManager && `Reports to ${r.reportingManager}`].filter(Boolean).join(' · ')}</div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td><DeptPill name={r.department} /></td>
                        <td className="stf-desig">{r.designation || <span className="stf-muted">—</span>}</td>
                        <td>
                          {r.email
                            ? <div className="stf-contact">{Icon.mail}<span>{r.email}</span></div>
                            : <span className="stf-muted">—</span>}
                          {r.workPhoneNumber && <div className="stf-contact sub">{Icon.phone}<span>{r.workPhoneNumber}</span></div>}
                        </td>
                        <td className="stf-date">{formatDate(r.dateOfJoining)}</td>
                        <td>
                          {r.employeeStatus
                            ? <span className={`stf-pill ${statusClass(r.employeeStatus)}`}><span className="dot" />{r.employeeStatus}</span>
                            : <span className="stf-muted">—</span>}
                        </td>
                        <td className="right"><RowActions r={r} /></td>
                      </tr>
                      {isOpen && (
                        <tr className="stf-detail-row">
                          <td colSpan={9}><Details r={r} /></td>
                        </tr>
                      )}
                    </React.Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="stf-grid">
            {pageRows.map(r => {
              const isOpen = expandedId === r._id
              return (
                <div key={r._id} className={`stf-tile${isOpen ? ' open' : ''}`}>
                  <div className="stf-tile-top">
                    <Avatar r={r} size={44} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="stf-name">{r.firstName} {r.lastName}</div>
                      <div className="stf-sub">{r.designation || r.employmentType || '—'}</div>
                    </div>
                    {r.employeeStatus && <span className={`stf-pill ${statusClass(r.employeeStatus)}`}><span className="dot" />{r.employeeStatus}</span>}
                  </div>
                  <div className="stf-tile-meta">
                    <span className="stf-id">{r.employeeId || '—'}</span>
                    <DeptPill name={r.department} />
                  </div>
                  <div className="stf-tile-lines">
                    {r.email && <div className="stf-contact">{Icon.mail}<span>{r.email}</span></div>}
                    {r.workPhoneNumber && <div className="stf-contact">{Icon.phone}<span>{r.workPhoneNumber}</span></div>}
                    <div className="stf-contact plain">Joined {formatDate(r.dateOfJoining)}</div>
                  </div>
                  <div className="stf-tile-foot">
                    <button className="stf-link" onClick={() => setExpandedId(isOpen ? null : r._id)}>{isOpen ? 'Hide details' : 'All details'}</button>
                    <RowActions r={r} />
                  </div>
                  {isOpen && <Details r={r} />}
                </div>
              )
            })}
          </div>
        )}

        {!loading && !error && filtered.length > 0 && (
          <div className="stf-pager">
            <div className="stf-pager-text">
              Showing <b>{(safePage - 1) * PAGE_SIZE + 1}</b> to <b>{Math.min(safePage * PAGE_SIZE, filtered.length)}</b> of <b>{filtered.length}</b> staff member{filtered.length !== 1 ? 's' : ''}
            </div>
            <div className="stf-pager-btns">
              <button className="stf-page-btn" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>Previous</button>
              {Array.from({ length: pageCount }, (_, i) => i + 1)
                .filter(n => n === 1 || n === pageCount || Math.abs(n - safePage) <= 1)
                .map((n, idx, arr) => (
                  <React.Fragment key={n}>
                    {idx > 0 && n - arr[idx - 1] > 1 && <span className="stf-page-gap">…</span>}
                    <button className={`stf-page-btn num${n === safePage ? ' on' : ''}`} onClick={() => setPage(n)}>{n}</button>
                  </React.Fragment>
                ))}
              <button className="stf-page-btn" disabled={safePage >= pageCount} onClick={() => setPage(safePage + 1)}>Next</button>
            </div>
          </div>
        )}
      </div>
      </>)}

      </>)}

      {editing && (
        <div className="stf-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) closeEdit() }}>
          <form className="stf-modal" onSubmit={handleSave} role="dialog" aria-modal="true" aria-labelledby="stf-edit-title">
            <div className="stf-modal-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 14, minWidth: 0 }}>
                <Avatar r={editing} size={46} />
                <div style={{ minWidth: 0 }}>
                  <div className="stf-crumb small"><span className="dot" />Edit Staff</div>
                  <div className="stf-modal-title" id="stf-edit-title">{editing.firstName} {editing.lastName}</div>
                  <div className="stf-modal-sub">Employee ID {editing.employeeId || '—'}{editing.department ? ` · ${editing.department}` : ''}</div>
                </div>
              </div>
              <button type="button" className="stf-x" aria-label="Close" onClick={() => closeEdit()}>×</button>
            </div>

            <div className="stf-modal-body">
              {EDIT_SECTIONS.map(section => (
                <div key={section.title} className="stf-section">
                  <div className="stf-section-title">{section.title}</div>
                  <div className="stf-form-grid">
                    {section.fields.map(renderInput)}
                  </div>
                </div>
              ))}
              {saveError && <div className="stf-save-err">{saveError}</div>}
            </div>

            <div className="stf-modal-foot">
              <div className="stf-changes">
                {isDirty
                  ? <><b>{changedKeys.length}</b> field{changedKeys.length !== 1 ? 's' : ''} changed</>
                  : 'No changes yet'}
              </div>
              <div className="stf-foot-btns">
                <button type="button" className="stf-btn ghost" onClick={() => closeEdit()} disabled={saving}>
                  Cancel
                </button>
                <button type="submit" className="stf-btn primary" disabled={saving || !isDirty}>
                  {saving ? 'Saving…' : 'Save Changes'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {toast && <div className="stf-toast">{toast}</div>}
    </div>
  )
}

export default Staff