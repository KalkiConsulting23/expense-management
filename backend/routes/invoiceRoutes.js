const express = require('express')
const router = express.Router()
const Invoice = require('../models/invoice')
const { computeTotals, fyStartOf, fyLabel, TEMPLATES } = require('../models/invoice')
const Company = require('../models/company')
const Customer = require('../models/customer')
const Project = require('../models/project')
const { applyShadows } = require('../models/project')
const Staff = require('../models/staff')
const Holiday = require('../models/holiday')
const ProjectAttendance = require('../models/projectAttendance')
const { projectDaysToObject } = require('../models/projectAttendance')
const { getAuth } = require('@clerk/express')

const isValidId = (id) => /^[0-9a-fA-F]{24}$/.test(String(id))
const str = (v) => (v === undefined || v === null ? '' : String(v).trim())
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Today in India, as "YYYY-MM-DD"
const todayIST = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10)

// "KC" + "2026-11-17" → "KC/2026-27"
const seriesFor = (company, invoiceDate) => `${company.invoicePrefix || 'INV'}/${fyLabel(fyStartOf(invoiceDate))}`

// Next free number in a series: KC/2026-27/001, 002 …
const nextNumber = async (userId, series) => {
  const last = await Invoice.findOne({ userId, series, seq: { $ne: null } }).sort({ seq: -1 }).select('seq')
  const seq = (last ? last.seq : 0) + 1
  return { seq, invoiceNumber: `${series}/${String(seq).padStart(3, '0')}` }
}

// If a typed number fits the series (KC/2026-27/012), remember its position so auto-numbering continues after it
const seqFromNumber = (invoiceNumber, series) => {
  const m = new RegExp(`^${escapeRe(series)}/(\\d+)$`).exec(invoiceNumber)
  return m ? Number(m[1]) : null
}

// Copies kept on the invoice
const sellerSnapshot = (c) => ({
  name: c.name, tradeName: c.tradeName, gstin: c.gstin, pan: c.pan,
  address: c.address, email: c.email, phone: c.phone, website: c.website,
  bank: c.bank, lutNumber: c.lutNumber, arn: c.arn, purposeCode: c.purposeCode, signatory: c.signatory, accentColor: c.accentColor,
})
const buyerSnapshot = (c) => ({
  type: c.type, legalName: c.legalName, tradeName: c.tradeName, gstin: c.gstin || '', pan: c.pan,
  address: c.address, contactPerson: c.contactPerson, email: c.email, phone: c.phone,
})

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
  const a = (party && party.address) || {}
  const code = str(a.stateCode).replace(/\D/g, '')
  if (code) return code.padStart(2, '0').slice(-2)
  const gst = str(party && party.gstin)
  if (/^\d{2}/.test(gst)) return gst.slice(0, 2)
  const name = str(a.state).toLowerCase().replace(/&/g, 'and').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim()
  return STATE_CODES[name] || ''
}

// Same state → CGST + SGST. IGST only when both states are known and different.
const supplyTypeFor = (company, customer) => {
  if (customer.type === 'international') return 'export'
  const s = stateCodeOf(company)
  const b = stateCodeOf(customer)
  return s && b && s !== b ? 'inter' : 'intra'
}
const placeOfSupplyFor = (customer) => {
  const a = customer.address || {}
  if (customer.type === 'international') return `${a.country || 'Outside India'} (export)`
  const code = stateCodeOf(customer)
  return a.state ? `${a.state}${code ? ` (${code})` : ''}` : ''
}

// ─── Correct invoices saved with IGST by mistake ───
// Older saves picked IGST whenever a state code wasn't saved. Same-state invoices are
// switched to CGST + SGST (same 18% in total). Runs once per user after each server start.
const igstChecked = new Set()
const fixSameStateIgst = async (userId) => {
  if (igstChecked.has(userId)) return
  igstChecked.add(userId)
  try {
    const list = await Invoice.find({ userId, supplyType: 'inter' })
    for (const inv of list) {
      const buyer = inv.buyer || {}
      if (buyer.type === 'international' || inv.taxMode === 'inter') continue // export, or IGST picked on purpose
      const s = stateCodeOf(inv.seller || {}), b = stateCodeOf(buyer)
      if (s && b && s !== b) continue // really another state → IGST is right
      const totals = computeTotals({ items: inv.items || [], gstRate: inv.gstRate, supplyType: 'intra', exportUnderLut: false, tdsPercent: inv.tdsPercent })
      await Invoice.updateOne({ _id: inv._id, userId }, { $set: {
        supplyType: 'intra', cgst: totals.cgst, sgst: totals.sgst, igst: 0,
        taxTotal: totals.taxTotal, total: totals.total, placeOfSupply: placeOfSupplyFor(buyer),
      } })
    }
  } catch (err) {
    igstChecked.delete(userId) // try again next time
    console.error('Could not correct IGST invoices:', err.message)
  }
}

// ─── Read the form → { error } or { values, company, customer } ───
const readInvoice = async (userId, body = {}, { allowZero = false } = {}) => {
  if (!isValidId(body.companyId)) return { error: 'Choose the company raising this invoice' }
  if (!isValidId(body.customerId)) return { error: 'Choose a customer' }
  const [company, customer] = await Promise.all([
    Company.findOne({ _id: body.companyId, userId }),
    Customer.findOne({ _id: body.customerId, userId }),
  ])
  if (!company) return { error: 'Company not found' }
  if (!customer) return { error: 'Customer not found' }

  const invoiceDate = ISO_DATE.test(str(body.invoiceDate)) ? str(body.invoiceDate) : todayIST()
  const dueDate = ISO_DATE.test(str(body.dueDate)) ? str(body.dueDate) : ''
  if (dueDate && dueDate < invoiceDate) return { error: 'Due date is before the invoice date' }

  const projectId = isValidId(body.projectId) ? body.projectId : null
  const project = projectId ? await Project.findOne({ _id: projectId, userId }).select('projectScope') : null
  if (projectId && !project) return { error: 'Project not found' }
  const month = Number.isInteger(Number(body.month)) && body.month !== null && body.month !== '' ? Number(body.month) : null
  const year = Number.isInteger(Number(body.year)) && body.year !== null && body.year !== '' ? Number(body.year) : null
  if (month !== null && (month < 0 || month > 11)) return { error: 'Invalid month' }

  // GST type chosen in the popup: 'intra' (CGST + SGST) / 'inter' (IGST) / 'auto' (from the two states)
  const taxMode = ['intra', 'inter', 'auto'].includes(body.taxMode) ? body.taxMode : 'auto'
  const autoType = supplyTypeFor(company, customer)
  const supplyType = autoType !== 'export' && taxMode !== 'auto' ? taxMode : autoType
  const exportUnderLut = supplyType === 'export' ? body.exportUnderLut !== false : false
  const gstRate = Math.max(0, Math.min(28, Number(body.gstRate) || 0))
  const tdsPercent = Math.max(0, Math.min(100, Number(body.tdsPercent) || 0))
  const totals = computeTotals({ items: Array.isArray(body.items) ? body.items : [], gstRate, supplyType, exportUnderLut, tdsPercent })
  if (totals.items.length === 0) return { error: 'Add at least one line item' }
  if (totals.subtotal <= 0 && !allowZero) return { error: 'The invoice total must be more than 0' }

  const currency = str(body.currency).toUpperCase() || 'INR'
  const fxRate = currency === 'INR' ? 1 : Number(body.fxRate) || 0

  return {
    company, customer,
    values: {
      companyId: company._id, customerId: customer._id, projectId, month, year,
      invoiceDate, dueDate, currency, fxRate,
      supplyType, taxMode, placeOfSupply: placeOfSupplyFor(customer), exportUnderLut, gstRate,
      // International → the invoice shows SWIFT code and ARN; domestic invoices don't
      international: supplyType === 'export' || Boolean(project && project.projectScope === 'international'),
      ...totals, tdsPercent,
      notes: str(body.notes), terms: str(body.terms),
      subject: str(body.subject),
      amountPaid: Math.max(0, Number(body.amountPaid) || 0),
      amountWithheld: Math.max(0, Number(body.amountWithheld) || 0),
      paidDate: ISO_DATE.test(str(body.paidDate)) ? str(body.paidDate) : '',
      // the design picked in the popup, or the company's default
      template: TEMPLATES.includes(body.template) ? body.template : (TEMPLATES.includes(company.invoiceTemplate) ? company.invoiceTemplate : 'modern'),
      seller: sellerSnapshot(company), buyer: buyerSnapshot(customer),
    },
  }
}

// Fully covered by payment + amount withheld?
const isSettled = (v) => v.total > 0 && v.amountPaid + v.amountWithheld >= v.total - 0.01

// Paid in full → 'paid'. Part paid → stays 'issued' but keeps the date the money came in,
// so the Income Tracker can show it as received. Nothing paid → no date.
const paymentState = (values, previousPaidDate = '') => {
  if (isSettled(values)) return { status: 'paid', paidDate: values.paidDate || previousPaidDate || todayIST() }
  if (values.amountPaid > 0) return { status: 'issued', paidDate: values.paidDate || previousPaidDate || todayIST() }
  return { status: 'issued', paidDate: '' }
}

// ─── Keep the Project Tracker's "Received" in step with the invoice ───
// An invoice raised for a project month writes the amount received (in ₹) into that month's
// "Received" in the Project Tracker. It only touches the month when the invoice has (or had) a payment,
// so amounts typed in the Project Tracker for months without a paid invoice are left alone.
const CAL_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100
const receivedInr = (inv) => {
  if (!inv || inv.status === 'cancelled' || inv.status === 'draft') return 0
  const amt = Number(inv.amountPaid) || 0
  return round2(inv.currency && inv.currency !== 'INR' ? amt * (Number(inv.fxRate) || 0) : amt)
}
const syncProjectReceived = async (userId, inv, before = null) => {
  try {
    if (!inv || !inv.projectId || inv.month === null || inv.month === undefined || !inv.year) return
    const now = receivedInr(inv)
    const was = receivedInr(before)
    if (now <= 0 && was <= 0) return
    const month = CAL_MONTHS[Number(inv.month)], year = Number(inv.year)
    const hit = await Project.updateOne(
      { _id: inv.projectId, userId, monthlyBreakdowns: { $elemMatch: { month, year } } },
      { $set: { 'monthlyBreakdowns.$.paid': now } }
    )
    if (!hit.matchedCount && now > 0) {
      await Project.updateOne({ _id: inv.projectId, userId }, { $push: { monthlyBreakdowns: { month, year, amt: 0, paid: now } } })
    }
  } catch (err) {
    console.error('Could not update the Project Tracker received amount:', err.message)
  }
}

// Remember the customer / company on the project for next time
const rememberOnProject = (values) =>
  values.projectId
    ? Project.updateOne({ _id: values.projectId }, { $set: { customerId: values.customerId, billingCompanyId: values.companyId } })
    : null

// ═════════════════════════════════════════════════════════════
//  MONTH-END INVOICES (automatic drafts)
//  On the last day of every month (and for every earlier month a project ran without an
//  invoice) a DRAFT invoice is raised for each project, dated the first working day of the next month:
//    • one line per person: "Deepak Singh — Developer", days worked or 1 Month (same as the popup)
//    • billed to the project's customer, from the project's company (or your default company)
//    • no invoice number yet — "Confirm" on the Invoices page gives it the next number
//  Projects without a customer are skipped and listed so you can set one.
//  A month that already has an invoice (any status, cancelled too) is never raised again.
// ═════════════════════════════════════════════════════════════
const MONTH_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const mKey = (y, m) => y * 12 + m
const DRAFT_PREFIX = 'DRAFT-'
const isDraftNumber = (n) => String(n || '').startsWith(DRAFT_PREFIX)
const draftNumber = (projectId, year, month) => `${DRAFT_PREFIX}${year}${String(month + 1).padStart(2, '0')}-${String(projectId).slice(-6)}`
const lastDayIso = (year, month) => `${year}-${String(month + 1).padStart(2, '0')}-${String(new Date(Date.UTC(year, month + 1, 0)).getUTCDate()).padStart(2, '0')}`
const addDaysIso = (iso, days) => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + (Number(days) || 0))).toISOString().slice(0, 10)
}
const isWeekend = (y, m, d) => { const w = new Date(Date.UTC(y, m, d)).getUTCDay(); return w === 0 || w === 6 }
// Invoice date for a project month: the first working day (Mon–Fri, not a company holiday) of the next month
const firstWorkingDayAfter = async (userId, year, month) => {
  const nm = (month + 1) % 12, ny = month === 11 ? year + 1 : year
  const hol = new Set((await Holiday.find({ userId, year: ny, month: nm }).catch(() => [])).map(h => Number(h.day)))
  for (let d = 1; d <= 28; d++) {
    if (!isWeekend(ny, nm, d) && !hol.has(d)) return `${ny}-${String(nm + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  }
  return `${ny}-${String(nm + 1).padStart(2, '0')}-01`
}
const WORKED = { present: 1, late: 1, halfday: 0.5 }
const titleCase = (t) => String(t || '').trim().replace(/\s+/g, ' ').replace(/(^|[\s.'-])([a-z])/g, (m, a, c) => a + c.toUpperCase())
const staffLabel = (s) => {
  if (!s) return 'Staff'
  const name = titleCase([s.firstName, s.middleName, s.lastName].map(x => String(x || '').trim()).filter(Boolean).join(' ') || s.fullName || s.name || '') || 'Staff'
  const role = String(s.designation || s.jobTitle || s.role || s.position || '').trim()
  return role ? `${name} — ${role}` : name
}
const daysObject = (days) => {
  try { if (typeof projectDaysToObject === 'function') return projectDaysToObject(days) || {} } catch (e) { /* fall through */ }
  if (!days) return {}
  if (days instanceof Map) return Object.fromEntries(days)
  return typeof days.toObject === 'function' ? days.toObject() : days
}
const workedDays = (sheet, y, m) => {
  let n = 0
  const plainDays = sheet.days && !(sheet.days instanceof Map) && typeof sheet.days.toObject !== 'function'
  Object.entries(plainDays ? sheet.days : daysObject(sheet.days)).forEach(([d, v]) => {
    if (isWeekend(y, m, Number(d))) return
    const st = typeof v === 'string' ? v : v && v.status
    n += WORKED[st] || 0
  })
  return n
}

// Line items for one project month (same rules as the invoice popup)
const linesForMonth = async (userId, project, year, month, sac) => {
  const [sheetsAll, holidays] = await Promise.all([
    ProjectAttendance.find({ userId, year, month }),
    Holiday.find({ userId, year, month }).catch(() => []),
  ])
  // Shadows: the person covered is counted by the shadow's days; the shadow isn't billed
  const plain = sheetsAll
    .filter(a => String(a.projectId) === String(project._id))
    .map(a => ({ projectId: a.projectId, staffId: a.staffId, year, month, days: daysObject(a.days) }))
  const sheets = applyShadows([project], plain, year, month).filter(a => !a.shadowFor)
  const shadowIds = new Set((project.shadows || []).map(s => String(s.staffId)))
  const hol = new Set((holidays || []).map(h => Number(h.day)))
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  let working = 0
  for (let d = 1; d <= last; d++) if (!isWeekend(year, month, d) && !hol.has(d)) working++
  const daysOf = new Map(sheets.map(a => [String(a.staffId), round2(workedDays(a, year, month))]))
  const anyMarked = [...daysOf.values()].some(d => d > 0)
  const type = String(project.projectType || 'monthly').toLowerCase()
  const fx = (project.monthlyBreakdowns || []).find(b => b.month === CAL_MONTHS[month] && Number(b.year) === year)
  const rates = (project.staffRates || []).map(r => ({ staffId: String(r.staffId), rate: Number(r.rate) || 0, active: r.active !== false }))
  const lines = []

  if (rates.length) {
    const people = rates.filter(p => p.active || (daysOf.get(p.staffId) || 0) > 0)
    const staff = await Staff.find({ _id: { $in: people.map(p => p.staffId) }, userId })
    const labelOf = new Map(staff.map(s => [String(s._id), staffLabel(s)]))
    // Rates left at 0 → share the project's monthly amount (or the tracker's amount for the month) equally
    const fallback = Number(project.expectedAmount) || Number(fx && fx.amt) || 0
    const zero = people.filter(p => !(p.rate > 0)).length
    if (type === 'monthly' && zero && fallback > 0) people.forEach(p => { if (!(p.rate > 0)) p.rate = round2(fallback / people.length) })
    people.forEach(p => {
      const days = daysOf.get(p.staffId) || 0
      const description = labelOf.get(p.staffId) || 'Staff'
      // Billed only for the days marked in attendance: nothing marked → 0 Days (₹0)
      if (type === 'daily') lines.push({ description, sac, qty: days, unit: 'Days', rate: round2(p.rate) })
      else if (type === 'hourly') lines.push({ description, sac, qty: round2(days * 8), unit: 'Hours', rate: round2(p.rate) })
      else if (working > 0 && days >= working) lines.push({ description, sac, qty: 1, unit: 'Month', rate: round2(p.rate) })
      else lines.push({ description, sac, qty: days, unit: 'Days', rate: round2(working > 0 ? p.rate / working : 0) })
    })
  } else {
    // Older projects: one line for the project
    const personDays = round2([...daysOf.values()].reduce((s, d) => s + d, 0))
    const staffIds = new Set([...(project.assignedStaff || []).map(String), ...[...daysOf.entries()].filter(([, d]) => d > 0).map(([id]) => id)].filter(id => !shadowIds.has(id)))
    const description = project.projectName || 'Professional services'
    if (type === 'daily') lines.push({ description, sac, qty: personDays, unit: 'Days', rate: round2(Number(fx && fx.dailyRate) || project.defaultDailyRate || 0) })
    else if (type === 'hourly') lines.push({ description, sac, qty: round2(personDays * 8), unit: 'Hours', rate: round2(Number(fx && fx.hourlyRate) || project.defaultHourlyRate || 0) })
    else {
      const expected = Number(project.expectedAmount) || Number(fx && fx.amt) || 0
      const possible = working * Math.max(1, staffIds.size)
      if (working > 0 && personDays >= possible) lines.push({ description, sac, qty: 1, unit: 'Month', rate: round2(expected) })
      else lines.push({ description, sac, qty: personDays, unit: 'Days', rate: round2(possible > 0 ? expected / possible : 0) })
    }
  }
  return lines.filter(l => Number(l.rate) > 0) // a line with no rate can't be billed
}

// Months that should have an invoice by now: from the project's start month to the last
// finished month (this month too once its last day has come), within the project's end date.
const inIST = (d) => { const x = d ? new Date(d) : null; return x && !isNaN(x) ? new Date(x.getTime() + 330 * 60 * 1000) : null }
const dueMonths = (project, todayIso) => {
  const s = inIST(project.startDate)
  if (!s) return []
  const e = inIST(project.endDate)
  const [ty, tm, td] = todayIso.split('-').map(Number)
  const lastToday = new Date(Date.UTC(ty, tm, 0)).getUTCDate()
  const upto = td >= lastToday ? mKey(ty, tm - 1) : mKey(ty, tm - 1) - 1
  const end = e && !isNaN(e) ? Math.min(upto, mKey(e.getUTCFullYear(), e.getUTCMonth())) : upto
  const out = []
  for (let k = mKey(s.getUTCFullYear(), s.getUTCMonth()); k <= end; k++) out.push({ year: Math.floor(k / 12), month: k % 12 })
  return out
}

// Sent back to the Invoices page so it can tell when the server is still running an older copy of this file
const MONTH_END_VERSION = 3
const autoRunning = new Set()
// Drafts are brought up to date from attendance whenever invoices are loaded (at most every 15 seconds a user)
const lastRefresh = new Map()
const refreshDrafts = async (userId) => {
  const now = Date.now()
  if (!userId || now - (lastRefresh.get(userId) || 0) < 15 * 1000) return
  lastRefresh.set(userId, now)
  try { await autoRaiseForUser(userId) } catch (err) { console.error('Could not update month-end drafts:', err.message) }
}
const autoRaiseForUser = async (userId) => {
  if (!userId || autoRunning.has(userId)) return { created: 0, updated: 0, missingCustomer: [], skipped: [], running: true, version: MONTH_END_VERSION }
  autoRunning.add(userId)
  try {
    const today = todayIST()
    const [projects, companies] = await Promise.all([Project.find({ userId }), Company.find({ userId })])
    const defaultCompany = companies.find(c => c.isDefault) || companies[0]
    let created = 0, updated = 0
    const missingCustomer = []
    const skipped = [] // { projectId, projectName, month, reason } — why a due month got no draft
    const label = (year, month) => `${MONTH_FULL[month].slice(0, 3)} ${year}`
    const skip = (project, year, month, reason) => skipped.push({ projectId: String(project._id), projectName: project.projectName, month: label(year, month), reason })
    for (const project of projects) {
     try {
      const months = dueMonths(project, today)
      if (!months.length) continue
      // Months already invoiced (any status) are left alone
      const have = await Invoice.find({ userId, projectId: project._id, month: { $ne: null } })
      const done = new Set(have.map(i => `${i.year}-${i.month}`))
      // Drafts not edited by hand follow the attendance sheet: recalculate them every run
      for (const d of have) {
        if (d.status !== 'draft' || d.autoLines === false || !isDraftNumber(d.invoiceNumber)) continue
        try {
          const items = await linesForMonth(userId, project, Number(d.year), Number(d.month), (d.items && d.items[0] && d.items[0].sac) || '998311')
          if (!items.length) continue
          const totals = computeTotals({ items, gstRate: d.gstRate, supplyType: d.supplyType, exportUnderLut: d.exportUnderLut, tdsPercent: d.tdsPercent })
          const same = JSON.stringify(totals.items) === JSON.stringify((d.items || []).map(it => ({ description: it.description, sac: it.sac, qty: it.qty, unit: it.unit, rate: it.rate, amount: it.amount })))
          // Dated the first working day of the next month (older drafts were dated the month's last day)
          const invoiceDate = await firstWorkingDayAfter(userId, Number(d.year), Number(d.month))
          const dated = d.invoiceDate === invoiceDate
          if (same && dated && d.autoLines === true) continue
          const co = companies.find(c => String(c._id) === String(d.companyId))
          const dates = dated ? {} : { invoiceDate, dueDate: addDaysIso(invoiceDate, (co && co.paymentTermsDays) ?? 15) }
          await Invoice.updateOne({ _id: d._id, userId, status: 'draft' }, { $set: { ...totals, ...dates, autoLines: true } })
          updated++
        } catch (err) {
          skip(project, Number(d.year), Number(d.month), `Could not update the draft from attendance: ${err.message}`)
        }
      }
      const todo = months.filter(({ year, month }) => !done.has(`${year}-${month}`))
      if (!todo.length) continue
      if (!project.customerId) {
        missingCustomer.push({ projectId: String(project._id), projectName: project.projectName, months: todo.map(({ year, month }) => `${MONTH_FULL[month].slice(0, 3)} ${year}`) })
        continue
      }
      const company = companies.find(c => String(c._id) === String(project.billingCompanyId)) || defaultCompany
      if (!company) { todo.forEach(({ year, month }) => skip(project, year, month, 'No company set up to raise invoices from — add one under Companies')); continue }
      const foreign = project.projectScope === 'international' && project.amountsInForeignCurrency
      for (const { year, month } of todo) {
       try {
        const items = await linesForMonth(userId, project, year, month, company.defaultSac || '998311')
        if (!items.length) {
          skip(project, year, month, 'No rate to bill — set the staff rates (or the project amount) on the project')
          continue
        }
        const invoiceDate = await firstWorkingDayAfter(userId, year, month) // e.g. November → first working day of December
        const bd = (project.monthlyBreakdowns || []).find(b => b.month === CAL_MONTHS[month] && Number(b.year) === year)
        const intl = project.projectScope === 'international'
        const { error, values } = await readInvoice(userId, {
          companyId: String(company._id), customerId: String(project.customerId), projectId: String(project._id), month, year,
          invoiceDate, dueDate: addDaysIso(invoiceDate, company.paymentTermsDays ?? 15),
          currency: foreign ? (project.currency || 'USD') : 'INR',
          fxRate: foreign ? (Number(bd && bd.fxRate) || Number(project.defaultFxRate) || 0) : 1,
          gstRate: project.gstApplicable ? 18 : 0, taxMode: 'intra', tdsPercent: Number(project.tdsPercent) || 0,
          items, subject: `Invoice for the month of ${MONTH_FULL[month]} ${year}`,
          notes: company.notes || '', terms: (intl ? (company.termsInternational || company.terms) : company.terms) || '',
          template: company.invoiceTemplate || 'gst',
        }, { allowZero: true }) // ₹0 until attendance is marked
        if (error) { skip(project, year, month, error); continue }
        try {
          await Invoice.create({
            userId, ...values, amountPaid: 0, amountWithheld: 0, paidDate: '',
            invoiceNumber: draftNumber(project._id, year, month), series: '', seq: null, status: 'draft', autoLines: true,
          })
          created++
        } catch (err) {
          if (!(err && err.code === 11000)) throw err // already raised by another run
        }
       } catch (err) {
        skip(project, year, month, `Could not raise: ${err.message}`)
       }
      }
     } catch (err) {
      skipped.push({ projectId: String(project._id), projectName: project.projectName, month: '', reason: `Could not check this project: ${err.message}` })
     }
    }
    return { created, updated, missingCustomer, skipped, version: MONTH_END_VERSION }
  } finally {
    autoRunning.delete(userId)
  }
}

// Every 30 minutes (and a minute after the server starts) for every user with projects.
const runMonthEndForAll = async () => {
  try {
    const users = await Project.distinct('userId')
    for (const u of users) {
      try { await autoRaiseForUser(u) } catch (err) { console.error('Month-end invoices failed for a user:', err.message) }
    }
  } catch (err) {
    console.error('Month-end invoices failed:', err.message)
  }
}
if (process.env.NODE_ENV !== 'test') {
  setTimeout(runMonthEndForAll, 60 * 1000).unref()
  setInterval(runMonthEndForAll, 30 * 60 * 1000).unref() // every 30 minutes
}

// ─── GET /api/invoices/all  (?projectId=…) ───
router.get('/all', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    await fixSameStateIgst(userId)
    await refreshDrafts(userId) // month-end drafts follow the attendance marked since
    const filter = { userId }
    if (isValidId(req.query.projectId)) filter.projectId = req.query.projectId
    const invoices = await Invoice.find(filter).sort({ invoiceDate: -1, createdAt: -1 })
    res.json(invoices)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ─── GET /api/invoices/next-number?companyId=…&date=YYYY-MM-DD ───
router.get('/next-number', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    if (!isValidId(req.query.companyId)) return res.status(400).json({ error: 'Choose a company' })
    const company = await Company.findOne({ _id: req.query.companyId, userId })
    if (!company) return res.status(404).json({ error: 'Company not found' })
    const date = ISO_DATE.test(str(req.query.date)) ? str(req.query.date) : todayIST()
    const series = seriesFor(company, date)
    res.json({ series, ...(await nextNumber(userId, series)) })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ─── GET /api/invoices/:id ───
router.get('/:id', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    if (!isValidId(req.params.id)) return res.status(400).json({ error: 'Invalid invoice' })
    await fixSameStateIgst(userId)
    const invoice = await Invoice.findOne({ _id: req.params.id, userId })
    if (!invoice) return res.status(404).json({ error: 'Invoice not found' })
    res.json(invoice)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ─── POST /api/invoices/add ───
router.post('/add', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    const { error, values, company } = await readInvoice(userId, req.body)
    if (error) return res.status(400).json({ error })

    // One invoice per project per month (cancel the old one to raise it again)
    if (values.projectId && values.month !== null && values.year !== null) {
      const existing = await Invoice.findOne({
        userId, projectId: values.projectId, month: values.month, year: values.year, status: { $ne: 'cancelled' },
      })
      if (existing) {
        return res.status(409).json({ error: `This month is already invoiced (${existing.invoiceNumber})`, invoice: existing })
      }
    }

    const series = seriesFor(company, values.invoiceDate)
    const typed = str(req.body.invoiceNumber)

    if (typed) {
      if (await Invoice.exists({ userId, invoiceNumber: typed })) {
        return res.status(409).json({ error: `Invoice number ${typed} is already used` })
      }
      const invoice = await Invoice.create({ userId, ...values, invoiceNumber: typed, series, seq: seqFromNumber(typed, series), ...paymentState(values) })
      await rememberOnProject(values)
      await syncProjectReceived(userId, invoice)
      return res.status(201).json(invoice)
    }

    // Automatic number — retry if two invoices are saved at the same moment
    for (let attempt = 0; attempt < 5; attempt++) {
      const { seq, invoiceNumber } = await nextNumber(userId, series)
      try {
        const invoice = await Invoice.create({ userId, ...values, invoiceNumber, series, seq, ...paymentState(values) })
        await rememberOnProject(values)
        await syncProjectReceived(userId, invoice)
        return res.status(201).json(invoice)
      } catch (err) {
        if (!(err && err.code === 11000)) throw err
      }
    }
    res.status(409).json({ error: 'Could not get a free invoice number — please try again' })
  } catch (err) {
    if (err && err.code === 11000) return res.status(409).json({ error: 'This invoice number is already used' })
    res.status(400).json({ error: err.message })
  }
})

// ─── PATCH /api/invoices/update/:id ───
router.patch('/update/:id', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    if (!isValidId(req.params.id)) return res.status(400).json({ error: 'Invalid invoice' })
    const current = await Invoice.findOne({ _id: req.params.id, userId })
    if (!current) return res.status(404).json({ error: 'Invoice not found' })

    const { error, values, company } = await readInvoice(userId, {
      ...req.body,
      projectId: current.projectId, month: current.month, year: current.year, // stays on the same project month
    }, { allowZero: current.status === 'draft' })
    if (error) return res.status(400).json({ error })

    const invoiceNumber = str(req.body.invoiceNumber) || current.invoiceNumber
    if (invoiceNumber !== current.invoiceNumber && await Invoice.exists({ userId, invoiceNumber, _id: { $ne: current._id } })) {
      return res.status(409).json({ error: `Invoice number ${invoiceNumber} is already used` })
    }
    const series = invoiceNumber === current.invoiceNumber ? current.series : seriesFor(company, values.invoiceDate)
    const seq = invoiceNumber === current.invoiceNumber ? current.seq : seqFromNumber(invoiceNumber, series)

    const updated = await Invoice.findOneAndUpdate(
      { _id: current._id, userId },
      { $set: { ...values, invoiceNumber, series, seq, ...(current.status === 'cancelled' ? { status: 'cancelled', paidDate: '' }
        : current.status === 'draft' ? { status: 'draft', autoLines: false } // stays a draft until confirmed; edited by hand → no longer follows attendance
        : paymentState(values, current.paidDate)) } },
      { returnDocument: 'after', runValidators: true }
    )
    await rememberOnProject(values)
    await syncProjectReceived(userId, updated, current)
    res.json(updated)
  } catch (err) {
    if (err && err.code === 11000) return res.status(409).json({ error: 'This invoice number is already used' })
    res.status(400).json({ error: err.message })
  }
})

// ─── PATCH /api/invoices/status/:id   { status: 'issued' | 'paid' | 'cancelled' } ───
router.patch('/status/:id', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    if (!isValidId(req.params.id)) return res.status(400).json({ error: 'Invalid invoice' })
    const status = str(req.body.status)
    if (!['issued', 'paid', 'cancelled'].includes(status)) return res.status(400).json({ error: 'Invalid status' })
    const current = await Invoice.findOne({ _id: req.params.id, userId })
    if (!current) return res.status(404).json({ error: 'Invoice not found' })
    if (current.status === 'draft' && status !== 'cancelled') return res.status(400).json({ error: 'Confirm the draft first — it gets its invoice number then' })
    const before = current.toObject()
    // Re-opening a cancelled invoice: make sure the month wasn't invoiced again meanwhile
    if (current.status === 'cancelled' && status !== 'cancelled' && current.projectId && current.month !== null) {
      const other = await Invoice.findOne({
        userId, projectId: current.projectId, month: current.month, year: current.year,
        status: { $ne: 'cancelled' }, _id: { $ne: current._id },
      })
      if (other) return res.status(409).json({ error: `This month is already invoiced again (${other.invoiceNumber})` })
    }
    if (status === 'paid') {
      // { paidDate, amountPaid?, amountWithheld? } — the date decides the month in the Income Tracker
      // No date sent → today (it can be changed afterwards from the Invoices page)
      const paidDate = ISO_DATE.test(str(req.body.paidDate)) ? str(req.body.paidDate) : (current.paidDate || todayIST())
      if (paidDate < current.invoiceDate) return res.status(400).json({ error: 'Payment date is before the invoice date' })
      if (req.body.amountWithheld !== undefined) current.amountWithheld = Math.max(0, Number(req.body.amountWithheld) || 0)
      current.amountPaid = req.body.amountPaid !== undefined
        ? Math.max(0, Number(req.body.amountPaid) || 0)
        : Math.round((current.total - current.amountWithheld) * 100) / 100   // the rest of the total
      if (!(current.amountPaid > 0)) return res.status(400).json({ error: 'Enter the amount received' })
      current.paidDate = paidDate
    }
    if (status === 'issued') { current.amountPaid = 0; current.amountWithheld = 0; current.paidDate = '' }
    if (status === 'cancelled') current.paidDate = ''
    current.status = status
    await current.save()
    await syncProjectReceived(userId, current, before)
    res.json(current)
  } catch (err) {
    res.status(400).json({ error: err.message })
  }
})

// ─── POST /api/invoices/confirm/:id — a draft becomes a real invoice with the next number ───
router.post('/confirm/:id', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    if (!isValidId(req.params.id)) return res.status(400).json({ error: 'Invalid invoice' })
    const current = await Invoice.findOne({ _id: req.params.id, userId })
    if (!current) return res.status(404).json({ error: 'Invoice not found' })
    if (current.status !== 'draft') return res.status(400).json({ error: 'Only draft invoices can be confirmed' })
    if (current.currency && current.currency !== 'INR' && !(Number(current.fxRate) > 0)) {
      return res.status(400).json({ error: `Set the exchange rate (₹ per 1 ${current.currency}) first — Edit the draft` })
    }
    if (!(Number(current.total) > 0)) return res.status(400).json({ error: 'This invoice is ₹0 — mark the attendance for this month (or Edit the draft) before confirming' })
    const company = await Company.findOne({ _id: current.companyId, userId })
    if (!company) return res.status(400).json({ error: 'The company on this invoice no longer exists — Edit the draft' })
    const series = seriesFor(company, current.invoiceDate)
    const state = paymentState({ total: current.total, amountPaid: Number(current.amountPaid) || 0, amountWithheld: Number(current.amountWithheld) || 0, paidDate: current.paidDate || '' }, '')

    // A number typed on the draft is kept; otherwise the next one in the series
    if (!isDraftNumber(current.invoiceNumber)) {
      const updated = await Invoice.findOneAndUpdate({ _id: current._id, userId },
        { $set: { series, seq: seqFromNumber(current.invoiceNumber, series), ...state, autoLines: false } }, { returnDocument: 'after' })
      await syncProjectReceived(userId, updated, current)
      return res.json(updated)
    }
    for (let attempt = 0; attempt < 5; attempt++) {
      const { seq, invoiceNumber } = await nextNumber(userId, series)
      try {
        const updated = await Invoice.findOneAndUpdate({ _id: current._id, userId, status: 'draft' },
          { $set: { invoiceNumber, series, seq, ...state, autoLines: false } }, { returnDocument: 'after' })
        if (!updated) return res.status(409).json({ error: 'This draft was already confirmed' })
        await syncProjectReceived(userId, updated, current)
        return res.json(updated)
      } catch (err) {
        if (!(err && err.code === 11000)) throw err
      }
    }
    res.status(409).json({ error: 'Could not get a free invoice number — please try again' })
  } catch (err) {
    res.status(400).json({ error: err.message })
  }
})

// ─── POST /api/invoices/auto-raise — raise this user's month-end drafts now ───
// Returns { created, missingCustomer: [{ projectId, projectName, months }] }
router.post('/auto-raise', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    lastRefresh.set(userId, Date.now())
    res.json(await autoRaiseForUser(userId))
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ─── DELETE /api/invoices/delete/:id ───
router.delete('/delete/:id', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    if (!isValidId(req.params.id)) return res.status(400).json({ error: 'Invalid invoice' })
    const deleted = await Invoice.findOneAndDelete({ _id: req.params.id, userId })
    if (!deleted) return res.status(404).json({ error: 'Invoice not found' })
    res.json({ message: 'Invoice deleted', id: req.params.id })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

module.exports = router
module.exports.autoRaiseForUser = autoRaiseForUser
module.exports.dueMonths = dueMonths