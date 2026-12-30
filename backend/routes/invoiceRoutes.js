const express = require('express')
const router = express.Router()
const Invoice = require('../models/invoice')
const { computeTotals, fyStartOf, fyLabel, TEMPLATES, paymentsOf, settleState } = require('../models/invoice')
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

// Every route here needs a signed-in user: without one, stop before touching the database
router.use((req, res, next) => {
  const { userId } = getAuth(req)
  if (!userId) return res.status(401).json({ error: 'Please sign in again' })
  next()
})
const str = (v) => (v === undefined || v === null ? '' : String(v).trim())
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Today in India, as "YYYY-MM-DD"
const todayIST = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10)

// ─── Invoice numbers: one running series INV-000001, INV-000002, … ───
// Not reset each financial year, shared by all your companies (numbers are unique per account).
// POST /renumber puts every invoice in invoice-date order: the earliest is INV-000001.
const SERIES = 'INV'
const numberFor = (seq) => `${SERIES}-${String(seq).padStart(6, '0')}`
const seriesFor = () => SERIES

// Next free number: one after the highest so far
const nextNumber = async (userId) => {
  const last = await Invoice.findOne({ userId, series: SERIES, seq: { $ne: null } }).sort({ seq: -1 }).select('seq')
  const seq = (last ? last.seq : 0) + 1
  return { seq, invoiceNumber: numberFor(seq) }
}

// A typed number like INV-000012 → 12, so automatic numbers carry on after it
const seqFromNumber = (invoiceNumber) => {
  const m = /^INV-(\d+)$/.exec(String(invoiceNumber || ''))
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
    const list = await Invoice.find({ userId, supplyType: 'inter', taxMode: { $ne: 'inter' } })
      .select('items gstRate tdsPercent seller buyer').lean()
    const ops = []
    for (const inv of list) {
      const buyer = inv.buyer || {}
      if (buyer.type === 'international') continue // export
      const s = stateCodeOf(inv.seller || {}), b = stateCodeOf(buyer)
      if (s && b && s !== b) continue // really another state → IGST is right
      const totals = computeTotals({ items: inv.items || [], gstRate: inv.gstRate, supplyType: 'intra', exportUnderLut: false, tdsPercent: inv.tdsPercent })
      ops.push({ updateOne: { filter: { _id: inv._id, userId }, update: { $set: {
        supplyType: 'intra', cgst: totals.cgst, sgst: totals.sgst, igst: 0,
        taxTotal: totals.taxTotal, total: totals.total, placeOfSupply: placeOfSupplyFor(buyer),
      } } } })
    }
    if (ops.length) await Invoice.bulkWrite(ops, { ordered: false })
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
  const project = projectId ? await Project.findOne({ _id: projectId, userId }).select('projectScope projectType milestones') : null
  if (projectId && !project) return { error: 'Project not found' }
  // Milestone projects: the milestone this invoice bills (must be one of the project's milestones)
  let milestoneId = null, milestoneName = ''
  if (project && body.milestoneId) {
    const m = (project.milestones || []).find(x => String(x._id) === String(body.milestoneId))
    if (!m) return { error: 'Milestone not found on this project — reopen the Project Tracker and try again' }
    milestoneId = m._id
    milestoneName = m.name || ''
  }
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
      companyId: company._id, customerId: customer._id, projectId, month, year, milestoneId, milestoneName,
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

// ─── Payments (an invoice can be paid in parts) ───
// A payment typed in the invoice popup when the invoice is saved becomes its first payment.
// Later payments are added with POST /payment/:id; each one is kept with its own date.
// Fully covered (received + withheld ≥ total) → 'paid'; part paid → stays 'issued' with a balance.
const firstPayment = (values) => {
  const amount = round2(values.amountPaid), withheld = round2(values.amountWithheld)
  if (!(amount > 0 || withheld > 0)) return []
  return [{ date: values.paidDate || todayIST(), amount, withheld, note: '' }]
}

// ─── Keep the Project Tracker's "Received" in step with the invoice ───
// An invoice raised for a project month writes the amount received (in ₹) into that month's
// "Received" in the Project Tracker. It only touches the month when the invoice has (or had) a payment,
// so amounts typed in the Project Tracker for months without a paid invoice are left alone.
const CAL_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100
// ₹ actually received: each payment's ₹ amount when it was entered in ₹, otherwise amount × the invoice rate
const receivedInr = (inv) => {
  if (!inv || inv.status === 'cancelled' || inv.status === 'draft') return 0
  if (!inv.currency || inv.currency === 'INR') return round2(Number(inv.amountPaid) || 0)
  const list = paymentsOf(inv)
  if (!list.length) return round2((Number(inv.amountPaid) || 0) * (Number(inv.fxRate) || 0))
  return round2(list.reduce((s, p) => s + (p.amountInr !== null && p.amountInr !== undefined
    ? Number(p.amountInr) || 0
    : (Number(p.amount) || 0) * (Number(p.fxRate) || Number(inv.fxRate) || 0)), 0))
}
const syncProjectReceived = async (userId, inv, before = null) => {
  try {
    if (!inv || !inv.projectId || inv.month === null || inv.month === undefined || !inv.year) return
    const was = receivedInr(before)
    // Every invoice of the project month counts (a milestone project can have several milestones due in one month)
    const sameMonth = await Invoice.find({ userId, projectId: inv.projectId, month: inv.month, year: inv.year, _id: { $ne: inv._id } }).lean()
    const others = round2(sameMonth.reduce((t, x) => t + receivedInr(x), 0))
    const own = receivedInr(inv)
    const now = round2(own + others)
    if (own <= 0 && was <= 0) return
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
const rememberOnProject = (values, userId) =>
  values.projectId
    ? Project.updateOne({ _id: values.projectId, userId }, { $set: { customerId: values.customerId, billingCompanyId: values.companyId } })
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
// Days from the invoice date to the due date: the project's days cycle (Project Master),
// else the company's payment terms, else 15
const termDaysFor = (project, company) => (Number(project && project.daysCycle) > 0
  ? Number(project.daysCycle)
  : (company && company.paymentTermsDays) ?? 15)
const addDaysIso = (iso, days) => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + (Number(days) || 0))).toISOString().slice(0, 10)
}
// ─── One run's cache: each month's attendance + holidays and the staff list are loaded once ───
// (before, they were loaded again for every project and every draft)
const makeRunCache = (userId) => {
  const months = new Map()
  let staffP = null
  return {
    month(year, month) {
      const k = `${year}-${month}`
      if (!months.has(k)) {
        months.set(k, Promise.all([
          ProjectAttendance.find({ userId, year, month }),
          Holiday.find({ userId, year, month }).select('day').lean().catch(() => []),
        ]).then(([sheets, holidays]) => {
          const byProject = new Map()
          sheets.forEach(a => {
            const id = String(a.projectId)
            if (!byProject.has(id)) byProject.set(id, [])
            byProject.get(id).push(a)
          })
          return { byProject, holidays: holidays || [] }
        }))
      }
      return months.get(k)
    },
    staff() {
      if (!staffP) staffP = Staff.find({ userId }).lean().then(list => new Map(list.map(s => [String(s._id), s])))
      return staffP
    },
  }
}
const isWeekend = (y, m, d) => { const w = new Date(Date.UTC(y, m, d)).getUTCDay(); return w === 0 || w === 6 }
// Invoice date for a project month: the first working day (Mon–Fri, not a company holiday) of the next month
const firstWorkingDayAfter = async (userId, year, month, cache = null) => {
  const nm = (month + 1) % 12, ny = month === 11 ? year + 1 : year
  const list = cache ? (await cache.month(ny, nm)).holidays : await Holiday.find({ userId, year: ny, month: nm }).catch(() => [])
  const hol = new Set(list.map(h => Number(h.day)))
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
// When a person is billed on a project: staffRates[].from / .to → "YYYY-MM-DD" ('' = open).
// Someone added on 1 July is billed only from July; someone taken off isn't billed after they left.
const isoOf = (v) => { if (!v) return ''; const x = new Date(v); return isNaN(x) ? '' : x.toISOString().slice(0, 10) }
const ymdOf = (y, m0, d) => `${y}-${String(m0 + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
const inSpanDay = (span, key) => (!span.from || key >= span.from) && (!span.to || key <= span.to)
const spanTouchesMonth = (span, y, m0) =>
  (!span.from || span.from <= ymdOf(y, m0, new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate())) && (!span.to || span.to >= ymdOf(y, m0, 1))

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

const workedDays = (sheet, y, m, span = null) => {
  let n = 0
  const plainDays = sheet.days && !(sheet.days instanceof Map) && typeof sheet.days.toObject !== 'function'
  Object.entries(plainDays ? sheet.days : daysObject(sheet.days)).forEach(([d, v]) => {
    // Weekends count when marked (someone worked on a Saturday / Sunday)
    if (span && !inSpanDay(span, ymdOf(y, m, Number(d)))) return
    const st = typeof v === 'string' ? v : v && v.status
    n += WORKED[st] || 0
  })
  return n
}

// Line items for one project month (same rules as the invoice popup)
const linesForMonth = async (userId, project, year, month, sac, cache = makeRunCache(userId)) => {
  const monthData = await cache.month(year, month)
  const sheetsAll = monthData.byProject.get(String(project._id)) || []
  const holidays = monthData.holidays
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
  const type = String(project.projectType || 'monthly').toLowerCase()
  const fx = (project.monthlyBreakdowns || []).find(b => b.month === CAL_MONTHS[month] && Number(b.year) === year)
  // Working days changed for this month in the Project Tracker → monthly rates are divided by that
  if (fx && Number(fx.workingDaysOverride) > 0) working = Number(fx.workingDaysOverride)
  const rates = (project.staffRates || []).map(r => ({
    staffId: String(r.staffId), rate: rateFor(r, year, month), active: r.active !== false, // rate for this month
    billName: String(r.billName || '').trim(),
    span: { from: isoOf(r.from), to: isoOf(r.to) },
  }))
  const spanById = new Map(rates.map(r => [r.staffId, r.span]))
  // Days each person worked, counting only the days they're billed for
  const daysOf = new Map(sheets.map(a => [String(a.staffId), round2(workedDays(a, year, month, spanById.get(String(a.staffId)) || null))]))
  const anyMarked = [...daysOf.values()].some(d => d > 0)
  const lines = []

  if (rates.length) {
    // The team on the project this month (not someone who joins later or already left) + anyone with billable days
    const people = rates.filter(p => (p.active && spanTouchesMonth(p.span, year, month)) || (daysOf.get(p.staffId) || 0) > 0)
    const staffById = await cache.staff()
    // The name set for the person on this project (Project Master) wins; else name — designation
    const labelOf = new Map(people.map(p => [p.staffId, p.billName || (staffById.has(p.staffId) ? staffLabel(staffById.get(p.staffId)) : '')]))
    // Rates left at 0 → share the project's monthly amount (or the tracker's amount for the month) equally
    const fallback = Number(project.expectedAmount) || Number(fx && fx.amt) || 0
    const fullPayDays = type === 'monthly' && Number(project.fullPayDays) > 0 ? Number(project.fullPayDays) : 0
    const zero = people.filter(p => !(p.rate > 0)).length
    if (type === 'monthly' && zero && fallback > 0) people.forEach(p => { if (!(p.rate > 0)) p.rate = round2(fallback / people.length) })
    people.forEach(p => {
      const days = daysOf.get(p.staffId) || 0
      const description = labelOf.get(p.staffId) || 'Staff'
      const staffId = p.staffId
      // Billed only for the days marked in attendance: nothing marked → 0 Days (₹0)
      if (type === 'daily') lines.push({ description, staffId, sac, qty: days, unit: 'Days', rate: round2(p.rate) })
      else if (type === 'hourly') lines.push({ description, staffId, sac, qty: round2(days * 8), unit: 'Hours', rate: round2(p.rate) })
      else if (fullPayDays) {
        // Exceptional: fullPayDays or more → full month; fewer → days × rate ÷ fullPayDays
        if (days >= fullPayDays) lines.push({ description, staffId, sac, qty: 1, unit: 'Month', rate: round2(p.rate) })
        else lines.push({ description, staffId, sac, qty: days, unit: 'Days', rate: round2(p.rate / fullPayDays) })
      }
      else if (working > 0 && days >= working) lines.push({ description, staffId, sac, qty: 1, unit: 'Month', rate: round2(p.rate) })
      else lines.push({ description, staffId, sac, qty: days, unit: 'Days', rate: round2(working > 0 ? p.rate / working : 0) })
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
      // Exceptional: fullPayDays per person = a full month
      const per = Number(project.fullPayDays) > 0 ? Number(project.fullPayDays) : working
      const possible = per * Math.max(1, staffIds.size)
      if (per > 0 && personDays >= possible) lines.push({ description, sac, qty: 1, unit: 'Month', rate: round2(expected) })
      else lines.push({ description, sac, qty: personDays, unit: 'Days', rate: round2(possible > 0 ? expected / possible : 0) })
    }
  }
  return lines.filter(l => Number(l.rate) > 0) // a line with no rate can't be billed
}

// Months that should have an invoice by now: from the project's start month to the last
// finished month (this month too once its last day has come), within the project's end date.
const inIST = (d) => { const x = d ? new Date(d) : null; return x && !isNaN(x) ? new Date(x.getTime() + 330 * 60 * 1000) : null }
// Day of the month on which that month's month-end drafts are raised (India time)
const RAISE_DAY = 23
const dueMonths = (project, todayIso) => {
  const s = inIST(project.startDate)
  if (!s) return []
  const e = inIST(project.endDate)
  const [ty, tm, td] = todayIso.split('-').map(Number)
  const lastToday = new Date(Date.UTC(ty, tm, 0)).getUTCDate()
  // This month's draft is raised from the RAISE_DAY (23rd) on; earlier months are always due.
  // The draft keeps following attendance until you edit or confirm it, so days marked after the 23rd still count.
  const upto = td >= Math.min(RAISE_DAY, lastToday) ? mKey(ty, tm - 1) : mKey(ty, tm - 1) - 1
  const end = e && !isNaN(e) ? Math.min(upto, mKey(e.getUTCFullYear(), e.getUTCMonth())) : upto
  const out = []
  for (let k = mKey(s.getUTCFullYear(), s.getUTCMonth()); k <= end; k++) out.push({ year: Math.floor(k / 12), month: k % 12 })
  return out
}

// Sent back to the Invoices page so it can tell when the server is still running an older copy of this file
const MONTH_END_VERSION = 4
// Drafts are brought up to date from attendance whenever invoices are loaded (at most every 15 seconds a user)
const lastRefresh = new Map()
const lastResult = new Map() // userId → { at, result } of the last /auto-raise run
const refreshDrafts = async (userId) => {
  const now = Date.now()
  if (!userId || now - (lastRefresh.get(userId) || 0) < 2 * 60 * 1000) return
  lastRefresh.set(userId, now)
  try { await autoRaiseForUser(userId) } catch (err) { console.error('Could not update month-end drafts:', err.message) }
}
// A second call while a run is going (e.g. the list's background refresh and the page's own check)
// waits for that run and gets its result, instead of starting the same work again
const inFlight = new Map()
const autoRaiseForUser = (userId) => {
  if (!userId) return Promise.resolve({ created: 0, updated: 0, missingCustomer: [], skipped: [], version: MONTH_END_VERSION })
  if (inFlight.has(userId)) return inFlight.get(userId)
  const run = runAutoRaise(userId).finally(() => inFlight.delete(userId))
  inFlight.set(userId, run)
  return run
}
const runAutoRaise = async (userId) => {
  {
    const today = todayIST()
    const cache = makeRunCache(userId)
    const [projects, companies, allInvoices] = await Promise.all([
      Project.find({ userId }).lean(), // plain objects: nothing here saves the project document
      Company.find({ userId }).select('-logo -signature').lean(),
      // Every project-month invoice in one query (before: one query per project)
      Invoice.find({ userId, projectId: { $ne: null }, month: { $ne: null } })
        .select('projectId year month status autoLines invoiceNumber items gstRate supplyType exportUnderLut tdsPercent invoiceDate dueDate companyId milestoneId').lean(),
    ])
    const invoicesByProject = new Map()
    allInvoices.forEach(i => {
      const id = String(i.projectId)
      if (!invoicesByProject.has(id)) invoicesByProject.set(id, [])
      invoicesByProject.get(id).push(i)
    })
    const defaultCompany = companies.find(c => c.isDefault) || companies[0]
    let created = 0, updated = 0
    const missingCustomer = []
    const skipped = [] // { projectId, projectName, month, reason } — why a due month got no draft
    const label = (year, month) => `${MONTH_FULL[month].slice(0, 3)} ${year}`
    // This month, project by project: raised / already has an invoice / why not (shown on the Invoices page)
    const [cy, cm, cd] = today.split('-').map(Number)
    const cur = { year: cy, month: cm - 1 }
    const thisMonth = { label: `${MONTH_FULL[cur.month]} ${cur.year}`, raiseDay: RAISE_DAY, today: cd, projects: [] }
    const note = (project, state, text) => thisMonth.projects.push({ projectId: String(project._id), projectName: project.projectName, state, text })
    const skip = (project, year, month, reason) => skipped.push({ projectId: String(project._id), projectName: project.projectName, month: label(year, month), reason })
    for (const project of projects) {
     try {
      // Milestone projects are invoiced milestone by milestone from the Project Tracker, not at month end
      if (String(project.projectType || '').toLowerCase() === 'milestone') { note(project, 'skip', 'Milestone project — raise each milestone from the Project Tracker'); continue }
      const months = dueMonths(project, today)
      // Months already invoiced (any status) are left alone (milestone invoices don't count)
      const have = (invoicesByProject.get(String(project._id)) || []).filter(i => !i.milestoneId)
      const done = new Set(have.map(i => `${i.year}-${i.month}`))
      // This month's state for the report
      {
        const s0 = inIST(project.startDate), e0 = inIST(project.endDate)
        const curK = mKey(cur.year, cur.month)
        const inv = have.find(i => Number(i.year) === cur.year && Number(i.month) === cur.month)
        if (!s0) note(project, 'skip', 'No start date on the project')
        else if (mKey(s0.getUTCFullYear(), s0.getUTCMonth()) > curK) note(project, 'skip', `Starts later (${label(s0.getUTCFullYear(), s0.getUTCMonth())})`)
        else if (e0 && !isNaN(e0) && mKey(e0.getUTCFullYear(), e0.getUTCMonth()) < curK) note(project, 'skip', `Project ended in ${label(e0.getUTCFullYear(), e0.getUTCMonth())}`)
        else if (inv) note(project, inv.status === 'cancelled' ? 'cancelled' : inv.status === 'draft' ? 'draft' : 'invoiced',
          inv.status === 'cancelled' ? `Its invoice ${isDraftNumber(inv.invoiceNumber) ? '(draft)' : inv.invoiceNumber} was cancelled — raise it again from the Project Tracker (⋯ → Raise invoice)`
            : inv.status === 'draft' ? 'Draft raised — check it and Confirm' : `Already invoiced: ${inv.invoiceNumber}`)
        else if (cd < Math.min(RAISE_DAY, new Date(Date.UTC(cy, cm, 0)).getUTCDate())) note(project, 'wait', `Raised on the ${RAISE_DAY}rd`)
        else if (!project.customerId) note(project, 'skip', 'No customer set on the project (Projects → Edit)')
        else note(project, 'todo', 'Raising now')
      }
      if (!months.length) continue
      // Drafts not edited by hand follow the attendance sheet: recalculate them every run
      for (const d of have) {
        if (d.status !== 'draft' || d.autoLines === false || !isDraftNumber(d.invoiceNumber)) continue
        try {
          const items = await linesForMonth(userId, project, Number(d.year), Number(d.month), (d.items && d.items[0] && d.items[0].sac) || '998311', cache)
          if (!items.length) continue
          // International projects: drafts lose any GST / TDS they were raised with
          const intlDraft = project.projectScope === 'international'
          const taxFix = intlDraft && (Number(d.gstRate) > 0 || Number(d.tdsPercent) > 0)
          const gstRate = intlDraft ? 0 : d.gstRate, tdsPercent = intlDraft ? 0 : d.tdsPercent
          const totals = computeTotals({ items, gstRate, supplyType: d.supplyType, exportUnderLut: d.exportUnderLut, tdsPercent })
          const same = !taxFix && JSON.stringify(totals.items) === JSON.stringify((d.items || []).map(it => ({ description: it.description, ...(it.staffId ? { staffId: String(it.staffId) } : {}), sac: it.sac, qty: it.qty, unit: it.unit, rate: it.rate, amount: it.amount })))
          // Dated the first working day of the next month (older drafts were dated the month's last day)
          const invoiceDate = await firstWorkingDayAfter(userId, Number(d.year), Number(d.month), cache)
          const co = companies.find(c => String(c._id) === String(d.companyId))
          // Due date follows the project's days cycle (changed in Project Master → drafts follow)
          const dueDate = addDaysIso(invoiceDate, termDaysFor(project, co))
          const dated = d.invoiceDate === invoiceDate && d.dueDate === dueDate
          if (same && dated && d.autoLines === true) continue
          const dates = dated ? {} : { invoiceDate, dueDate }
          await Invoice.updateOne({ _id: d._id, userId, status: 'draft' }, { $set: { ...totals, ...dates, autoLines: true, ...(intlDraft ? { gstRate: 0, tdsPercent: 0 } : {}) } })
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
        const items = await linesForMonth(userId, project, year, month, company.defaultSac || '998311', cache)
        if (!items.length) {
          skip(project, year, month, 'No rate to bill — set the staff rates (or the project amount) on the project')
          const n = thisMonth.projects.find(x => x.projectId === String(project._id) && x.state === 'todo' && year === cur.year && month === cur.month)
          if (n) { n.state = 'error'; n.text = 'No rate to bill — set the staff rates (or the project amount)' }
          continue
        }
        const invoiceDate = await firstWorkingDayAfter(userId, year, month, cache) // e.g. November → first working day of December
        const bd = (project.monthlyBreakdowns || []).find(b => b.month === CAL_MONTHS[month] && Number(b.year) === year)
        const intl = project.projectScope === 'international'
        const { error, values } = await readInvoice(userId, {
          companyId: String(company._id), customerId: String(project.customerId), projectId: String(project._id), month, year,
          invoiceDate, dueDate: addDaysIso(invoiceDate, termDaysFor(project, company)),
          currency: foreign ? (project.currency || 'USD') : 'INR',
          fxRate: foreign ? (Number(bd && bd.fxRate) || Number(project.defaultFxRate) || 0) : 1,
          // International projects: no GST, no TDS
          gstRate: project.gstApplicable && !intl ? 18 : 0, taxMode: 'intra', tdsPercent: intl ? 0 : Number(project.tdsPercent) || 0,
          items, subject: `Invoice for the month of ${MONTH_FULL[month]} ${year}`,
          notes: company.notes || '', terms: (intl ? (company.termsInternational || company.terms) : company.terms) || '',
          template: company.invoiceTemplate || 'gst',
        }, { allowZero: true }) // ₹0 until attendance is marked
        if (error) {
          skip(project, year, month, error)
          const n = thisMonth.projects.find(x => x.projectId === String(project._id) && x.state === 'todo' && year === cur.year && month === cur.month)
          if (n) { n.state = 'error'; n.text = error }
          continue
        }
        try {
          await Invoice.create({
            userId, ...values, amountPaid: 0, amountWithheld: 0, paidDate: '',
            invoiceNumber: draftNumber(project._id, year, month), series: '', seq: null, status: 'draft', autoLines: true,
          })
          created++
          if (year === cur.year && month === cur.month) {
            const n = thisMonth.projects.find(x => x.projectId === String(project._id) && x.state === 'todo')
            if (n) { n.state = 'draft'; n.text = items.every(it => !(Number(it.qty) > 0)) ? 'Draft raised at ₹0 — no attendance marked yet (listed under Unfilled timesheets)' : 'Draft raised — check it and Confirm' }
          }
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
    return { created, updated, missingCustomer, skipped, thisMonth, version: MONTH_END_VERSION }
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

// ═════════════════════════════════════════════════════════════
//  NAMES ON INVOICES (Project Master → team → "Name on invoice")
//  Every invoice of a project shows each person by the name set for them on that project.
//  A line is that person's when it carries their staffId, or — older lines without one — its text is
//  one of the names it could have had: their previous name on the project, or "Name — Designation" /
//  "Name" from the staff details (any designation). Lines that already say the right name aren't written.
//  cleared: [{ projectId, staffId, was }] — names taken off (those lines go back to "Name — Designation").
// ═════════════════════════════════════════════════════════════
const normText = (t) => String(t || '').replace(/\s+/g, ' ').trim().toLowerCase()
const personNameOf = (s) => titleCase([s.firstName, s.middleName, s.lastName].map(x => String(x || '').trim()).filter(Boolean).join(' ') || s.fullName || s.name || '')
const applyInvoiceNames = async (userId, { projectId = null, cleared = [] } = {}) => {
  const projects = await Project.find(projectId ? { _id: projectId, userId } : { userId }).select('staffRates').lean()
  const clearedFor = (pid, sid) => cleared.find(c => String(c.projectId) === pid && String(c.staffId) === sid)
  const plan = new Map() // projectId → [{ staffId, label: name to show, was }]
  const staffIds = new Set()
  projects.forEach(p => {
    const pid = String(p._id)
    const list = []
    ;(p.staffRates || []).forEach(r => {
      const sid = String(r.staffId)
      const name = String(r.billName || '').replace(/\s+/g, ' ').trim()
      const c = clearedFor(pid, sid)
      if (name || c) { list.push({ staffId: sid, label: name, was: c ? String(c.was || '') : '' }); staffIds.add(sid) }
    })
    if (list.length) plan.set(pid, list)
  })
  if (!plan.size) return 0
  const staff = await Staff.find({ _id: { $in: [...staffIds] }, userId }).lean()
  const byId = new Map(staff.map(s => [String(s._id), s]))
  const people = new Map()
  plan.forEach((list, pid) => people.set(pid, list.filter(x => byId.has(x.staffId)).map(x => {
    const s = byId.get(x.staffId)
    const nm = normText(personNameOf(s))
    return {
      staffId: x.staffId,
      label: x.label || staffLabel(s), // name taken off → back to "Name — Designation"
      owns: (it) => {
        if (it.staffId) return String(it.staffId) === x.staffId
        const d = normText(it.description)
        return (x.label && d === normText(x.label)) || (x.was && d === normText(x.was))
          || (nm && (d === nm || d.startsWith(`${nm} — `) || d.startsWith(`${nm} - `) || d.startsWith(`${nm} – `)))
      },
    }
  })))
  const invoices = await Invoice.find({ userId, projectId: { $in: [...plan.keys()] } }).select('projectId items').lean()
  const ops = []
  invoices.forEach(inv => {
    const list = people.get(String(inv.projectId)) || []
    if (!list.length) return
    let touched = false
    const items = (inv.items || []).map(it => {
      const who = list.find(p => p.owns(it))
      if (!who || (it.description === who.label && String(it.staffId || '') === who.staffId)) return it
      touched = true
      return { ...it, description: who.label, staffId: who.staffId }
    })
    if (touched) ops.push({ updateOne: { filter: { _id: inv._id, userId }, update: { $set: { items } } } })
  })
  if (ops.length) await Invoice.bulkWrite(ops, { ordered: false })
  return ops.length
}
// On loading the list: at most once a minute per user (catches names saved before this existed)
const namesChecked = new Map()
const applyNamesSoon = async (userId) => {
  if (Date.now() - (namesChecked.get(userId) || 0) < 60 * 1000) return
  namesChecked.set(userId, Date.now())
  try { await applyInvoiceNames(userId) } catch (err) { namesChecked.delete(userId); console.error('Could not apply names on invoices:', err.message) }
}

// ─── GET /api/invoices/all  (?projectId=…) ───
router.get('/all', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    await fixSameStateIgst(userId)
    // Previous invoices still on the old numbers → INV-000001, INV-000002, … by invoice date (once)
    await renumberOldInvoices(userId)
    // Each person shows by the name set for them on the project (Project Master)
    await applyNamesSoon(userId)
    // Drafts are brought up to date in the background (the Invoices page also calls /auto-raise),
    // so the list comes back straight away instead of waiting for every month to be recalculated
    refreshDrafts(userId).catch(() => {})
    const filter = { userId }
    if (isValidId(req.query.projectId)) filter.projectId = req.query.projectId
    const invoices = await Invoice.find(filter).sort({ invoiceDate: -1, createdAt: -1 }).lean()
    res.json(invoices)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ─── Renumbering: every invoice except drafts (cancelled ones too, so no number is skipped),
// oldest invoice date first (same date → the one created first) → INV-000001, INV-000002, …
// The number an invoice had before the first renumbering is kept in previousNumber.
const renumberInvoices = async (userId, dryRun = false) => {
  const list = await Invoice.find({ userId, status: { $ne: 'draft' } })
    .select('invoiceNumber invoiceDate createdAt previousNumber').lean()
  list.sort((a, b) => String(a.invoiceDate || '').localeCompare(String(b.invoiceDate || ''))
    || (new Date(a.createdAt || 0) - new Date(b.createdAt || 0)) || String(a._id).localeCompare(String(b._id)))
  const plan = list.map((inv, i) => ({ _id: inv._id, from: inv.invoiceNumber, to: numberFor(i + 1), seq: i + 1, date: inv.invoiceDate, previousNumber: inv.previousNumber }))
  const changes = plan.filter(x => x.from !== x.to)
  if (dryRun) return { total: plan.length, changed: changes.length, changes: changes.slice(0, 200).map(({ from, to, date }) => ({ from, to, date })) }
  // Two steps so no number is ever used twice on the way: first a temporary number, then the new one
  if (changes.length) {
    await Invoice.bulkWrite(changes.map(x => ({ updateOne: { filter: { _id: x._id, userId }, update: { $set: { invoiceNumber: `RENUMBER-${x._id}` } } } })))
  }
  if (plan.length) {
    await Invoice.bulkWrite(plan.map(x => ({
      updateOne: {
        filter: { _id: x._id, userId },
        update: { $set: { invoiceNumber: x.to, series: SERIES, seq: x.seq, ...(x.from !== x.to && !x.previousNumber ? { previousNumber: x.from } : {}) } },
      },
    })))
  }
  return { total: plan.length, changed: changes.length }
}

// Older invoices (KC/2026-27/006 …) switch to INV-000001 … by date automatically, once:
// whenever an invoice that isn't a draft has a number outside the INV-000000 pattern
const renumbering = new Map() // userId → running promise (two page loads at once don't both renumber)
// Checked once per user after the server starts (the check reads every invoice number); saving a number that
// isn't INV-000000 style clears it, so the next load puts it in order again — same result as checking every time
const numbersChecked = new Set()
const INV_PATTERN = /^INV-\d{6}$/
const renumberOldInvoices = async (userId) => {
  if (numbersChecked.has(userId)) return
  if (renumbering.has(userId)) return renumbering.get(userId)
  const run = (async () => {
    const old = await Invoice.exists({ userId, status: { $ne: 'draft' }, invoiceNumber: { $not: INV_PATTERN } })
    if (old) await renumberInvoices(userId)
    numbersChecked.add(userId)
  })().finally(() => renumbering.delete(userId))
  renumbering.set(userId, run)
  return run
}

// ─── A typed number another invoice already has ───
// That other invoice gives the number up and takes `giveBack` (the edited invoice's old number) or, when there
// isn't one to give (a new invoice, or a draft), the next free number. Returns { from, to } for the other invoice.
const moveAside = async (userId, other, giveBack) => {
  await Invoice.updateOne({ _id: other._id, userId }, { $set: { invoiceNumber: `SWAP-${other._id}` } })
  let to = giveBack
  if (!to) {
    for (let attempt = 0; attempt < 5 && !to; attempt++) {
      const n = await nextNumber(userId)
      if (!(await Invoice.exists({ userId, invoiceNumber: n.invoiceNumber }))) to = n.invoiceNumber
    }
    if (!to) to = `${SERIES}-${Date.now()}`
  }
  return { other, from: other.invoiceNumber, to }
}
const finishMove = async (userId, move) => {
  if (!move) return null
  await Invoice.updateOne({ _id: move.other._id, userId }, { $set: { invoiceNumber: move.to, series: SERIES, seq: seqFromNumber(move.to) } })
  return { invoiceNumber: move.from, now: move.to }
}

// ─── POST /api/invoices/renumber   { dryRun?: true } — put every invoice in date order again ───
router.post('/renumber', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    res.json(await renumberInvoices(userId, Boolean(req.body && req.body.dryRun)))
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
    await renumberOldInvoices(userId)
    res.json({ series, ...(await nextNumber(userId)) })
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

    // One invoice per milestone (milestone projects), else one per project per month (cancel the old one to raise it again)
    if (values.milestoneId) {
      const existing = await Invoice.findOne({ userId, projectId: values.projectId, milestoneId: values.milestoneId, status: { $ne: 'cancelled' } })
      if (existing) {
        return res.status(409).json({ error: `This milestone is already invoiced (${existing.invoiceNumber})`, invoice: existing })
      }
    } else if (values.projectId && values.month !== null && values.year !== null) {
      const existing = await Invoice.findOne({
        userId, projectId: values.projectId, month: values.month, year: values.year, milestoneId: null, status: { $ne: 'cancelled' },
      })
      if (existing) {
        return res.status(409).json({ error: `This month is already invoiced (${existing.invoiceNumber})`, invoice: existing })
      }
    }

    const series = seriesFor(company, values.invoiceDate)
    const typed = str(req.body.invoiceNumber).slice(0, 40)
    if (typed && !INV_PATTERN.test(typed)) numbersChecked.delete(userId)

    if (typed) {
      // Number already on another invoice → that one moves to the next free number, this one takes it
      const other = await Invoice.findOne({ userId, invoiceNumber: typed })
      const move = other ? await moveAside(userId, other, '') : null
      let invoice
      try {
        invoice = await Invoice.create({ userId, ...values, invoiceNumber: typed, series, seq: seqFromNumber(typed, series), ...settleState(firstPayment(values), values.total) })
      } catch (err) {
        if (move) await Invoice.updateOne({ _id: other._id, userId }, { $set: { invoiceNumber: move.from } }) // put it back
        throw err
      }
      const moved = await finishMove(userId, move)
      await rememberOnProject(values, userId)
      await syncProjectReceived(userId, invoice)
      return res.status(201).json(moved ? { ...invoice.toObject(), movedInvoice: moved } : invoice)
    }

    // Automatic number — retry if two invoices are saved at the same moment
    await renumberOldInvoices(userId) // older invoices first, so this one comes after them
    for (let attempt = 0; attempt < 5; attempt++) {
      const { seq, invoiceNumber } = await nextNumber(userId, series)
      try {
        const invoice = await Invoice.create({ userId, ...values, invoiceNumber, series, seq, ...settleState(firstPayment(values), values.total) })
        await rememberOnProject(values, userId)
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
      milestoneId: current.milestoneId || null,                                // and the same milestone
    }, { allowZero: current.status === 'draft' })
    if (error) return res.status(400).json({ error })

    const invoiceNumber = str(req.body.invoiceNumber) || current.invoiceNumber
    if (!INV_PATTERN.test(invoiceNumber) && !isDraftNumber(invoiceNumber)) numbersChecked.delete(userId)
    // Number already on another invoice → swap: that invoice takes this one's old number
    // (a draft has no real number to give, so the other one gets the next free number)
    const other = invoiceNumber !== current.invoiceNumber
      ? await Invoice.findOne({ userId, invoiceNumber, _id: { $ne: current._id } }) : null
    const giveBack = current.status === 'draft' || isDraftNumber(current.invoiceNumber) ? '' : current.invoiceNumber
    const move = other ? await moveAside(userId, other, giveBack) : null
    const series = invoiceNumber === current.invoiceNumber ? current.series : seriesFor(company, values.invoiceDate)
    const seq = invoiceNumber === current.invoiceNumber ? current.seq : seqFromNumber(invoiceNumber, series)

    // Payments already recorded stay as they are (they are added / removed from the Invoices page);
    // an invoice with none yet takes the payment typed in the popup as its first one
    const existingPayments = paymentsOf(current)
    const pay = settleState(existingPayments.length ? existingPayments : firstPayment(values), values.total)
    const statusPart = current.status === 'cancelled' ? { status: 'cancelled', paidDate: '' }
      : current.status === 'draft' ? { status: 'draft', autoLines: false } // stays a draft until confirmed; edited by hand → no longer follows attendance
      : {}
    let updated
    try {
      // The old number is freed first so the other invoice can take it
      if (move && giveBack) await Invoice.updateOne({ _id: current._id, userId }, { $set: { invoiceNumber: `SWAP-${current._id}` } })
      updated = await Invoice.findOneAndUpdate(
        { _id: current._id, userId },
        { $set: { ...values, invoiceNumber, series, seq, ...pay, ...statusPart } },
        { returnDocument: 'after', runValidators: true }
      )
    } catch (err) {
      if (move) {
        await Invoice.updateOne({ _id: current._id, userId }, { $set: { invoiceNumber: current.invoiceNumber } })
        await Invoice.updateOne({ _id: other._id, userId }, { $set: { invoiceNumber: move.from } })
      }
      throw err
    }
    const moved = await finishMove(userId, move)
    await rememberOnProject(values, userId)
    await syncProjectReceived(userId, updated, current)
    res.json(moved ? { ...updated.toObject(), movedInvoice: moved } : updated)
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
      const other = await Invoice.findOne(current.milestoneId
        ? { userId, projectId: current.projectId, milestoneId: current.milestoneId, status: { $ne: 'cancelled' }, _id: { $ne: current._id } }
        : { userId, projectId: current.projectId, month: current.month, year: current.year, milestoneId: null, status: { $ne: 'cancelled' }, _id: { $ne: current._id } })
      if (other) return res.status(409).json({ error: `This ${current.milestoneId ? 'milestone' : 'month'} is already invoiced again (${other.invoiceNumber})` })
    }
    if (status === 'paid') {
      // Pays the rest: adds one payment for the balance still due ({ paidDate, amountPaid?, amountWithheld? }
      // for this payment only). Part payments are added with POST /payment/:id.
      const paidDate = ISO_DATE.test(str(req.body.paidDate)) ? str(req.body.paidDate) : todayIST()
      if (paidDate < current.invoiceDate) return res.status(400).json({ error: 'Payment date is before the invoice date' })
      const payments = paymentsOf(current)
      const soFar = payments.reduce((s, p) => s + p.amount + p.withheld, 0)
      const balance = round2(current.total - soFar)
      if (balance <= 0.009 && current.status !== 'cancelled') return res.status(400).json({ error: 'This invoice is already paid in full' })
      const withheld = req.body.amountWithheld !== undefined ? round2(Math.max(0, Number(req.body.amountWithheld) || 0)) : 0
      const amount = req.body.amountPaid !== undefined ? round2(Math.max(0, Number(req.body.amountPaid) || 0)) : round2(balance - withheld)
      if (!(amount > 0 || withheld > 0)) return res.status(400).json({ error: 'Enter the amount received' })
      Object.assign(current, settleState([...payments, { date: paidDate, amount, withheld, note: '' }], current.total))
    } else if (status === 'issued') {
      // Mark unpaid / re-open: every payment is removed
      Object.assign(current, settleState([], current.total))
    } else {
      current.status = 'cancelled' // payments stay on record; nothing counts as received
      current.paidDate = ''
    }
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
    const state = settleState(paymentsOf(current), current.total)

    // A number typed on the draft is kept; otherwise the next one in the series
    if (!isDraftNumber(current.invoiceNumber)) {
      const updated = await Invoice.findOneAndUpdate({ _id: current._id, userId },
        { $set: { series, seq: seqFromNumber(current.invoiceNumber, series), ...state, autoLines: false } }, { returnDocument: 'after' })
      await syncProjectReceived(userId, updated, current)
      return res.json(updated)
    }
    await renumberOldInvoices(userId)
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

// ─── POST /api/invoices/payment/:id — record one payment (part or full) ───
// { date: 'YYYY-MM-DD', amount, withheld?, note? } — amounts in the invoice currency
router.post('/payment/:id', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    if (!isValidId(req.params.id)) return res.status(400).json({ error: 'Invalid invoice' })
    const current = await Invoice.findOne({ _id: req.params.id, userId })
    if (!current) return res.status(404).json({ error: 'Invoice not found' })
    if (current.status === 'draft') return res.status(400).json({ error: 'Confirm the draft first — then record payments' })
    if (current.status === 'cancelled') return res.status(400).json({ error: 'This invoice is cancelled' })
    const date = ISO_DATE.test(str(req.body.date)) ? str(req.body.date) : todayIST()
    if (date < current.invoiceDate) return res.status(400).json({ error: 'Payment date is before the invoice date' })
    let amount = round2(Math.max(0, Number(req.body.amount) || 0))
    const withheld = round2(Math.max(0, Number(req.body.withheld) || 0))
    // Invoice in another currency, money received in ₹: the amount settled = ₹ received ÷ the rate
    const extra = {}
    const foreign = current.currency && current.currency !== 'INR'
    if (foreign && req.body.amountInr !== undefined && req.body.amountInr !== null && req.body.amountInr !== '') {
      const inr = Number(req.body.amountInr)
      if (!Number.isFinite(inr) || inr < 0) return res.status(400).json({ error: 'Enter the amount received in ₹' })
      if (amount > 0) {
        // Amount covered sent (e.g. $2,000) → actual rate = ₹ received ÷ that (₹1,80,000 ÷ 2,000 = ₹90)
        extra.fxRate = Math.round((inr / amount) * 10000) / 10000
      } else {
        const rate = Number(req.body.fxRate) > 0 ? Number(req.body.fxRate) : Number(current.fxRate) || 0
        if (!(rate > 0)) return res.status(400).json({ error: `Enter the ${current.currency} amount this payment covers` })
        extra.fxRate = Math.round(rate * 10000) / 10000
        amount = round2(inr / rate)
      }
      extra.amountInr = round2(inr)
      // Expected rate for the month (Project Tracker), kept to show expected vs actual
      if (Number(req.body.expectedFxRate) > 0) extra.expectedFxRate = Math.round(Number(req.body.expectedFxRate) * 10000) / 10000
    }
    if (!(amount > 0 || withheld > 0)) return res.status(400).json({ error: 'Enter the amount received' })
    const before = current.toObject()
    const payments = [...paymentsOf(current), { date, amount, withheld, note: str(req.body.note).slice(0, 200), ...extra }]
    Object.assign(current, settleState(payments, current.total))
    await current.save()
    await syncProjectReceived(userId, current, before)
    res.json(current)
  } catch (err) {
    res.status(400).json({ error: err.message })
  }
})

// ─── DELETE /api/invoices/payment/:id/:paymentId — remove a payment entered by mistake ───
// paymentId 'legacy' removes the single payment of an invoice saved before part payments existed
router.delete('/payment/:id/:paymentId', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    if (!isValidId(req.params.id)) return res.status(400).json({ error: 'Invalid invoice' })
    const current = await Invoice.findOne({ _id: req.params.id, userId })
    if (!current) return res.status(404).json({ error: 'Invoice not found' })
    if (current.status === 'draft' || current.status === 'cancelled') return res.status(400).json({ error: 'Payments can be changed only on issued or paid invoices' })
    const pid = String(req.params.paymentId)
    const list = paymentsOf(current)
    const left = list.filter(p => (pid === 'legacy' ? !p.legacy : String(p._id) !== pid))
    if (left.length === list.length) return res.status(404).json({ error: 'Payment not found' })
    const before = current.toObject()
    Object.assign(current, settleState(left, current.total))
    await current.save()
    await syncProjectReceived(userId, current, before)
    res.json(current)
  } catch (err) {
    res.status(400).json({ error: err.message })
  }
})

// ─── POST /api/invoices/auto-raise — raise this user's month-end drafts now ───
// Returns { created, missingCustomer: [{ projectId, projectName, months }] }
router.post('/auto-raise', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    // Opened the page / came back to the tab → reuse a run from the last 30 seconds.
    // "Raise month-end drafts" / "Check again" send ?force=1 and always run.
    const recent = lastResult.get(userId)
    if (req.query.force !== '1' && recent && Date.now() - recent.at < 30 * 1000) {
      return res.json({ ...recent.result, created: 0, updated: 0 })
    }
    lastRefresh.set(userId, Date.now())
    const result = await autoRaiseForUser(userId)
    if (!result.running) lastResult.set(userId, { at: Date.now(), result })
    res.json(result)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ─── DELETE /api/invoices/delete/:id ───
// ─── DELETE MANY ───
// Body: { ids: [invoiceId, ...] } (up to 500). Deletes this admin's invoices with those ids.
// Money already recorded on them comes off the project's "Received" for that month (as if cancelled).
router.post('/delete-many', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    const ids = [...new Set((Array.isArray(req.body && req.body.ids) ? req.body.ids : []).map(String).filter(isValidId))]
    if (!ids.length) return res.status(400).json({ error: 'Pick the invoices to delete' })
    if (ids.length > 500) return res.status(400).json({ error: 'Delete up to 500 invoices at a time' })
    const found = await Invoice.find({ _id: { $in: ids }, userId })
    const result = await Invoice.deleteMany({ _id: { $in: found.map(x => x._id) }, userId })
    // After deleting, so a month's Received counts only the invoices left
    for (const inv of found) {
      if (receivedInr(inv) > 0) await syncProjectReceived(userId, { ...inv.toObject(), status: 'cancelled' }, inv.toObject())
    }
    res.json({ message: 'Invoices deleted', deleted: result.deletedCount || 0, ids: found.map(x => String(x._id)) })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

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
module.exports.applyInvoiceNames = applyInvoiceNames