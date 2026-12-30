import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'

// ─────────────────────────────────────────────────────────────
//  INVOICES
//   • RaiseInvoiceModal — opened from the Projects table (⋯ → Raise invoice).
//     Pre-fills the invoice from the project's month; you pick the customer.
//   • InvoiceDocument   — the printed invoice (A4).
//   • downloadInvoicePdf — saves an invoice as a PDF (needs: npm i html2pdf.js).
//   • default export     — the Invoices page (/invoices): every invoice raised.
// ─────────────────────────────────────────────────────────────

const API_BASE = import.meta.env.VITE_API_BASE
const MONTH_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD']
const GST_RATES = [0, 5, 12, 18, 28]
const UNITS = ['Days', 'Hours', 'Month', 'Nos', 'Lump sum']

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100
const todayISO = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
// Days from the invoice date to the due date: the project's days cycle (Project Master),
// else the company's payment terms, else 15
const termDaysFor = (project, company) => (Number(project && project.daysCycle) > 0
  ? Number(project.daysCycle)
  : (company && company.paymentTermsDays) ?? 15)
const addDaysISO = (iso, days) => {
  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + (Number(days) || 0)))
  return dt.toISOString().slice(0, 10)
}
const fmtDate = (iso) => {
  if (!iso) return '—'
  const [y, m, d] = String(iso).split('-').map(Number)
  return `${String(d).padStart(2, '0')} ${MONTH_FULL[m - 1].slice(0, 3)} ${y}`
}

export const money = (n, cur = 'INR') => {
  const v = Number(n) || 0
  try {
    return new Intl.NumberFormat(cur === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency: cur, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v)
  } catch { return `${cur} ${v.toFixed(2)}` }
}

// Same maths as the server (models/invoice.js)
export const computeTotals = ({ items = [], gstRate = 0, supplyType = 'intra', exportUnderLut = true }) => {
  const clean = items.map(it => ({ ...it, amount: round2((Number(it.qty) || 0) * (Number(it.rate) || 0)) }))
  const subtotal = round2(clean.reduce((s, it) => s + it.amount, 0))
  const rate = supplyType === 'export' && exportUnderLut ? 0 : Math.max(0, Number(gstRate) || 0)
  let cgst = 0, sgst = 0, igst = 0
  if (supplyType === 'intra') { cgst = round2(subtotal * rate / 200); sgst = round2(subtotal * rate / 200) }
  else igst = round2(subtotal * rate / 100)
  const taxTotal = round2(cgst + sgst + igst)
  return { items: clean, subtotal, cgst, sgst, igst, taxTotal, total: round2(subtotal + taxTotal), effectiveRate: rate }
}

// ─── Invoice font: Ubuntu, the same as Zoho invoices ───
// Loaded from Google Fonts (no install needed). Falls back to Segoe UI / Arial if offline.
export const INVOICE_FONT = "'Ubuntu', 'Segoe UI', Arial, sans-serif"
const UBUNTU_CSS = 'https://fonts.googleapis.com/css2?family=Ubuntu:ital,wght@0,400;0,500;0,700;1,400;1,700&display=swap'
const loadInvoiceFont = () => {
  if (typeof document === 'undefined' || document.getElementById('invoice-font-ubuntu')) return
  const link = document.createElement('link')
  link.id = 'invoice-font-ubuntu'
  link.rel = 'stylesheet'
  link.href = UBUNTU_CSS
  document.head.appendChild(link)
}
loadInvoiceFont()
// Before a PDF is made: wait (up to 4 s) for Ubuntu so the PDF never uses a fallback font
const waitForInvoiceFont = async () => {
  loadInvoiceFont()
  if (!document.fonts || !document.fonts.load) return
  const load = Promise.all([
    document.fonts.load("400 12px 'Ubuntu'"), document.fonts.load("700 12px 'Ubuntu'"),
    document.fonts.load("italic 400 12px 'Ubuntu'"), document.fonts.load("italic 700 12px 'Ubuntu'"),
  ]).then(() => document.fonts.ready)
  await Promise.race([load, new Promise(r => setTimeout(r, 4000))]).catch(() => {})
}

// GST state codes by state name (used when a state code isn't saved)
const STATE_CODES = {
  'jammu and kashmir': '01', 'himachal pradesh': '02', 'punjab': '03', 'chandigarh': '04', 'uttarakhand': '05',
  'haryana': '06', 'delhi': '07', 'rajasthan': '08', 'uttar pradesh': '09', 'bihar': '10', 'sikkim': '11',
  'arunachal pradesh': '12', 'nagaland': '13', 'manipur': '14', 'mizoram': '15', 'tripura': '16', 'meghalaya': '17',
  'assam': '18', 'west bengal': '19', 'jharkhand': '20', 'odisha': '21', 'orissa': '21', 'chhattisgarh': '22',
  'madhya pradesh': '23', 'gujarat': '24', 'dadra and nagar haveli and daman and diu': '26', 'maharashtra': '27',
  'karnataka': '29', 'goa': '30', 'lakshadweep': '31', 'kerala': '32', 'tamil nadu': '33', 'puducherry': '34',
  'andaman and nicobar islands': '35', 'telangana': '36', 'andhra pradesh': '37', 'ladakh': '38',
}

// A party's 2-digit GST state code: saved state code → first 2 digits of the GSTIN → state name
const stateCodeOf = (party) => {
  const code = String(party?.address?.stateCode ?? '').replace(/\D/g, '')
  if (code) return code.padStart(2, '0').slice(-2)
  const gst = String(party?.gstin || '').trim()
  if (/^\d{2}/.test(gst)) return gst.slice(0, 2)
  const name = String(party?.address?.state || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim()
  return STATE_CODES[name] || ''
}

// Same state → CGST + SGST. IGST only when both states are known and different.
const supplyTypeFor = (company, customer) => {
  if (!company || !customer) return 'intra'
  if (customer.type === 'international') return 'export'
  const s = stateCodeOf(company), b = stateCodeOf(customer)
  return s && b && s !== b ? 'inter' : 'intra'
}

// ─── Amount in words ───
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']
const under100 = (n) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`)
const under1000 = (n) => [n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred` : '', under100(n % 100)].filter(Boolean).join(' ')
const indianWords = (n) => {
  if (n === 0) return 'Zero'
  const parts = []
  const crore = Math.floor(n / 1e7); n %= 1e7
  const lakh = Math.floor(n / 1e5); n %= 1e5
  const thousand = Math.floor(n / 1e3); n %= 1e3
  if (crore) parts.push(`${crore >= 100 ? indianWords(crore) : under100(crore)} Crore`)
  if (lakh) parts.push(`${under100(lakh)} Lakh`)
  if (thousand) parts.push(`${under100(thousand)} Thousand`)
  if (n) parts.push(under1000(n))
  return parts.join(' ')
}
const westernWords = (n) => {
  if (n === 0) return 'Zero'
  const scales = [[1e9, 'Billion'], [1e6, 'Million'], [1e3, 'Thousand']]
  const parts = []
  for (const [v, w] of scales) { if (n >= v) { parts.push(`${under1000(Math.floor(n / v))} ${w}`); n %= v } }
  if (n) parts.push(under1000(n))
  return parts.join(' ')
}
const CUR_WORDS = { INR: ['Rupees', 'Paise'], USD: ['US Dollars', 'Cents'], EUR: ['Euros', 'Cents'], GBP: ['Pounds', 'Pence'], AED: ['UAE Dirhams', 'Fils'], SGD: ['Singapore Dollars', 'Cents'] }
export const amountInWords = (amount, cur = 'INR') => {
  const total = Math.round((Number(amount) || 0) * 100)
  const whole = Math.floor(total / 100), frac = total % 100
  const [major, minor] = CUR_WORDS[cur] || [cur, 'Cents']
  const toWords = cur === 'INR' ? indianWords : westernWords
  return `${major} ${toWords(whole)}${frac ? ` and ${under100(frac)} ${minor}` : ''} Only`
}

// ─── Phone: Indian numbers get +91 in front ───
// "6263230827" / "06263230827" / "916263230827" → "+91 6263230827". Numbers that already start with + stay as they are.
const fmtPhone = (raw) => {
  const p = String(raw || '').trim()
  if (!p || p.startsWith('+')) return p
  const d = p.replace(/\D/g, '')
  if (d.length === 10 && /^[6-9]/.test(d)) return `+91 ${d}`
  if (d.length === 11 && d.startsWith('0') && /^[6-9]/.test(d.slice(1))) return `+91 ${d.slice(1)}`
  if (d.length === 12 && d.startsWith('91') && /^[6-9]/.test(d.slice(2))) return `+91 ${d.slice(2)}`
  return p
}

// ─── Payment terms ("Net 15") from the invoice and due dates ───
const paymentTermsOf = (invoice) => (invoice.dueDate && invoice.dueDate !== invoice.invoiceDate
  ? `Net ${Math.max(0, Math.round((new Date(invoice.dueDate) - new Date(invoice.invoiceDate)) / 86400000))}`
  : 'Due on Receipt')
// ─── Terms & Conditions with the payment line kept in step with the due date ───
// "1. Payment is due within 15 days from the date of invoice receipt." — the number of days comes from
// the invoice and due dates (Net 15 → 15, Net 30 → 30). If the saved terms already have this sentence
// (with any number), the number is corrected and the sentence is kept only once; otherwise it is added
// as point 1 and any numbered points after it move down by one.
const PAY_SENTENCE = /payment is due (?:within\s*\d+\s*days? from the date of invoice receipt|on receipt of the invoice)\.?/gi
const paymentSentence = (days) => (days > 0
  ? `Payment is due within ${days} days from the date of invoice receipt.`
  : 'Payment is due on receipt of the invoice.')
const termsWithPayment = (invoice) => {
  const terms = String(invoice.terms || '')
  if (!invoice.dueDate) return terms
  const days = Math.max(0, Math.round((new Date(invoice.dueDate) - new Date(invoice.invoiceDate)) / 86400000))
  const sentence = paymentSentence(days)
  if (PAY_SENTENCE.test(terms)) {
    PAY_SENTENCE.lastIndex = 0
    let seen = false
    // Fix the number; drop repeats of the sentence (and a number in front of a repeat, e.g. "1. ")
    return terms
      .replace(/(\d+\.\s*)?payment is due (?:within\s*\d+\s*days? from the date of invoice receipt|on receipt of the invoice)\.?/gi, (m, num) => {
        if (seen) return ''
        seen = true
        return `${num || ''}${sentence}`
      })
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  }
  PAY_SENTENCE.lastIndex = 0
  if (!terms.trim()) return `1. ${sentence}`
  const numbered = /^\s*\d+\.\s/.test(terms)
  const rest = numbered ? terms.replace(/^(\s*)(\d+)\.(\s)/gm, (m, sp, n, after) => `${sp}${Number(n) + 1}.${after}`) : terms
  return `1. ${sentence}\n${rest}`
}

// ─────────────────────────────────────────────────────────────
//  THE INVOICE (A4, 794 × 1123 px). Inline styles so the PDF looks the same.
// ─────────────────────────────────────────────────────────────
const ModernTemplate = ({ invoice, logo, signature, pageHeight = 1123 }) => {
  const s = invoice.seller || {}, b = invoice.buyer || {}
  const accent = /^#[0-9a-fA-F]{6}$/.test(s.accentColor || '') && s.accentColor.toLowerCase() !== '#ffffff' ? s.accentColor : '#18181b'
  const cur = invoice.currency || 'INR'
  const isExport = invoice.supplyType === 'export'
  const title = isExport ? 'EXPORT INVOICE' : noGstInvoice(invoice) ? 'INVOICE' : s.gstin ? 'TAX INVOICE' : 'INVOICE'
  const halfRate = round2((invoice.gstRate || 0) / 2)
  const addr = (a = {}) => [a.line1, a.line2, [a.city, a.state].filter(Boolean).join(', ') + (a.pincode ? ` - ${a.pincode}` : ''), a.country && a.country !== 'India' ? a.country : ''].filter(x => x && x.trim())
  const cell = { padding: '9px 10px', borderBottom: '1px solid #ececec', fontSize: 12, verticalAlign: 'top' }
  const head = { ...cell, background: '#f7f7f8', fontSize: 10.5, fontWeight: 700, color: '#52525b', textTransform: 'uppercase', letterSpacing: 0.4, borderBottom: `2px solid ${accent}` }
  const label = { fontSize: 10, fontWeight: 700, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 6 }
  const row = (k, v, bold) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, padding: '5px 0', fontSize: bold ? 14 : 12, fontWeight: bold ? 700 : 400, color: bold ? '#18181b' : '#3f3f46', borderTop: bold ? `2px solid ${accent}` : 'none', marginTop: bold ? 4 : 0, paddingTop: bold ? 9 : 5 }}>
      <span>{k}</span><span style={{ fontVariantNumeric: 'tabular-nums' }}>{v}</span>
    </div>
  )

  return (
    <div style={{ width: 794, minHeight: pageHeight, background: '#fff', color: '#18181b', fontFamily: INVOICE_FONT, padding: '44px 48px 36px', boxSizing: 'border-box', position: 'relative', display: 'flex', flexDirection: 'column' }}>
      <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 8, background: accent }} />
      {invoice.status === 'cancelled' && (
        <div style={{ position: 'absolute', top: 430, left: 0, right: 0, textAlign: 'center', fontSize: 110, fontWeight: 800, color: 'rgba(220,38,38,0.12)', transform: 'rotate(-24deg)', letterSpacing: 8 }}>CANCELLED</div>
      )}

      {/* Seller + invoice details */}
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 24 }}>
        <div style={{ maxWidth: 400 }}>
          {logo && <img src={logo} alt="" style={{ maxHeight: 64, maxWidth: 220, objectFit: 'contain', marginBottom: 12, display: 'block' }} />}
          <div style={{ fontSize: 18, fontWeight: 700 }}>{s.name}</div>
          {s.tradeName && s.tradeName !== s.name && <div style={{ fontSize: 12, color: '#52525b' }}>{s.tradeName}</div>}
          <div style={{ fontSize: 11.5, color: '#52525b', lineHeight: 1.55, marginTop: 6 }}>
            {addr(s.address).map((l, i) => <div key={i}>{l}</div>)}
            {s.gstin && <div><b style={{ color: '#18181b' }}>GSTIN :</b> {s.gstin}</div>}
            {s.pan && <div><b style={{ color: '#18181b' }}>PAN:</b> {s.pan}</div>}
            {s.phone && <div><b style={{ color: '#18181b' }}>Phone :</b> {fmtPhone(s.phone)}</div>}
            {s.email && <div><b style={{ color: '#18181b' }}>Email :</b> {s.email}</div>}
            {s.website && <div>{s.website}</div>}
          </div>
        </div>
        <div style={{ textAlign: 'right', minWidth: 230 }}>
          <div style={{ fontSize: 24, fontWeight: 800, letterSpacing: 1, color: accent }}>{title}</div>
          <div style={{ marginTop: 14, fontSize: 12, lineHeight: 1.75 }}>
            <div><span style={{ color: '#71717a' }}>Invoice No.</span> <b>{invoice.invoiceNumber || '— (on save)'}</b></div>
            <div><span style={{ color: '#71717a' }}>Date</span> <b>{fmtDate(invoice.invoiceDate)}</b></div>
            {invoice.dueDate && <div><span style={{ color: '#71717a' }}>Due</span> <b>{fmtDate(invoice.dueDate)}</b></div>}
            {invoice.placeOfSupply && <div><span style={{ color: '#71717a' }}>Place of supply</span> <b>{invoice.placeOfSupply}</b></div>}
            {invoice.milestoneName
              ? <div><span style={{ color: '#71717a' }}>Milestone</span> <b>{invoice.milestoneName}</b></div>
              : invoice.month !== null && invoice.month !== undefined && invoice.year && <div><span style={{ color: '#71717a' }}>Period</span> <b>{MONTH_FULL[invoice.month]} {invoice.year}</b></div>}
          </div>
        </div>
      </div>

      {/* Bill to */}
      <div style={{ marginTop: 26, display: 'flex', gap: 16 }}>
        <div style={{ flex: 1, background: '#fafafa', border: '1px solid #ececec', borderRadius: 10, padding: '14px 16px' }}>
          <div style={label}>Bill to</div>
          <div style={{ fontSize: 14, fontWeight: 700 }}>{b.legalName}</div>
          {b.tradeName && b.tradeName !== b.legalName && <div style={{ fontSize: 11.5, color: '#52525b' }}>{b.tradeName}</div>}
          <div style={{ fontSize: 11.5, color: '#52525b', lineHeight: 1.55, marginTop: 4 }}>
            {addr(b.address).map((l, i) => <div key={i}>{l}</div>)}
            {b.gstin && <div><b style={{ color: '#18181b' }}>GSTIN :</b> {b.gstin}</div>}
            {!b.gstin && b.pan && <div><b style={{ color: '#18181b' }}>{b.type === 'international' ? 'Tax ID' : 'PAN'}:</b> {b.pan}</div>}
            {b.address?.stateCode && <div><b style={{ color: '#18181b' }}>State code:</b> {b.address.stateCode}</div>}
            {b.contactPerson && <div>Attn: {b.contactPerson}{b.email ? ` · ${b.email}` : ''}</div>}
          </div>
        </div>
        {isExport && (
          <div style={{ width: 250, background: '#f0f9ff', border: '1px solid #bae6fd', borderRadius: 10, padding: '14px 16px', fontSize: 11.5, color: '#075985', lineHeight: 1.55 }}>
            <div style={{ ...label, color: '#0369a1' }}>Export of services</div>
            {invoice.exportUnderLut
              ? <>Supply meant for export under LUT without payment of IGST.{s.lutNumber && <div style={{ marginTop: 4 }}><b>LUT:</b> {s.lutNumber}</div>}</>
              : <>Supply meant for export with payment of IGST.</>}
          </div>
        )}
      </div>

      {/* Items */}
      <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 24 }}>
        <thead>
          <tr>
            <th style={{ ...head, width: 28, textAlign: 'left' }}>#</th>
            <th style={{ ...head, textAlign: 'left' }}>Description</th>
            <th style={{ ...head, textAlign: 'left', width: 70 }}>SAC</th>
            <th style={{ ...head, textAlign: 'right', width: 80 }}>Qty</th>
            <th style={{ ...head, textAlign: 'right', width: 100 }}>Rate</th>
            <th style={{ ...head, textAlign: 'right', width: 120 }}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {(invoice.items || []).map((it, i) => (
            <tr key={i}>
              <td style={cell}>{i + 1}</td>
              <td style={{ ...cell, whiteSpace: 'pre-wrap' }}>{it.description}</td>
              <td style={cell}>{it.sac}</td>
              <td style={{ ...cell, textAlign: 'right' }}>{round2(it.qty)}{it.unit ? ` ${it.unit}` : ''}</td>
              <td style={{ ...cell, textAlign: 'right' }}>{money(it.rate, cur)}</td>
              <td style={{ ...cell, textAlign: 'right', fontWeight: 600 }}>{money(it.amount, cur)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Totals */}
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 24, marginTop: 16 }}>
        <div style={{ flex: 1, fontSize: 11.5, color: '#3f3f46', paddingTop: 6 }}>
          <div style={label}>Amount in words</div>
          <div style={{ fontWeight: 600, lineHeight: 1.5 }}>{amountInWords(invoice.total, cur)}</div>
        </div>
        <div style={{ width: 290 }}>
          {row('Subtotal', money(invoice.subtotal, cur))}
          {!noGstInvoice(invoice) && invoice.supplyType === 'intra' && invoice.gstRate > 0 && <>
            {row(`CGST @ ${halfRate}%`, money(invoice.cgst, cur))}
            {row(`SGST @ ${halfRate}%`, money(invoice.sgst, cur))}
          </>}
          {!noGstInvoice(invoice) && invoice.supplyType !== 'intra' && invoice.igst > 0 && row(`IGST @ ${invoice.gstRate}%`, money(invoice.igst, cur))}
          {noGstInvoice(invoice) && row('IGST @ 0%', money(0, cur))}
          {row('Total', money(invoice.total, cur), true)}
          {paidSoFar(invoice) > 0 && invoice.status !== 'cancelled' && <>
            {row('Payment received', `(-) ${money(paidSoFar(invoice), cur)}`)}
            {row('Balance due', money(balanceOf(invoice), cur))}
          </>}
        </div>
      </div>

      {/* Bank + notes */}
      <div style={{ display: 'flex', gap: 16, marginTop: 26 }}>
        {(s.bank?.accountNumber || s.bank?.upi) && (
          <div style={{ flex: 1, border: '1px solid #ececec', borderRadius: 10, padding: '12px 16px', fontSize: 11.5, lineHeight: 1.65, color: '#3f3f46' }}>
            <div style={label}>Payment details</div>
            {s.bank.accountName && <div>Account name: <b style={{ color: '#18181b' }}>{s.bank.accountName}</b></div>}
            {s.bank.bankName && <div>Bank: <b style={{ color: '#18181b' }}>{s.bank.bankName}</b></div>}
            {s.bank.accountNumber && <div>A/c no.: <b style={{ color: '#18181b' }}>{s.bank.accountNumber}</b></div>}
            {s.bank.ifsc && <div>IFSC: <b style={{ color: '#18181b' }}>{s.bank.ifsc}</b></div>}
            {isIntlInvoice(invoice) && s.bank.swift && <div>SWIFT: <b style={{ color: '#18181b' }}>{s.bank.swift}</b></div>}
            {s.bank.upi && <div>UPI: <b style={{ color: '#18181b' }}>{s.bank.upi}</b></div>}
            {isIntlInvoice(invoice) && arnOf(s) && <div>ARN: <b style={{ color: '#18181b' }}>{arnOf(s)}</b></div>}
            {isIntlInvoice(invoice) && s.purposeCode && <div>Purpose code: <b style={{ color: '#18181b' }}>{s.purposeCode}</b></div>}
          </div>
        )}
        {(invoice.notes || termsWithPayment(invoice)) && (
          <div style={{ flex: 1, fontSize: 11.5, lineHeight: 1.6, color: '#3f3f46' }}>
            {invoice.notes && <><div style={label}>Notes</div><div style={{ whiteSpace: 'pre-wrap', marginBottom: 10 }}>{invoice.notes}</div></>}
            {termsWithPayment(invoice) && <><div style={label}>Terms</div><div style={{ whiteSpace: 'pre-wrap' }}>{termsWithPayment(invoice)}</div></>}
          </div>
        )}
      </div>

      {/* Signature */}
      <div style={{ marginTop: 'auto', paddingTop: 40, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <div style={{ fontSize: 10.5, color: '#9ca3af' }}>This is a computer-generated invoice.</div>
        <div style={{ textAlign: 'center', minWidth: 210 }}>
          <div style={{ fontSize: 11.5, color: '#52525b', marginBottom: signature ? 4 : 46 }}>For <b style={{ color: '#18181b' }}>{s.name}</b></div>
          {signature && <img src={signature} alt="" style={{ maxHeight: 60, maxWidth: 200, objectFit: 'contain', display: 'block', margin: '0 auto 4px' }} />}
          <div style={{ borderTop: '1px solid #a1a1aa', paddingTop: 6, fontSize: 11.5 }}>
            {s.signatory && <div style={{ fontWeight: 600 }}>{s.signatory}</div>}
            <div style={{ color: '#71717a' }}>Authorised Signatory</div>
          </div>
        </div>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────
//  TEMPLATES — pick one per invoice (default comes from the company)
// ─────────────────────────────────────────────────────────────
export const TEMPLATES = [
  { id: 'gst', name: 'GST Standard', hint: 'CGST/SGST per line, signature box' },
  { id: 'modern', name: 'Modern', hint: 'Accent bar, cards, rounded boxes' },
  { id: 'classic', name: 'Classic', hint: 'Clean lines, grey header rows' },
  { id: 'boxed', name: 'Boxed', hint: 'Full border, coloured table header' },
]
const templateOf = (inv) => (TEMPLATES.some(t => t.id === inv.template) ? inv.template : 'modern')

// '#4338ca' + 0.15 → 'rgba(67,56,202,0.15)'
const tint = (hex, a) => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || '')
  return m ? `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})` : `rgba(24,24,27,${a})`
}

// Everything the templates print, worked out once
const invoiceView = (invoice) => {
  const s = invoice.seller || {}, b = invoice.buyer || {}
  const accent = /^#[0-9a-fA-F]{6}$/.test(s.accentColor || '') && s.accentColor.toLowerCase() !== '#ffffff' ? s.accentColor : '#18181b'
  const cur = invoice.currency || 'INR'
  const isExport = invoice.supplyType === 'export'
  const halfRate = round2((invoice.gstRate || 0) / 2)
  const addr = (a = {}) => [a.line1, a.line2, [a.city, a.state].filter(Boolean).join(', ') + (a.pincode ? ` - ${a.pincode}` : ''), a.country && a.country !== 'India' ? a.country : ''].filter(x => x && x.trim())
  const taxRows = []
  const noTax = noGstInvoice(invoice)
  if (noTax) {
    taxRows.push(['IGST @ 0%', 0]) // international: IGST at 0%, no CGST / SGST
  } else if (invoice.supplyType === 'intra' && invoice.gstRate > 0) {
    taxRows.push([`CGST @ ${halfRate}%`, invoice.cgst], [`SGST @ ${halfRate}%`, invoice.sgst])
  } else if (invoice.supplyType !== 'intra' && invoice.igst > 0) {
    taxRows.push([`IGST @ ${invoice.gstRate}%`, invoice.igst])
  } else if (isExport && invoice.exportUnderLut) {
    taxRows.push(['IGST (export under LUT)', 0])
  }
  const due = balanceOf(invoice)
  const period = invoice.milestoneName ? `Milestone: ${invoice.milestoneName}`
    : invoice.month !== null && invoice.month !== undefined && invoice.year ? `${MONTH_FULL[invoice.month]} ${invoice.year}` : ''
  // First line of a description = item name, the rest = details
  const items = (invoice.items || []).map(it => {
    const [title, ...rest] = String(it.description || '').split('\n')
    return { ...it, title, details: rest.join('\n') }
  })
  return {
    s, b, accent, cur, isExport, taxRows, due, period, items, addr, noTax,
    title: isExport ? 'EXPORT INVOICE' : noTax ? 'INVOICE' : s.gstin ? 'TAX INVOICE' : 'INVOICE',
    contact: [s.phone ? `Phone : ${fmtPhone(s.phone)}` : '', s.email ? `Email : ${s.email}` : '', s.website].filter(Boolean).join(' · '),
    terms: paymentTermsOf(invoice),
  }
}

// International invoice (international project or customer outside India) → show SWIFT code and ARN.
// Older invoices without the flag count as international when they are exports.
// The Project Tracker keeps projects in sessionStorage; after a payment change it must reload them
const PROJECT_CACHE_KEY = 'local_project_data_cache'
const forgetProjectCache = () => { try { sessionStorage.removeItem(PROJECT_CACHE_KEY) } catch { /* ignore */ } }

// Unpaid and past its due date
const isOverdue = (inv) => inv.status === 'issued' && Boolean(inv.dueDate) && inv.dueDate < todayISO()
const isIntlInvoice = (inv) => inv.international === true || inv.supplyType === 'export'
// International invoices (international project, export, or billed in another currency) print
// IGST @ 0% (no CGST / SGST), no exchange rate and no ₹ conversion — only the invoice currency
const noGstInvoice = (inv) => Boolean(inv) && (isIntlInvoice(inv) || Boolean(inv.currency && inv.currency !== 'INR'))
// ARN: its own field; older companies kept it in the LUT field
const arnOf = (s = {}) => s.arn || s.lutNumber || ''

// ─── Payments: an invoice can be paid in parts (same rules as the server) ───
// Older invoices saved before part payments have only amountPaid / paidDate → one payment (legacy)
const paymentsOf = (inv) => {
  const list = (inv && inv.payments) || []
  if (list.length) return list.map(p => ({
    _id: p._id, date: p.date, amount: round2(p.amount), withheld: round2(p.withheld), note: p.note || '',
    // Foreign-currency invoices paid in ₹: the ₹ received and the rate (amount = ₹ ÷ rate)
    amountInr: p.amountInr === null || p.amountInr === undefined ? null : round2(p.amountInr),
    fxRate: p.fxRate === null || p.fxRate === undefined ? null : Number(p.fxRate),
    expectedFxRate: p.expectedFxRate === null || p.expectedFxRate === undefined ? null : Number(p.expectedFxRate),
  }))
  const amount = round2(inv && inv.amountPaid), withheld = round2(inv && inv.amountWithheld)
  if (!(amount > 0 || withheld > 0)) return []
  return [{ legacy: true, date: inv.paidDate || inv.invoiceDate, amount, withheld, note: '' }]
}
const paidSoFar = (inv) => round2((Number(inv.amountPaid) || 0) + (Number(inv.amountWithheld) || 0))
const balanceOf = (inv) => (inv.status === 'cancelled' ? 0 : round2(Math.max(0, (Number(inv.total) || 0) - paidSoFar(inv))))
// TDS the client still has to deduct on this invoice: its TDS % of the subtotal, less TDS already
// withheld on earlier payments, never more than the balance (used to fill in Record payment)
const tdsDue = (inv) => {
  const full = Number(inv.tdsAmount) > 0 ? Number(inv.tdsAmount) : (Number(inv.subtotal) || 0) * (Number(inv.tdsPercent) || 0) / 100
  const left = round2(Math.max(0, full - (Number(inv.amountWithheld) || 0)))
  return round2(Math.min(left, balanceOf(inv)))
}
// What Record payment opens with: the TDS still due, and the rest of the balance as the amount received
const paymentDefaults = (inv) => {
  const bal = balanceOf(inv)
  const withheld = tdsDue(inv)
  return { amount: bal > 0 ? round2(bal - withheld) : '', withheld }
}
// " (₹31,000 @ ₹62)" after a payment entered in ₹ on a foreign-currency invoice
// " (₹1,80,000 @ ₹90 · expected ₹100: −₹20,000)" after a payment received in ₹ on a foreign-currency invoice
const inrNote = (pm) => {
  if (!pm || pm.amountInr === null || pm.amountInr === undefined) return ''
  const inr = (n) => `₹${round2(Math.abs(n)).toLocaleString('en-IN')}`
  let out = ` (${inr(pm.amountInr)}${pm.fxRate ? ` @ ₹${round2(pm.fxRate)}` : ''}`
  if (pm.expectedFxRate > 0) {
    const diff = round2(pm.amountInr - pm.amount * pm.expectedFxRate)
    out += ` · expected ₹${round2(pm.expectedFxRate)}${Math.abs(diff) >= 0.01 ? `: ${diff < 0 ? '−' : '+'}${inr(diff)}` : ''}`
  }
  return out + ')'
}
const isForeignInvoice = (inv) => Boolean(inv && inv.currency && inv.currency !== 'INR')
// ─── Everything on the Invoices page is shown in ₹ ───
// Invoice amounts in another currency × the invoice's rate; a payment = the ₹ that came in when it was entered in ₹
const toInr = (inv, amt) => round2(isForeignInvoice(inv) ? (Number(amt) || 0) * (Number(inv.fxRate) || 0) : Number(amt) || 0)
const pmInr = (pm, inv) => round2(pm.amountInr !== null && pm.amountInr !== undefined
  ? Number(pm.amountInr) : toInr({ ...inv, fxRate: Number(pm.fxRate) || inv.fxRate }, pm.amount))
const totalInr = (inv) => toInr(inv, inv.total)
const receivedInr = (inv) => round2(paymentsOf(inv).reduce((s, pm) => s + pmInr(pm, inv), 0))
const withheldInr = (inv) => round2(paymentsOf(inv).reduce((s, pm) => s + toInr(inv, pm.withheld), 0))
const balanceInr = (inv) => toInr(inv, balanceOf(inv))
const rs = (n) => money(n, 'INR')
const isPartlyPaid = (inv) => inv.status === 'issued' && paidSoFar(inv) > 0.009 && balanceOf(inv) > 0.009

// ─── Early / late payment ───
// Compared with the due date (the invoice date when there is none):
//   paid in full → early (before the due date) · ontime (on it) · late (after it), by the date of the last payment
//   not paid in full → overdue (past the due date) · due (not due yet)
const daysFrom = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000) // b − a, in days
const dueDateOf = (inv) => inv.dueDate || inv.invoiceDate
const paymentTiming = (inv) => {
  if (!inv || inv.status === 'draft' || inv.status === 'cancelled') return null
  const due = dueDateOf(inv)
  if (inv.status === 'paid') {
    const d = daysFrom(due, inv.paidDate || due)
    return { key: d < 0 ? 'early' : d === 0 ? 'ontime' : 'late', days: d }
  }
  const d = daysFrom(due, todayISO())
  return { key: d > 0 ? 'overdue' : 'due', days: d, partly: isPartlyPaid(inv) }
}
const dayWord = (n) => `${n} day${n === 1 ? '' : 's'}`
const timingText = (t) => {
  const part = t.partly ? 'Part paid · ' : ''
  if (t.key === 'early') return `Paid ${dayWord(-t.days)} early`
  if (t.key === 'ontime') return 'Paid on the due date'
  if (t.key === 'late') return `Paid ${dayWord(t.days)} late`
  if (t.key === 'overdue') return `${part}Overdue by ${dayWord(t.days)}`
  return t.days === 0 ? `${part}Due today` : `${part}Due in ${dayWord(-t.days)}`
}
// One payment against the due date: "3 days early" / "on the due date" / "5 days late"
const payTiming = (p, inv) => {
  const d = daysFrom(dueDateOf(inv), p.date)
  return { cls: d < 0 ? 'early' : d === 0 ? 'ontime' : 'late', text: d < 0 ? `${dayWord(-d)} early` : d === 0 ? 'on the due date' : `${dayWord(d)} late` }
}

const Cancelled = () => (
  <div style={{ position: 'absolute', top: 430, left: 0, right: 0, textAlign: 'center', fontSize: 110, fontWeight: 800, color: 'rgba(220,38,38,0.12)', transform: 'rotate(-24deg)', letterSpacing: 8 }}>CANCELLED</div>
)

const BankLines = ({ bank = {}, strong = '#18181b', intl = false, arn = '', purposeCode = '' }) => (
  <>
    {bank.accountName && <div>Account name: <b style={{ color: strong }}>{bank.accountName}</b></div>}
    {bank.bankName && <div>Bank: <b style={{ color: strong }}>{bank.bankName}</b></div>}
    {bank.accountNumber && <div>A/c no.: <b style={{ color: strong }}>{bank.accountNumber}</b></div>}
    {bank.ifsc && <div>IFSC: <b style={{ color: strong }}>{bank.ifsc}</b></div>}
    {intl && bank.swift && <div>SWIFT: <b style={{ color: strong }}>{bank.swift}</b></div>}
    {bank.upi && <div>UPI: <b style={{ color: strong }}>{bank.upi}</b></div>}
    {intl && arn && <div>ARN: <b style={{ color: strong }}>{arn}</b></div>}
    {intl && purposeCode && <div>Purpose code: <b style={{ color: strong }}>{purposeCode}</b></div>}
  </>
)

const hasBank = (bank = {}) => Boolean(bank.accountNumber || bank.upi)

// ─── CLASSIC — logo top-left, big INVOICE, grey label rows, lined table ───
const ClassicTemplate = ({ invoice, logo, signature, pageHeight }) => {
  const v = invoiceView(invoice)
  const { s, b, cur } = v
  const ink = '#27272a', muted = '#71717a', line = '#d4d4d8', grey = '#f1f1f2'
  const infoRow = (k, val) => val ? (
    <div style={{ display: 'flex', fontSize: 11, lineHeight: '19px' }}>
      <span style={{ width: 110, color: muted }}>{k}</span><span style={{ color: ink }}>: {val}</span>
    </div>
  ) : null
  const greyBar = (label) => (
    <div style={{ background: grey, borderTop: `1px solid ${line}`, borderBottom: `1px solid ${line}`, padding: '5px 8px', fontSize: 11, color: muted }}>{label}</div>
  )
  const th = { padding: '7px 8px', fontSize: 11, fontWeight: 500, color: ink, background: grey, borderTop: `1px solid ${line}`, borderBottom: `1px solid ${line}` }
  const td = { padding: '7px 8px', fontSize: 11, color: ink, borderBottom: `1px solid ${line}`, verticalAlign: 'top' }
  const sumRow = (k, val, big) => (
    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 18, padding: '4px 8px', fontSize: big ? 12.5 : 11, fontWeight: big ? 600 : 400, color: ink }}>
      <span style={{ textAlign: 'right' }}>{k}</span><span style={{ width: 120, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{val}</span>
    </div>
  )
  return (
    <div style={{ width: 794, minHeight: pageHeight, background: '#fff', color: ink, fontFamily: INVOICE_FONT, padding: '44px 52px 36px', boxSizing: 'border-box', position: 'relative', display: 'flex', flexDirection: 'column' }}>
      {invoice.status === 'cancelled' && <Cancelled />}
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 24 }}>
        <div style={{ maxWidth: 420 }}>
          {logo
            ? <img src={logo} alt="" style={{ maxHeight: 66, maxWidth: 220, objectFit: 'contain', display: 'block', marginBottom: 10 }} />
            : <div style={{ width: 62, height: 62, borderRadius: '50%', background: v.accent === '#18181b' ? '#e06666' : v.accent, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 30, fontWeight: 700, marginBottom: 10 }}>{(s.name || '?')[0]}</div>}
          <div style={{ fontSize: 16, color: ink }}>{s.name}</div>
          <div style={{ fontSize: 10.5, color: '#3f3f46', lineHeight: 1.45 }}>
            {v.addr(s.address).map((l, i) => <div key={i}>{l}</div>)}
            {s.gstin && <div>GSTIN : {s.gstin}</div>}
            {v.contact && <div>{v.contact}</div>}
          </div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={{ fontSize: 31, letterSpacing: 0.5, color: '#111' }}>{v.isExport ? 'EXPORT INVOICE' : v.noTax ? 'INVOICE' : s.gstin ? 'TAX INVOICE' : 'INVOICE'}</div>
        </div>
      </div>

      {/* Invoice details */}
      <div style={{ display: 'flex', marginTop: 18, borderTop: `1px solid ${line}` }}>
        <div style={{ flex: 1, padding: '8px 8px', borderRight: `1px solid ${line}` }}>
          {infoRow('Invoice#', invoice.invoiceNumber || '— (on save)')}
          {infoRow('Invoice Date', fmtDate(invoice.invoiceDate))}
          {infoRow('Terms', v.terms)}
          {infoRow('Due Date', invoice.dueDate ? fmtDate(invoice.dueDate) : '')}
          {infoRow('Place of Supply', invoice.placeOfSupply)}
        </div>
        <div style={{ flex: 1, padding: '8px 8px' }}>
          {infoRow('Period', v.period)}
          {infoRow('Currency', v.cur !== 'INR' ? v.cur : '')}
          {infoRow('PAN', s.pan)}
          {v.isExport && infoRow('LUT', invoice.exportUnderLut ? (s.lutNumber || 'Export under LUT') : '')}
        </div>
      </div>

      {greyBar('Bill To')}
      <div style={{ padding: '14px 8px 16px', borderBottom: `1px solid ${line}` }}>
        <div style={{ fontSize: 13, color: ink, marginBottom: 4 }}>{b.legalName}</div>
        <div style={{ fontSize: 11, color: '#3f3f46', lineHeight: 1.5 }}>
          {v.addr(b.address).map((l, i) => <div key={i}>{l}</div>)}
        </div>
        <div style={{ fontSize: 10.5, color: '#3f3f46', marginTop: 4 }}>
          {b.gstin && <span>GSTIN : {b.gstin}</span>}
          {!b.gstin && b.pan && <span>{b.type === 'international' ? 'Tax ID' : 'PAN'} : {b.pan}</span>}
          {b.address?.stateCode && <span> · State code {b.address.stateCode}</span>}
        </div>
      </div>

      {v.isExport && (
        <div style={{ fontSize: 10.5, color: muted, padding: '8px 8px 0' }}>
          {invoice.exportUnderLut ? 'Supply meant for export under LUT without payment of IGST.' : 'Supply meant for export with payment of IGST.'}
        </div>
      )}

      {/* Items */}
      <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 16 }}>
        <thead>
          <tr>
            <th style={{ ...th, width: 26, textAlign: 'left' }}>#</th>
            <th style={{ ...th, textAlign: 'left', borderLeft: `1px solid ${line}` }}>Item &amp; Description</th>
            <th style={{ ...th, width: 64, textAlign: 'left', borderLeft: `1px solid ${line}` }}>SAC</th>
            <th style={{ ...th, width: 70, textAlign: 'right', borderLeft: `1px solid ${line}` }}>Qty</th>
            <th style={{ ...th, width: 96, textAlign: 'right', borderLeft: `1px solid ${line}` }}>Rate</th>
            <th style={{ ...th, width: 108, textAlign: 'right', borderLeft: `1px solid ${line}` }}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {v.items.map((it, i) => (
            <tr key={i}>
              <td style={td}>{i + 1}</td>
              <td style={{ ...td, borderLeft: `1px solid ${line}` }}>
                <div style={{ fontWeight: 600 }}>{it.title}</div>
                {it.details && <div style={{ color: muted, whiteSpace: 'pre-wrap', marginTop: 1 }}>{it.details}</div>}
              </td>
              <td style={{ ...td, borderLeft: `1px solid ${line}` }}>{it.sac}</td>
              <td style={{ ...td, textAlign: 'right', borderLeft: `1px solid ${line}` }}>{round2(it.qty).toFixed(2)}<div style={{ color: muted }}>{it.unit}</div></td>
              <td style={{ ...td, textAlign: 'right', borderLeft: `1px solid ${line}` }}>{money(it.rate, cur)}</td>
              <td style={{ ...td, textAlign: 'right', borderLeft: `1px solid ${line}` }}>{money(it.amount, cur)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Notes + totals */}
      <div style={{ display: 'flex', alignItems: 'flex-start' }}>
        <div style={{ flex: 1, padding: '12px 8px', fontSize: 11 }}>
          <div style={{ color: muted, marginBottom: 4 }}>Total in words</div>
          <div style={{ fontWeight: 600, marginBottom: 14, lineHeight: 1.45 }}>{amountInWords(invoice.total, cur)}</div>
          {invoice.notes && <><div style={{ color: muted, marginBottom: 4 }}>Notes</div><div style={{ fontWeight: 600, whiteSpace: 'pre-wrap', marginBottom: 14 }}>{invoice.notes}</div></>}
          {hasBank(s.bank) && <><div style={{ color: muted, marginBottom: 4 }}>Payment Options</div><div style={{ lineHeight: 1.55, color: '#3f3f46' }}><BankLines bank={s.bank} strong={ink} intl={isIntlInvoice(invoice)} arn={arnOf(s)} purposeCode={s.purposeCode} /></div></>}
        </div>
        <div style={{ width: 330, borderLeft: `1px solid ${line}`, borderBottom: `1px solid ${line}`, padding: '8px 0' }}>
          {sumRow('Sub Total', money(invoice.subtotal, cur))}
          {v.taxRows.map(([k, val]) => <React.Fragment key={k}>{sumRow(k, money(val, cur))}</React.Fragment>)}
          {sumRow('Total', money(invoice.total, cur), true)}
          {paidSoFar(invoice) > 0 && invoice.status !== 'cancelled' && <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 18, padding: '4px 8px', fontSize: 11, color: '#2563eb' }}><span>Payment Made</span><span style={{ width: 120, textAlign: 'right' }}>(-){money(paidSoFar(invoice), cur)}</span></div>}
          {sumRow('Balance Due', money(v.due, cur), true)}
        </div>
      </div>

      {termsWithPayment(invoice) && (
        <div style={{ padding: '14px 8px 0', fontSize: 10.5, color: '#3f3f46', lineHeight: 1.5 }}>
          <div style={{ color: muted, marginBottom: 3 }}>Terms &amp; Conditions</div>
          <div style={{ whiteSpace: 'pre-wrap' }}>{termsWithPayment(invoice)}</div>
        </div>
      )}

      <div style={{ marginTop: 'auto', paddingTop: 36, display: 'flex', justifyContent: 'flex-end' }}>
        <div style={{ textAlign: 'center', minWidth: 200, fontSize: 11 }}>
          <div style={{ color: muted, marginBottom: signature ? 4 : 42 }}>For {s.name}</div>
          {signature && <img src={signature} alt="" style={{ maxHeight: 60, maxWidth: 200, objectFit: 'contain', display: 'block', margin: '0 auto 4px' }} />}
          <div style={{ borderTop: `1px solid ${line}`, paddingTop: 5 }}>{s.signatory && <div style={{ fontWeight: 600 }}>{s.signatory}</div>}<div style={{ color: muted }}>Authorised Signatory</div></div>
        </div>
      </div>
    </div>
  )
}

// ─── BOXED — the whole page in a border, coloured table header, tinted totals box ───
const BoxedTemplate = ({ invoice, logo, signature, pageHeight }) => {
  const v = invoiceView(invoice)
  const { s, b, cur } = v
  const accent = v.accent === '#18181b' ? '#1e3a8a' : v.accent   // navy unless the company picked a colour
  const ink = '#1f2937', muted = '#6b7280', line = '#4b5563', soft = '#9ca3af'
  const cellL = { borderLeft: `1px solid ${line}` }
  const infoRow = (k, val) => val ? (
    <div style={{ display: 'flex', fontSize: 11, lineHeight: '18px' }}>
      <span style={{ width: 120, color: muted }}>{k}</span><span style={{ fontWeight: 600 }}>: {val}</span>
    </div>
  ) : null
  const th = { padding: '9px 8px', fontSize: 11.5, fontWeight: 700, color: '#fff', background: accent }
  const td = { padding: '9px 8px', fontSize: 11.5, color: ink, borderTop: `1px solid ${line}`, verticalAlign: 'top' }
  const boxRow = (k, val, bold) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 10px', fontSize: 12, fontWeight: bold ? 700 : 600, color: '#111827' }}>
      <span>{k}</span><span style={{ fontVariantNumeric: 'tabular-nums' }}>{val}</span>
    </div>
  )
  return (
    <div style={{ width: 794, minHeight: pageHeight, background: '#fff', padding: '34px 36px', boxSizing: 'border-box', fontFamily: INVOICE_FONT, color: ink, position: 'relative', display: 'flex' }}>
      {invoice.status === 'cancelled' && <Cancelled />}
      <div style={{ flex: 1, border: `1.5px solid ${line}`, display: 'flex', flexDirection: 'column' }}>
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 14px 12px', borderBottom: `1px solid ${line}` }}>
          <div>
            {logo && <img src={logo} alt="" style={{ maxHeight: 54, maxWidth: 200, objectFit: 'contain', display: 'block', marginBottom: 8 }} />}
            <div style={{ fontSize: 17, fontWeight: 700, color: '#111827' }}>{s.name}</div>
            <div style={{ fontSize: 10.5, color: '#374151', lineHeight: 1.45, marginTop: 3 }}>
              {v.addr(s.address).map((l, i) => <div key={i}>{l}</div>)}
              {s.gstin && <div>GSTIN : {s.gstin}{s.pan ? ` · PAN : ${s.pan}` : ''}</div>}
              {v.contact && <div>{v.contact}</div>}
            </div>
          </div>
          <div style={{ fontSize: v.isExport ? 34 : 44, color: accent, letterSpacing: 1, textAlign: 'right', lineHeight: 1.05 }}>
            {v.isExport ? <>EXPORT<br />INVOICE</> : !v.noTax && s.gstin ? <>TAX INVOICE</> : 'INVOICE'}
          </div>
        </div>

        {/* Details */}
        <div style={{ display: 'flex', borderBottom: `1px solid ${line}` }}>
          <div style={{ flex: 1, padding: '8px 12px', borderRight: `1px solid ${line}` }}>
            {infoRow('Invoice#', invoice.invoiceNumber || '— (on save)')}
            {infoRow('Invoice Date', fmtDate(invoice.invoiceDate))}
            {infoRow('Terms', v.terms)}
            {infoRow('Due Date', invoice.dueDate ? fmtDate(invoice.dueDate) : '')}
          </div>
          <div style={{ flex: 1, padding: '8px 12px' }}>
            {infoRow('Place of Supply', invoice.placeOfSupply)}
            {infoRow('Period', v.period)}
            {v.isExport && infoRow('LUT', invoice.exportUnderLut ? (s.lutNumber || 'Under LUT') : '')}
          </div>
        </div>

        {/* Bill to + supply details */}
        <div style={{ display: 'flex', borderBottom: `1px solid ${line}` }}>
          <div style={{ flex: 1, borderRight: `1px solid ${line}` }}>
            <div style={{ background: '#f3f4f6', borderBottom: `1px solid ${line}`, padding: '4px 12px', fontSize: 11, fontWeight: 700 }}>Bill To</div>
            <div style={{ padding: '8px 12px 10px' }}>
              <div style={{ fontSize: 13.5, fontWeight: 700, color: '#111827' }}>{b.legalName}</div>
              <div style={{ fontSize: 11, color: '#374151', lineHeight: 1.5 }}>
                {v.addr(b.address).map((l, i) => <div key={i}>{l}</div>)}
                {b.gstin && <div>GSTIN : {b.gstin}</div>}
                {!b.gstin && b.pan && <div>{b.type === 'international' ? 'Tax ID' : 'PAN'}: {b.pan}</div>}
              </div>
            </div>
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ background: '#f3f4f6', borderBottom: `1px solid ${line}`, padding: '4px 12px', fontSize: 11, fontWeight: 700 }}>{v.isExport ? 'Export of Services' : 'Supply Details'}</div>
            <div style={{ padding: '8px 12px 10px', fontSize: 11, color: '#374151', lineHeight: 1.6 }}>
              {v.isExport
                ? <div>{invoice.exportUnderLut ? 'Supply meant for export under LUT without payment of IGST.' : 'Supply meant for export with payment of IGST.'}</div>
                : v.noTax ? <div>International supply of services — IGST @ 0%</div>
                : <div>{invoice.supplyType === 'intra' ? 'Intra-state supply — CGST + SGST' : 'Inter-state supply — IGST'}</div>}
              {b.address?.stateCode && <div>State code: {b.address.stateCode}</div>}
              {b.contactPerson && <div>Attn: {b.contactPerson}</div>}
            </div>
          </div>
        </div>

        {/* Items */}
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th style={{ ...th, width: 26, textAlign: 'left' }}>#</th>
              <th style={{ ...th, textAlign: 'left', ...cellL }}>Item &amp; Description</th>
              <th style={{ ...th, width: 60, textAlign: 'left', ...cellL }}>SAC</th>
              <th style={{ ...th, width: 60, textAlign: 'right', ...cellL }}>Qty</th>
              <th style={{ ...th, width: 96, textAlign: 'right', ...cellL }}>Rate</th>
              <th style={{ ...th, width: 116, textAlign: 'right', ...cellL }}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {v.items.map((it, i) => (
              <tr key={i}>
                <td style={td}>{i + 1}</td>
                <td style={{ ...td, ...cellL }}>
                  <div style={{ fontSize: 12.5 }}>{it.title}</div>
                  {it.details && <div style={{ color: muted, fontSize: 10.5, whiteSpace: 'pre-wrap', marginTop: 2 }}>{it.details}</div>}
                </td>
                <td style={{ ...td, ...cellL }}>{it.sac}</td>
                <td style={{ ...td, textAlign: 'right', ...cellL }}>{round2(it.qty).toFixed(2)}<div>{it.unit}</div></td>
                <td style={{ ...td, textAlign: 'right', ...cellL }}>{money(it.rate, cur)}</td>
                <td style={{ ...td, textAlign: 'right', ...cellL }}>{money(it.amount, cur)}</td>
              </tr>
            ))}
            <tr>
              <td colSpan={5} style={{ ...td, textAlign: 'right', fontWeight: 700 }}>Sub Total</td>
              <td style={{ ...td, textAlign: 'right', ...cellL }}>{money(invoice.subtotal, cur)}</td>
            </tr>
          </tbody>
        </table>

        {/* Notes + tax box */}
        <div style={{ display: 'flex', borderTop: `1px solid ${line}` }}>
          <div style={{ flex: 1, padding: '12px 12px', fontSize: 11, color: '#374151', lineHeight: 1.55 }}>
            <div style={{ fontWeight: 600, color: '#111827' }}>{amountInWords(invoice.total, cur)}</div>
            {invoice.notes && <div style={{ marginTop: 12, whiteSpace: 'pre-wrap' }}>{invoice.notes}</div>}
            {termsWithPayment(invoice) && <div style={{ marginTop: 12 }}><div style={{ color: muted }}>Terms &amp; Conditions</div><div style={{ whiteSpace: 'pre-wrap' }}>{termsWithPayment(invoice)}</div></div>}
          </div>
          <div style={{ width: 300, background: tint(accent, 0.22), borderLeft: `1px solid ${line}`, borderBottom: `1px solid ${line}`, padding: '6px 0', alignSelf: 'flex-start' }}>
            {!v.noTax && invoice.gstRate > 0 && !(v.isExport && invoice.exportUnderLut) && boxRow('Tax Rate', `${round2(invoice.gstRate).toFixed(2)}%`)}
            {v.taxRows.map(([k, val]) => <React.Fragment key={k}>{boxRow(k, money(val, cur))}</React.Fragment>)}
            {boxRow('Total', money(invoice.total, cur))}
            {paidSoFar(invoice) > 0 && invoice.status !== 'cancelled' && boxRow('Payment Made', `(-)${money(paidSoFar(invoice), cur)}`)}
            {boxRow('Balance Due', money(v.due, cur), true)}
          </div>
        </div>

        {/* Bank + signature */}
        <div style={{ marginTop: 'auto', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', padding: '16px 12px 14px', gap: 16 }}>
          <div style={{ fontSize: 10.5, color: '#374151', lineHeight: 1.55 }}>
            {hasBank(s.bank) && <><div style={{ fontWeight: 700, color: '#111827', marginBottom: 2 }}>Payment details</div><BankLines bank={s.bank} strong="#111827" intl={isIntlInvoice(invoice)} arn={arnOf(s)} purposeCode={s.purposeCode} /></>}
          </div>
          <div style={{ textAlign: 'center', minWidth: 200, fontSize: 11 }}>
            <div style={{ color: muted, marginBottom: signature ? 4 : 40 }}>For {s.name}</div>
            {signature && <img src={signature} alt="" style={{ maxHeight: 60, maxWidth: 200, objectFit: 'contain', display: 'block', margin: '0 auto 4px' }} />}
            <div style={{ borderTop: `1px solid ${soft}`, paddingTop: 5 }}>{s.signatory && <div style={{ fontWeight: 600 }}>{s.signatory}</div>}<div style={{ color: muted }}>Authorised Signatory</div></div>
          </div>
        </div>
      </div>
    </div>
  )
}

// "01/09/2026"
const fmtDateDMY = (iso) => {
  if (!iso) return ''
  const [y, m, d] = String(iso).split('-')
  return `${d}/${m}/${y}`
}
// 1234567.5 → "12,34,567.50" (no currency sign)
const num2 = (n, cur = 'INR') =>
  (Number(n) || 0).toLocaleString(cur === 'INR' ? 'en-IN' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
// "Rupees One Lakh Thirty Four … Only" → "Indian Rupee One Lakh Thirty-Four … Only"
const gstWords = (amount, cur) => amountInWords(amount, cur)
  .replace(/^Rupees /, 'Indian Rupee ')
  .replace(/\b(Twenty|Thirty|Forty|Fifty|Sixty|Seventy|Eighty|Ninety) (One|Two|Three|Four|Five|Six|Seven|Eight|Nine)\b/g, '$1-$2')

// ─── GST STANDARD — bordered page, CGST/SGST columns per line, signature box ───
const GstTemplate = ({ invoice, logo, signature, pageHeight }) => {
  const v = invoiceView(invoice)
  const { s, b, cur } = v
  const ink = '#000', muted = '#333', line = '#9a9a9a', head = '#f2f2f2'   // Zoho-style: black text, dark-grey labels
  const font = INVOICE_FONT
  const noTax = v.noTax // international: one IGST column at 0% (no CGST / SGST)
  const split = !noTax && invoice.supplyType === 'intra'
  const rate = noTax || (v.isExport && invoice.exportUnderLut) ? 0 : Number(invoice.gstRate) || 0
  const half = round2(rate / 2)
  const paid = Number(invoice.amountPaid) || 0
  const withheld = Number(invoice.amountWithheld) || 0
  const balance = invoice.status === 'cancelled' ? 0 : round2(Math.max(0, invoice.total - paid - withheld))
  const B = (x) => `1px solid ${x || line}`

  const info = (k, val) => (
    <div style={{ display: 'flex', fontSize: 13, lineHeight: '19px' }}>
      <span style={{ width: 175, color: muted, flexShrink: 0 }}>{k}</span><span style={{ fontWeight: 700 }}>: {val}</span>
    </div>
  )
  const bar = (label) => <div style={{ background: head, borderBottom: B(), padding: '3px 6px', fontSize: 12, fontWeight: 700 }}>{label}</div>
  const th = { background: head, fontSize: 11.5, fontWeight: 700, padding: '4px 6px', borderLeft: B(), borderBottom: B(), verticalAlign: 'bottom' }
  const td = { fontSize: 12, padding: '5px 6px', borderLeft: B(), verticalAlign: 'top' }
  const sumRow = (k, val, opt = {}) => (
    <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '2px 8px', fontSize: opt.big ? 12 : 11, fontWeight: opt.bold ? 700 : 400, color: opt.red ? '#d32f2f' : ink }}>
      <span style={{ textAlign: 'right' }}>{k}</span><span style={{ width: 150, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{val}</span>
    </div>
  )
  const taxLabel = (name, r) => `${name}${r} (${r}%)`
  // "Bhopal Madhya Pradesh 462038" — as on the GST invoice format
  const sellerAddr = [s.address?.line1, s.address?.line2, [s.address?.city, s.address?.state, s.address?.pincode].filter(Boolean).join(' ')].filter(x => x && String(x).trim())
  const buyerAddr = (a = {}) => [a.line1, a.line2, a.city, `${a.pincode || ''} ${a.state || ''}`.trim(), a.country].filter(x => x && String(x).trim())

  return (
    <div style={{ width: 794, minHeight: pageHeight, background: '#fff', color: ink, fontFamily: font, padding: '54px 52px 40px', boxSizing: 'border-box', position: 'relative', display: 'flex', flexDirection: 'column' }}>
      {invoice.status === 'cancelled' && <Cancelled />}
      <div style={{ flex: 1, border: B(), display: 'flex', flexDirection: 'column' }}>
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'flex-start', padding: '8px 8px 6px', borderBottom: B(), minHeight: 150 }}>
          {logo && <img src={logo} alt="" style={{ width: 140, maxHeight: 150, objectFit: 'contain', marginRight: 16, flexShrink: 0 }} />}
          <div style={{ flex: 1, paddingTop: logo ? 10 : 6 }}>
            <div style={{ fontSize: 17, fontWeight: 700 }}>{s.name}</div>
            {/* same size as Banking Details */}
            <div style={{ fontSize: 13, lineHeight: '18px', marginTop: 4 }}>
              {sellerAddr.map((l, i) => <div key={i}>{l}</div>)}
              {s.address?.country && s.address.country === 'India' && <div>India</div>}
              {s.gstin && <div>GSTIN : {s.gstin}</div>}
              {s.phone && <div>Phone : {fmtPhone(s.phone)}</div>}
              {s.email && <div>Email : {s.email}</div>}
              {s.website && <div>{s.website}</div>}
            </div>
          </div>
          <div style={{ alignSelf: 'flex-end', fontSize: 28, fontWeight: 400, letterSpacing: 0.3, whiteSpace: 'nowrap' }}>
            {v.isExport ? 'EXPORT INVOICE' : v.noTax ? 'INVOICE' : s.gstin ? 'TAX INVOICE' : 'INVOICE'}
          </div>
        </div>

        {/* Invoice details */}
        <div style={{ display: 'flex', borderBottom: B(), minHeight: 78 }}>
          <div style={{ flex: 1, padding: '4px 6px', borderRight: B() }}>
            {info('Invoice Number', invoice.invoiceNumber || '— (on save)')}
            {info('Invoice Date', fmtDateDMY(invoice.invoiceDate))}
            {info('Terms', v.terms)}
            {invoice.dueDate && info('Due Date', fmtDateDMY(invoice.dueDate))}
          </div>
          <div style={{ flex: 1, padding: '4px 6px' }}>
            {invoice.placeOfSupply && info('Place Of Supply', invoice.placeOfSupply)}
            {v.isExport && invoice.exportUnderLut && s.lutNumber && s.lutNumber !== arnOf(s) && info('LUT', s.lutNumber)}
          </div>
        </div>

        {/* Bill to / Ship to */}
        <div style={{ display: 'flex', borderBottom: B() }}>
          <div style={{ flex: 1, borderRight: B() }}>
            {bar('Bill To')}
            <div style={{ padding: '6px 6px 10px', fontSize: 13, lineHeight: '18px' }}>
              <div style={{ fontSize: 14.5, fontWeight: 700 }}>{b.legalName}</div>
              {buyerAddr(b.address).map((l, i) => <div key={i}>{l}</div>)}
              {b.gstin && <div>GSTIN : {b.gstin}</div>}
              {!b.gstin && b.pan && <div>{b.type === 'international' ? 'Tax ID' : 'PAN'} : {b.pan}</div>}
            </div>
          </div>
          <div style={{ flex: 1 }}>
            {bar('Ship To')}
            <div style={{ padding: '6px 6px 10px', fontSize: 13, lineHeight: '18px' }}>
              {buyerAddr(b.address).map((l, i) => <div key={i}>{l}</div>)}
            </div>
          </div>
        </div>

        {/* Subject */}
        {invoice.subject && (
          <div style={{ padding: '10px 10px 12px', fontSize: 13, borderBottom: B() }}>
            <div style={{ color: muted, marginBottom: 10 }}>Subject :</div>
            <div style={{ whiteSpace: 'pre-wrap' }}>{invoice.subject}</div>
          </div>
        )}
        {v.isExport && (
          <div style={{ padding: '6px 10px', fontSize: 10.5, borderBottom: B(), color: muted }}>
            {invoice.exportUnderLut ? 'Supply meant for export under LUT without payment of IGST.' : 'Supply meant for export with payment of IGST.'}
          </div>
        )}

        {/* Items */}
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th rowSpan={2} style={{ ...th, borderLeft: 'none', width: 22, textAlign: 'center' }}>#</th>
              <th rowSpan={2} style={{ ...th, textAlign: 'left' }}>Item &amp; Description</th>
              <th rowSpan={2} style={{ ...th, width: 56, textAlign: 'left' }}>HSN<br />/SAC</th>
              <th rowSpan={2} style={{ ...th, width: 62, textAlign: 'right' }}>Qty</th>
              <th rowSpan={2} style={{ ...th, width: 66, textAlign: 'right' }}>Rate</th>
              {split
                ? <><th colSpan={2} style={{ ...th, textAlign: 'center' }}>CGST</th><th colSpan={2} style={{ ...th, textAlign: 'center' }}>SGST</th></>
                : <th colSpan={2} style={{ ...th, textAlign: 'center' }}>IGST</th>}
              <th rowSpan={2} style={{ ...th, width: 82, textAlign: 'right' }}>Amount</th>
            </tr>
            <tr>
              {(split ? [0, 1] : [0]).map(k => (
                <React.Fragment key={k}>
                  <th style={{ ...th, width: 40, textAlign: 'right' }}>%</th>
                  <th style={{ ...th, width: 70, textAlign: 'right' }}>Amt</th>
                </React.Fragment>
              ))}
            </tr>
          </thead>
          <tbody>
            {v.items.map((it, i) => {
              const tax = split ? round2(it.amount * half / 100) : round2(it.amount * rate / 100)
              // A line across the table between one item (person) and the next
              const tdi = i > 0 ? { ...td, borderTop: B() } : td
              return (
                <tr key={i}>
                  <td style={{ ...tdi, borderLeft: 'none', textAlign: 'center' }}>{i + 1}</td>
                  <td style={{ ...tdi, fontSize: 13, lineHeight: '18px' }}>{it.title}{it.details && <div style={{ whiteSpace: 'pre-wrap' }}>{it.details}</div>}</td>
                  <td style={tdi}>{it.sac}</td>
                  <td style={{ ...tdi, textAlign: 'right' }}>{round2(it.qty).toFixed(2)}<div>{it.unit === 'Days' ? 'Day' : it.unit}</div></td>
                  <td style={{ ...tdi, textAlign: 'right' }}>{num2(it.rate, cur)}</td>
                  {(split ? [half, half] : [rate]).map((r, k) => (
                    <React.Fragment key={k}>
                      <td style={{ ...tdi, textAlign: 'right' }}>{r}%</td>
                      <td style={{ ...tdi, textAlign: 'right' }}>{num2(tax, cur)}</td>
                    </React.Fragment>
                  ))}
                  <td style={{ ...tdi, textAlign: 'right' }}>{num2(it.amount, cur)}</td>
                </tr>
              )
            })}
            {/* Spacer under the items: one cell per column so every column line runs down to the bottom line */}
            <tr>
              {Array.from({ length: split ? 10 : 8 }, (_, k) => (
                <td key={k} style={{ borderBottom: B(), borderLeft: k === 0 ? 'none' : B(), height: 10, padding: 0 }} />
              ))}
            </tr>
          </tbody>
        </table>

        {/* Words + bank | totals + signature */}
        <div style={{ display: 'flex', alignItems: 'flex-start' }}>
          <div style={{ flex: 1, padding: '12px 8px', fontSize: 13, lineHeight: '18px' }}>
            <div>Total In Words</div>
            <div style={{ fontWeight: 700, fontStyle: 'italic', lineHeight: '18px', marginBottom: 14 }}>{gstWords(invoice.total, cur)}</div>
            {hasBank(s.bank) && (
              <div style={{ fontSize: 13, lineHeight: '18px' }}>
                <div style={{ fontWeight: 700, fontStyle: 'italic', textDecoration: 'underline', marginBottom: 2 }}>Banking Details:</div>
                {s.bank.accountName && <div>Name: {s.bank.accountName.toUpperCase()}</div>}
                {s.bank.bankName && <div>Bank: {s.bank.bankName}</div>}
                {s.bank.accountNumber && <div>A/c number: {s.bank.accountNumber}</div>}
                {s.bank.ifsc && <div>IFSC code: {s.bank.ifsc}</div>}
                {isIntlInvoice(invoice) && s.bank.swift && <div>SWIFT Code: {s.bank.swift}</div>}
                {s.bank.upi && <div>UPI: {s.bank.upi}</div>}
                {isIntlInvoice(invoice) && arnOf(s) && <div>ARN: {arnOf(s)}</div>}
                {isIntlInvoice(invoice) && s.purposeCode && <div>Purpose Code: {s.purposeCode}</div>}
              </div>
            )}
            {invoice.notes && <div style={{ marginTop: 14, whiteSpace: 'pre-wrap' }}>{invoice.notes}</div>}
          </div>
          {/* Only as tall as the totals + signature, so its left line stops under the signature */}
          <div style={{ width: 350, borderLeft: B(), alignSelf: 'flex-start' }}>
            <div style={{ padding: '6px 0', borderBottom: B() }}>
              {sumRow('Sub Total', num2(invoice.subtotal, cur))}
              {split && rate > 0 && <>{sumRow(taxLabel('CGST', half), num2(invoice.cgst, cur))}{sumRow(taxLabel('SGST', half), num2(invoice.sgst, cur))}</>}
              {!split && rate > 0 && sumRow(taxLabel('IGST', rate), num2(invoice.igst, cur))}
              {noTax && sumRow(taxLabel('IGST', 0), num2(0, cur))}
              {!noTax && v.isExport && invoice.exportUnderLut && sumRow('IGST (LUT)', num2(0, cur))}
              {sumRow('Total', money(invoice.total, cur), { bold: true })}
              {paid > 0 && sumRow('Payment Made', `(-) ${num2(paid, cur)}`, { red: true })}
              {withheld > 0 && sumRow('Amount Withheld', `(-) ${num2(withheld, cur)}`, { red: true })}
              {sumRow('Balance Due', money(balance, cur), { bold: true, big: true })}
            </div>
            {/* One line between the totals and the signature (the totals' bottom line) */}
            <div style={{ borderBottom: B(), textAlign: 'center', padding: '6px 8px 8px', fontSize: 11 }}>
              <div>For {s.name}</div>
              {/* Smaller signature → shorter box, so the terms start higher */}
              <div style={{ height: 58, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                {signature && <img src={signature} alt="" style={{ maxHeight: 52, maxWidth: 150, objectFit: 'contain' }} />}
              </div>
              {s.signatory && <div style={{ fontWeight: 600 }}>{s.signatory}</div>}
              <div>Authorized Signature</div>
            </div>
          </div>
        </div>
        {/* Terms & Conditions: on the left, below the level of the line under "Authorized Signature"
            (that line isn't drawn across). Kept clear of the 350px signature column, so the space
            under the signature stays empty */}
        {/* Black text, a little larger, left side only (the space under the signature stays empty) */}
        <div style={{ flex: 1, padding: '12px 358px 12px 8px', fontSize: 12.5, lineHeight: '17px', textAlign: 'left' }}>
          {termsWithPayment(invoice) && (
            <div style={{ whiteSpace: 'pre-wrap', color: '#000' }}>
              <div style={{ color: '#000', marginBottom: 2 }}>Terms &amp; Conditions</div>
              {termsWithPayment(invoice)}
            </div>
          )}
        </div>
      </div>
      <div style={{ position: 'absolute', right: 52, bottom: 16, fontSize: 10, color: muted }}>1</div>
    </div>
  )
}

// The printed invoice — draws the chosen template
export const InvoiceDocument = ({ invoice, logo, signature = '', pageHeight = 1123 }) => {
  const t = templateOf(invoice)
  const props = { invoice, logo, signature, pageHeight }
  if (t === 'gst') return <GstTemplate {...props} />
  if (t === 'classic') return <ClassicTemplate {...props} />
  if (t === 'boxed') return <BoxedTemplate {...props} />
  return <ModernTemplate {...props} />
}

// Small sketch of each template for the picker
const TemplateThumb = ({ id, accent }) => {
  const a = accent && accent !== '#18181b' ? accent : (id === 'boxed' ? '#1e3a8a' : id === 'classic' ? '#e06666' : '#4338ca')
  const bar = (w, h = 3, c = '#d4d4d8', mt = 3) => <div style={{ width: w, height: h, background: c, borderRadius: 1, marginTop: mt }} />
  if (id === 'gst') return (
    <div style={{ padding: 6 }}>
      <div style={{ border: '1px solid #9a9a9a', height: 92, boxSizing: 'border-box' }}>
        <div style={{ display: 'flex', gap: 4, padding: 3, borderBottom: '1px solid #9a9a9a' }}>
          <div style={{ width: 14, height: 14, background: a, borderRadius: 2 }} /><div style={{ flex: 1 }}>{bar(26, 3, '#18181b', 0)}{bar(20, 2)}</div>{bar(26, 4, '#333', 10)}
        </div>
        <div style={{ display: 'flex' }}><div style={{ flex: 1, borderRight: '1px solid #9a9a9a', padding: 2 }}>{bar('70%', 2, '#999', 1)}{bar('60%', 2, '#999')}</div><div style={{ flex: 1 }} /></div>
        {bar('100%', 4, '#e5e5e5', 0)}
        <div style={{ display: 'flex', gap: 2, padding: '0 2px' }}>{[30, 10, 8, 8, 8, 8, 8, 12].map((w, i) => <div key={i} style={{ flex: w, height: 6, background: '#eee', marginTop: 2 }} />)}</div>
        <div style={{ display: 'flex', marginTop: 4 }}><div style={{ flex: 1, padding: 2 }}>{bar('80%', 2, '#999', 1)}{bar('60%', 2, '#999')}</div>
          <div style={{ width: '46%', borderLeft: '1px solid #9a9a9a', padding: 2 }}>{bar('100%', 2, '#ccc', 1)}{bar('100%', 2, '#d32f2f')}{bar('100%', 3, '#18181b')}<div style={{ height: 10, borderTop: '1px solid #9a9a9a', marginTop: 3, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><div style={{ width: 20, height: 2, background: '#1e3a8a', transform: 'rotate(-12deg)' }} /></div></div>
        </div>
      </div>
    </div>
  )
  if (id === 'classic') return (
    <div style={{ padding: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <div><div style={{ width: 14, height: 14, borderRadius: '50%', background: a }} />{bar(28, 3, '#71717a')}</div>
        {bar(34, 6, '#27272a', 0)}
      </div>
      {bar('100%', 1, '#d4d4d8', 6)}{bar('60%')}{bar('50%')}
      {bar('100%', 5, '#ececec', 5)}{bar('40%')}
      {bar('100%', 5, '#ececec', 6)}{bar('100%', 2)}{bar('100%', 2)}
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>{bar('45%', 10, '#f4f4f5', 4)}</div>
    </div>
  )
  if (id === 'boxed') return (
    <div style={{ padding: 6 }}>
      <div style={{ border: '1px solid #6b7280', padding: 4, height: 92, boxSizing: 'border-box' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>{bar(30, 3, '#111827', 0)}{bar(30, 6, a, 0)}</div>
        {bar('100%', 1, '#6b7280', 5)}
        <div style={{ display: 'flex', gap: 3 }}>{bar('50%', 10, '#f3f4f6')}{bar('50%', 10, '#f3f4f6')}</div>
        {bar('100%', 6, a, 4)}{bar('100%', 2)}{bar('100%', 2)}
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>{bar('45%', 12, tint(a, 0.3), 4)}</div>
      </div>
    </div>
  )
  return (
    <div style={{ padding: 0 }}>
      {bar('100%', 4, a, 0)}
      <div style={{ padding: '6px 8px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>{bar(26, 4, '#18181b', 0)}{bar(30, 5, a, 0)}</div>
        <div style={{ height: 14, background: '#fafafa', border: '1px solid #ececec', borderRadius: 3, marginTop: 6 }} />
        {bar('100%', 3, '#f4f4f5', 6)}<div style={{ height: 1, background: a }} />{bar('100%', 2)}{bar('100%', 2)}
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>{bar('40%', 3, '#d4d4d8', 5)}</div>
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>{bar('40%', 2, a, 2)}</div>
      </div>
    </div>
  )
}

export const TemplatePicker = ({ value, onChange, accent, disabled }) => (
  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10 }}>
    {TEMPLATES.map(t => {
      const on = (value || 'modern') === t.id
      return (
        <button key={t.id} type="button" disabled={disabled} onClick={() => onChange(t.id)} aria-pressed={on}
          style={{ textAlign: 'left', padding: 0, borderRadius: 10, border: on ? '2px solid #4f46e5' : '1px solid #e2e8f0', background: '#fff', cursor: disabled ? 'not-allowed' : 'pointer', overflow: 'hidden', font: 'inherit', boxShadow: on ? '0 0 0 3px rgba(79,70,229,0.14)' : 'none' }}>
          <div style={{ height: 104, background: '#fff', borderBottom: '1px solid #f1f1f1', overflow: 'hidden' }}>
            <TemplateThumb id={t.id} accent={accent} />
          </div>
          <div style={{ padding: '7px 9px' }}>
            <div style={{ fontSize: 12.5, fontWeight: 600, color: on ? '#4338ca' : '#0f172a' }}>{on ? '✓ ' : ''}{t.name}</div>
            <div style={{ fontSize: 10.5, color: '#9ca3af' }}>{t.hint}</div>
          </div>
        </button>
      )
    })}
  </div>
)

// ─── Save an invoice as a PDF file ───
export const downloadInvoicePdf = async (invoice, logo, signature = '') => {
  let html2pdf
  try {
    html2pdf = (await import('html2pdf.js')).default
  } catch (e) {
    throw new Error('PDF download needs the html2pdf.js package — run: npm i html2pdf.js')
  }
  const host = document.createElement('div')
  host.style.cssText = 'position:fixed;left:-10000px;top:0;width:794px;background:#fff;z-index:-1'
  document.body.appendChild(host)
  const root = createRoot(host)
  try {
    // a little under A4's 1123px so a one-page invoice doesn't spill onto a blank 2nd page
    await waitForInvoiceFont()
    flushSync(() => root.render(<InvoiceDocument invoice={invoice} logo={logo} signature={signature} pageHeight={1110} />))
    // wait for the logo to load
    await Promise.all([...host.querySelectorAll('img')].map(img => (img.complete ? null : new Promise(r => { img.onload = r; img.onerror = r }))))
    const safe = String(invoice.invoiceNumber || 'invoice').replace(/[^A-Za-z0-9-]+/g, '_')
    await html2pdf().set({
      margin: 0,
      filename: `${safe}.pdf`,
      image: { type: 'jpeg', quality: 0.98 },
      html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff' },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
      pagebreak: { mode: ['css', 'legacy'] },
    }).from(host.firstChild).save()
  } finally {
    root.unmount()
    host.remove()
  }
}

// Shared look for the popup and the page
const STYLES = `
  @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@500;600&display=swap');
  .iv-root, .iv-overlay { font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif; color: #0f172a; }
  .iv-root *, .iv-overlay * { box-sizing: border-box; }
  .iv-mono { font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace; }
  @keyframes ivFade { from { opacity: 0 } to { opacity: 1 } }
  @keyframes ivPop { from { opacity: 0; transform: translateY(8px) scale(0.98) } to { opacity: 1; transform: none } }
  .iv-overlay {
    position: fixed; inset: 0; z-index: 1000; display: flex; align-items: center; justify-content: center;
    padding: clamp(8px, 3vw, 28px); background: rgba(15,23,42,0.45);
    backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); animation: ivFade 0.15s ease-out;
  }
  .iv-modal {
    background: #fff; border-radius: 20px; width: 100%; max-width: 1000px; max-height: min(92vh, 960px);
    display: flex; flex-direction: column; overflow: hidden; border: 1px solid #e2e8f0;
    box-shadow: 0 30px 80px rgba(15,23,42,0.28); animation: ivPop 0.18s ease-out;
  }
  .iv-mhead {
    padding: 18px 24px; border-bottom: 1px solid #e2e8f0; display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-shrink: 0;
    background: linear-gradient(135deg, #f8fafc 0%, #eef2ff 100%);
  }
  .iv-mtitle { font-size: 18px; font-weight: 700; letter-spacing: -0.3px; color: #0f172a; }
  .iv-msub { font-size: 13px; color: #64748b; margin-top: 3px; }
  .iv-x { width: 36px; height: 36px; flex-shrink: 0; border: 1px solid #e2e8f0; background: #fff; font-size: 20px; color: #64748b; cursor: pointer; line-height: 1; border-radius: 10px; }
  .iv-x:hover { background: #f8fafc; color: #0f172a; }
  .iv-tabs { display: inline-flex; gap: 2px; background: #f1f5f9; border: 1px solid #e2e8f0; border-radius: 10px; padding: 3px; }
  .iv-tab { border: none; background: transparent; padding: 7px 15px; border-radius: 8px; font: inherit; font-size: 13px; font-weight: 500; color: #64748b; cursor: pointer; }
  .iv-tab.on { background: #fff; color: #4338ca; font-weight: 600; box-shadow: 0 1px 2px rgba(15,23,42,0.08); }
  .iv-mbody { padding: 4px 24px 20px; overflow-y: auto; flex: 1; min-height: 0; }
  .iv-mfoot { padding: 14px 24px; border-top: 1px solid #f1f5f9; background: #f8fafc; display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; flex-shrink: 0; }
  .iv-section {
    font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: #4338ca;
    margin: 22px 0 12px; display: flex; justify-content: space-between; align-items: center; gap: 10px;
  }
  .iv-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px 16px; }
  .iv-field { display: flex; flex-direction: column; min-width: 0; }
  .iv-field.span2 { grid-column: span 2; }
  .iv-field label { font-size: 12.5px; font-weight: 600; color: #475569; margin-bottom: 6px; }
  .iv-input, .iv-select, .iv-textarea {
    font: inherit; font-size: 13.5px; color: #0f172a; border: 1px solid #e2e8f0; border-radius: 10px; padding: 9px 12px;
    background: #f8fafc; outline: none; width: 100%; transition: border-color 0.13s, box-shadow 0.13s, background 0.13s;
  }
  .iv-input:focus, .iv-select:focus, .iv-textarea:focus { border-color: #4f46e5; background: #fff; box-shadow: 0 0 0 3px rgba(79,70,229,0.14); }
  .iv-input:disabled, .iv-select:disabled, .iv-textarea:disabled { color: #64748b; }
  .iv-textarea { resize: vertical; min-height: 56px; }
  .iv-fxbox { border: 1px solid #e2e8f0; background: #f8fafc; border-radius: 10px; padding: 10px 12px; display: flex; flex-direction: column; gap: 5px; font-size: 12.5px; color: #475569; }
  .iv-fxbox > div { display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
  .iv-fxbox b { color: #0f172a; font-variant-numeric: tabular-nums; }
  .iv-fxbox .neg b { color: #dc2626; } .iv-fxbox .pos b { color: #047857; }
  .iv-hint { font-size: 11.5px; color: #94a3b8; margin-top: 5px; }
  .iv-wd { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 18px; padding: 12px 14px; border: 1px solid #e0e7ff; background: #f5f7ff; border-radius: 12px; }
  .iv-wd label { font-size: 12.5px; font-weight: 600; color: #475569; }
  .iv-wd .iv-input { width: 90px; background: #fff; }
  .iv-hint a { color: #4338ca; font-weight: 600; }
  .iv-link { border: none; background: none; color: #4338ca; font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; padding: 0; text-transform: none; letter-spacing: 0; }
  .iv-link:hover { text-decoration: underline; }
  .iv-items { width: 100%; border-collapse: collapse; }
  .iv-items th { font-size: 11.5px; font-weight: 700; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.7px; text-align: left; padding: 0 6px 8px; }
  .iv-items td { padding: 4px 6px; vertical-align: top; }
  .iv-items .num { text-align: right; }
  .iv-amt { padding-top: 11px !important; font-weight: 700; font-size: 13.5px; text-align: right; white-space: nowrap; }
  .iv-del { border: none; background: none; color: #cbd5e1; font-size: 20px; cursor: pointer; padding: 6px 2px; }
  .iv-del:hover { color: #e11d48; }
  .iv-sum { margin-left: auto; width: 320px; max-width: 100%; margin-top: 14px; font-size: 13.5px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 14px; padding: 10px 16px; }
  .iv-sum div { display: flex; justify-content: space-between; padding: 4px 0; color: #475569; }
  .iv-sum .tot { border-top: 2px solid #4338ca; margin-top: 6px; padding-top: 9px; font-weight: 800; font-size: 16px; color: #0f172a; }
  .iv-badge { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; padding: 3px 11px; border-radius: 999px; border: 1px solid; white-space: nowrap; }
  .iv-badge.intra { background: #ecfdf5; color: #047857; border-color: #a7f3d0; }
  .iv-badge.inter { background: #eef2ff; color: #4338ca; border-color: #c7d2fe; }
  .iv-badge.export { background: #f0f9ff; color: #0369a1; border-color: #bae6fd; }
  .iv-badge.issued { background: #fffbeb; color: #b45309; border-color: #fde68a; }
  .iv-badge.overdue { background: #fff1f2; color: #e11d48; border-color: #fecdd3; }
  .iv-badge.paid { background: #ecfdf5; color: #047857; border-color: #a7f3d0; }
  .iv-badge.cancelled { background: #f1f5f9; color: #64748b; border-color: #e2e8f0; }
  .iv-badge.draft { background: #f5f3ff; color: #6d28d9; border-color: #ddd6fe; }
  .iv-badge.partial { background: #eff6ff; color: #1d4ed8; border-color: #bfdbfe; }
  .iv-tchip { display: inline-flex; align-items: center; font-size: 11.5px; font-weight: 600; padding: 2px 9px; border-radius: 999px; border: 1px solid; white-space: nowrap; }
  .iv-tchip.early { background: #ecfdf5; color: #047857; border-color: #a7f3d0; }
  .iv-tchip.ontime { background: #f0f9ff; color: #0369a1; border-color: #bae6fd; }
  .iv-tchip.late { background: #fff7ed; color: #c2410c; border-color: #fed7aa; }
  .iv-tchip.overdue { background: #fff1f2; color: #e11d48; border-color: #fecdd3; }
  .iv-tchip.due { background: #f8fafc; color: #475569; border-color: #e2e8f0; }
  .iv-paylist { border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden; font-size: 13px; }
  .iv-paylist > div { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 9px 12px; border-top: 1px solid #f1f5f9; }
  .iv-paylist > div:first-child { border-top: none; }
  .iv-paylist .bal { background: #f8fafc; font-weight: 700; color: #0f172a; }
  .iv-btn.violet { background: #7c3aed; border-color: #7c3aed; color: #fff; }
  .iv-btn.violet:hover:not(:disabled) { background: #6d28d9; border-color: #6d28d9; }
  .ivp-remind { display: flex; gap: 10px; align-items: flex-start; margin: 0 0 14px; padding: 12px 14px; border-radius: 12px; background: #fffbeb; border: 1px solid #fde68a; color: #92400e; font-size: 13px; line-height: 1.5; }
  .ivp-remind svg { flex: none; margin-top: 1px; }
  .ivp-remind > div { flex: 1; }
  .ivp-remind > .iv-btn { flex: none; background: #fff; }
  .ivp-remind.err { background: #fff1f2; border-color: #fecdd3; color: #9f1239; }
  .ivp-remind ul { margin: 6px 0 0; padding-left: 18px; }
  .iv-note { margin-top: 14px; padding: 11px 14px; border-radius: 11px; font-size: 13px; line-height: 1.5; background: #fffbeb; color: #92400e; border: 1px solid #fde68a; }
  .iv-note a { color: inherit; font-weight: 700; }
  .iv-note.err { background: #fef2f2; color: #b91c1c; border-color: #fecaca; }
  .iv-note.ok { background: #ecfdf5; color: #166534; border-color: #a7f3d0; }
  .iv-preview { background: #e2e8f0; border-radius: 14px; padding: 16px; overflow: auto; margin-top: 16px; }
  .iv-preview-inner { margin: 0 auto; box-shadow: 0 10px 30px rgba(15,23,42,0.15); transform-origin: top left; }
  .iv-btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 6px;
    border: 1px solid #e2e8f0; background: #fff; color: #334155; border-radius: 10px; padding: 9px 16px;
    font: inherit; font-size: 13.5px; font-weight: 600; cursor: pointer; white-space: nowrap; transition: background 0.13s, border-color 0.13s;
  }
  .iv-btn:hover:not(:disabled) { background: #f8fafc; border-color: #cbd5e1; }
  .iv-btn:disabled { opacity: 0.5; cursor: not-allowed; }
  .iv-btn.primary { background: #0f172a; color: #fff; border-color: #0f172a; box-shadow: 0 2px 6px rgba(15,23,42,0.18); }
  .iv-btn.primary:hover:not(:disabled) { background: #000; }
  .iv-btn.green { background: #059669; color: #fff; border-color: #059669; }
  .iv-btn.green:hover:not(:disabled) { background: #047857; border-color: #047857; }
  .iv-btn.danger { color: #e11d48; border-color: #fecdd3; background: #fff; }
  .iv-btn.danger:hover:not(:disabled) { background: #fff1f2; border-color: #fda4af; }
  .iv-btn.sm { padding: 5px 11px; font-size: 12.5px; font-weight: 500; border-radius: 8px; }
  @media (max-width: 720px) {
    .iv-grid { grid-template-columns: 1fr 1fr; }
    .iv-field.span2 { grid-column: 1 / -1; }
    .iv-items thead { display: none; }
    .iv-items tr { display: grid; grid-template-columns: 1fr 1fr 1fr auto; gap: 6px; border-bottom: 1px solid #f1f5f9; padding: 8px 0; }
    .iv-items td { padding: 0; }
    .iv-items td.desc { grid-column: 1 / -1; }
  }
  @media (max-width: 520px) {
    .iv-grid { grid-template-columns: 1fr; }
    .iv-mhead { flex-wrap: wrap; }
    .iv-mhead > div:first-child { flex: 1 1 100%; }
  }
`

// Reads an image file and shrinks it to fit maxW × maxH (PNG keeps transparency)
const readImageFile = (file, maxW, maxH) => new Promise((resolve, reject) => {
  if (!file) return resolve('')
  if (!/^image\/(png|jpe?g|webp|svg\+xml)$/.test(file.type)) return reject(new Error('Use a PNG, JPG, WEBP or SVG image'))
  const reader = new FileReader()
  reader.onerror = () => reject(new Error('Could not read the image'))
  reader.onload = () => {
    const src = reader.result
    if (file.type === 'image/svg+xml') return src.length > 300 * 1024 ? reject(new Error('Image is too large')) : resolve(src)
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

// Fits the 794px-wide invoice into the space available
const ScaledPreview = ({ invoice, logo, signature }) => {
  const ref = useRef(null)
  const [scale, setScale] = useState(1)
  useEffect(() => {
    const fit = () => { if (ref.current) setScale(Math.min(1, (ref.current.clientWidth - 32) / 794)) }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])
  return (
    <div className="iv-preview" ref={ref}>
      <div style={{ width: 794 * scale, height: 1123 * scale, margin: '0 auto', overflow: 'hidden' }}>
        <div className="iv-preview-inner" style={{ width: 794, transform: `scale(${scale})` }}>
          <InvoiceDocument invoice={invoice} logo={logo} signature={signature} />
        </div>
      </div>
    </div>
  )
}

// Milestone invoice: one line for the milestone — its % of the project amount (in the project's currency)
const itemsForMilestone = (project, m, sac) => {
  const total = Number(project && project.expectedAmount) || 0
  const pct = Math.round((Number(m.percent) || 0) * 100) / 100
  const amount = Number(m.amount) > 0 ? Number(m.amount) : total * pct / 100
  const cur = (project && project.projectScope === 'international' && project.amountsInForeignCurrency && project.currency) || 'INR'
  return [{
    description: `${project?.projectName ? `${project.projectName} — ` : ''}${m.name || 'Milestone'}\n${pct}% of the project amount ${money(total, cur)}`,
    sac, qty: 1, unit: 'Lump sum', rate: round2(amount),
  }]
}

// Line items to start with, from the project's month in the Projects table
const itemsFromProject = (project, month, year, row, sac) => {
  if (!project) return [{ description: '', sac, qty: 1, unit: 'Nos', rate: 0 }]
  const r = row || {}
  const base = project.projectName || ''
  const type = (project.projectType || 'monthly').toLowerCase()
  if (type === 'daily') return [{ description: base, sac, qty: round2(r.days || 0), unit: 'Days', rate: round2(r.rate || project.defaultDailyRate || 0) }]
  if (type === 'hourly') {
    return [{ description: base, sac, qty: round2((r.days || 0) * (r.hoursPerDay || 8)), unit: 'Hours', rate: round2(r.rate || project.defaultHourlyRate || 0) }]
  }
  // Monthly: the full amount, or the share for the days worked
  const expected = Number(project.expectedAmount) || 0
  const full = r.fullMonth || !r.loaded || !(r.workingDays > 0) || !(r.staffCount > 0)
  if (full) return [{ description: base, sac, qty: 1, unit: 'Month', rate: round2(expected) }]
  // Exceptional: fullPayDays per person = a full month
  const possible = (Number(project.fullPayDays) > 0 ? Number(project.fullPayDays) : r.workingDays) * r.staffCount
  const gross = r.foreign ? r.grossForeign : r.gross
  if (round2(r.days) >= possible) return [{ description: base, sac, qty: 1, unit: 'Month', rate: round2(expected) }]
  // Part of the month → the days worked as the quantity, at the month's amount ÷ working days
  const perDay = r.foreign ? (r.days > 0 ? gross / r.days : 0) : expected / possible
  return [{ description: base, sac, qty: round2(r.days), unit: 'Days', rate: round2(perDay) }]
}

// ─── One line per person on the team ───
// Projects with staff rates (models/project.js → staffRates) are billed person by person:
//   monthly → rate × days worked ÷ working days (full rate for a full month)
//   daily   → rate × days worked
//   hourly  → rate × hours a day × days worked
// Days worked come from the project attendance sheet: Present / Late = 1, Half Day = ½
// (a weekend or holiday counts only if they were marked as working on it).

// Adds the Clerk login token when one is available (other calls in this file work without it)
const authFetch = async (url) => {
  let token = null
  try { token = await window.Clerk?.session?.getToken() } catch { token = null }
  return fetch(url, token ? { headers: { Authorization: `Bearer ${token}` } } : undefined)
}

const WORKED_VALUE = { present: 1, late: 1, halfday: 0.5 }
const isWeekendDay = (year, month, day) => { const w = new Date(year, month, day).getDay(); return w === 0 || w === 6 }

// Mon–Fri in the month minus holidays
// Default invoice date for a project month: the first working day (Mon–Fri, not a company holiday)
// of the NEXT month — November's work is invoiced on the first working day of December.
// e.g. billed Dec 2026 → Fri 1 Jan 2027; a month starting on Sunday → Monday the 2nd.
const firstWorkingDayAfter = (month, year, holidays = []) => {
  const nm = (Number(month) + 1) % 12
  const ny = Number(month) === 11 ? Number(year) + 1 : Number(year)
  const hol = new Set((holidays || []).map(h => Number(h.day)))
  for (let d = 1; d <= 28; d++) {
    const w = new Date(Date.UTC(ny, nm, d)).getUTCDay()
    if (w !== 0 && w !== 6 && !hol.has(d)) return `${ny}-${String(nm + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  }
  return `${ny}-${String(nm + 1).padStart(2, '0')}-01`
}
const isProjectMonth = (month, year) => month !== null && month !== undefined && Number.isInteger(Number(month)) && Boolean(year)
// Company holidays in the month after the billed month (so the date skips them too)
const holidaysAfter = async (month, year) => {
  try {
    const nm = (Number(month) + 1) % 12
    const ny = Number(month) === 11 ? Number(year) + 1 : Number(year)
    const res = await authFetch(`${API_BASE}/attendance/month?year=${ny}&month=${nm}`)
    if (!res.ok) return []
    const data = await res.json()
    return Array.isArray(data.holidays) ? data.holidays : []
  } catch (e) { return [] }
}

const workingDaysIn = (year, month, holidays) => {
  const hol = new Set((holidays || []).map(h => Number(h.day)))
  const last = new Date(year, month + 1, 0).getDate()
  let n = 0
  for (let d = 1; d <= last; d++) if (!isWeekendDay(year, month, d) && !hol.has(d)) n++
  return n
}

// When a person is billed on a project: staffRates[].from / .to → "YYYY-MM-DD" ('' = open)
// Someone added on 1 July is billed only from July; someone taken off isn't billed after they left.
const isoOf = (v) => { if (!v) return ''; const x = new Date(v); return isNaN(x) ? '' : x.toISOString().slice(0, 10) }
const ymdOf = (y, m0, d) => `${y}-${String(m0 + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
const spanOf = (r) => ({ from: isoOf(r && r.from), to: isoOf(r && r.to) })
const inSpanDay = (span, key) => (!span.from || key >= span.from) && (!span.to || key <= span.to)

// Days one person worked on the project this month (only days inside span, when given)
const daysWorked = (sheet, year, month, span = null) => {
  let n = 0
  Object.entries((sheet && sheet.days) || {}).forEach(([d, v]) => {
    // Weekends count when marked (someone worked on a Saturday / Sunday)
    if (span && !inSpanDay(span, ymdOf(year, month, Number(d)))) return
    const st = typeof v === 'string' ? v : v && v.status
    n += WORKED_VALUE[st] || 0
  })
  return n
}

// Returns the per-person lines, or null to use the single project line instead
// A person's rate in a month: staffRates[].rates [{ from: 'YYYY-MM' ('' = since the start), rate }]
// → the latest change on or before that month (no history = their one rate). E.g. Nov $100, Dec onward $200.
const rateFor = (r, year, m0) => {
  const list = ((r && r.rates) || []).filter(e => e && e.rate !== undefined && e.rate !== null)
  if (!list.length) return Number(r && r.rate) || 0
  const key = `${year}-${String(m0 + 1).padStart(2, '0')}`
  let hit = null
  ;[...list].sort((a, b) => (String(a.from || '') < String(b.from || '') ? -1 : 1)).forEach(e => { if (String(e.from || '') <= key) hit = e })
  return Number((hit || list[0]).rate) || 0
}

// workingOverride: working days typed in the invoice popup (monthly rates are divided by it)
const staffLinesFromProject = async (project, month, year, row, sac, workingOverride = 0) => {
  const rates = (project && project.staffRates) || []
  if (!rates.length || month === null || month === undefined || !year) return null
  const [stRes, atRes] = await Promise.all([
    authFetch(`${API_BASE}/staff/all`),
    authFetch(`${API_BASE}/attendance/month?year=${year}&month=${month}`),
  ])
  if (!stRes.ok || !atRes.ok) return null
  const [staffList, monthData] = await Promise.all([stRes.json(), atRes.json()])
  // Staff records keep the name as firstName + lastName
  // Full name from the staff details (first + middle + last), e.g. "deepak singh" → "Deepak Singh"
  const titleCase = (t) => String(t || '').trim().replace(/\s+/g, ' ').replace(/(^|[\s.'-])([a-z])/g, (m, a, c) => a + c.toUpperCase())
  const fullName = (s) => titleCase(
    [s.firstName, s.middleName, s.lastName].map(x => String(x || '').trim()).filter(Boolean).join(' ')
    || s.fullName || s.name || s.employeeName || ''
  ) || 'Staff'
  const designationOf = (s) => String(s.designation || s.jobTitle || s.role || s.position || '').trim()
  // Line text: "Deepak Singh — Developer" (just the name if no designation is saved)
  const labelOf = (s) => [fullName(s), designationOf(s)].filter(Boolean).join(' — ')
  const nameOf = new Map((Array.isArray(staffList) ? staffList : []).map(s => [String(s._id), labelOf(s)]))
  const sheets = (monthData.projectAttendance || []).filter(a => String(a.projectId) === String(project._id))
  const spanById = new Map(rates.map(p => [String(p.staffId), spanOf(p)]))
  const daysOf = new Map(sheets.map(a => [String(a.staffId), daysWorked(a, year, month, spanById.get(String(a.staffId)) || null)]))

  const r = row || {}
  const type = (project.projectType || 'monthly').toLowerCase()
  // Working days: the number set for this month in the Project Tracker, else Mon–Fri minus holidays
  const calWorking = workingDaysIn(year, month, monthData.holidays)
  const bdWd = ((project.monthlyBreakdowns || []).find(b => b.month === MONTH_FULL[month].slice(0, 3) && Number(b.year) === Number(year)) || {}).workingDaysOverride
  const working = Number(workingOverride) > 0 ? Number(workingOverride)
    : Number(bdWd) > 0 ? Number(bdWd) : r.workingDays > 0 ? r.workingDays : calWorking
  const hoursPerDay = r.hoursPerDay || 8
  const anyMarked = [...daysOf.values()].some(d => d > 0)

  // Working days in the month a person is billed for (all of them, unless they joined / left in it)
  const holSet = new Set((monthData.holidays || []).map(h => Number(h.day)))
  const lastDay = new Date(year, month + 1, 0).getDate()
  const workingIn = (span) => {
    let n = 0
    for (let d = 1; d <= lastDay; d++) if (!isWeekendDay(year, month, d) && !holSet.has(d) && inSpanDay(span, ymdOf(year, month, d))) n++
    return n
  }

  // Active team on the project this month (not someone who joins later or already left),
  // plus anyone taken off who still worked days this month
  const fullPayDays = type === 'monthly' && Number(project.fullPayDays) > 0 ? Number(project.fullPayDays) : 0
  const people = rates.filter(p => (p.active !== false && workingIn(spanById.get(String(p.staffId))) > 0)
    || (daysOf.get(String(p.staffId)) || 0) > 0)
  const lines = []
  people.forEach(p => {
    const id = String(p.staffId)
    const span = spanById.get(id)
    const partOfMonth = workingIn(span) < calWorking
    const rate = round2(rateFor(p, year, month)) // the rate for this month
    const days = round2(daysOf.get(id) || 0)
    // The name set for this person on the project (Project Master) wins; else "Name — Designation"
    const description = String(p.billName || '').trim() || nameOf.get(id) || 'Staff'
    const staffId = id // kept on the line, so renaming the person on the project renames this line too
    if (type === 'daily') {
      if (anyMarked && days <= 0) return
      lines.push({ description, staffId, sac, qty: days, unit: 'Days', rate })
    } else if (type === 'hourly') {
      if (anyMarked && days <= 0) return
      lines.push({ description, staffId, sac, qty: round2(days * hoursPerDay), unit: 'Hours', rate })
    } else if (fullPayDays) {
      // Exceptional monthly project: fullPayDays days or more (or nothing marked yet) → 1 Month at the full rate;
      // fewer → the days worked as the quantity at the rate ÷ fullPayDays (₹20,000, 18 of 20 days → ₹18,000)
      if (!anyMarked || r.fullMonth || days >= fullPayDays) {
        if (p.active === false && days <= 0) return
        lines.push({ description, staffId, sac, qty: 1, unit: 'Month', rate })
      } else if (days > 0) {
        lines.push({ description, staffId, sac, qty: days, unit: 'Days', rate: round2(rate / fullPayDays) })
      }
    } else {
      // Monthly: worked every working day (or nothing marked yet) → 1 Month at the full rate.
      // Part of the month → the days worked as the quantity, at the month's rate ÷ working days.
      if (!anyMarked && partOfMonth && working > 0) {
        // Nothing marked yet and they joined / left during the month → only their working days
        const share = workingIn(span)
        if (share > 0) lines.push({ description, staffId, sac, qty: share, unit: 'Days', rate: round2(rate / working) })
      } else if (r.fullMonth || !anyMarked || !(working > 0) || days >= working) {
        if (p.active === false && days <= 0) return
        lines.push({ description, staffId, sac, qty: 1, unit: 'Month', rate })
      } else if (days > 0) {
        lines.push({ description, staffId, sac, qty: days, unit: 'Days', rate: round2(rate / working) })
      }
    }
  })
  if (!lines.length) return null
  // The working days used, for the popup's Working days box
  lines.workingDays = working
  lines.calWorking = calWorking
  lines.byWorkingDays = type === 'monthly' && !fullPayDays
  return lines
}

// The company's terms for this kind of invoice
const termsFor = (company, international) =>
  (international ? (company?.termsInternational || company?.terms) : company?.terms) || ''

// Saved invoice → popup form values
const invoiceToForm = (inv) => ({
  companyId: String(inv.companyId), customerId: String(inv.customerId),
  invoiceNumber: inv.invoiceNumber, invoiceDate: inv.invoiceDate, dueDate: inv.dueDate || '',
  currency: inv.currency || 'INR', fxRate: inv.currency === 'INR' ? '' : (inv.fxRate || ''), gstRate: inv.gstRate ?? 18,
  exportUnderLut: inv.exportUnderLut !== false, items: (inv.items || []).map(it => ({ ...it })),
  // Older invoices without a choice open as CGST + SGST (export invoices ignore it)
  taxMode: inv.taxMode || 'intra',
  template: inv.template || 'modern',
  subject: inv.subject || '', amountPaid: inv.amountPaid || 0, amountWithheld: inv.amountWithheld || 0, paidDate: inv.paidDate || '',
  notes: inv.notes || '', terms: inv.terms || '', tdsPercent: inv.tdsPercent || 0,
})

// ═════════════════════════════════════════════════════════════
//  RAISE / EDIT INVOICE POPUP
//   New:  <RaiseInvoiceModal project={p} month={9} year={2026} row={r} onClose onSaved />
//   Edit: <RaiseInvoiceModal invoice={inv} onClose onSaved />
// ═════════════════════════════════════════════════════════════
export const RaiseInvoiceModal = ({ project, month = null, year = null, row = null, invoice: existing = null, milestone: milestoneProp = null, onClose, onSaved }) => {
  // Milestone project: the milestone billed (from the Project Tracker, or the saved invoice's milestone)
  const milestone = milestoneProp || (existing && existing.milestoneId && project
    ? (project.milestones || []).find(m => String(m._id) === String(existing.milestoneId)) || null : null)
  const isMs = Boolean(milestone) || Boolean(existing && existing.milestoneId)
  const [companies, setCompanies] = useState([])
  const [customers, setCustomers] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [tab, setTab] = useState('details')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [dupInvoice, setDupInvoice] = useState(null)
  const [saved, setSaved] = useState(existing)
  const [downloading, setDownloading] = useState(false)
  const [autoNumber, setAutoNumber] = useState('')

  const [justSaved, setJustSaved] = useState(false)
  // Working days (monthly projects billed per person): { value: typed, used: in the lines, cal: Mon–Fri minus holidays, saved: on the project }
  const [wd, setWd] = useState(null)
  const [wdBusy, setWdBusy] = useState(false)
  // Customer chosen on the project (Add Project) → billed automatically; "Change" opens the list
  const [pickCustomer, setPickCustomer] = useState(false)
  const [termsTouched, setTermsTouched] = useState(Boolean(existing)) // typed by hand → stop filling them in
  // Billed in the project's own currency? (from the Projects table row, or from the project itself)
  const foreign = row ? Boolean(row.foreign)
    : Boolean(project && project.projectScope === 'international' && project.amountsInForeignCurrency)
  const projectCurrency = (row && row.currency) || (project && project.currency) || 'USD'
  const projectFx = row ? row.fxRate : Number(project && project.defaultFxRate) || 0
  const [form, setForm] = useState(() => existing ? invoiceToForm(existing) : {
    companyId: project?.billingCompanyId ? String(project.billingCompanyId) : '',
    customerId: project?.customerId ? String(project.customerId) : '',
    // A project month is invoiced on the first working day of the next month; a milestone or anything else today
    invoiceNumber: '', invoiceDate: !milestone && isProjectMonth(month, year) ? firstWorkingDayAfter(month, year) : todayISO(), dueDate: '',
    currency: foreign ? projectCurrency : 'INR',
    fxRate: foreign && projectFx > 0 ? projectFx : '',
    gstRate: project?.gstApplicable && project?.projectScope !== 'international' ? 18 : 0,
    template: '',
    subject: milestone ? `Invoice for milestone: ${milestone.name || 'Milestone'}${project?.projectName ? ` — ${project.projectName}` : ''}`
      : month !== null && month !== undefined && year ? `Invoice for the month of ${MONTH_FULL[month]} ${year}` : '',
    amountPaid: 0, amountWithheld: 0, paidDate: '',
    exportUnderLut: true, items: [], notes: '', terms: '',
    taxMode: 'intra', // 'intra' (CGST + SGST, default) | 'inter' (IGST) | 'auto' (from the two states)
    tdsPercent: project?.projectScope === 'international' ? 0 : Number(project?.tdsPercent) || 0,
  })
  const set = (k, v) => { setForm(f => ({ ...f, [k]: v })); setError(''); setJustSaved(false) }
  // Payments already recorded are listed here and changed from the Invoices page (Record payment)
  const recorded = existing || (saved && saved._id) ? paymentsOf(saved || existing) : []
  const hasPayments = recorded.length > 0

  // Load companies + customers; fill in the defaults
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const [coRes, cuRes] = await Promise.all([fetch(`${API_BASE}/companies/all`), fetch(`${API_BASE}/customers/all`)])
        const [co, cu] = await Promise.all([coRes.json().catch(() => []), cuRes.json().catch(() => [])])
        // One line per person (falls back to the single project line if it can't be worked out)
        const firstCompany = co.find?.(c => c._id === form.companyId) || co.find?.(c => c.isDefault) || co[0]
        const [staffLines, nextHolidays] = existing || milestone ? [null, []] : await Promise.all([
          staffLinesFromProject(project, month, year, row, firstCompany?.defaultSac || '998311').catch(() => null),
          isProjectMonth(month, year) ? holidaysAfter(month, year) : Promise.resolve([]),
        ])
        if (!coRes.ok) throw new Error(co.error || 'Could not load your companies')
        if (!cuRes.ok) throw new Error(cu.error || 'Could not load customers')
        if (cancelled) return
        setCompanies(co); setCustomers(cu)
        if (staffLines && staffLines.byWorkingDays) {
          const savedWd = ((project?.monthlyBreakdowns || []).find(b => b.month === MONTH_FULL[month].slice(0, 3) && Number(b.year) === Number(year)) || {}).workingDaysOverride
          setWd({ value: String(staffLines.workingDays), used: staffLines.workingDays, cal: staffLines.calWorking, saved: Number(savedWd) > 0 ? Number(savedWd) : null })
        }
        if (!existing) {
          setForm(f => {
            const company = co.find(c => c._id === f.companyId) || co.find(c => c.isDefault) || co[0]
            const customerOk = cu.some(c => c._id === f.customerId)
            // First working day of the next month, skipping company holidays too
            const invoiceDate = !milestone && isProjectMonth(month, year) ? firstWorkingDayAfter(month, year, nextHolidays) : f.invoiceDate
            // Milestone: due on the milestone's due date (or the usual terms if that date has passed)
            const msDue = milestone && String(milestone.dueDate || '').slice(0, 10)
            return {
              ...f,
              companyId: company ? company._id : '',
              customerId: customerOk ? f.customerId : '',
              invoiceDate,
              dueDate: msDue && msDue >= invoiceDate ? msDue : company ? addDaysISO(invoiceDate, termDaysFor(project, company)) : f.dueDate,
              items: milestone ? itemsForMilestone(project, milestone, company?.defaultSac || '998311')
                : staffLines || itemsFromProject(project, month, year, row, company?.defaultSac || '998311'),
              notes: company?.notes || '',
              template: f.template || company?.invoiceTemplate || 'gst',
              terms: termsFor(company, project?.projectScope === 'international'),
            }
          })
        }
      } catch (err) { if (!cancelled) setLoadError(err.message) } finally { if (!cancelled) setLoading(false) }
    })()
    return () => { cancelled = true }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const company = companies.find(c => c._id === form.companyId)
  const customer = customers.find(c => c._id === form.customerId)
  // GST type: worked out from the two states, unless chosen in the popup
  const autoSupplyType = supplyTypeFor(company, customer)
  const supplyType = autoSupplyType !== 'export' && (form.taxMode === 'intra' || form.taxMode === 'inter') ? form.taxMode : autoSupplyType

  // Next automatic number for the chosen company + date
  useEffect(() => {
    if (existing || !form.companyId) return
    let cancelled = false
    fetch(`${API_BASE}/invoices/next-number?companyId=${form.companyId}&date=${form.invoiceDate}`)
      .then(r => r.json()).then(d => { if (!cancelled && d.invoiceNumber) setAutoNumber(d.invoiceNumber) }).catch(() => {})
    return () => { cancelled = true }
  }, [form.companyId, form.invoiceDate, existing])

  // Upload / change the signature of the company raising the invoice (saved on the company)
  const [sigBusy, setSigBusy] = useState(false)
  const saveSignature = async (signature) => {
    if (!company) return
    setSigBusy(true); setError('')
    try {
      const res = await fetch(`${API_BASE}/companies/update/${company._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...company, signature }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not save the signature')
      setCompanies(list => list.map(c => (c._id === data._id ? data : c)))
    } catch (err) { setError(err.message) } finally { setSigBusy(false) }
  }
  const onSignatureFile = async (e) => {
    const file = e.target.files && e.target.files[0]
    e.target.value = ''
    try { const sig = await readImageFile(file, 520, 180); if (sig) await saveSignature(sig) } catch (err) { setError(err.message) }
  }

  const onCompany = (id) => {
    const c = companies.find(x => x._id === id)
    setForm(f => ({
      ...f, companyId: id,
      dueDate: c ? addDaysISO(f.invoiceDate, termDaysFor(project, c)) : f.dueDate,
      notes: f.notes || c?.notes || '',
      template: c?.invoiceTemplate || f.template || 'gst',
    }))
  }
  const onCustomer = (id) => {
    const c = customers.find(x => x._id === id)
    setForm(f => ({
      ...f, customerId: id,
      // International customers are usually billed in their currency
      currency: c && c.type === 'international' && f.currency === 'INR' && foreign ? projectCurrency : f.currency,
    }))
    setError(''); setDupInvoice(null)
  }
  // New working days → work the per-person lines out again (rate ÷ working days × days worked)
  const applyWorkingDays = async (value) => {
    const n = Number(value)
    if (!(Number.isInteger(n) && n >= 1 && n <= 31)) { setError('Working days must be a whole number from 1 to 31'); return }
    setWdBusy(true); setError('')
    try {
      const lines = await staffLinesFromProject(project, month, year, row, company?.defaultSac || '998311', n)
      if (!lines) throw new Error('Could not work out the lines — check the attendance for this month')
      setForm(f => ({ ...f, items: lines }))
      setWd(w => ({ ...w, value: String(n), used: n }))
      setJustSaved(false)
    } catch (err) { setError(err.message) } finally { setWdBusy(false) }
  }
  const setItem = (i, k, v) => setForm(f => ({ ...f, items: f.items.map((it, j) => (j === i ? { ...it, [k]: v } : it)) }))
  const addItem = () => setForm(f => ({ ...f, items: [...f.items, { description: '', sac: company?.defaultSac || '', qty: 1, unit: 'Nos', rate: 0 }] }))
  const removeItem = (i) => setForm(f => ({ ...f, items: f.items.filter((_, j) => j !== i) }))

  // Domestic or international? (international project, or customer outside India)
  const isIntl = supplyType === 'export' || Boolean(project && project.projectScope === 'international')
  // Fill in that kind of terms from the company — until they're edited by hand
  useEffect(() => {
    if (termsTouched || !company) return
    const t = termsFor(company, isIntl)
    setForm(f => (f.terms === t ? f : { ...f, terms: t }))
  }, [company, isIntl, termsTouched])

  const totals = computeTotals({ items: form.items, gstRate: form.gstRate, supplyType, exportUnderLut: form.exportUnderLut })
  const cur = form.currency

  // What the preview / PDF shows
  const draft = useMemo(() => {
    const placeOfSupply = !customer ? '' : customer.type === 'international'
      ? `${customer.address?.country || 'Outside India'} (export)`
      : customer.address?.state ? `${customer.address.state}${stateCodeOf(customer) ? ` (${stateCodeOf(customer)})` : ''}` : ''
    return {
      ...(saved || {}),
      ...form, ...totals, supplyType, placeOfSupply,
      international: supplyType === 'export' || Boolean(project && project.projectScope === 'international'),
      invoiceNumber: saved?.invoiceNumber || form.invoiceNumber || autoNumber,
      month: existing ? existing.month : month, year: existing ? existing.year : year,
      fxRate: cur === 'INR' ? 1 : Number(form.fxRate) || 0,
      seller: company ? { ...company, logo: undefined } : (saved?.seller || {}),
      buyer: customer || saved?.buyer || {},
      status: saved?.status || 'issued',
    }
  }, [form, totals, supplyType, company, customer, saved, autoNumber, existing, month, year, cur])

  const close = () => { if (!saving && !downloading) onClose() }
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') close() }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  })

  const save = async () => {
    setError(''); setDupInvoice(null)
    if (!form.companyId) { setError('Choose the company raising this invoice'); return }
    if (!form.customerId) { setError('Choose the customer to bill'); return }
    if (cur !== 'INR' && !(Number(form.fxRate) > 0)) { setError(`Enter the exchange rate (₹ per 1 ${cur})`); return }
    if (!(totals.subtotal > 0)) { setError('The invoice total must be more than 0 — check the quantity and rate'); return }
    if (!hasPayments) {
      const anyPaid = (Number(form.amountPaid) || 0) + (Number(form.amountWithheld) || 0) > 0
      if (anyPaid && !form.paidDate) { setError('Enter the date the payment was received'); return }
      if (form.paidDate && form.paidDate < form.invoiceDate) { setError('Payment date is before the invoice date'); return }
    }
    setSaving(true)
    try {
      const isEdit = Boolean(saved && saved._id)
      const body = {
        ...form,
        invoiceNumber: form.invoiceNumber.trim(),
        projectId: project?._id || null, month, year,
        // Milestone projects: one invoice per milestone
        ...(milestone ? { milestoneId: milestone._id } : {}),
        fxRate: cur === 'INR' ? 1 : Number(form.fxRate),
      }
      const res = await fetch(`${API_BASE}/invoices/${isEdit ? `update/${saved._id}` : 'add'}`, {
        method: isEdit ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (res.status === 409 && data.invoice) setDupInvoice(data.invoice)
        throw new Error(data.error || 'Could not save the invoice')
      }
      setSaved(data)
      forgetProjectCache()
      // Working days changed here → the Project Tracker uses them for this month too
      if (wd && project?._id && wd.used !== (wd.saved || wd.cal)) {
        const n = wd.used === wd.cal ? null : wd.used
        fetch(`${API_BASE}/project/sync-month/${project._id}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ month: MONTH_FULL[month].slice(0, 3), year, metrics: { workingDaysOverride: n } }),
        }).then(r => { if (r.ok) setWd(w => w && { ...w, saved: n }) }).catch(() => {})
      }
      setJustSaved(true)
      setForm(f => ({ ...f, invoiceNumber: data.invoiceNumber }))
      setTab('preview')
      onSaved && onSaved(data)
    } catch (err) { setError(err.message) } finally { setSaving(false) }
  }

  const download = async () => {
    setDownloading(true); setError('')
    // A saved invoice missing the website / email / phone (saved before they were filled in) takes them from the company
    const base = saved || draft
    const fill = { ...(base.seller || {}) }
    ;['website', 'email', 'phone'].forEach(k => { if (!String(fill[k] || '').trim() && company && String(company[k] || '').trim()) fill[k] = company[k] })
    try { await downloadInvoicePdf({ ...base, seller: fill }, company?.logo || '', company?.signature || '') } catch (err) { setError(err.message) } finally { setDownloading(false) }
  }

  const periodText = (existing ? existing.month : month) !== null && (existing ? existing.month : month) !== undefined
    ? `${MONTH_FULL[existing ? existing.month : month]} ${existing ? existing.year : year}` : ''

  return (
    <div className="iv-overlay" onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
      <style>{STYLES}</style>
      <div className="iv-modal" role="dialog" aria-modal="true">
        <div className="iv-mhead">
          <div>
            <div className="iv-mtitle">{saved ? `Invoice ${saved.invoiceNumber}` : 'Raise Invoice'}</div>
            <div className="iv-msub">{[project?.projectName, isMs ? `🎯 ${(milestone && milestone.name) || existing?.milestoneName || 'Milestone'}` : '', isMs ? '' : periodText].filter(Boolean).join(' · ') || 'Invoice'}</div>
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <div className="iv-tabs">
              <button type="button" className={`iv-tab${tab === 'details' ? ' on' : ''}`} onClick={() => setTab('details')}>Details</button>
              <button type="button" className={`iv-tab${tab === 'preview' ? ' on' : ''}`} onClick={() => setTab('preview')}>Preview</button>
            </div>
            <button type="button" className="iv-x" onClick={close} aria-label="Close">×</button>
          </div>
        </div>

        <div className="iv-mbody">
          {loading ? <div style={{ padding: 40, textAlign: 'center', color: '#9ca3af' }}>Loading…</div>
            : loadError ? <div className="iv-note err">{loadError}</div>
            : companies.length === 0 ? (
              <div className="iv-note" style={{ marginTop: 18 }}>
                Add your company first (name, GSTIN, address, bank) — it's printed at the top of the invoice.{' '}
                <a href="/companies" target="_blank" rel="noreferrer">Open Companies ↗</a>, then close and reopen this popup.
              </div>
            )
            : tab === 'preview' ? <ScaledPreview invoice={draft} logo={company?.logo || ''} signature={company?.signature || ''} />
            : (
              <>
                <div className="iv-section">Who</div>
                <div className="iv-grid">
                  <div className="iv-field">
                    <label>From (your company)</label>
                    <select className="iv-select" value={form.companyId} onChange={e => onCompany(e.target.value)} disabled={saving}>
                      {companies.map(c => <option key={c._id} value={c._id}>{c.name}{c.isDefault ? ' (default)' : ''}</option>)}
                    </select>
                    {company && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                        {company.signature
                          ? <img src={company.signature} alt="Your signature" style={{ height: 34, maxWidth: 120, objectFit: 'contain', border: '1px solid #ececec', borderRadius: 6, background: '#fff', padding: 2 }} />
                          : <span style={{ fontSize: 11.5, color: '#b45309' }}>No signature yet</span>}
                        <label className="iv-btn sm" style={{ display: 'inline-block', opacity: sigBusy || saving ? 0.5 : 1 }}>
                          {sigBusy ? 'Saving…' : company.signature ? 'Change signature' : '✍ Upload signature'}
                          <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={onSignatureFile} hidden disabled={sigBusy || saving} aria-label="Upload signature" />
                        </label>
                        {company.signature && <button type="button" className="iv-btn sm danger" onClick={() => saveSignature('')} disabled={sigBusy || saving}>Remove</button>}
                      </div>
                    )}
                  </div>
                  <div className="iv-field span2">
                    <label>Bill to (customer) *</label>
                    {(() => {
                      const fromProject = project?.customerId ? String(project.customerId) : ''
                      const locked = !pickCustomer && fromProject && fromProject === form.customerId && customer
                      if (!locked) return null
                      return (
                        <div className="iv-input" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, background: '#f5f7ff', borderColor: '#c7d2fe' }}>
                          <span style={{ minWidth: 0 }}>
                            <b style={{ color: '#0f172a' }}>{customer.legalName}</b>
                            <span style={{ color: '#64748b' }}>{customer.gstin ? ` · ${customer.gstin}` : customer.type === 'international' ? ` · ${customer.address?.country || 'International'}` : ''}</span>
                            <span style={{ display: 'block', fontSize: 11.5, color: '#6366f1', marginTop: 2 }}>Customer set on the project</span>
                          </span>
                          <button type="button" className="iv-link" onClick={() => setPickCustomer(true)} disabled={saving}>Change</button>
                        </div>
                      )
                    })()}
                    {!(!pickCustomer && project?.customerId && String(project.customerId) === form.customerId && customer) && <>
                    <select className="iv-select" value={form.customerId} onChange={e => onCustomer(e.target.value)} disabled={saving} aria-label="Customer">
                      <option value="">Select the customer to bill…</option>
                      {customers.map(c => (
                        <option key={c._id} value={c._id}>
                          {c.legalName}{c.gstin ? ` · ${c.gstin}` : c.type === 'international' ? ` · ${c.address?.country || 'International'}` : ' · Unregistered'}
                        </option>
                      ))}
                    </select>
                    <span className="iv-hint">
                      {customers.length === 0 ? 'No customers yet. ' : 'Not in the list? '}
                      <a href="/customers?add=1" target="_blank" rel="noreferrer">Add a customer ↗</a>, then reopen this popup.
                    </span>
                    </>}
                  </div>
                </div>
                {customer && company && (
                  <div style={{ marginTop: 10, fontSize: 12, color: '#4b5563', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span className={`iv-badge ${supplyType}`}>
                      {supplyType === 'intra' ? 'Same state → CGST + SGST' : supplyType === 'inter' ? 'Other state → IGST' : 'Export of services'}
                    </span>
                    <span>
                      {company.address?.state || 'Your state not set'}{stateCodeOf(company) ? ` (${stateCodeOf(company)})` : ''} → {customer.type === 'international' ? customer.address?.country : `${customer.address?.state || 'state not set'}${stateCodeOf(customer) ? ` (${stateCodeOf(customer)})` : ''}`}
                    </span>
                    {autoSupplyType !== 'export' && (
                      <select className="iv-select" style={{ width: 'auto', height: 30, fontSize: 12, padding: '0 8px' }}
                        value={form.taxMode || 'auto'} onChange={e => set('taxMode', e.target.value)} disabled={saving} aria-label="GST type">
                        <option value="intra">GST: CGST + SGST</option>
                        <option value="inter">GST: IGST</option>
                        <option value="auto">GST: Auto from states ({autoSupplyType === 'intra' ? 'CGST + SGST' : 'IGST'})</option>
                      </select>
                    )}
                    {form.taxMode === 'intra' && autoSupplyType === 'inter' && <span style={{ color: '#b45309' }}>· The saved states differ, check the customer's state if IGST should apply</span>}
                    {!stateCodeOf(company) && supplyType !== 'export' && <span style={{ color: '#b45309' }}>· Set your company's state to get CGST/SGST right</span>}
                  </div>
                )}

                <div className="iv-section">Invoice</div>
                <div className="iv-grid">
                  <div className="iv-field">
                    <label>Invoice number</label>
                    <input className="iv-input" value={form.invoiceNumber} onChange={e => set('invoiceNumber', e.target.value)} placeholder={autoNumber || 'Automatic'} disabled={saving} />
                    <span className="iv-hint">{existing || saved ? 'Change only if needed — if another invoice has this number, the two swap' : `Leave empty for ${autoNumber || 'the next number'} · a number already used moves that invoice to the next free one`}</span>
                  </div>
                  <div className="iv-field">
                    <label>Invoice date</label>
                    <input type="date" className="iv-input" value={form.invoiceDate} onChange={e => { const v = e.target.value; setForm(f => ({ ...f, invoiceDate: v, dueDate: company ? addDaysISO(v, termDaysFor(project, company)) : f.dueDate })) }} disabled={saving} />
                  </div>
                  <div className="iv-field">
                    <label>Due date</label>
                    <input type="date" className="iv-input" value={form.dueDate} min={form.invoiceDate} onChange={e => set('dueDate', e.target.value)} disabled={saving} />
                  </div>
                  <div className="iv-field">
                    <label>Currency</label>
                    <select className="iv-select" value={cur} onChange={e => set('currency', e.target.value)} disabled={saving}>
                      {CURRENCIES.map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </div>
                  {cur !== 'INR' && (
                    <div className="iv-field">
                      <label>Exchange rate (₹ per 1 {cur})</label>
                      <input type="number" min="0" step="any" className="iv-input" value={form.fxRate} onChange={e => set('fxRate', e.target.value)} placeholder="e.g. 84.50" disabled={saving} />
                    </div>
                  )}
                  <div className="iv-field">
                    <label>GST rate</label>
                    <select className="iv-select" value={form.gstRate} onChange={e => set('gstRate', Number(e.target.value))} disabled={saving || (supplyType === 'export' && form.exportUnderLut)}>
                      {GST_RATES.map(r => <option key={r} value={r}>{r}%</option>)}
                    </select>
                    {supplyType === 'export' && (
                      <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12, marginTop: 6, cursor: 'pointer' }}>
                        <input type="checkbox" checked={form.exportUnderLut} onChange={e => set('exportUnderLut', e.target.checked)} disabled={saving} />
                        Export under LUT (no GST)
                      </label>
                    )}
                  </div>
                </div>

                <div className="iv-section">
                  <span>Template</span>
                  <button type="button" className="iv-link" onClick={() => setTab('preview')}>Preview →</button>
                </div>
                <TemplatePicker value={form.template} onChange={v => set('template', v)} accent={company?.accentColor} disabled={saving} />

                {wd && (
                  <div className="iv-wd">
                    <label htmlFor="iv-wd-input">Working days in {MONTH_FULL[month]} {year}</label>
                    <input id="iv-wd-input" type="number" min="1" max="31" step="1" className="iv-input" value={wd.value} disabled={saving || wdBusy}
                      onChange={e => setWd({ ...wd, value: e.target.value })}
                      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); applyWorkingDays(wd.value) } }} />
                    <button type="button" className="iv-btn sm" onClick={() => applyWorkingDays(wd.value)}
                      disabled={saving || wdBusy || String(wd.value) === String(wd.used)}>{wdBusy ? 'Working out…' : 'Apply'}</button>
                    {wd.used !== wd.cal && <button type="button" className="iv-link" onClick={() => applyWorkingDays(String(wd.cal))} disabled={saving || wdBusy}>Back to {wd.cal}</button>}
                    <span className="iv-hint" style={{ flexBasis: '100%', marginTop: 0 }}>
                      Each person's monthly rate ÷ {wd.used} working days × the days they worked (calendar: {wd.cal}). Apply works the lines out again; saving the invoice keeps this number for the month in the Project Tracker.
                    </span>
                  </div>
                )}

                <div className="iv-section">
                  <span>Items {milestone && !existing ? '(the milestone amount)' : row && project ? '(filled in from the project)' : ''}</span>
                  <button type="button" className="iv-link" onClick={addItem} disabled={saving}>+ Add line</button>
                </div>
                <table className="iv-items">
                  <thead>
                    <tr><th>Description</th><th style={{ width: 90 }}>SAC</th><th style={{ width: 90 }}>Qty</th><th style={{ width: 100 }}>Unit</th><th style={{ width: 120 }}>Rate ({cur})</th><th style={{ width: 120, textAlign: 'right' }}>Amount</th><th style={{ width: 24 }}></th></tr>
                  </thead>
                  <tbody>
                    {form.items.map((it, i) => (
                      <tr key={i}>
                        <td className="desc"><textarea className="iv-textarea" rows={1} style={{ minHeight: 36 }} value={it.description} onChange={e => setItem(i, 'description', e.target.value)} placeholder="Description" disabled={saving} aria-label="Description" /></td>
                        <td><input className="iv-input" value={it.sac} onChange={e => setItem(i, 'sac', e.target.value)} placeholder="SAC" disabled={saving} /></td>
                        <td><input type="number" step="any" className="iv-input num" value={it.qty} onChange={e => setItem(i, 'qty', e.target.value)} disabled={saving} aria-label="Quantity" /></td>
                        <td>
                          <select className="iv-select" value={it.unit} onChange={e => setItem(i, 'unit', e.target.value)} disabled={saving}>
                            {[...new Set([...UNITS, it.unit].filter(Boolean))].map(u => <option key={u} value={u}>{u}</option>)}
                          </select>
                        </td>
                        <td><input type="number" step="any" className="iv-input num" value={it.rate} onChange={e => setItem(i, 'rate', e.target.value)} disabled={saving} aria-label="Rate" /></td>
                        <td className="iv-amt">{money(round2((Number(it.qty) || 0) * (Number(it.rate) || 0)), cur)}</td>
                        <td>{form.items.length > 1 && <button type="button" className="iv-del" onClick={() => removeItem(i)} aria-label="Remove line">×</button>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div className="iv-sum">
                  <div><span>Subtotal</span><span>{money(totals.subtotal, cur)}</span></div>
                  {supplyType === 'intra' && totals.effectiveRate > 0 && <>
                    <div><span>CGST @ {round2(form.gstRate / 2)}%</span><span>{money(totals.cgst, cur)}</span></div>
                    <div><span>SGST @ {round2(form.gstRate / 2)}%</span><span>{money(totals.sgst, cur)}</span></div>
                  </>}
                  {supplyType !== 'intra' && totals.effectiveRate > 0 && <div><span>IGST @ {form.gstRate}%</span><span>{money(totals.igst, cur)}</span></div>}
                  {supplyType === 'export' && form.exportUnderLut && <div><span>IGST (export under LUT)</span><span>{money(0, cur)}</span></div>}
                  <div className="tot"><span>Total</span><span>{money(totals.total, cur)}</span></div>
                  {cur !== 'INR' && Number(form.fxRate) > 0 && <div style={{ fontSize: 12, color: '#6b7280' }}><span>In ₹ (@ {form.fxRate})</span><span>{money(totals.total * Number(form.fxRate), 'INR')}</span></div>}
                  {form.tdsPercent > 0 && <div style={{ fontSize: 12, color: '#6b7280' }}><span>Client deducts TDS {form.tdsPercent}%</span><span>− {money(totals.subtotal * form.tdsPercent / 100, cur)}</span></div>}
                </div>

                <div className="iv-section">Subject</div>
                <input className="iv-input" value={form.subject} onChange={e => set('subject', e.target.value)} placeholder="e.g. Invoice for the month of August 2026" disabled={saving} />

                {hasPayments ? (
                  <>
                    <div className="iv-section">Payments received ({recorded.length})</div>
                    <div className="iv-paylist">
                      {recorded.map((pm, i) => (
                        <div key={pm._id || i}>
                          <span>{fmtDate(pm.date)}{pm.note ? ` · ${pm.note}` : ''}</span>
                          <span>{money(pm.amount, cur)}{pm.withheld > 0 ? ` + TDS ${money(pm.withheld, cur)}` : ''}</span>
                        </div>
                      ))}
                      <div className="bal"><span>Balance due</span><span>{money(Math.max(0, totals.total - paidSoFar(saved || existing)), cur)}</span></div>
                    </div>
                    <span className="iv-hint">Add or remove payments on the Invoices page → Record payment / Payments.</span>
                  </>
                ) : (<>
                <div className="iv-section">
                  <span>Payment received</span>
                  <span style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                    <button type="button" className="iv-link" disabled={saving} onClick={() => {
                      setForm(f => ({ ...f, amountWithheld: 0, amountPaid: round2(totals.total), paidDate: f.paidDate || todayISO() }))
                    }}>Received in full</button>
                    {Number(form.tdsPercent) > 0 && (
                      <button type="button" className="iv-link" disabled={saving} onClick={() => {
                        const tds = round2(totals.subtotal * (Number(form.tdsPercent) || 0) / 100)
                        setForm(f => ({ ...f, amountWithheld: tds, amountPaid: round2(totals.total - tds), paidDate: f.paidDate || todayISO() }))
                      }}>Received, TDS {form.tdsPercent}% withheld</button>
                    )}
                  </span>
                </div>
                <div className="iv-grid">
                  <div className="iv-field">
                    <label>Payment made ({cur})</label>
                    <input type="number" min="0" step="any" className="iv-input" value={form.amountPaid} onChange={e => set('amountPaid', e.target.value)} disabled={saving} />
                  </div>
                  <div className="iv-field">
                    <label>Amount withheld / TDS ({cur})</label>
                    <input type="number" min="0" step="any" className="iv-input" value={form.amountWithheld} onChange={e => set('amountWithheld', e.target.value)} disabled={saving} />
                  </div>
                  <div className="iv-field">
                    <label>Payment received on</label>
                    <input type="date" className="iv-input" value={form.paidDate} min={form.invoiceDate} onChange={e => set('paidDate', e.target.value)} disabled={saving} aria-label="Payment received on" />
                    <span className="iv-hint">Shown in this month in the Income Tracker</span>
                  </div>
                  <div className="iv-field">
                    <label>Balance due</label>
                    <div className="iv-input" style={{ background: '#f9fafb', fontWeight: 600 }}>{money(Math.max(0, totals.total - (Number(form.amountPaid) || 0) - (Number(form.amountWithheld) || 0)), cur)}</div>
                    <span className="iv-hint">Part paid? Enter what came in — the rest stays as balance</span>
                  </div>
                </div>
                </>)}

                <div className="iv-section">Notes &amp; terms</div>
                <div className="iv-grid">
                  <div className="iv-field span2"><label>Notes</label><textarea className="iv-textarea" value={form.notes} onChange={e => set('notes', e.target.value)} disabled={saving} /></div>
                  <div className="iv-field"><label>Terms {!termsTouched && company && <span style={{ color: '#9ca3af', fontWeight: 400 }}>· {isIntl ? '🌍 international' : '🏠 domestic'} terms</span>}</label><textarea className="iv-textarea" value={form.terms} onChange={e => { setTermsTouched(true); set('terms', e.target.value) }} disabled={saving} /></div>
                </div>
              </>
            )}

          {justSaved && saved && !saving && !error && (
            <div className="iv-note ok">✓ Saved as <b>{saved.invoiceNumber}</b>.{saved.movedInvoice ? <> The invoice that had this number is now <b>{saved.movedInvoice.now}</b>.</> : null} Download the PDF below — you can also find it any time on the <b>Invoices</b> page.</div>
          )}
          {error && (
            <div className="iv-note err">
              {error}
              {dupInvoice && <> — <button type="button" className="iv-link" onClick={() => { setSaved(dupInvoice); setForm(invoiceToForm(dupInvoice)); setTab('preview'); setError(''); setDupInvoice(null) }}>Open {dupInvoice.invoiceNumber}</button></>}
            </div>
          )}
        </div>

        <div className="iv-mfoot">
          <span style={{ fontSize: 13, fontWeight: 600 }}>Total {money(totals.total, cur)}</span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="iv-btn" onClick={close} disabled={saving || downloading}>Close</button>
            {saved && <button type="button" className="iv-btn" onClick={download} disabled={downloading || saving}>{downloading ? 'Preparing PDF…' : '⬇ Download PDF'}</button>}
            {companies.length > 0 && !loadError && (
              <button type="button" className="iv-btn primary" onClick={save} disabled={saving || loading}>
                {saving ? 'Saving…' : saved ? 'Save Changes' : 'Save Invoice'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

// ═════════════════════════════════════════════════════════════
//  INVOICES PAGE  (/invoices)
// ═════════════════════════════════════════════════════════════
const Invoices = () => {
  const [invoices, setInvoices] = useState([])
  const [companies, setCompanies] = useState([])
  const [projects, setProjects] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  // ─── Delete several at once: ids ticked in the list ───
  const [selected, setSelected] = useState(() => new Set())
  const [customerFilter, setCustomerFilter] = useState('all') // 'all' or a customer id
  const [monthFilter, setMonthFilter] = useState('all') // 'all' or "2026-8" (year-month, month 0-based)
  const [editing, setEditing] = useState(null)
  const [viewing, setViewing] = useState(null)
  const [busy, setBusy] = useState('')
  const [confirm, setConfirm] = useState(null) // { type: 'cancel' | 'delete', invoice }
  const [toast, setToast] = useState(null)
  const [missingCustomer, setMissingCustomer] = useState([]) // projects skipped at month end: no customer set
  const [autoSkipped, setAutoSkipped] = useState([]) // other months not raised, with the reason
  const [autoError, setAutoError] = useState('')
  const [autoBusy, setAutoBusy] = useState(false)
  // This month, project by project, from the last "Raise month-end drafts" click
  const [monthReport, setMonthReport] = useState(null)
  // Renumber every invoice by date → INV-000001, INV-000002, … ({ busy, preview: { total, changed, changes }, error })
  const [renum, setRenum] = useState(null)
  const [view, setView] = useState('invoices') // 'invoices' | 'tracking' (early / late payments)
  const [timingFilter, setTimingFilter] = useState('all') // all | early | ontime | late | overdue | due | partial
  const [projectFilter, setProjectFilter] = useState('all') // payment tracking: 'all' or a project id

  const showToast = (type, msg) => { setToast({ type, msg }); setTimeout(() => setToast(null), 2800) }

  // Renumber: first a preview of what changes, then (after you confirm) the real thing
  const openRenumber = async () => {
    setRenum({ busy: true, preview: null, error: '' })
    try {
      const res = await fetch(`${API_BASE}/invoices/renumber`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dryRun: true }) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(res.status === 404 && !data.error ? 'The server does not have renumbering yet — replace routes/invoiceRoutes.js and models/invoice.js and restart it' : data.error || 'Could not check the numbers')
      setRenum({ busy: false, preview: data, error: '' })
    } catch (err) { setRenum({ busy: false, preview: null, error: err.message }) }
  }
  const runRenumber = async () => {
    setRenum(r => ({ ...r, busy: true, error: '' }))
    try {
      const res = await fetch(`${API_BASE}/invoices/renumber`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not renumber')
      const again = await fetch(`${API_BASE}/invoices/all`)
      const list = await again.json().catch(() => null)
      if (again.ok && Array.isArray(list)) setInvoices(list)
      setRenum(null)
      showToast('success', data.changed ? `${data.changed} invoice number${data.changed !== 1 ? 's' : ''} changed — INV-000001 to ${`INV-${String(data.total).padStart(6, '0')}`}` : 'Every invoice already has its number in date order')
    } catch (err) { setRenum(r => ({ ...r, busy: false, error: err.message })) }
  }

  // Load each list on its own: the invoices show as soon as they arrive, without waiting for
  // companies (logos, used only for PDFs) or projects (names only)
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const iv = await fetch(`${API_BASE}/invoices/all`)
        const ivData = await iv.json().catch(() => [])
        if (!iv.ok) throw new Error(ivData.error || 'Could not load invoices')
        if (!cancelled) setInvoices(Array.isArray(ivData) ? ivData : [])
      } catch (err) { if (!cancelled) setError(err.message) } finally { if (!cancelled) setLoading(false) }
      // Month-end drafts after the list is on screen (it reloads the list only if something changed)
      if (!cancelled) raiseMonthEnd(false)
    })()
    fetch(`${API_BASE}/companies/all`).then(r => r.json()).then(d => { if (!cancelled && Array.isArray(d)) setCompanies(d) }).catch(() => {})
    // Project names: the Project Tracker's saved copy if there is one, else the server
    let cachedProjects = null
    try { cachedProjects = JSON.parse(sessionStorage.getItem(PROJECT_CACHE_KEY) || 'null') } catch { cachedProjects = null }
    if (Array.isArray(cachedProjects)) setProjects(cachedProjects) // shown straight away…
    // …then always the server's copy: new invoice lines use the team's current names and rates from it
    fetch(`${API_BASE}/project/all`).then(r => r.json()).then(d => { if (!cancelled && Array.isArray(d)) setProjects(d) }).catch(() => {})
    return () => { cancelled = true }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Back on this tab (e.g. after marking attendance) → bring the drafts up to date
  useEffect(() => {
    let last = Date.now()
    const again = () => {
      if (document.visibilityState === 'hidden' || Date.now() - last < 10000) return
      last = Date.now()
      raiseMonthEnd(false)
    }
    window.addEventListener('focus', again)
    document.addEventListener('visibilitychange', again)
    return () => { window.removeEventListener('focus', again); document.removeEventListener('visibilitychange', again) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Month-end invoices: the server raises them every few hours; this catches up straight away
  // and shows which months were not raised and why.
  const raiseMonthEnd = async (manual) => {
    setAutoBusy(true)
    try {
      const res = await fetch(`${API_BASE}/invoices/auto-raise${manual ? '?force=1' : ''}`, { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(res.status === 404
          ? 'The server does not have month-end invoices yet — replace routes/invoiceRoutes.js and models/invoice.js on the backend and restart it'
          : data.error || `Month-end invoices could not run (error ${res.status})`)
      }
      if (!(Number(data.version) >= 4)) {
        throw new Error("The server is still running an older routes/invoiceRoutes.js — that one raises a month's drafts only on its last day. Replace it with the new file and restart the backend")
      }
      if (manual && data.thisMonth) setMonthReport(data.thisMonth)
      setAutoError('')
      setMissingCustomer(Array.isArray(data.missingCustomer) ? data.missingCustomer : [])
      setAutoSkipped(Array.isArray(data.skipped) ? data.skipped : [])
      if (data.created > 0 || data.updated > 0) {
        const again = await fetch(`${API_BASE}/invoices/all`)
        const list = await again.json().catch(() => null)
        if (again.ok && Array.isArray(list)) setInvoices(list)
        forgetProjectCache()
        if (data.created > 0) showToast('success', `${data.created} month-end invoice${data.created > 1 ? 's' : ''} raised as draft — check and Confirm`)
        else if (manual) showToast('success', `${data.updated} draft${data.updated > 1 ? 's' : ''} updated from attendance`)
      } else if (manual) {
        showToast('success', data.running ? 'Already checking — try again in a moment' : new Date().getDate() < 23 ? "No new month-end invoices to raise — this month's are raised on the 23rd" : 'No new month-end invoices to raise')
      }
    } catch (err) {
      setAutoError(err.message === 'Failed to fetch' ? 'Could not reach the server to raise month-end invoices' : err.message)
    } finally { setAutoBusy(false) }
  }

  const logoFor = (inv) => (companies.find(c => c._id === String(inv.companyId)) || {}).logo || ''
  // Older invoices were saved before some company details were filled in (e.g. the website):
  // the PDF / preview fills those blanks from the company as it is now. Details already on the invoice stay.
  const withCompany = (inv) => {
    const c = companies.find(x => x._id === String(inv.companyId))
    if (!c) return inv
    const seller = { ...(inv.seller || {}) }
    ;['website', 'email', 'phone'].forEach(k => { if (!String(seller[k] || '').trim() && String(c[k] || '').trim()) seller[k] = c[k] })
    return { ...inv, seller }
  }
  const signatureFor = (inv) => (companies.find(c => c._id === String(inv.companyId)) || {}).signature || ''
  const projectName = (inv) => (projects.find(p => p._id === String(inv.projectId)) || {}).projectName || ''
  const replace = (inv) => setInvoices(list => list.map(x => (x._id === inv._id ? inv : x)))

  // Customers that have invoices, A → Z, with how many each
  const customerOptions = useMemo(() => {
    const map = new Map()
    invoices.forEach(inv => {
      const id = String(inv.customerId || '')
      if (!id) return
      const o = map.get(id) || { id, name: inv.buyer?.legalName || 'Customer', count: 0 }
      o.count += 1
      map.set(id, o)
    })
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name))
  }, [invoices])
  // Billing month of an invoice: the project month it bills, else the month of its date → "2026-8"
  const monthKeyOf = (inv) => {
    if (inv.month !== null && inv.month !== undefined && inv.year) return `${inv.year}-${Number(inv.month)}`
    const [y, m] = String(inv.invoiceDate || '').split('-').map(Number)
    return y && m ? `${y}-${m - 1}` : ''
  }
  // Months that have invoices, newest first
  const monthOptions = useMemo(() => {
    const map = new Map()
    invoices.forEach(inv => {
      const key = monthKeyOf(inv)
      if (!key) return
      const [y, m] = key.split('-').map(Number)
      const o = map.get(key) || { key, y, m, label: `${MONTH_FULL[m]} ${y}`, count: 0 }
      o.count += 1
      map.set(key, o)
    })
    return [...map.values()].sort((a, b) => (b.y - a.y) || (b.m - a.m))
  }, [invoices])
  // Invoice number order: INV-000001, INV-000002, … (numbers compared as numbers).
  // Drafts have no number yet → after the numbered invoices, oldest work month first.
  // The list uses it reversed: drafts on top, then the highest number down to INV-000001 at the bottom.
  const byInvoiceNumber = (a, b) => {
    const draftA = a.status === 'draft' || String(a.invoiceNumber || '').startsWith('DRAFT-')
    const draftB = b.status === 'draft' || String(b.invoiceNumber || '').startsWith('DRAFT-')
    if (draftA !== draftB) return draftA ? 1 : -1
    if (draftA) return (Number(a.year) - Number(b.year)) || (Number(a.month) - Number(b.month)) || String(a.invoiceDate || '').localeCompare(String(b.invoiceDate || ''))
    return String(a.invoiceNumber || '').localeCompare(String(b.invoiceNumber || ''), 'en', { numeric: true, sensitivity: 'base' })
      || String(a.invoiceDate || '').localeCompare(String(b.invoiceDate || ''))
  }
  // Month-end drafts with nothing marked in the timesheet (₹0) — listed on their own, not with the invoices
  const isUnfilled = (inv) => inv.status === 'draft' && !(Number(inv.total) > 0)
  // The chosen customer's / month's invoices (all of them when nothing is picked)
  const filteredAll = useMemo(() => invoices.filter(inv =>
    (customerFilter === 'all' || String(inv.customerId) === customerFilter) &&
    (monthFilter === 'all' || monthKeyOf(inv) === monthFilter)
  ), [invoices, customerFilter, monthFilter])
  const unfilled = useMemo(() => filteredAll.filter(isUnfilled)
    .sort((a, b) => (Number(a.year) - Number(b.year)) || (Number(a.month) - Number(b.month))), [filteredAll])
  const scoped = useMemo(() => filteredAll.filter(inv => !isUnfilled(inv)), [filteredAll])
  const monthLabel = (monthOptions.find(o => o.key === monthFilter) || {}).label || ''
  const customerName = (customerOptions.find(o => o.id === customerFilter) || {}).name || ''

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    const statusOk = (inv) => statusFilter === 'all' ? true
      : statusFilter === 'overdue' ? isOverdue(inv)
      : statusFilter === 'partial' ? isPartlyPaid(inv) && !isOverdue(inv)
      : statusFilter === 'issued' ? inv.status === 'issued' && !isPartlyPaid(inv) && !isOverdue(inv)
      : inv.status === statusFilter
    return scoped.filter(inv =>
      statusOk(inv) &&
      (!q || [inv.invoiceNumber, inv.buyer?.legalName, inv.buyer?.gstin, projectName(inv)].filter(Boolean).join(' ').toLowerCase().includes(q)))
      .sort((a, b) => byInvoiceNumber(b, a)) // newest number first, INV-000001 last
  }, [scoped, search, statusFilter, projects]) // eslint-disable-line react-hooks/exhaustive-deps
  // Only invoices on screen stay ticked (changing a filter drops the rest)
  useEffect(() => {
    setSelected(sel => {
      if (!sel.size) return sel
      const on = new Set(shown.map(inv => inv._id))
      const n = new Set([...sel].filter(id => on.has(id)))
      return n.size === sel.size ? sel : n
    })
  }, [shown])
  const selectedList = shown.filter(inv => selected.has(inv._id))

  // Banner figures follow the customer filter
  // All in ₹ · each unpaid invoice counts once: Overdue (past the due date) → Partly paid → Unpaid
  const sums = useMemo(() => {
    const t = { billed: 0, received: 0, unpaid: 0, partial: 0, overdue: 0, nUnpaid: 0, nPartial: 0, nOverdue: 0 }
    scoped.filter(i => i.status !== 'cancelled' && i.status !== 'draft').forEach(i => {
      t.billed += totalInr(i)
      t.received += receivedInr(i)
      if (i.status !== 'issued') return
      const bal = balanceInr(i)
      if (isOverdue(i)) { t.overdue += bal; t.nOverdue++ }
      else if (isPartlyPaid(i)) { t.partial += bal; t.nPartial++ }
      else { t.unpaid += bal; t.nUnpaid++ }
    })
    Object.keys(t).forEach(k => { t[k] = round2(t[k]) })
    return t
  }, [scoped])
  const liveCount = scoped.filter(i => i.status !== 'cancelled' && i.status !== 'draft').length
  const draftCount = scoped.filter(i => i.status === 'draft').length
  const overdueCount = scoped.filter(isOverdue).length
  const partlyCount = scoped.filter(isPartlyPaid).length

  // ─── Payment tracking: early / on time / late (paid) and overdue / not due (unpaid) ───
  const tracked = useMemo(() => {
    const q = search.trim().toLowerCase()
    return scoped
      .filter(inv => inv.status === 'issued' || inv.status === 'paid')
      .filter(inv => !q || [inv.invoiceNumber, inv.buyer?.legalName, inv.buyer?.gstin, projectName(inv)].filter(Boolean).join(' ').toLowerCase().includes(q))
      .map(inv => ({ inv, t: paymentTiming(inv), partly: isPartlyPaid(inv), pid: inv.projectId ? String(inv.projectId) : 'none', project: projectName(inv) || 'No project' }))
  }, [scoped, search, projects]) // eslint-disable-line react-hooks/exhaustive-deps
  const trackProjects = useMemo(() => {
    const m = new Map()
    tracked.forEach(x => { if (!m.has(x.pid)) m.set(x.pid, x.project) })
    return [...m.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))
  }, [tracked])
  const trackBase = tracked.filter(x => projectFilter === 'all' || x.pid === projectFilter)
  const trackShown = trackBase.filter(x => timingFilter === 'all' || (timingFilter === 'partial' ? x.partly : x.t.key === timingFilter))
  const trackCounts = { early: 0, ontime: 0, late: 0, overdue: 0, due: 0, partial: 0 }
  trackBase.forEach(x => { trackCounts[x.t.key] += 1; if (x.partly) trackCounts.partial += 1 })
  const avgVsDue = (list) => {
    const paid = list.filter(x => x.inv.status === 'paid')
    if (!paid.length) return null
    return Math.round(paid.reduce((s, x) => s + x.t.days, 0) / paid.length * 10) / 10
  }
  const avgText = (a) => (a === null ? '—' : a < 0 ? `${-a} days early` : a === 0 ? 'On time' : `${a} days late`)
  const inrOf = (inv, amt) => (inv.currency && inv.currency !== 'INR' ? amt * (Number(inv.fxRate) || 0) : amt)
  // One row per project
  const trackByProject = useMemo(() => {
    const m = new Map()
    trackBase.forEach(x => {
      const r = m.get(x.pid) || { id: x.pid, name: x.project, list: [], early: 0, ontime: 0, late: 0, overdue: 0, due: 0, outstanding: 0 }
      r.list.push(x); r[x.t.key] += 1
      r.outstanding += balanceInr(x.inv)
      m.set(x.pid, r)
    })
    return [...m.values()].map(r => {
      const paidN = r.early + r.ontime + r.late
      return { ...r, n: r.list.length, avg: avgVsDue(r.list), onTimeRate: paidN ? Math.round((r.early + r.ontime) / paidN * 100) : null, outstanding: round2(r.outstanding) }
    }).sort((a, b) => (b.late + b.overdue) - (a.late + a.overdue) || a.name.localeCompare(b.name))
  }, [trackBase]) // eslint-disable-line react-hooks/exhaustive-deps
  const downloadTracking = () => {
    const esc = (v) => { const x = String(v ?? ''); return /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x }
    const lines = [['Invoice', 'Project', 'Period', 'Customer', 'Invoice date', 'Due date', 'Total (₹)', 'Received (₹)', 'TDS withheld (₹)', 'Balance (₹)', 'Payments', 'Status', 'Days vs due (− early, + late)']]
    trackShown.forEach(({ inv, t, project }) => lines.push([
      inv.invoiceNumber, project, inv.month !== null && inv.month !== undefined ? `${MONTH_FULL[inv.month]} ${inv.year}` : '', inv.buyer?.legalName || '',
      inv.invoiceDate, dueDateOf(inv), totalInr(inv), receivedInr(inv), withheldInr(inv), balanceInr(inv),
      paymentsOf(inv).map(pm => `${pm.date}: ₹${pmInr(pm, inv)}${pm.withheld ? ` + TDS ₹${toInr(inv, pm.withheld)}` : ''} (${payTiming(pm, inv).text})`).join(' | '),
      timingText(t), t.days,
    ]))
    const blob = new Blob(['\ufeff' + lines.map(l => l.map(esc).join(',')).join('\n')], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = `Payment_tracking_${todayISO()}.csv`; a.click()
    URL.revokeObjectURL(url)
  }
  const currentFY = (() => {
    const d = new Date(), fy = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1
    return `FY ${fy}-${String((fy + 1) % 100).padStart(2, '0')}`
  })()

  const download = async (inv) => {
    setBusy(inv._id)
    try { await downloadInvoicePdf(withCompany(inv), logoFor(inv), signatureFor(inv)) } catch (err) { showToast('error', err.message) } finally { setBusy('') }
  }
  // Record payment: one payment at a time (part or full), each with its own date
  const [paying, setPaying] = useState(null) // { invoice, date, amount, withheld, note, error, removing }
  const [rowDates, setRowDates] = useState({}) // invoice id → "Received on" date typed in the row
  // TDS is filled in from the invoice's TDS % (change it if the client deducted a different amount)
  // Invoices in another currency (e.g. SGD): you enter the ₹ that reached your bank and the rate;
  // the SGD it settles = ₹ ÷ rate (the invoice keeps showing SGD)
  // Foreign-currency invoices (international projects): you enter only the ₹ received.
  // It covers the balance by default ($2,000) → actual rate = ₹ ÷ that; expected rate = the month's rate in the Project Tracker
  const expectedRateOf = (inv) => {
    const pr = projects.find(x => String(x._id) === String(inv.projectId))
    const mon = inv.month !== null && inv.month !== undefined ? MONTH_FULL[inv.month].slice(0, 3) : null
    const bd = pr && mon ? (pr.monthlyBreakdowns || []).find(b => b.month === mon && Number(b.year) === Number(inv.year)) : null
    return Number(bd && bd.fxRate) || Number(pr && pr.defaultFxRate) || Number(inv.fxRate) || 0
  }
  // The ₹ received settles the whole balance (no TDS) → actual rate = ₹ ÷ balance
  const inrFields = (inv) => (isForeignInvoice(inv) ? { amountInr: '', expectedFxRate: expectedRateOf(inv), amount: balanceOf(inv), withheld: 0 } : {})
  const openPaid = (inv) => {
    const d = paymentDefaults(inv)
    setPaying({
      invoice: inv, date: rowDates[inv._id] || todayISO(), error: '', removing: null, note: '',
      ...d, ...inrFields(inv),
    })
  }
  const recordPayment = async () => {
    const p = paying
    const inv = p.invoice
    if (!p.date) { setPaying({ ...p, error: 'Enter the date the payment was received' }); return }
    if (p.date < inv.invoiceDate) { setPaying({ ...p, error: 'Payment date is before the invoice date' }); return }
    const inrPaid = isForeignInvoice(inv)
    if (inrPaid) {
      if (p.amountInr !== '' && !(Number(p.amountInr) >= 0)) { setPaying({ ...p, error: 'Enter the amount received in ₹' }); return }
      if (Number(p.amountInr) > 0 && !(Number(p.amount) > 0)) { setPaying({ ...p, error: `Enter the ${inv.currency} amount this payment covers` }); return }
      if (!(Number(p.amountInr) > 0 || Number(p.withheld) > 0)) { setPaying({ ...p, error: 'Enter the amount received in ₹' }); return }
    } else if (!(Number(p.amount) > 0 || Number(p.withheld) > 0)) { setPaying({ ...p, error: 'Enter the amount received' }); return }
    const settles = Number(p.amount) || 0
    setBusy(inv._id)
    try {
      const res = await fetch(`${API_BASE}/invoices/payment/${inv._id}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: p.date, amount: settles, withheld: Number(p.withheld) || 0, note: p.note,
          ...(inrPaid && Number(p.amountInr) > 0 ? {
            amountInr: Number(p.amountInr),
            fxRate: Math.round((Number(p.amountInr) / settles) * 10000) / 10000,   // actual rate
            ...(Number(p.expectedFxRate) > 0 ? { expectedFxRate: Number(p.expectedFxRate) } : {}),
          } : {}),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(res.status === 404 && !data.error ? 'The server does not have part payments yet — replace routes/invoiceRoutes.js and models/invoice.js and restart it' : data.error || 'Could not record the payment')
      replace(data)
      forgetProjectCache()
      setPaying(null)
      showToast('success', data.status === 'paid'
        ? `${data.invoiceNumber} paid in full`
        : `${inrPaid ? rs(p.amountInr) : rs(settles)} recorded · ${rs(balanceInr(data))} still due`)
    } catch (err) { setPaying(cur => cur && { ...cur, error: err.message }) } finally { setBusy('') }
  }
  const removePayment = async (inv, pid) => {
    setBusy(inv._id)
    try {
      const res = await fetch(`${API_BASE}/invoices/payment/${inv._id}/${pid}`, { method: 'DELETE' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not remove the payment')
      replace(data)
      forgetProjectCache()
      setPaying(cur => { if (!cur) return cur; const d = paymentDefaults(data); return { ...cur, invoice: data, removing: null, error: '', ...d, ...inrFields(data) } })
      showToast('success', 'Payment removed')
    } catch (err) { setPaying(cur => cur && { ...cur, error: err.message, removing: null }) } finally { setBusy('') }
  }

  const setStatus = async (inv, status, extra = {}) => {
    setBusy(inv._id)
    try {
      const res = await fetch(`${API_BASE}/invoices/status/${inv._id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status, ...extra }) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not update')
      replace(data)
      forgetProjectCache()
      showToast('success', status === 'paid' ? `${data.invoiceNumber} paid · ${rs(receivedInr(data))} on ${fmtDate(data.paidDate)}` : `${data.invoiceNumber} marked ${status}`)
      return true
    } catch (err) { showToast('error', err.message); return false } finally { setBusy(''); setConfirm(null) }
  }
  // Draft → real invoice: the server gives it the next invoice number
  const confirmDraft = async (inv) => {
    setBusy(inv._id)
    try {
      const res = await fetch(`${API_BASE}/invoices/confirm/${inv._id}`, { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not confirm')
      replace(data)
      forgetProjectCache()
      showToast('success', `Confirmed as ${data.invoiceNumber}`)
    } catch (err) { showToast('error', err.message) } finally { setBusy('') }
  }
  // Tick / untick one invoice, or every invoice the filters show
  const toggleSelect = (id) => setSelected(sel => { const n = new Set(sel); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const toggleSelectAll = (list) => setSelected(sel => {
    const allOn = list.length > 0 && list.every(inv => sel.has(inv._id))
    const n = new Set(sel)
    list.forEach(inv => { if (allOn) n.delete(inv._id); else n.add(inv._id) })
    return n
  })
  const removeMany = async (list) => {
    if (!list.length) return
    setBusy('bulk')
    const ids = list.map(inv => inv._id)
    try {
      let gone = []
      const res = await fetch(`${API_BASE}/invoices/delete-many`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok) gone = (data.ids || ids).map(String)
      else if (res.status === 404 && !data.error) {
        // Server without the bulk route yet → one at a time
        for (const id of ids) {
          const r = await fetch(`${API_BASE}/invoices/delete/${id}`, { method: 'DELETE' })
          if (r.ok) gone.push(id)
        }
      } else throw new Error(data.error || 'Could not delete')
      const goneSet = new Set(gone)
      setInvoices(all => all.filter(x => !goneSet.has(String(x._id))))
      setSelected(new Set())
      if (list.some(inv => inv.projectId && (Number(inv.amountPaid) > 0 || paymentsOf(inv).length))) forgetProjectCache()
      showToast(gone.length === ids.length ? 'success' : 'error',
        gone.length === ids.length ? `${gone.length} invoice${gone.length !== 1 ? 's' : ''} deleted` : `${gone.length} of ${ids.length} deleted — try the rest again`)
    } catch (err) { showToast('error', err.message) } finally { setBusy(''); setConfirm(null) }
  }
  const remove = async (inv) => {
    setBusy(inv._id)
    try {
      const res = await fetch(`${API_BASE}/invoices/delete/${inv._id}`, { method: 'DELETE' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not delete')
      setInvoices(list => list.filter(x => x._id !== inv._id))
      showToast('success', `${inv.invoiceNumber} deleted`)
    } catch (err) { showToast('error', err.message) } finally { setBusy(''); setConfirm(null) }
  }

  return (
    <div className="iv-root ivp-page">
      <style>{STYLES}{`
        .ivp-page { width: 100%; min-height: 100vh; background: #f8fafc; padding: clamp(16px, 2.2vw, 32px) clamp(14px, 2.4vw, 36px) 60px; }
        .ivp-crumb { font-size: 12px; font-weight: 700; letter-spacing: 1.4px; text-transform: uppercase; color: #4f46e5; }
        .ivp-title { font-size: clamp(26px, 2.4vw, 32px); font-weight: 800; color: #0f172a; margin: 6px 0 0; letter-spacing: -0.7px; }
        .ivp-sub { font-size: 14.5px; color: #64748b; margin: 6px 0 0; }
        .ivp-bulk { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 10px 16px; border-bottom: 1px solid #f1f5f9; background: #f8fafc; font-size: 13px; color: #0f172a; }
        .ivp-bulk.on { background: #fef2f2; border-bottom-color: #fecaca; }
        .ivp-check { width: 38px; text-align: center !important; padding-left: 14px !important; padding-right: 4px !important; }
        .ivp-check input { width: 16px; height: 16px; accent-color: #4338ca; cursor: pointer; }
        .ivp-table tr.picked td { background: #eef2ff; }
        .ivp-head { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; flex-wrap: wrap; margin-bottom: 22px; }

        .ivp-kpi {
          display: flex; align-items: center; justify-content: space-between; gap: 20px; flex-wrap: wrap;
          border-radius: 18px; padding: clamp(18px, 2vw, 26px) clamp(20px, 2.2vw, 30px); margin-bottom: 22px; color: #fff;
          background: linear-gradient(90deg, #1e1b4b 0%, #312e81 55%, #3730a3 100%);
          box-shadow: 0 12px 28px rgba(30,27,75,0.2);
        }
        .ivp-kpi-figs { display: flex; align-items: center; flex-wrap: wrap; gap: clamp(18px, 3vw, 48px); }
        .ivp-kpi-sep { width: 1px; height: 46px; background: rgba(99,102,241,0.55); }
        .ivp-kpi-label { font-size: 12.5px; font-weight: 600; letter-spacing: 1px; text-transform: uppercase; color: #c7d2fe; }
        .ivp-kpi-label.amber { color: #fcd34d; }
        .ivp-kpi-val { font-size: clamp(24px, 2.3vw, 32px); font-weight: 800; letter-spacing: -0.6px; margin-top: 4px; font-variant-numeric: tabular-nums; }
        .ivp-kpi-val.amber { color: #fcd34d; }
        .ivp-kpi-val.rose { color: #fda4af; }
        .ivp-kpi-fig { all: unset; cursor: pointer; border-radius: 10px; padding: 2px 4px; margin: -2px -4px; }
        .ivp-kpi-fig:hover { background: rgba(255,255,255,0.08); }
        .ivp-kpi-fig:focus-visible { outline: 2px solid #a5b4fc; }
        .ivp-kpi-cur { font-size: 11px; font-weight: 600; color: #a5b4fc; margin-left: 6px; letter-spacing: 0.5px; }
        .ivp-kpi-pills { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
        .ivp-kpi-pill { padding: 6px 14px; border-radius: 999px; font-size: 13px; font-weight: 600; letter-spacing: 0.5px; text-transform: uppercase; background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.16); color: #e0e7ff; white-space: nowrap; }
        .ivp-kpi-pill.indigo { background: rgba(99,102,241,0.3); border-color: rgba(129,140,248,0.35); color: #fff; }
        .ivp-kpi-pill.rose { background: rgba(244,63,94,0.2); border-color: rgba(251,113,133,0.35); color: #fecdd3; }
        .ivp-kpi-pill.violet { background: rgba(139,92,246,0.3); border-color: rgba(167,139,250,0.45); color: #ede9fe; cursor: pointer; font-family: inherit; }

        .ivp-tools { display: flex; gap: 12px; flex-wrap: wrap; margin-bottom: 18px; }
        .ivp-search { position: relative; flex: 1 1 320px; }
        .ivp-search svg { position: absolute; left: 15px; top: 50%; transform: translateY(-50%); color: #94a3b8; }
        .ivp-search input, .ivp-status {
          width: 100%; height: 48px; border: 1px solid #e2e8f0; border-radius: 12px; background: #fff; font: inherit; font-size: 15px;
          color: #0f172a; outline: none; box-shadow: 0 1px 2px rgba(15,23,42,0.04); transition: border-color 0.13s, box-shadow 0.13s;
        }
        .ivp-search input { padding: 0 38px 0 44px; }
        .ivp-search input::placeholder { color: #94a3b8; }
        .ivp-search input:focus, .ivp-status:focus { border-color: #4f46e5; box-shadow: 0 0 0 3px rgba(79,70,229,0.14); }
        .ivp-search .clear { position: absolute; right: 10px; top: 50%; transform: translateY(-50%); width: 24px; height: 24px; border: none; border-radius: 7px; background: #f1f5f9; color: #64748b; cursor: pointer; font-size: 15px; line-height: 1; }
        .ivp-status-wrap { position: relative; flex: 0 0 240px; }
        .ivp-status { appearance: none; -webkit-appearance: none; padding: 0 40px 0 18px; font-weight: 500; cursor: pointer; }
        .ivp-status-wrap svg { position: absolute; right: 15px; top: 50%; transform: translateY(-50%); pointer-events: none; color: #64748b; }
        .ivp-customer-wrap { flex: 0 0 280px; }
        .ivp-month-wrap { flex: 0 0 210px; }
        .ivp-kpi-pill.amber { background: rgba(245,158,11,0.22); border-color: rgba(251,191,36,0.45); color: #fef3c7; text-decoration: none; }
        .ivp-unf { margin: 0 0 18px; border: 1px solid #fde68a; border-radius: 16px; background: #fffdf5; overflow: hidden; }
        .ivp-unf-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 14px 18px; border-bottom: 1px solid #fde68a; background: #fffbeb; }
        .ivp-unf-head h3 { margin: 0; font-size: 15px; color: #92400e; }
        .ivp-unf-head p { margin: 0; flex: 1 1 260px; font-size: 12.5px; color: #a16207; }
        .ivp-unf-row { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; padding: 12px 18px; border-top: 1px solid #fef3c7; }
        .ivp-unf-row:first-of-type { border-top: 0; }
        .ivp-unf-month { flex: 0 0 120px; font-weight: 700; color: #0f172a; }
        .ivp-unf-main { flex: 1 1 260px; min-width: 0; }
        .ivp-unf-main b { color: #0f172a; }
        .ivp-unf-people { display: block; font-size: 12px; color: #64748b; margin-top: 2px; }
        .ivp-unf-acts { display: flex; gap: 6px; flex-wrap: wrap; }
        @media (max-width: 560px) { .ivp-unf-month { flex-basis: 100%; } }
        .ivp-customer-wrap .ivp-status { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        @media (max-width: 560px) { .ivp-status-wrap { flex: 1 1 100%; } }

        .ivp-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 18px; overflow: hidden; box-shadow: 0 1px 3px rgba(15,23,42,0.04); }
        .ivp-scroll { overflow-x: auto; }
        .ivp-table { width: 100%; border-collapse: collapse; min-width: 980px; }
        .ivp-table th { text-align: left; font-size: 12.5px; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.9px; padding: 18px 20px; background: rgba(248,250,252,0.8); border-bottom: 1px solid #e2e8f0; }
        .ivp-table td { padding: 20px; border-bottom: 1px solid #f1f5f9; font-size: 14.5px; vertical-align: top; color: #1e293b; }
        .ivp-table tbody tr { transition: background 0.12s; }
        .ivp-table tbody tr:hover td { background: rgba(248,250,252,0.7); }
        .ivp-table tr:last-child td { border-bottom: none; }
        .ivp-table tr.cancelled td { opacity: 0.55; }
        .ivp-inv { font-family: 'JetBrains Mono', ui-monospace, monospace; font-weight: 600; font-size: 14.5px; color: #0f172a; }
        .ivp-cust { font-weight: 600; color: #1e293b; text-transform: uppercase; letter-spacing: 0.2px; }
        .ivp-small { display: block; font-size: 13px; color: #64748b; margin-top: 4px; }
        .ivp-small.mono { font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 12.5px; }
        .ivp-total { font-weight: 700; font-size: 15px; color: #0f172a; }
        .ivp-recv { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; font-size: 13px; color: #64748b; margin-top: 6px; }
        .ivp-date-inline { width: 128px; border: 1px solid transparent; background: transparent; border-radius: 7px; padding: 2px 4px; font: inherit; font-size: 13px; color: #334155; cursor: pointer; }
        .ivp-date-inline:hover { border-color: #e2e8f0; background: #fff; }
        .ivp-date-inline:focus { outline: none; border-color: #4f46e5; background: #fff; }
        .ivp-actions { display: flex; flex-direction: column; align-items: flex-end; gap: 8px; }
        .ivp-actions-row { display: flex; gap: 6px; justify-content: flex-end; flex-wrap: wrap; }
        .ivp-pay { display: inline-flex; align-items: center; gap: 6px; border: 1px solid #a7f3d0; background: #ecfdf5; border-radius: 10px; padding: 3px 3px 3px 10px; }
        .ivp-pay span { font-size: 12.5px; font-weight: 500; color: #047857; white-space: nowrap; }
        .ivp-pay input { width: 140px; padding: 4px 8px; font-size: 13px; background: #fff; border-radius: 7px; }
        .ivp-empty { padding: 56px 20px; text-align: center; color: #94a3b8; font-size: 14.5px; line-height: 1.7; }
        .ivp-empty b { color: #334155; }
        .ivp-count { padding: 14px 20px; border-top: 1px solid #f1f5f9; font-size: 13.5px; color: #64748b; background: #fff; }
        .ivp-count b { color: #0f172a; }
        .ivp-toast { position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%); padding: 12px 18px; border-radius: 11px; font-size: 13.5px; font-weight: 500; z-index: 1100; background: #0f172a; color: #fff; box-shadow: 0 10px 30px rgba(15,23,42,0.25); }
        .ivp-toast.error { background: #fff; color: #dc2626; border: 1px solid #fecaca; }
        .ivp-kpi-pill.blue { background: rgba(59,130,246,0.25); border-color: rgba(147,197,253,0.45); color: #dbeafe; cursor: pointer; font-family: inherit; }
        .ivp-viewtabs { margin-bottom: 16px; }
        .ivp-paylines { display: block; font-size: 12.5px; color: #475569; margin-top: 6px; line-height: 1.55; }
        .ivp-paylines .tc { margin-top: 6px; }
        .ivt-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; margin-bottom: 18px; }
        .ivt-card { text-align: left; border: 1px solid #e2e8f0; background: #fff; border-radius: 14px; padding: 12px 14px; font: inherit; cursor: pointer; box-shadow: 0 1px 2px rgba(15,23,42,0.04); }
        .ivt-card span { display: block; font-size: 12px; font-weight: 600; color: #64748b; text-transform: uppercase; letter-spacing: 0.6px; }
        .ivt-card b { display: block; font-size: 24px; font-weight: 800; margin-top: 4px; color: #0f172a; font-variant-numeric: tabular-nums; }
        .ivt-card.early b { color: #047857; } .ivt-card.ontime b { color: #0369a1; } .ivt-card.late b { color: #c2410c; }
        .ivt-card.overdue b { color: #e11d48; } .ivt-card.partial b { color: #1d4ed8; }
        .ivt-card.avg { cursor: default; } .ivt-card.avg b { font-size: 18px; }
        .ivt-card.on { border-color: #4f46e5; box-shadow: 0 0 0 3px rgba(79,70,229,0.14); }
        .ivt-h { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; padding: 14px 20px; border-bottom: 1px solid #f1f5f9; }
        .ivt-h h3 { margin: 0; font-size: 15px; color: #0f172a; }
        .ivt-h p { margin: 2px 0 0; font-size: 12.5px; color: #64748b; }
        .ivt-table { width: 100%; border-collapse: collapse; min-width: 900px; }
        .ivt-table th { text-align: left; font-size: 12px; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.8px; padding: 12px 16px; background: rgba(248,250,252,0.8); border-bottom: 1px solid #e2e8f0; white-space: nowrap; }
        .ivt-table td { padding: 13px 16px; border-bottom: 1px solid #f1f5f9; font-size: 13.5px; vertical-align: top; color: #1e293b; }
        .ivt-table td.num, .ivt-table th.num { text-align: right; font-variant-numeric: tabular-nums; }
        .ivt-table tr.click { cursor: pointer; } .ivt-table tr.click:hover td { background: #f8fafc; }
        .ivt-table tr.sel td { background: #eef2ff; }
        .ivt-pay { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 12.5px; margin-bottom: 3px; }
      `}</style>

      <div className="ivp-head">
        <div>
          <h1 className="ivp-title">Invoices</h1>
          <p className="ivp-sub">Raise invoices from the Projects table: ⋯ next to a project → Raise invoice</p>
        </div>
      </div>

      {/* ─── Summary banner ─── */}
      <div className="ivp-kpi">
        <div className="ivp-kpi-figs">
          <div>
            <div className="ivp-kpi-label">Billed</div>
            <div className="ivp-kpi-val">{rs(sums.billed)}</div>
          </div>
          <div className="ivp-kpi-sep" />
          <div>
            <div className="ivp-kpi-label" style={{ color: '#86efac' }}>Received</div>
            <div className="ivp-kpi-val" style={{ color: '#86efac' }}>{rs(sums.received)}</div>
          </div>
          <div className="ivp-kpi-sep" />
          <button type="button" className="ivp-kpi-fig" onClick={() => { setView('invoices'); setStatusFilter('issued') }} title="Not paid yet, not past the due date">
            <div className="ivp-kpi-label amber">Unpaid · {sums.nUnpaid}</div>
            <div className="ivp-kpi-val amber">{rs(sums.unpaid)}</div>
          </button>
          {/* Shown only when there is something partly paid / overdue */}
          {sums.nPartial > 0 && sums.partial > 0 && <>
            <div className="ivp-kpi-sep" />
            <button type="button" className="ivp-kpi-fig" onClick={() => { setView('invoices'); setStatusFilter('partial') }} title="Part received, balance not past the due date">
              <div className="ivp-kpi-label" style={{ color: '#93c5fd' }}>Partly paid · {sums.nPartial}</div>
              <div className="ivp-kpi-val" style={{ color: '#93c5fd' }}>{rs(sums.partial)}</div>
            </button>
          </>}
          {sums.nOverdue > 0 && sums.overdue > 0 && <>
            <div className="ivp-kpi-sep" />
            <button type="button" className="ivp-kpi-fig" onClick={() => { setView('invoices'); setStatusFilter('overdue') }} title="Balance past the due date">
              <div className="ivp-kpi-label" style={{ color: '#fda4af' }}>Overdue · {sums.nOverdue}</div>
              <div className="ivp-kpi-val rose">{rs(sums.overdue)}</div>
            </button>
          </>}
        </div>
        <div className="ivp-kpi-pills">
          {draftCount > 0 && <button type="button" className="ivp-kpi-pill violet" onClick={() => setStatusFilter('draft')} title="Show drafts waiting for confirmation">{draftCount} Draft{draftCount !== 1 ? 's' : ''} to confirm</button>}
          {customerFilter !== 'all' && <span className="ivp-kpi-pill" title="Figures for this customer only">{customerName}</span>}
          {monthFilter !== 'all' && <span className="ivp-kpi-pill" title="Figures for this month only">{monthLabel}</span>}
          {unfilled.length > 0 && <a href="#unfilled-timesheets" className="ivp-kpi-pill amber" title="Months with no timesheet filled">{unfilled.length} Timesheet{unfilled.length !== 1 ? 's' : ''} unfilled</a>}
          <span className="ivp-kpi-pill">{liveCount} Invoice{liveCount !== 1 ? 's' : ''}</span>
          <span className="ivp-kpi-pill indigo">{currentFY}</span>
        </div>
      </div>

      {/* ─── This month, project by project (after "Raise month-end drafts") ─── */}
      {monthReport && (
        <div className="ivp-remind" role="status" style={{ background: '#f8fafc', borderColor: '#e2e8f0', color: '#334155' }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="17" rx="2" /><path d="M3 9h18M8 2v4M16 2v4" /></svg>
          <div>
            <b>{monthReport.label} — month-end drafts</b> (raised from the {monthReport.raiseDay}rd)
            {monthReport.projects.length === 0 ? <div style={{ marginTop: 4 }}>No projects found.</div> : (
              <ul>
                {monthReport.projects.map(p => (
                  <li key={p.projectId}>
                    <b>{p.projectName || 'Project'}</b> — <span style={{ color: p.state === 'draft' || p.state === 'invoiced' ? '#047857' : p.state === 'error' || p.state === 'cancelled' ? '#b91c1c' : '#64748b' }}>{p.text}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <button type="button" className="iv-btn sm" onClick={() => setMonthReport(null)}>Close</button>
        </div>
      )}

      {/* ─── Month-end invoices: errors and months not raised (with the reason) ─── */}
      {autoError && (
        <div className="ivp-remind err" role="alert">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 8v5M12 16h.01" /></svg>
          <div><b>Month-end invoices not raised</b> — {autoError}</div>
          <button type="button" className="iv-btn sm" onClick={() => raiseMonthEnd(true)} disabled={autoBusy}>{autoBusy ? 'Checking…' : 'Try again'}</button>
        </div>
      )}
      {autoSkipped.length > 0 && (
        <div className="ivp-remind" role="status">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 8v5M12 16h.01" /></svg>
          <div>
            <b>Some month-end invoices could not be raised</b> — fix these and click Check again.
            <ul>
              {autoSkipped.map((k, i) => <li key={i}><b>{k.projectName || 'Project'}</b>{k.month ? ` · ${k.month}` : ''} — {k.reason}</li>)}
            </ul>
          </div>
          <button type="button" className="iv-btn sm" onClick={() => raiseMonthEnd(true)} disabled={autoBusy}>{autoBusy ? 'Checking…' : 'Check again'}</button>
        </div>
      )}
      {missingCustomer.length > 0 && (
        <div className="ivp-remind" role="status">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 8v5M12 16h.01" /></svg>
          <div>
            <b>Month-end invoices not raised</b> — {missingCustomer.length === 1 ? 'this project has' : 'these projects have'} no customer. Set the customer on the project (Projects → Edit) and the invoice{missingCustomer.length === 1 && missingCustomer[0].months.length === 1 ? '' : 's'} will be raised as draft{missingCustomer.length === 1 && missingCustomer[0].months.length === 1 ? '' : 's'}.
            <ul>
              {missingCustomer.map(p => <li key={p.projectId}><b>{p.projectName || 'Project'}</b> · {p.months.join(', ')}</li>)}
            </ul>
          </div>
          <button type="button" className="iv-btn sm" onClick={() => raiseMonthEnd(true)} disabled={autoBusy}>{autoBusy ? 'Checking…' : 'Check again'}</button>
        </div>
      )}

      {/* ─── Invoices / Payment tracking ─── */}
      <div className="iv-tabs ivp-viewtabs" role="tablist">
        <button type="button" role="tab" aria-selected={view === 'invoices'} className={`iv-tab${view === 'invoices' ? ' on' : ''}`} onClick={() => setView('invoices')}>Invoices</button>
        <button type="button" role="tab" aria-selected={view === 'tracking'} className={`iv-tab${view === 'tracking' ? ' on' : ''}`} onClick={() => setView('tracking')}>Payment tracking · early / late</button>
      </div>

      {/* ─── Search + status ─── */}
      <div className="ivp-tools">
        <div className="ivp-search">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.35-4.35" /></svg>
          <input placeholder="Search invoice no., customer, project…" value={search} onChange={e => setSearch(e.target.value)} aria-label="Search invoices" />
          {search && <button className="clear" onClick={() => setSearch('')} aria-label="Clear search">×</button>}
        </div>
        <button type="button" className="iv-btn" style={{ height: 'auto', whiteSpace: 'nowrap' }} onClick={openRenumber} disabled={Boolean(renum)}
          title="Number every invoice INV-000001, INV-000002, … in order of invoice date">Renumber by date</button>
        <button type="button" className="iv-btn" style={{ height: 'auto', whiteSpace: 'nowrap' }} onClick={() => raiseMonthEnd(true)} disabled={autoBusy}
          title="Raise draft invoices for every month that has none — this month's are raised from the 23rd">{autoBusy ? 'Checking…' : 'Raise month-end drafts'}</button>
        <div className="ivp-status-wrap ivp-month-wrap">
          <select className="ivp-status" value={monthFilter} onChange={e => setMonthFilter(e.target.value)} aria-label="Filter by month">
            <option value="all">All months</option>
            {monthOptions.map(o => <option key={o.key} value={o.key}>{o.label} ({o.count})</option>)}
          </select>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 9l-7 7-7-7" /></svg>
        </div>
        <div className="ivp-status-wrap ivp-customer-wrap">
          <select className="ivp-status" value={customerFilter} onChange={e => setCustomerFilter(e.target.value)} aria-label="Filter by customer">
            <option value="all">All customers</option>
            {customerOptions.map(o => <option key={o.id} value={o.id}>{o.name} ({o.count})</option>)}
          </select>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 9l-7 7-7-7" /></svg>
        </div>
        {view === 'tracking' ? (<>
        <div className="ivp-status-wrap">
          <select className="ivp-status" value={projectFilter} onChange={e => setProjectFilter(e.target.value)} aria-label="Filter by project">
            <option value="all">All projects</option>
            {trackProjects.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 9l-7 7-7-7" /></svg>
        </div>
        <div className="ivp-status-wrap">
          <select className="ivp-status" value={timingFilter} onChange={e => setTimingFilter(e.target.value)} aria-label="Filter by payment timing">
            <option value="all">Early, on time &amp; late</option>
            <option value="early">Paid early</option>
            <option value="ontime">Paid on the due date</option>
            <option value="late">Paid late</option>
            <option value="overdue">Overdue (not paid in full)</option>
            <option value="due">Not due yet</option>
            <option value="partial">Partly paid</option>
          </select>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 9l-7 7-7-7" /></svg>
        </div>
        </>) : (
        <div className="ivp-status-wrap">
          <select className="ivp-status" value={statusFilter} onChange={e => setStatusFilter(e.target.value)} aria-label="Filter by invoice status">
            <option value="all">All statuses</option>
            <option value="draft">Draft</option>
            <option value="issued">Unpaid (not due yet)</option>
            <option value="partial">Partly paid (not due yet)</option>
            <option value="overdue">Overdue</option>
            <option value="paid">Paid</option>
            <option value="cancelled">Cancelled</option>
          </select>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 9l-7 7-7-7" /></svg>
        </div>
        )}
      </div>

      {/* ─── Unfilled timesheets: month-end drafts with no days marked (₹0) ─── */}
      {view === 'invoices' && !loading && unfilled.length > 0 && (
        <div className="ivp-unf" id="unfilled-timesheets">
          <div className="ivp-unf-head">
            <h3>Unfilled timesheets ({unfilled.length})</h3>
            <p>No attendance marked for these months, so their invoices are ₹0. Fill the timesheet and the invoice moves to Drafts with the amount for the days worked.</p>
            <a className="iv-btn sm" href="/attendance">Fill timesheet ↗</a>
          </div>
          {unfilled.map(inv => (
            <div className="ivp-unf-row" key={inv._id}>
              <div className="ivp-unf-month">{inv.month !== null && inv.month !== undefined ? `${MONTH_FULL[inv.month].slice(0, 3)} ${inv.year}` : fmtDate(inv.invoiceDate)}</div>
              <div className="ivp-unf-main">
                <b>{projectName(inv) || 'Project'}</b> · {inv.buyer?.legalName}
                <span className="ivp-unf-people">{(inv.items || []).map(it => it.description).filter(Boolean).join(', ') || 'No one on the project'} — 0 days</span>
              </div>
              <div className="ivp-unf-acts">
                <button className="iv-btn sm" onClick={() => setEditing(inv)} title="Bill this month by hand instead">Edit</button>
                <button className="iv-btn sm danger" onClick={() => setConfirm({ type: 'cancel', invoice: inv })} title="No invoice for this month">Cancel</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {view === 'invoices' && <div className="ivp-card">
        {loading ? <div className="ivp-empty">Loading…</div>
          : error ? <div className="ivp-empty" style={{ color: '#dc2626' }}>{error}</div>
          : scoped.length === 0 && unfilled.length > 0 && !search && statusFilter === 'all' ? <div className="ivp-empty">No invoices to show yet — {unfilled.length === 1 ? 'the month above needs' : 'the months above need'} a timesheet.</div>
          : invoices.length === 0 ? <div className="ivp-empty">No invoices yet.<br />Go to <b>Projects</b>, click <b>⋯</b> next to a project and choose <b>Raise invoice</b>.</div>
          : shown.length === 0 ? <div className="ivp-empty">No invoices match. <button className="iv-link" onClick={() => { setSearch(''); setStatusFilter('all'); setCustomerFilter('all'); setMonthFilter('all') }}>Clear filters</button></div>
          : (
            <>
              <div className={`ivp-bulk${selectedList.length ? ' on' : ''}`}>
                {selectedList.length ? (<>
                  <b>{selectedList.length} selected</b>
                  <span className="ivp-small" style={{ marginRight: 'auto' }}>
                    {selectedList.length < shown.length
                      ? <button className="iv-link" onClick={() => setSelected(new Set(shown.map(x => x._id)))}>Select all {shown.length} shown</button>
                      : 'Every invoice the filters show'}
                  </span>
                  <button className="iv-btn sm" onClick={() => setSelected(new Set())} disabled={busy === 'bulk'}>Clear</button>
                  <button className="iv-btn sm danger" onClick={() => setConfirm({ type: 'bulk', invoices: selectedList })} disabled={busy === 'bulk'}>
                    {busy === 'bulk' ? 'Deleting…' : `Delete ${selectedList.length} invoice${selectedList.length !== 1 ? 's' : ''}`}
                  </button>
                </>) : (
                  <span className="ivp-small">Tick invoices to delete several at once — filter first, then tick the box in the header to select everything shown.</span>
                )}
              </div>
              <div className="ivp-scroll">
                <table className="ivp-table">
                  <thead><tr><th className="ivp-check">
                    <input type="checkbox" aria-label="Select every invoice shown"
                      checked={shown.length > 0 && shown.every(inv => selected.has(inv._id))}
                      ref={el => { if (el) el.indeterminate = selectedList.length > 0 && selectedList.length < shown.length }}
                      onChange={() => toggleSelectAll(shown)} />
                  </th><th>Invoice</th><th>Customer</th><th>Project / Period</th><th style={{ textAlign: 'right' }}>Total</th><th>Status</th><th style={{ textAlign: 'right' }}>Actions</th></tr></thead>
                  <tbody>
                    {shown.map(inv => {
                      const overdue = isOverdue(inv)
                      return (
                        <tr key={inv._id} className={`${inv.status}${selected.has(inv._id) ? ' picked' : ''}`}>
                          <td className="ivp-check">
                            <input type="checkbox" checked={selected.has(inv._id)} onChange={() => toggleSelect(inv._id)}
                              aria-label={`Select ${inv.status === 'draft' ? 'draft' : inv.invoiceNumber}`} />
                          </td>
                          <td>
                            <div className="ivp-inv">{inv.status === 'draft' ? <span style={{ color: '#7c3aed' }}>Draft</span> : inv.invoiceNumber}</div>
                            <span className="ivp-small">{fmtDate(inv.invoiceDate)}{inv.dueDate ? ` • due ${fmtDate(inv.dueDate)}` : ''}</span>
                          </td>
                          <td>
                            <div className="ivp-cust">{inv.buyer?.legalName}</div>
                            <span className={`ivp-small${inv.buyer?.gstin ? ' mono' : ''}`}>{inv.buyer?.gstin || (inv.buyer?.type === 'international' ? inv.buyer?.address?.country : '')}</span>
                          </td>
                          <td>
                            <div style={{ fontWeight: 500 }}>{projectName(inv) || <span style={{ color: '#cbd5e1' }}>—</span>}</div>
                            <span className="ivp-small">{inv.milestoneName ? `🎯 ${inv.milestoneName} · due ${MONTH_FULL[inv.month]} ${inv.year}` : inv.month !== null && inv.month !== undefined ? `${MONTH_FULL[inv.month]} ${inv.year}` : ''}</span>
                          </td>
                          <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                            <div className="ivp-total">{rs(totalInr(inv))}</div>
                            <span className="ivp-small">{inv.taxTotal ? `incl. GST ${rs(toInr(inv, inv.taxTotal))}` : inv.supplyType === 'export' ? 'Export' : 'No GST'}</span>
                            {isPartlyPaid(inv) && <span className="ivp-small" style={{ color: '#b45309', fontWeight: 600 }}>Balance {rs(balanceInr(inv))}</span>}
                          </td>
                          <td>
                            <span className={`iv-badge ${overdue ? 'overdue' : isPartlyPaid(inv) ? 'partial' : inv.status}`}>
                              {inv.status === 'draft' ? 'Draft' : overdue ? (isPartlyPaid(inv) ? 'Overdue · part paid' : 'Overdue') : isPartlyPaid(inv) ? 'Partly paid' : inv.status === 'issued' ? 'Unpaid' : inv.status === 'paid' ? 'Paid' : 'Cancelled'}
                            </span>
                            {inv.status === 'draft' && <span className="ivp-small" style={{ display: 'block', marginTop: 4 }}>
                              {inv.autoLines === false ? 'Edited · check and confirm' : 'Follows attendance · check and confirm'}
                            </span>}
                            {(inv.status === 'paid' || isPartlyPaid(inv)) && (
                              <span className="ivp-paylines">
                                {paymentsOf(inv).map((pm, i) => (
                                  <span key={pm._id || i} style={{ display: 'block' }}>
                                    {rs(pmInr(pm, inv))}{pm.withheld > 0 ? ` + TDS ${rs(toInr(inv, pm.withheld))}` : ''} on {fmtDate(pm.date)}
                                  </span>
                                ))}
                                {isPartlyPaid(inv) && <span style={{ display: 'block', color: '#b45309', fontWeight: 600 }}>{rs(balanceInr(inv))} remaining</span>}
                              </span>
                            )}
                            {(() => {
                              const tm = paymentTiming(inv)
                              return tm && (inv.status === 'paid' || tm.key === 'overdue') ? <span className={`iv-tchip ${tm.key}`} style={{ marginTop: 6 }}>{timingText(tm)}</span> : null
                            })()}
                          </td>
                          <td>
                            <div className="ivp-actions">
                              <div className="ivp-actions-row">
                                <button className="iv-btn sm" onClick={() => setViewing(inv)}>View</button>
                                <button className="iv-btn sm" onClick={() => download(inv)} disabled={busy === inv._id}>{busy === inv._id ? '…' : 'PDF'}</button>
                                {inv.status !== 'cancelled' && <button className="iv-btn sm" onClick={() => setEditing(inv)}>Edit</button>}
                              </div>
                              {inv.status === 'issued' && (
                                <div className="ivp-pay">
                                  <span>Received on</span>
                                  <input type="date" className="iv-input" min={inv.invoiceDate}
                                    value={rowDates[inv._id] || todayISO()} aria-label={`Received on ${inv.invoiceNumber}`}
                                    onChange={e => setRowDates(d => ({ ...d, [inv._id]: e.target.value }))} />
                                </div>
                              )}
                              <div className="ivp-actions-row">
                                {inv.status === 'draft' && <button className="iv-btn sm violet" onClick={() => confirmDraft(inv)} disabled={busy === inv._id}>{busy === inv._id ? 'Confirming…' : 'Confirm'}</button>}
                                {inv.status === 'issued' && <button className="iv-btn sm green" onClick={() => openPaid(inv)} disabled={busy === inv._id} title="Record a full or part payment">Record payment</button>}
                                {inv.status === 'paid' && <button className="iv-btn sm" onClick={() => openPaid(inv)} disabled={busy === inv._id} title="See or remove the payments">Payments</button>}
                                {inv.status === 'paid' && <button className="iv-btn sm" onClick={() => setStatus(inv, 'issued')} disabled={busy === inv._id} title="Removes every payment">Mark unpaid</button>}
                                {inv.status !== 'cancelled'
                                  ? <button className="iv-btn sm danger" onClick={() => setConfirm({ type: 'cancel', invoice: inv })}>Cancel</button>
                                  : <button className="iv-btn sm danger" onClick={() => setConfirm({ type: 'delete', invoice: inv })}>Delete</button>}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <div className="ivp-count">Showing <b>{shown.length}</b> of <b>{invoices.length - invoices.filter(isUnfilled).length}</b> invoice{invoices.length !== 1 ? 's' : ''}{monthFilter !== 'all' && <> · <b>{monthLabel}</b></>}{customerFilter !== 'all' && <> · <b>{customerName}</b></>}</div>
            </>
          )}
      </div>}

      {/* ─── Payment tracking: early / late, project-wise and invoice-wise ─── */}
      {view === 'tracking' && (loading ? <div className="ivp-card"><div className="ivp-empty">Loading…</div></div> : <>
        <div className="ivt-cards">
          {[['early', 'Paid early'], ['ontime', 'Paid on due date'], ['late', 'Paid late'], ['overdue', 'Overdue'], ['due', 'Not due yet'], ['partial', 'Partly paid']].map(([k, l]) => (
            <button key={k} type="button" className={`ivt-card ${k}${timingFilter === k ? ' on' : ''}`} onClick={() => setTimingFilter(timingFilter === k ? 'all' : k)} title="Click to filter">
              <span>{l}</span><b>{trackCounts[k]}</b>
            </button>
          ))}
          <div className="ivt-card avg"><span>Paid on average</span><b>{avgText(avgVsDue(trackBase))}</b></div>
        </div>

        <div className="ivp-card" style={{ marginBottom: 18 }}>
          <div className="ivt-h">
            <div><h3>Project-wise</h3><p>Paid invoices by when the last payment came in, against the due date. Click a project to see its invoices.</p></div>
            {projectFilter !== 'all' && <button type="button" className="iv-btn sm" onClick={() => setProjectFilter('all')}>All projects</button>}
          </div>
          {trackByProject.length === 0 ? <div className="ivp-empty">No issued or paid invoices for these filters.</div> : (
            <div className="ivp-scroll">
              <table className="ivt-table">
                <thead><tr><th>Project</th><th className="num">Invoices</th><th className="num">Early</th><th className="num">On time</th><th className="num">Late</th><th className="num">Overdue</th><th className="num">Not due</th><th className="num">Paid on time</th><th className="num">Average vs due</th><th className="num">Outstanding (₹)</th></tr></thead>
                <tbody>
                  {trackByProject.map(r => (
                    <tr key={r.id} className={`click${projectFilter === r.id ? ' sel' : ''}`} onClick={() => setProjectFilter(projectFilter === r.id ? 'all' : r.id)}>
                      <td style={{ fontWeight: 600 }}>{r.name}</td>
                      <td className="num">{r.n}</td>
                      <td className="num" style={{ color: r.early ? '#047857' : '#cbd5e1' }}>{r.early}</td>
                      <td className="num" style={{ color: r.ontime ? '#0369a1' : '#cbd5e1' }}>{r.ontime}</td>
                      <td className="num" style={{ color: r.late ? '#c2410c' : '#cbd5e1', fontWeight: r.late ? 700 : 400 }}>{r.late}</td>
                      <td className="num" style={{ color: r.overdue ? '#e11d48' : '#cbd5e1', fontWeight: r.overdue ? 700 : 400 }}>{r.overdue}</td>
                      <td className="num" style={{ color: r.due ? '#475569' : '#cbd5e1' }}>{r.due}</td>
                      <td className="num">{r.onTimeRate === null ? '—' : `${r.onTimeRate}%`}</td>
                      <td className="num">{avgText(r.avg)}</td>
                      <td className="num" style={{ fontWeight: 600 }}>{r.outstanding > 0 ? money(r.outstanding, 'INR') : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="ivp-card">
          <div className="ivt-h">
            <div><h3>Invoice-wise ({trackShown.length})</h3><p>Every payment with its date and how early or late it was against the due date.</p></div>
            <button type="button" className="iv-btn sm" onClick={downloadTracking} disabled={trackShown.length === 0}>⬇ Download</button>
          </div>
          {trackShown.length === 0 ? <div className="ivp-empty">No invoices match. <button className="iv-link" onClick={() => { setTimingFilter('all'); setProjectFilter('all') }}>Clear filters</button></div> : (
            <div className="ivp-scroll">
              <table className="ivt-table" style={{ minWidth: 1100 }}>
                <thead><tr><th>Invoice</th><th>Project / Period</th><th>Customer</th><th>Due date</th><th className="num">Total</th><th className="num">Received</th><th className="num">Balance</th><th>Payments</th><th>Timing</th><th></th></tr></thead>
                <tbody>
                  {trackShown.map(({ inv, t, project }) => {
                    const list = paymentsOf(inv)
                    return (
                      <tr key={inv._id}>
                        <td><span className="ivp-inv" style={{ fontSize: 13 }}>{inv.invoiceNumber}</span><span className="ivp-small">{fmtDate(inv.invoiceDate)}</span></td>
                        <td>{project}<span className="ivp-small">{inv.month !== null && inv.month !== undefined ? `${MONTH_FULL[inv.month]} ${inv.year}` : ''}</span></td>
                        <td>{inv.buyer?.legalName}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(dueDateOf(inv))}</td>
                        <td className="num">{rs(totalInr(inv))}</td>
                        <td className="num">{receivedInr(inv) > 0 ? rs(receivedInr(inv)) : '—'}</td>
                        <td className="num" style={{ fontWeight: 600, color: balanceOf(inv) > 0 ? '#b45309' : '#047857' }}>{balanceOf(inv) > 0 ? rs(balanceInr(inv)) : 'Nil'}</td>
                        <td>
                          {list.length === 0 ? <span style={{ color: '#cbd5e1' }}>—</span> : list.map((pm, i) => {
                            const pt = payTiming(pm, inv)
                            return (
                              <div key={pm._id || i} className="ivt-pay">
                                <b>{rs(pmInr(pm, inv))}</b>{pm.withheld > 0 && <span style={{ color: '#64748b' }}>+ TDS {rs(toInr(inv, pm.withheld))}</span>}
                                <span style={{ color: '#64748b' }}>on {fmtDate(pm.date)}</span>
                                <span className={`iv-tchip ${pt.cls}`}>{pt.text}</span>
                              </div>
                            )
                          })}
                        </td>
                        <td><span className={`iv-tchip ${t.key}`}>{timingText(t)}</span></td>
                        <td>{inv.status === 'issued'
                          ? <button className="iv-btn sm green" onClick={() => openPaid(inv)}>Record payment</button>
                          : <button className="iv-btn sm" onClick={() => openPaid(inv)}>Payments</button>}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </>)}

      {viewing && (
        <div className="iv-overlay" onMouseDown={e => { if (e.target === e.currentTarget) setViewing(null) }}>
          <div className="iv-modal" role="dialog" aria-modal="true">
            <div className="iv-mhead">
              <div><div className="iv-mtitle">{viewing.invoiceNumber}</div><div className="iv-msub">{viewing.buyer?.legalName}</div></div>
              <button className="iv-x" onClick={() => setViewing(null)} aria-label="Close">×</button>
            </div>
            <div className="iv-mbody"><ScaledPreview invoice={withCompany(viewing)} logo={logoFor(viewing)} signature={signatureFor(viewing)} /></div>
            <div className="iv-mfoot">
              <span />
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="iv-btn" onClick={() => setViewing(null)}>Close</button>
                <button className="iv-btn primary" onClick={() => download(viewing)} disabled={busy === viewing._id}>{busy === viewing._id ? 'Preparing PDF…' : '⬇ Download PDF'}</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {editing && (
        <RaiseInvoiceModal
          invoice={editing}
          project={projects.find(p => p._id === String(editing.projectId)) || null}
          month={editing.month} year={editing.year}
          onClose={() => setEditing(null)}
          onSaved={async (inv) => {
            if (inv.movedInvoice) {
              // Another invoice gave up this number → reload so it shows its new one
              const again = await fetch(`${API_BASE}/invoices/all`)
              const list = await again.json().catch(() => null)
              if (again.ok && Array.isArray(list)) setInvoices(list); else replace(inv)
              showToast('success', `${inv.invoiceNumber} saved · the invoice that had it is now ${inv.movedInvoice.now}`)
            } else { replace(inv); showToast('success', `${inv.invoiceNumber} saved`) }
          }}
        />
      )}

      {paying && (() => {
        const inv = paying.invoice
        const cur = inv.currency
        const list = paymentsOf(inv)
        const bal = balanceOf(inv)
        const inrPaid = isForeignInvoice(inv)
        // What this payment settles in the invoice currency (foreign: the amount it covers, the balance by default)
        const settles = Number(paying.amount) || 0
        const after = round2(bal - settles - (Number(paying.withheld) || 0))
        const setSettle = (amount, withheld) => setPaying({ ...paying, amount, withheld, error: '' })
        // Expected vs actual (international): expected ₹ = covers × the month's rate; actual rate = ₹ received ÷ covers
        const expFx = Number(paying.expectedFxRate) || 0
        const gotInr = Number(paying.amountInr) || 0
        // Actual rate = ₹ received ÷ the balance it settles (e.g. ₹12,000 ÷ SGD 200 = ₹60)
        const actualFx = settles > 0 && gotInr > 0 ? Math.round((gotInr / settles) * 100) / 100 : 0
        const tdsLeft = tdsDue(inv)
        const tm = paymentTiming(inv)
        const canAdd = inv.status === 'issued'
        return (
          <div className="iv-overlay" onMouseDown={e => { if (e.target === e.currentTarget && !busy) setPaying(null) }}>
            <div className="iv-modal" style={{ maxWidth: 560 }} role="dialog" aria-modal="true">
              <div className="iv-mhead">
                <div>
                  <div className="iv-mtitle">{canAdd ? 'Record payment' : 'Payments'} · {inv.invoiceNumber}</div>
                  <div className="iv-msub">{inv.buyer?.legalName} · Total {rs(totalInr(inv))} · Received {rs(receivedInr(inv))} · Balance {rs(balanceInr(inv))}</div>
                </div>
                <button className="iv-x" onClick={() => setPaying(null)} aria-label="Close">×</button>
              </div>
              <div className="iv-mbody" style={{ paddingTop: 4 }}>
                <div className="iv-section">Payments received ({list.length})</div>
                {list.length === 0 ? <div style={{ fontSize: 13, color: '#94a3b8' }}>Nothing received yet.</div> : (
                  <div className="iv-paylist">
                    {list.map((pm, i) => {
                      const pid = pm.legacy ? 'legacy' : String(pm._id)
                      const pt = payTiming(pm, inv)
                      return (
                        <div key={pid + i}>
                          <span>
                            <b>{fmtDate(pm.date)}</b> <span className={`iv-tchip ${pt.cls}`}>{pt.text}</span>
                            {pm.note && <span style={{ display: 'block', fontSize: 12, color: '#64748b', marginTop: 2 }}>{pm.note}</span>}
                          </span>
                          <span style={{ display: 'flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
                            <span>{rs(pmInr(pm, inv))}{pm.withheld > 0 ? ` + TDS ${rs(toInr(inv, pm.withheld))}` : ''}</span>
                            {paying.removing === pid
                              ? <><button className="iv-btn sm danger" onClick={() => removePayment(inv, pid)} disabled={busy === inv._id}>Remove</button><button className="iv-btn sm" onClick={() => setPaying({ ...paying, removing: null })}>Keep</button></>
                              : <button className="iv-del" title="Remove this payment (entered by mistake)" aria-label="Remove payment" onClick={() => setPaying({ ...paying, removing: pid })}>×</button>}
                          </span>
                        </div>
                      )
                    })}
                    <div className="bal"><span>Balance due</span><span>{rs(balanceInr(inv))}</span></div>
                  </div>
                )}
                {tm && <div style={{ marginTop: 10, fontSize: 12.5, color: '#64748b', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}><span className={`iv-tchip ${tm.key}`}>{timingText(tm)}</span> due {fmtDate(dueDateOf(inv))}</div>}

                {canAdd ? (<>
                  <div className="iv-section">
                    <span>Add a payment</span>
                    {!inrPaid && <span style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                      {tdsLeft > 0 && <button type="button" className="iv-link" onClick={() => setSettle(round2(bal - tdsLeft), tdsLeft)}>Balance with TDS {inv.tdsPercent}%</button>}
                      <button type="button" className="iv-link" onClick={() => setSettle(bal, 0)}>Full balance, no TDS</button>
                    </span>}
                  </div>
                  <div className="iv-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
                    <div className="iv-field">
                      <label>Received on *</label>
                      <input type="date" className="iv-input" value={paying.date} min={inv.invoiceDate} onChange={e => setPaying({ ...paying, date: e.target.value, error: '' })} aria-label="Received on" autoFocus />
                    </div>
                    {inrPaid ? (<>
                      <div className="iv-field">
                        <label>Amount received in ₹ *</label>
                        <input type="number" min="0" step="any" className="iv-input" value={paying.amountInr} placeholder="₹ credited to your bank"
                          onChange={e => setPaying({ ...paying, amountInr: e.target.value, error: '' })} aria-label="Amount received in rupees" />
                      </div>
                      <div className="iv-field">
                        <label>Expected rate (₹ / {cur})</label>
                        <input className="iv-input" value={expFx > 0 ? `₹${expFx} / ${cur}` : 'Not set'} readOnly tabIndex={-1}
                          style={{ background: '#f1f5f9', color: expFx > 0 ? '#0f172a' : '#94a3b8' }} aria-label={`Expected rate in rupees per ${cur}`} />
                        <span className="iv-hint">{expFx > 0 ? `Set for this month in the Project Tracker` : `Set the month's rate in the Project Tracker`}</span>
                      </div>
                    </>) : (
                    <div className="iv-field">
                      <label>Amount received (₹)</label>
                      <input type="number" min="0" step="any" className="iv-input" value={paying.amount} onChange={e => setPaying({ ...paying, amount: e.target.value, error: '' })} aria-label="Amount received" />
                    </div>
                    )}
                    {!inrPaid && <div className="iv-field">
                      <label>TDS withheld (₹)</label>
                      <input type="number" min="0" step="any" className="iv-input" value={paying.withheld} onChange={e => setPaying({ ...paying, withheld: e.target.value, error: '' })} aria-label="TDS withheld" />
                      {tdsLeft > 0 && <span className="iv-hint">Filled in: {inv.tdsPercent}% TDS still to be deducted ({rs(tdsLeft)}) — change it if the client deducted a different amount</span>}
                    </div>}
                    {inrPaid ? (
                      <div className="iv-field">
                        <label>Actual rate (₹ / {cur})</label>
                        {/* ₹ received ÷ the SGD balance, e.g. ₹12,000 ÷ 200 = 60 — worked out, not typed */}
                        <input className="iv-input" readOnly tabIndex={-1} value={actualFx > 0 ? actualFx : ''} placeholder="Shows after you enter the ₹ received"
                          style={{ color: expFx > 0 && actualFx > 0 && actualFx < expFx ? '#dc2626' : expFx > 0 && actualFx > expFx ? '#047857' : undefined, fontWeight: actualFx > 0 ? 600 : undefined }}
                          aria-label={`Actual rate in rupees per ${cur}`} />
                      </div>
                    ) : null}
                    <div className="iv-field" style={inrPaid ? { gridColumn: '1 / -1' } : undefined}>
                      <label>Note</label>
                      <input className="iv-input" value={paying.note} onChange={e => setPaying({ ...paying, note: e.target.value })} placeholder="e.g. UTR / first part" aria-label="Note" />
                    </div>
                  </div>
                  <div style={{ marginTop: 12, fontSize: 12.5, color: after > 0.009 ? '#b45309' : after < -0.009 ? '#dc2626' : '#15803d' }}>
                    {after > 0.009 ? `${rs(toInr(inv, after))} will still be due — the invoice stays Partly paid`
                      : after < -0.009 ? `That is ${rs(toInr(inv, -after))} more than the balance`
                      : '✓ This payment settles the invoice'}
                    {paying.date && <span style={{ color: '#64748b' }}> · {payTiming({ date: paying.date }, inv).text}</span>}

                  </div>
                </>) : (
                  <div className="iv-note ok">✓ Paid in full — last payment on {fmtDate(inv.paidDate)}. Remove a payment above to open the balance again.</div>
                )}
                {paying.error && <div className="iv-note err">{paying.error}</div>}
              </div>
              <div className="iv-mfoot">
                <span />
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="iv-btn" onClick={() => setPaying(null)} disabled={busy === inv._id}>Close</button>
                  {canAdd && <button className="iv-btn green" onClick={recordPayment} disabled={busy === inv._id}>{busy === inv._id ? 'Saving…' : 'Save payment'}</button>}
                </div>
              </div>
            </div>
          </div>
        )
      })()}

      {confirm && (
        <div className="iv-overlay" onMouseDown={e => { if (e.target === e.currentTarget) setConfirm(null) }}>
          <div className="iv-modal" style={{ maxWidth: 420 }}>
            <div className="iv-mhead"><div className="iv-mtitle">{confirm.type === 'cancel' ? 'Cancel invoice?' : confirm.type === 'bulk' ? `Delete ${confirm.invoices.length} invoice${confirm.invoices.length !== 1 ? 's' : ''}?` : 'Delete invoice?'}</div></div>
            <div className="iv-mbody" style={{ paddingTop: 14, fontSize: 13.5, color: '#4b5563', lineHeight: 1.55 }}>
              {confirm.type === 'bulk' ? (() => {
                const list = confirm.invoices
                const n = (fn) => list.filter(fn).length
                const issued = n(x => x.status === 'issued'), paid = n(x => x.status === 'paid'), drafts = n(x => x.status === 'draft'), cancelled = n(x => x.status === 'cancelled')
                const names = list.slice(0, 6).map(x => x.status === 'draft' ? `Draft (${projectName(x) || x.buyer?.legalName || ''})` : x.invoiceNumber)
                return <>
                  These invoices will be deleted permanently. This can't be undone.
                  <div style={{ margin: '10px 0', padding: '8px 11px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 9, fontSize: 12.5 }}>
                    {names.join(', ')}{list.length > 6 ? ` and ${list.length - 6} more` : ''}
                    <div style={{ marginTop: 4, color: '#64748b' }}>{[drafts && `${drafts} draft`, issued && `${issued} unpaid`, paid && `${paid} paid`, cancelled && `${cancelled} cancelled`].filter(Boolean).join(' · ')}</div>
                  </div>
                  {(issued > 0 || paid > 0) && <div style={{ color: '#b91c1c' }}>{issued + paid} of them {issued + paid === 1 ? 'is' : 'are'} issued — their numbers are gone for good{paid > 0 ? ', and payments recorded on them come off the Project Tracker’s Received' : ''}. To keep a record, cancel instead.</div>}
                </>
              })() : confirm.type === 'cancel'
                ? <><b style={{ color: '#18181b' }}>{confirm.invoice.invoiceNumber}</b> will be marked cancelled (it stays in the list and its number is not reused). The project month can then be invoiced again.</>
                : <><b style={{ color: '#18181b' }}>{confirm.invoice.invoiceNumber}</b> will be deleted permanently. This can't be undone.</>}
            </div>
            <div className="iv-mfoot">
              <span />
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="iv-btn" onClick={() => setConfirm(null)}>Keep it</button>
                <button className="iv-btn primary" style={{ background: '#dc2626', borderColor: '#dc2626' }}
                  disabled={busy === 'bulk'}
                  onClick={() => (confirm.type === 'cancel' ? setStatus(confirm.invoice, 'cancelled') : confirm.type === 'bulk' ? removeMany(confirm.invoices) : remove(confirm.invoice))}>
                  {confirm.type === 'cancel' ? 'Cancel invoice' : confirm.type === 'bulk' ? (busy === 'bulk' ? 'Deleting…' : `Delete ${confirm.invoices.length}`) : 'Delete'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {renum && (
        <div className="iv-overlay" onMouseDown={e => { if (e.target === e.currentTarget && !renum.busy) setRenum(null) }}>
          <div className="iv-modal" style={{ maxWidth: 560 }} role="dialog" aria-modal="true">
            <div className="iv-mhead">
              <div><div className="iv-mtitle">Renumber invoices by date</div><div className="iv-msub">INV-000001 = your earliest invoice, then INV-000002, …</div></div>
              <button className="iv-x" onClick={() => setRenum(null)} disabled={renum.busy} aria-label="Close">×</button>
            </div>
            <div className="iv-mbody" style={{ paddingTop: 14, fontSize: 13.5, color: '#475569', lineHeight: 1.55 }}>
              {!renum.preview && !renum.error && <div>Checking…</div>}
              {renum.preview && (renum.preview.changed === 0 ? (
                <div className="iv-note ok">✓ All {renum.preview.total} invoices already run INV-000001 → {`INV-${String(renum.preview.total).padStart(6, '0')}`} in date order.</div>
              ) : (<>
                <div>{renum.preview.changed} of {renum.preview.total} invoices get a new number, in order of invoice date (same date → the one raised first). Cancelled invoices keep a number so none is skipped; drafts get theirs when you confirm them.</div>
                <div className="iv-paylist" style={{ marginTop: 12, maxHeight: 260, overflowY: 'auto' }}>
                  {renum.preview.changes.map((c, i) => (
                    <div key={i}><span>{fmtDate(c.date)}</span><span className="iv-mono" style={{ fontSize: 12.5 }}>{c.from} → <b style={{ color: '#0f172a' }}>{c.to}</b></span></div>
                  ))}
                  {renum.preview.changed > renum.preview.changes.length && <div><span>…and {renum.preview.changed - renum.preview.changes.length} more</span><span /></div>}
                </div>
                <div className="iv-note" style={{ marginTop: 12 }}>Invoices you already sent to clients will show the new number when you view or download them again. Each invoice keeps its old number on record.</div>
              </>))}
              {renum.error && <div className="iv-note err">{renum.error}</div>}
            </div>
            <div className="iv-mfoot">
              <span />
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="iv-btn" onClick={() => setRenum(null)} disabled={renum.busy}>Close</button>
                {renum.preview && renum.preview.changed > 0 && (
                  <button className="iv-btn primary" onClick={runRenumber} disabled={renum.busy}>{renum.busy ? 'Renumbering…' : `Renumber ${renum.preview.changed} invoice${renum.preview.changed !== 1 ? 's' : ''}`}</button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {toast && <div className={`ivp-toast ${toast.type}`}>{toast.msg}</div>}
    </div>
  )
}

export default Invoices