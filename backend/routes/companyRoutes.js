const express = require('express')
const router = express.Router()
const Company = require('../models/company')
const { parseGstin, GST_STATES } = require('../models/customer')
const { getAuth } = require('@clerk/express')

const isValidId = (id) => /^[0-9a-fA-F]{24}$/.test(String(id))
const str = (v) => (v === undefined || v === null ? '' : String(v).trim())

// The logo is resized in the browser; this just stops anything huge
const MAX_LOGO_CHARS = 700 * 1024

// ─── Tidy and check company fields from the form → { error } or { values } ───
const readCompany = (body = {}) => {
  const a = body.address || {}
  const b = body.bank || {}
  const values = {
    name: str(body.name),
    tradeName: str(body.tradeName),
    gstin: str(body.gstin).toUpperCase().replace(/\s+/g, ''),
    pan: str(body.pan).toUpperCase(),
    email: str(body.email).toLowerCase(),
    phone: str(body.phone),
    website: str(body.website),
    logo: typeof body.logo === 'string' ? body.logo : '',
    signature: typeof body.signature === 'string' ? body.signature : '',
    address: {
      line1: str(a.line1), line2: str(a.line2), city: str(a.city),
      state: str(a.state), stateCode: str(a.stateCode), pincode: str(a.pincode),
      country: str(a.country) || 'India',
    },
    bank: {
      accountName: str(b.accountName), bankName: str(b.bankName), accountNumber: str(b.accountNumber),
      ifsc: str(b.ifsc).toUpperCase(), branch: str(b.branch), swift: str(b.swift).toUpperCase(), upi: str(b.upi),
    },
    invoicePrefix: str(body.invoicePrefix).toUpperCase().replace(/[^A-Z0-9-]/g, '') || 'INV',
    lutNumber: str(body.lutNumber),
    arn: str(body.arn).toUpperCase(),
    purposeCode: str(body.purposeCode).toUpperCase(),
    defaultSac: str(body.defaultSac),
    paymentTermsDays: Math.max(0, Math.min(365, Number(body.paymentTermsDays) || 0)),
    notes: str(body.notes),
    terms: str(body.terms),
    termsInternational: str(body.termsInternational),
    signatory: str(body.signatory),
    accentColor: /^#[0-9a-fA-F]{6}$/.test(str(body.accentColor)) ? str(body.accentColor) : '#18181b',
    isDefault: Boolean(body.isDefault),
    invoiceTemplate: ['gst', 'modern', 'classic', 'boxed'].includes(body.invoiceTemplate) ? body.invoiceTemplate : 'gst',
  }

  if (!values.name) return { error: 'Company name is required' }
  if (values.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) return { error: 'Email address is not valid' }
  if (values.logo && !/^data:image\/(png|jpe?g|webp|svg\+xml);base64,/.test(values.logo)) return { error: 'Logo must be a PNG, JPG, WEBP or SVG image' }
  if (values.logo.length > MAX_LOGO_CHARS) return { error: 'Logo is too large — please use a smaller image' }
  if (values.signature && !/^data:image\/(png|jpe?g|webp|svg\+xml);base64,/.test(values.signature)) return { error: 'Signature must be a PNG, JPG, WEBP or SVG image' }
  if (values.signature.length > MAX_LOGO_CHARS) return { error: 'Signature image is too large — please use a smaller image' }
  if (values.bank.ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(values.bank.ifsc)) return { error: 'IFSC code is not valid (e.g. HDFC0001234)' }

  if (values.gstin) {
    const parsed = parseGstin(values.gstin)
    if (!parsed.valid) return { error: parsed.error }
    values.pan = parsed.pan                       // the GSTIN decides the PAN and state
    values.address.state = parsed.state
    values.address.stateCode = parsed.stateCode
    values.address.country = 'India'
  } else {
    if (values.pan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(values.pan)) return { error: 'PAN is not valid (e.g. ABCDE1234F)' }
    const code = Object.keys(GST_STATES).find(c => GST_STATES[c].toLowerCase() === values.address.state.toLowerCase())
    values.address.stateCode = code || ''
  }
  return { values }
}

// Only one default company per admin
const clearOtherDefaults = (userId, keepId) =>
  Company.updateMany({ userId, _id: { $ne: keepId }, isDefault: true }, { $set: { isDefault: false } })

// ─── GET /api/companies/all ───
router.get('/all', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    const companies = await Company.find({ userId }).sort({ isDefault: -1, name: 1 })
    res.json(companies)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ─── POST /api/companies/add ───
router.post('/add', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    const { error, values } = readCompany(req.body)
    if (error) return res.status(400).json({ error })
    // The first company becomes the default automatically
    if (!(await Company.exists({ userId }))) values.isDefault = true
    const company = await Company.create({ userId, ...values })
    if (company.isDefault) await clearOtherDefaults(userId, company._id)
    res.status(201).json(company)
  } catch (err) {
    res.status(400).json({ error: err.message })
  }
})

// ─── PATCH /api/companies/update/:id ───
router.patch('/update/:id', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    if (!isValidId(req.params.id)) return res.status(400).json({ error: 'Invalid company' })
    const { error, values } = readCompany(req.body)
    if (error) return res.status(400).json({ error })
    const updated = await Company.findOneAndUpdate({ _id: req.params.id, userId }, { $set: values }, { returnDocument: 'after', runValidators: true })
    if (!updated) return res.status(404).json({ error: 'Company not found' })
    if (updated.isDefault) await clearOtherDefaults(userId, updated._id)
    res.json(updated)
  } catch (err) {
    res.status(400).json({ error: err.message })
  }
})

// ─── DELETE /api/companies/delete/:id ───
// Invoices already raised keep a copy of the company's details, so they still print.
router.delete('/delete/:id', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    if (!isValidId(req.params.id)) return res.status(400).json({ error: 'Invalid company' })
    const deleted = await Company.findOneAndDelete({ _id: req.params.id, userId })
    if (!deleted) return res.status(404).json({ error: 'Company not found' })
    if (deleted.isDefault) {
      const next = await Company.findOne({ userId }).sort({ createdAt: 1 })
      if (next) await Company.updateOne({ _id: next._id }, { $set: { isDefault: true } })
    }
    res.json({ message: 'Company deleted', id: req.params.id })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

module.exports = router