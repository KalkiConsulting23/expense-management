const express = require('express')
const router = express.Router()
const Invoice = require('../models/invoice')
const { computeTotals, fyStartOf, fyLabel, TEMPLATES } = require('../models/invoice')
const Company = require('../models/company')
const Customer = require('../models/customer')
const Project = require('../models/project')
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

const supplyTypeFor = (company, customer) => {
  if (customer.type === 'international') return 'export'
  const s = str(company.address && company.address.stateCode)
  const b = str(customer.address && customer.address.stateCode)
  return s && b && s === b ? 'intra' : 'inter'
}
const placeOfSupplyFor = (customer) => {
  const a = customer.address || {}
  if (customer.type === 'international') return `${a.country || 'Outside India'} (export)`
  return a.state ? `${a.state}${a.stateCode ? ` (${a.stateCode})` : ''}` : ''
}

// ─── Read the form → { error } or { values, company, customer } ───
const readInvoice = async (userId, body = {}) => {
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

  const supplyType = supplyTypeFor(company, customer)
  const exportUnderLut = supplyType === 'export' ? body.exportUnderLut !== false : false
  const gstRate = Math.max(0, Math.min(28, Number(body.gstRate) || 0))
  const tdsPercent = Math.max(0, Math.min(100, Number(body.tdsPercent) || 0))
  const totals = computeTotals({ items: Array.isArray(body.items) ? body.items : [], gstRate, supplyType, exportUnderLut, tdsPercent })
  if (totals.items.length === 0) return { error: 'Add at least one line item' }
  if (totals.subtotal <= 0) return { error: 'The invoice total must be more than 0' }

  const currency = str(body.currency).toUpperCase() || 'INR'
  const fxRate = currency === 'INR' ? 1 : Number(body.fxRate) || 0

  return {
    company, customer,
    values: {
      companyId: company._id, customerId: customer._id, projectId, month, year,
      invoiceDate, dueDate, currency, fxRate,
      supplyType, placeOfSupply: placeOfSupplyFor(customer), exportUnderLut, gstRate,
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

// Paid → keep / fill the date it was received; not paid → no date
const paymentState = (values, previousPaidDate = '') => (isSettled(values)
  ? { status: 'paid', paidDate: values.paidDate || previousPaidDate || todayIST() }
  : { status: 'issued', paidDate: '' })

// Remember the customer / company on the project for next time
const rememberOnProject = (values) =>
  values.projectId
    ? Project.updateOne({ _id: values.projectId }, { $set: { customerId: values.customerId, billingCompanyId: values.companyId } })
    : null

// ─── GET /api/invoices/all  (?projectId=…) ───
router.get('/all', async (req, res) => {
  try {
    const { userId } = getAuth(req)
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
      return res.status(201).json(invoice)
    }

    // Automatic number — retry if two invoices are saved at the same moment
    for (let attempt = 0; attempt < 5; attempt++) {
      const { seq, invoiceNumber } = await nextNumber(userId, series)
      try {
        const invoice = await Invoice.create({ userId, ...values, invoiceNumber, series, seq, ...paymentState(values) })
        await rememberOnProject(values)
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
    })
    if (error) return res.status(400).json({ error })

    const invoiceNumber = str(req.body.invoiceNumber) || current.invoiceNumber
    if (invoiceNumber !== current.invoiceNumber && await Invoice.exists({ userId, invoiceNumber, _id: { $ne: current._id } })) {
      return res.status(409).json({ error: `Invoice number ${invoiceNumber} is already used` })
    }
    const series = invoiceNumber === current.invoiceNumber ? current.series : seriesFor(company, values.invoiceDate)
    const seq = invoiceNumber === current.invoiceNumber ? current.seq : seqFromNumber(invoiceNumber, series)

    const updated = await Invoice.findOneAndUpdate(
      { _id: current._id, userId },
      { $set: { ...values, invoiceNumber, series, seq, ...(current.status === 'cancelled' ? { status: 'cancelled', paidDate: '' } : paymentState(values, current.paidDate)) } },
      { returnDocument: 'after', runValidators: true }
    )
    await rememberOnProject(values)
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
    res.json(current)
  } catch (err) {
    res.status(400).json({ error: err.message })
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