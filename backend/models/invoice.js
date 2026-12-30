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
    // The staff member a line bills (lines made from the project team) — lets a renamed person's lines follow
    staffId: { type: mongoose.Schema.Types.ObjectId, default: null },
    sac: { type: String, trim: true, default: '' },
    qty: { type: Number, default: 1 },
    unit: { type: String, trim: true, default: '' },
    rate: { type: Number, default: 0 },
    amount: { type: Number, default: 0 },
  },
  { _id: false }
)

// One payment received against the invoice (an invoice can be paid in parts)
const paymentSchema = new mongoose.Schema(
  {
    date: { type: String, required: true },          // "YYYY-MM-DD" the money came in
    amount: { type: Number, default: 0, min: 0 },     // received, in the invoice currency
    withheld: { type: Number, default: 0, min: 0 },   // TDS / amount withheld with this payment
    note: { type: String, trim: true, default: '' },  // e.g. "UTR 1234", "first part"
    // Invoices in another currency (e.g. SGD) paid into your bank in ₹:
    // amountInr = the ₹ you received · fxRate = ₹ per 1 unit it was converted at → amount = amountInr ÷ fxRate
    amountInr: { type: Number, default: null, min: 0 },
    fxRate: { type: Number, default: null, min: 0 },
    // The rate expected for that month (Project Tracker) → expected ₹ = amount × expectedFxRate.
    // fxRate above is the actual rate: ₹ received ÷ amount.
    expectedFxRate: { type: Number, default: null, min: 0 },
  },
  { _id: true }
)

const invoiceSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, index: true },

    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true },
    customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true },
    projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', default: null },
    month: { type: Number, min: 0, max: 11, default: null }, // 0 = January (the project month billed)
    year: { type: Number, default: null },
    // Milestone projects: the milestone this invoice bills (project.milestones[]._id) and its name.
    // month / year = the milestone's due month. One invoice per milestone (not per month).
    milestoneId: { type: mongoose.Schema.Types.ObjectId, default: null },
    milestoneName: { type: String, trim: true, default: '' },

    invoiceNumber: { type: String, required: true, trim: true },
    // The number it had before invoices were renumbered to INV-000001… (POST /invoices/renumber)
    previousNumber: { type: String, trim: true, default: '' },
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
    // Every payment received, oldest first. The three fields below are worked out from it:
    payments: { type: [paymentSchema], default: [] },
    amountPaid: { type: Number, default: 0, min: 0 },     // total received so far
    amountWithheld: { type: Number, default: 0, min: 0 }, // total TDS / amount withheld so far
    paidDate: { type: String, default: '' },              // date of the latest payment (the settlement date once fully paid)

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
invoiceSchema.index({ userId: 1, invoiceDate: -1, createdAt: -1 }) // the Invoices list (newest first)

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
        ...(/^[0-9a-fA-F]{24}$/.test(String(it.staffId || '')) ? { staffId: String(it.staffId) } : {}),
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

// ─── Payments ───
// An invoice's payments as plain objects. Older invoices saved before part payments existed have only
// amountPaid / paidDate: they count as one payment (marked legacy, it gets a real id when next saved).
const paymentsOf = (inv) => {
  const list = (inv && inv.payments) || []
  if (list.length) {
    return list.map(p => ({
      _id: p._id, date: p.date, amount: round2(p.amount), withheld: round2(p.withheld), note: p.note || '',
      amountInr: p.amountInr === null || p.amountInr === undefined ? null : round2(p.amountInr),
      fxRate: p.fxRate === null || p.fxRate === undefined ? null : Number(p.fxRate),
      expectedFxRate: p.expectedFxRate === null || p.expectedFxRate === undefined ? null : Number(p.expectedFxRate),
    }))
  }
  const amount = round2(inv && inv.amountPaid), withheld = round2(inv && inv.amountWithheld)
  if (!(amount > 0 || withheld > 0)) return []
  return [{ legacy: true, date: (inv.paidDate || inv.invoiceDate), amount, withheld, note: '' }]
}

// Totals and status from the payments: fully covered → 'paid', otherwise 'issued' (part paid shows a balance)
const settleState = (payments, total) => {
  const list = [...(payments || [])]
    .map(({ legacy, ...p }) => p)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  const amountPaid = round2(list.reduce((s, p) => s + (Number(p.amount) || 0), 0))
  const amountWithheld = round2(list.reduce((s, p) => s + (Number(p.withheld) || 0), 0))
  const settled = Number(total) > 0 && amountPaid + amountWithheld >= Number(total) - 0.01
  return {
    payments: list, amountPaid, amountWithheld,
    paidDate: list.length ? list[list.length - 1].date : '',
    status: settled ? 'paid' : 'issued',
  }
}

module.exports = mongoose.model('Invoice', invoiceSchema)
module.exports.computeTotals = computeTotals
module.exports.fyStartOf = fyStartOf
module.exports.fyLabel = fyLabel
module.exports.TEMPLATES = TEMPLATES
module.exports.paymentsOf = paymentsOf
module.exports.settleState = settleState