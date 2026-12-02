const mongoose = require('mongoose')

// ─────────────────────────────────────────────────────────────
//  COMPANY — your own business(es) that raise invoices
//  Each company has its own logo, GSTIN, address, bank details and
//  invoice number series (e.g. KC/2026-27/001).
// ─────────────────────────────────────────────────────────────

const addressSchema = new mongoose.Schema(
  {
    line1: { type: String, trim: true, default: '' },
    line2: { type: String, trim: true, default: '' },
    city: { type: String, trim: true, default: '' },
    state: { type: String, trim: true, default: '' },
    stateCode: { type: String, trim: true, default: '' }, // GST state code, decides CGST+SGST vs IGST
    pincode: { type: String, trim: true, default: '' },
    country: { type: String, trim: true, default: 'India' },
  },
  { _id: false }
)

const bankSchema = new mongoose.Schema(
  {
    accountName: { type: String, trim: true, default: '' },
    bankName: { type: String, trim: true, default: '' },
    accountNumber: { type: String, trim: true, default: '' },
    ifsc: { type: String, trim: true, uppercase: true, default: '' },
    branch: { type: String, trim: true, default: '' },
    swift: { type: String, trim: true, uppercase: true, default: '' }, // for payments from abroad
    upi: { type: String, trim: true, default: '' },
  },
  { _id: false }
)

const companySchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, index: true }, // the admin who owns this company

    name: { type: String, required: true, trim: true },     // legal name, printed on the invoice
    tradeName: { type: String, trim: true, default: '' },
    gstin: { type: String, trim: true, uppercase: true, default: '' }, // empty if not GST registered
    pan: { type: String, trim: true, uppercase: true, default: '' },
    address: { type: addressSchema, default: () => ({}) },
    email: { type: String, trim: true, lowercase: true, default: '' },
    phone: { type: String, trim: true, default: '' },
    website: { type: String, trim: true, default: '' },

    // Logo as a small image (data URL, resized in the browser before upload)
    logo: { type: String, default: '' },
    // Signature image (data URL) printed above "Authorized Signature"
    signature: { type: String, default: '' },

    bank: { type: bankSchema, default: () => ({}) },

    // Invoice settings
    invoicePrefix: { type: String, trim: true, default: 'INV' }, // KC → KC/2026-27/001
    lutNumber: { type: String, trim: true, default: '' },        // export without GST under LUT
    arn: { type: String, trim: true, uppercase: true, default: '' }, // ARN — printed on international invoices only
    purposeCode: { type: String, trim: true, uppercase: true, default: '' }, // RBI purpose code, e.g. P0802 — international invoices only
    defaultSac: { type: String, trim: true, default: '998311' }, // SAC for consulting services
    paymentTermsDays: { type: Number, default: 15, min: 0, max: 365 },
    notes: { type: String, trim: true, default: '' },            // printed on every invoice
    terms: { type: String, trim: true, default: '' },              // terms for domestic invoices
    termsInternational: { type: String, trim: true, default: '' }, // terms for international invoices
    signatory: { type: String, trim: true, default: '' },        // "Authorised signatory" name
    accentColor: { type: String, trim: true, default: '#18181b' },
    invoiceTemplate: { type: String, enum: ['gst', 'modern', 'classic', 'boxed'], default: 'gst' }, // default design for new invoices
    isDefault: { type: Boolean, default: false },
  },
  { timestamps: true }
)

module.exports = mongoose.model('Company', companySchema)