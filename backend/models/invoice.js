const mongoose = require('mongoose')

// ─────────────────────────────────────────────────────────────
//  INVOICE
//  Raised from a project's month (or on its own). The company's and the
//  customer's details are copied in when the invoice is saved, so an old
//  invoice still prints the same even if those details change later.
//
//  Tax:  intra  = seller and buyer in the same state → CGST + SGST (half each)
//        inter  = different states                 → IGST
//        export = customer outside India           → 0% under LUT (or IGST if not under LUT)
// ─────────────────────────────────────────────────────────────

// Invoice designs (drawn in the frontend, invoices.jsx)
const TEMPLATES = ['gst', 'modern', 'classic', 'boxed']

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100

const itemSchema = new mongoose.Schema(
  {
    description: { type: String, trim: true, default: '' },
    sac: { type: String, trim: true, default: '' },
    qty: { type: Number, default: 1 },
    unit: { type: String, trim: true, default: '' },
    rate: { type: Number, default: 0 },
    amount: { type: Number, default: 0 },
  },
  { _id: false }
)

const invoiceSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, index: true },

    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true },
    customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true },
    projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', default: null },
    month: { type: Number, min: 0, max: 11, default: null }, // 0 = January (the project month billed)
    year: { type: Number, default: null },

    invoiceNumber: { type: String, required: true, trim: true },
    series: { type: String, trim: true, default: '' },  // "KC/2026-27" — numbers count up within a series
    seq: { type: Number, default: null },               // 7 in KC/2026-27/007

    invoiceDate: { type: String, required: true },      // "YYYY-MM-DD"
    dueDate: { type: String, default: '' },

    currency: { type: String, default: 'INR' },
    fxRate: { type: Number, default: 1 },               // ₹ per 1 unit of currency (foreign invoices)

    supplyType: { type: String, enum: ['intra', 'inter', 'export'], default: 'intra' },
    // GST type picked in the popup: intra (CGST + SGST) | inter (IGST) | auto (from the two states)
    taxMode: { type: String, enum: ['auto', 'intra', 'inter'], default: 'auto' },
    // International invoice (international project or customer outside India) → shows SWIFT code and ARN
    international: { type: Boolean, default: false },
    placeOfSupply: { type: String, default: '' },
    exportUnderLut: { type: Boolean, default: true },
    gstRate: { type: Number, default: 18, min: 0, max: 28 },

    items: { type: [itemSchema], default: [] },
    subtotal: { type: Number, default: 0 },
    cgst: { type: Number, default: 0 },
    sgst: { type: Number, default: 0 },
    igst: { type: Number, default: 0 },
    taxTotal: { type: Number, default: 0 },
    total: { type: Number, default: 0 },

    tdsPercent: { type: Number, default: 0 },  // for your records — the customer deducts it
    tdsAmount: { type: Number, default: 0 },

    subject: { type: String, default: '' },          // e.g. "Invoice for the month of August 2026"
    amountPaid: { type: Number, default: 0, min: 0 },     // payment made by the customer
    amountWithheld: { type: Number, default: 0, min: 0 }, // TDS / amount withheld by the customer
    paidDate: { type: String, default: '' },              // "YYYY-MM-DD" the payment was received (shown in the Income Tracker)

    notes: { type: String, default: '' },
    terms: { type: String, default: '' },

    seller: { type: mongoose.Schema.Types.Mixed, default: {} }, // copy of the company (no logo)
    buyer: { type: mongoose.Schema.Types.Mixed, default: {} },  // copy of the customer

    // draft = raised automatically at month end, waiting for you to confirm (it gets its number then)
    status: { type: String, enum: ['draft', 'issued', 'paid', 'cancelled'], default: 'issued' },
    template: { type: String, enum: TEMPLATES, default: 'modern' }, // which design the invoice prints in
    // Month-end draft still following the attendance sheet (recalculated until you edit or confirm it)
    autoLines: { type: Boolean, default: false },
  },
  { timestamps: true }
)

invoiceSchema.index({ userId: 1, invoiceNumber: 1 }, { unique: true })
invoiceSchema.index({ userId: 1, projectId: 1, year: 1, month: 1 })
invoiceSchema.index({ userId: 1, series: 1, seq: -1 })

// "2026-11-17" → 2026 (FY 2026-27);  "2027-02-10" → 2026
const fyStartOf = (isoDate) => {
  const [y, m] = String(isoDate).split('-').map(Number)
  return m >= 4 ? y : y - 1
}
const fyLabel = (fy) => `${fy}-${String((fy + 1) % 100).padStart(2, '0')}`

// Works out every amount from the line items
const computeTotals = ({ items = [], gstRate = 0, supplyType = 'intra', exportUnderLut = true, tdsPercent = 0 }) => {
  const clean = items
    .map(it => {
      const qty = Number(it.qty) || 0
      const rate = Number(it.rate) || 0
      return {
        description: String(it.description || '').trim(),
        sac: String(it.sac || '').trim(),
        qty: round2(qty),
        unit: String(it.unit || '').trim(),
        rate: round2(rate),
        amount: round2(qty * rate),
      }
    })
    .filter(it => it.description || it.amount)
  const subtotal = round2(clean.reduce((s, it) => s + it.amount, 0))
  const rate = supplyType === 'export' && exportUnderLut ? 0 : Math.max(0, Number(gstRate) || 0)
  let cgst = 0, sgst = 0, igst = 0
  if (supplyType === 'intra') {
    cgst = round2(subtotal * rate / 200)
    sgst = round2(subtotal * rate / 200)
  } else {
    igst = round2(subtotal * rate / 100)
  }
  const taxTotal = round2(cgst + sgst + igst)
  const tdsAmount = round2(subtotal * (Number(tdsPercent) || 0) / 100)
  return { items: clean, subtotal, cgst, sgst, igst, taxTotal, total: round2(subtotal + taxTotal), tdsAmount }
}

module.exports = mongoose.model('Invoice', invoiceSchema)
module.exports.computeTotals = computeTotals
module.exports.fyStartOf = fyStartOf
module.exports.fyLabel = fyLabel
module.exports.TEMPLATES = TEMPLATES