const express = require('express')
const router = express.Router()
const Customer = require('../models/customer')
const { parseGstin, GST_STATES } = require('../models/customer')
const { getAuth } = require('@clerk/express')

const isValidId = (id) => /^[0-9a-fA-F]{24}$/.test(String(id))
const TYPES = ['domestic', 'unregistered', 'international']

// ─────────────────────────────────────────────────────────────
//  GSTIN LOOKUP
//  1. Always (free): checks the GSTIN and works out the state and PAN from it.
//  2. If a GST data provider is set up in the backend .env, also fetches the
//     legal name, trade name, address and status.
//
//     RapidAPI:
//       RAPIDAPI_KEY    your key           (sent as X-RapidAPI-Key)
//       RAPIDAPI_HOST   the API's host     (sent as X-RapidAPI-Host)
//       GST_API_URL     the endpoint, with {gstin} where the number goes
//
//     Any other provider:
//       GST_API_URL, GST_API_KEY, GST_API_KEY_HEADER (default x-api-key)
//
//     Optional: GST_API_METHOD = GET (default) or POST (sends { "gstin": "..." })
//               GST_API_DEBUG  = true  → prints the provider's raw reply in the server log
//     The key stays on the server — the browser never sees it.
// ─────────────────────────────────────────────────────────────
// Reads the first .env value that is set (several spellings are accepted),
// removing spaces, quotes and a trailing "\" copied from a cURL snippet
const env = (...names) => {
  for (const n of names) {
    const v = process.env[n]
    if (v && v.trim()) return v.trim().replace(/^["']|["']$/g, '').replace(/\s*\\$/, '').trim()
  }
  return ''
}
const gstConfig = () => {
  const url = env('GST_API_URL', 'RAPIDAPI_URL', 'RAPID_API_URL')
  const rapidKey = env('RAPIDAPI_KEY', 'RAPID_API_KEY', 'X_RAPIDAPI_KEY')
  const otherKey = env('GST_API_KEY')
  let host = env('RAPIDAPI_HOST', 'RAPID_API_HOST', 'X_RAPIDAPI_HOST')
  const isRapid = Boolean(rapidKey) || /rapidapi\.com/i.test(url)
  if (isRapid && !host && url) { try { host = new URL(url).host } catch { /* bad url */ } }
  return { url, isRapid, key: rapidKey || otherKey, host }
}
const providerConfigured = () => { const c = gstConfig(); return Boolean(c.url && c.key) }

// What's missing, in plain words (shown in the page when the lookup can't run)
const missingConfig = () => {
  const c = gstConfig()
  const missing = []
  if (!c.url) missing.push('GST_API_URL')
  if (!c.key) missing.push('RAPIDAPI_KEY')
  return missing
}

// Puts the GSTIN into the URL: replaces {gstin}, or a sample GSTIN left in the URL, or adds it at the end
const buildUrl = (url, gstin) => {
  if (url.includes('{gstin}')) return url.replace('{gstin}', encodeURIComponent(gstin))
  const sample = /[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]/
  if (sample.test(url)) return url.replace(sample, encodeURIComponent(gstin))
  return `${url.replace(/\/+$/, '')}/${encodeURIComponent(gstin)}`
}

const providerHeaders = () => {
  const c = gstConfig()
  if (c.isRapid) return { 'X-RapidAPI-Key': c.key, 'X-RapidAPI-Host': c.host }
  return { [process.env.GST_API_KEY_HEADER || 'x-api-key']: c.key }
}

// Say in the server log, once at start-up, whether the GST lookup is on
{
  const c = gstConfig()
  console.log(providerConfigured()
    ? `[GST lookup] ON — ${c.isRapid ? `RapidAPI (${c.host})` : c.url}`
    : `[GST lookup] OFF — missing ${missingConfig().join(' and ')} in .env`)
}

// Each GSTIN is fetched from the provider at most once a day per server
const lookupCache = new Map() // gstin → { at, details }
const CACHE_MS = 24 * 60 * 60 * 1000

// Find the first object (at any depth) that has one of these keys
const findObjectWith = (obj, keys, depth = 0) => {
  if (!obj || typeof obj !== 'object' || depth > 6) return null
  if (keys.some(k => obj[k] !== undefined && obj[k] !== null && obj[k] !== '')) return obj
  for (const v of Object.values(obj)) {
    const found = findObjectWith(v, keys, depth + 1)
    if (found) return found
  }
  return null
}
const pick = (obj, keys) => {
  for (const k of keys) {
    if (obj && obj[k] !== undefined && obj[k] !== null && String(obj[k]).trim() !== '') return String(obj[k]).trim()
  }
  return ''
}
const titleCase = (s) => String(s || '').toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase())

// Turns a provider response into our customer fields. Most providers relay the
// GST network's format (lgnm, tradeNam, sts, pradr.addr …); common alternatives are covered too.
const mapProviderResponse = (data) => {
  const main = findObjectWith(data, ['lgnm', 'legalName', 'legal_name', 'legal_name_of_business', 'tradeNam', 'trade_name']) || {}
  const legalName = pick(main, ['lgnm', 'legalName', 'legal_name', 'legal_name_of_business'])
  const tradeName = pick(main, ['tradeNam', 'tradeName', 'trade_name', 'trade_name_of_business'])
  const gstStatus = pick(main, ['sts', 'status', 'gstin_status', 'gstinStatus'])
    || (main.isActive === true ? 'Active' : main.isActive === false ? 'Inactive' : '')
  const taxpayerType = pick(main, ['dty', 'ctb', 'taxpayerType', 'taxpayer_type', 'constitution_of_business'])
  const registrationDate = pick(main, ['rgdt', 'registrationDate', 'date_of_registration', 'registration_date'])

  const addrObj = findObjectWith(main.pradr || main.principal_place_of_business || main.address || data,
    ['bno', 'bnm', 'st', 'loc', 'pncd', 'building_name', 'street', 'pincode']) || {}
  const line1 = [pick(addrObj, ['flno', 'floor']), pick(addrObj, ['bno', 'door_number', 'building_number']), pick(addrObj, ['bnm', 'building_name'])]
    .filter(Boolean).join(', ')
  const line2 = [pick(addrObj, ['st', 'street']), pick(addrObj, ['loc', 'location', 'locality'])].filter(Boolean).join(', ')
  let address = {
    line1, line2,
    city: pick(addrObj, ['city', 'cty']) || pick(addrObj, ['dst', 'district']),
    district: pick(addrObj, ['dst', 'district']),
    pincode: pick(addrObj, ['pncd', 'pincode', 'pin_code', 'pin']),
  }
  // Some providers send the address as one line of text
  if (!line1 && !line2) {
    const flat = typeof main.address === 'string' ? main.address
      : typeof main.pradr === 'string' ? main.pradr
      : pick(main, ['principal_address', 'full_address', 'adr'])
    if (flat) address.line1 = flat
  }
  return { legalName, tradeName, gstStatus, taxpayerType, registrationDate, address }
}

const fetchFromProvider = async (gstin) => {
  const cached = lookupCache.get(gstin)
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.details

  const url = buildUrl(gstConfig().url, gstin)
  const method = String(process.env.GST_API_METHOD || 'GET').toUpperCase()
  const headers = { Accept: 'application/json', ...providerHeaders() }
  const options = { method, headers, signal: AbortSignal.timeout(12000) }
  if (method === 'POST') {
    options.headers['Content-Type'] = 'application/json'
    options.body = JSON.stringify({ gstin, GSTIN: gstin, gst_number: gstin })
  }

  const res = await fetch(url, options)
  const data = await res.json().catch(() => ({}))
  if (String(process.env.GST_API_DEBUG).toLowerCase() === 'true') {
    console.log(`[GST lookup] ${res.status} ${gstin}:`, JSON.stringify(data).slice(0, 3000))
  }
  if (!res.ok) {
    const msg = pick(data, ['message', 'error', 'msg']) || `GST service replied ${res.status}`
    throw new Error(msg)
  }
  const details = mapProviderResponse(data)
  if (!details.legalName && !details.tradeName) throw new Error('No business found for this GSTIN')
  lookupCache.set(gstin, { at: Date.now(), details })
  return details
}

// ─── GET /api/customers/gst/:gstin — check + auto-fill details ───
router.get('/gst/:gstin', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    const parsed = parseGstin(req.params.gstin)
    if (!parsed.valid) return res.status(400).json({ ...parsed, providerConfigured: providerConfigured() })

    const base = { ...parsed, providerConfigured: providerConfigured() }

    // Already saved? Return it — no need to look it up (or pay for it) again
    const existing = await Customer.findOne({ userId, gstin: parsed.gstin })
    if (existing) {
      return res.json({ ...base, source: 'existing', customer: existing, message: 'This customer is already saved.' })
    }

    if (!providerConfigured()) {
      return res.json({
        ...base, source: 'offline', details: null,
        message: `Valid GSTIN · ${parsed.state} · PAN ${parsed.pan}. Automatic lookup is off — the server can't find ${missingConfig().join(' and ')} in backend/.env (restart the backend after editing .env). Enter the name and address for now.`,
      })
    }

    try {
      const details = await fetchFromProvider(parsed.gstin)
      details.address = {
        ...details.address,
        city: details.address.city ? titleCase(details.address.city) : '',
        district: details.address.district ? titleCase(details.address.district) : '',
        state: parsed.state, stateCode: parsed.stateCode, country: 'India',
      }
      const a = details.address
      const hasAddress = Boolean(a.line1 || a.line2 || a.pincode)
      return res.json({
        ...base, source: 'lookup', details,
        message: hasAddress
          ? 'Details fetched from the GST records.'
          : 'Name and GST status fetched. This GST service does not give the address — please enter it below.',
      })
    } catch (err) {
      // The number is still valid — let the admin fill in the rest by hand
      return res.json({
        ...base, source: 'offline', details: null,
        message: `Valid GSTIN · ${parsed.state}. Couldn't fetch the details (${err.message}) — please enter them.`,
      })
    }
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ─── Tidy and check customer fields from the form ───
// Returns { error } or { values }
const readCustomer = (body = {}) => {
  const type = TYPES.includes(body.type) ? body.type : 'domestic'
  const str = (v) => (v === undefined || v === null ? '' : String(v).trim())
  const a = body.address || {}
  const values = {
    type,
    legalName: str(body.legalName),
    tradeName: str(body.tradeName),
    contactPerson: str(body.contactPerson),
    email: str(body.email).toLowerCase(),
    phone: str(body.phone),
    notes: str(body.notes),
    gstStatus: str(body.gstStatus),
    taxpayerType: str(body.taxpayerType),
    registrationDate: str(body.registrationDate),
    source: body.source === 'lookup' ? 'lookup' : 'manual',
    address: {
      line1: str(a.line1), line2: str(a.line2), city: str(a.city), district: str(a.district),
      state: str(a.state), stateCode: str(a.stateCode), pincode: str(a.pincode),
      country: str(a.country) || (type === 'international' ? '' : 'India'),
    },
  }
  if (!values.legalName) return { error: 'Customer name is required' }
  if (values.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) return { error: 'Email address is not valid' }

  if (type === 'domestic') {
    const parsed = parseGstin(body.gstin)
    if (!parsed.valid) return { error: parsed.error || 'A valid GSTIN is required' }
    values.gstin = parsed.gstin
    values.pan = parsed.pan
    values.address.state = parsed.state            // the GSTIN decides the state (for CGST/SGST vs IGST)
    values.address.stateCode = parsed.stateCode
    values.address.country = 'India'
    values.verifiedAt = values.source === 'lookup' ? new Date() : null
  } else {
    values.gstin = undefined
    values.pan = str(body.pan).toUpperCase()
    // Indian PAN for unregistered customers; international customers can put any tax / VAT number here
    if (type === 'unregistered' && values.pan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(values.pan)) {
      return { error: 'PAN is not valid (e.g. ABCDE1234F)' }
    }
    if (type === 'unregistered') {
      values.address.country = 'India'
      // Pick the state code from the state name, if it matches
      const code = Object.keys(GST_STATES).find(c => GST_STATES[c].toLowerCase() === values.address.state.toLowerCase())
      values.address.stateCode = code || ''
    } else {
      if (!values.address.country || /^india$/i.test(values.address.country)) {
        return { error: 'Enter the customer\'s country' }
      }
      values.address.stateCode = ''
    }
    values.gstStatus = ''; values.taxpayerType = ''; values.registrationDate = ''
    values.verifiedAt = null
  }
  return { values }
}

const duplicateGstin = (res) =>
  res.status(409).json({ error: 'A customer with this GSTIN already exists' })

// ─── GET /api/customers/all ───
router.get('/all', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    const customers = await Customer.find({ userId }).sort({ legalName: 1 })
    res.json(customers)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ─── POST /api/customers/add ───
router.post('/add', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    const { error, values } = readCustomer(req.body)
    if (error) return res.status(400).json({ error })
    const { gstin, ...rest } = values
    const customer = new Customer({ userId, ...rest, ...(gstin ? { gstin } : {}) })
    await customer.save()
    res.status(201).json(customer)
  } catch (err) {
    if (err && err.code === 11000) return duplicateGstin(res)
    res.status(400).json({ error: err.message })
  }
})

// ─── PATCH /api/customers/update/:id ───
router.patch('/update/:id', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    if (!isValidId(req.params.id)) return res.status(400).json({ error: 'Invalid customer' })
    const { error, values } = readCustomer(req.body)
    if (error) return res.status(400).json({ error })

    const { gstin, ...rest } = values
    const update = gstin ? { $set: { ...rest, gstin } } : { $set: rest, $unset: { gstin: '' } }
    const updated = await Customer.findOneAndUpdate({ _id: req.params.id, userId }, update, { new: true, runValidators: true })
    if (!updated) return res.status(404).json({ error: 'Customer not found' })
    res.json(updated)
  } catch (err) {
    if (err && err.code === 11000) return duplicateGstin(res)
    res.status(400).json({ error: err.message })
  }
})

// ─── DELETE /api/customers/delete/:id ───
router.delete('/delete/:id', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    if (!isValidId(req.params.id)) return res.status(400).json({ error: 'Invalid customer' })
    const deleted = await Customer.findOneAndDelete({ _id: req.params.id, userId })
    if (!deleted) return res.status(404).json({ error: 'Customer not found' })
    res.json({ message: 'Customer deleted', id: req.params.id })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

module.exports = router