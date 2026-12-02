const mongoose = require('mongoose')

// ─────────────────────────────────────────────────────────────
//  CUSTOMER — who you send invoices to
//    domestic      → Indian business with a GSTIN (details can be fetched from the GSTIN)
//    unregistered  → Indian customer without GST registration
//    international → customer outside India (no GSTIN)
// ─────────────────────────────────────────────────────────────

// GST state codes (first 2 digits of a GSTIN)
const GST_STATES = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh',
  '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh',
  '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur',
  '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal',
  '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat',
  '25': 'Daman and Diu', '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra',
  '28': 'Andhra Pradesh (Old)', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala',
  '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman and Nicobar Islands', '36': 'Telangana',
  '37': 'Andhra Pradesh', '38': 'Ladakh', '97': 'Other Territory', '99': 'Centre Jurisdiction',
}

const GSTIN_FORMAT = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/
const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'

// The last character of a GSTIN is a check digit worked out from the first 14
const gstinCheckChar = (first14) => {
  let sum = 0
  for (let i = 0; i < 14; i++) {
    const value = GSTIN_CHARS.indexOf(first14[i])
    const product = value * (i % 2 === 0 ? 1 : 2)
    sum += Math.floor(product / 36) + (product % 36)
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36]
}

// Checks a GSTIN without any outside service.
// Returns { valid, gstin, stateCode, state, pan, error }
const parseGstin = (raw) => {
  const gstin = String(raw || '').trim().toUpperCase().replace(/\s+/g, '')
  if (gstin.length !== 15) return { valid: false, gstin, error: 'A GSTIN has 15 characters' }
  if (!GSTIN_FORMAT.test(gstin)) return { valid: false, gstin, error: 'This is not in GSTIN format (e.g. 23ABCDE1234F1Z5)' }
  const stateCode = gstin.slice(0, 2)
  if (!GST_STATES[stateCode]) return { valid: false, gstin, error: `Unknown state code ${stateCode}` }
  if (gstinCheckChar(gstin.slice(0, 14)) !== gstin[14]) {
    return { valid: false, gstin, error: 'The GSTIN check digit does not match — please re-check the number' }
  }
  return { valid: true, gstin, stateCode, state: GST_STATES[stateCode], pan: gstin.slice(2, 12) }
}

const addressSchema = new mongoose.Schema(
  {
    line1: { type: String, trim: true, default: '' },     // building / street
    line2: { type: String, trim: true, default: '' },     // area / locality
    city: { type: String, trim: true, default: '' },
    district: { type: String, trim: true, default: '' },
    state: { type: String, trim: true, default: '' },
    stateCode: { type: String, trim: true, default: '' }, // GST state code, e.g. "23"
    pincode: { type: String, trim: true, default: '' },
    country: { type: String, trim: true, default: 'India' },
  },
  { _id: false }
)

const customerSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, index: true }, // the admin who owns this customer

    type: { type: String, enum: ['domestic', 'unregistered', 'international'], default: 'domestic' },

    // GST details (domestic)
    gstin: { type: String, trim: true, uppercase: true },   // left out (undefined) when there is none
    legalName: { type: String, required: true, trim: true }, // name on the GST registration / company name
    tradeName: { type: String, trim: true, default: '' },    // brand / trade name
    pan: { type: String, trim: true, uppercase: true, default: '' },
    gstStatus: { type: String, trim: true, default: '' },    // Active / Cancelled … (from the GST lookup)
    taxpayerType: { type: String, trim: true, default: '' }, // Regular / Composition … (from the GST lookup)
    registrationDate: { type: String, trim: true, default: '' },

    address: { type: addressSchema, default: () => ({}) },

    // Contact
    contactPerson: { type: String, trim: true, default: '' },
    email: { type: String, trim: true, lowercase: true, default: '' },
    phone: { type: String, trim: true, default: '' },
    notes: { type: String, trim: true, default: '' },

    // Where the details came from
    source: { type: String, enum: ['manual', 'lookup'], default: 'manual' },
    verifiedAt: { type: Date, default: null },
  },
  { timestamps: true }
)

// One customer per GSTIN per admin (customers without a GSTIN are not limited)
customerSchema.index(
  { userId: 1, gstin: 1 },
  { unique: true, partialFilterExpression: { gstin: { $type: 'string' } } }
)

const Customer = mongoose.model('Customer', customerSchema)

module.exports = Customer
module.exports.GST_STATES = GST_STATES
module.exports.parseGstin = parseGstin
module.exports.gstinCheckChar = gstinCheckChar