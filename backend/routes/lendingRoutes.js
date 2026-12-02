const express = require('express')
const router = express.Router()
const Lending = require('../models/lending')
const { getAuth } = require('@clerk/express')

// Lending is a personal account — it is NOT linked to the Home / Office pools.
// Any pool values sent by the frontend are ignored.

// One-time clean-up: remove the old pool fields from records saved before this change.
// Uses the raw collection so Mongoose doesn't strip the unknown paths. Safe to run on every start.
let cleaned = false
const cleanOldPoolFields = async () => {
  if (cleaned) return
  cleaned = true
  try {
    await Lending.collection.updateMany(
      { $or: [{ lentPool: { $exists: true } }, { receivedPool: { $exists: true } }] },
      { $unset: { lentPool: '', receivedPool: '' } }
    )
  } catch (err) {
    cleaned = false
    console.error('Lending pool clean-up failed:', err.message)
  }
}

// GET all lending records (newest first) — scoped to the signed-in user
router.get('/', async (req, res) => {
  try {
    await cleanOldPoolFields()
    const { userId } = getAuth(req)
    const records = await Lending.find({ userId }).sort({ date: -1, createdAt: -1 })
    res.json(records)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// GET single lending record
router.get('/:id', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    const record = await Lending.findOne({ _id: req.params.id, userId })
    if (!record) return res.status(404).json({ error: 'Lending record not found' })
    res.json(record)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// POST create a new lending record
router.post('/', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    const { name, amount, date, receivedAmount } = req.body

    const record = new Lending({
      userId,
      name,
      amount: Number(amount),
      date: date ? new Date(date) : new Date(),
      receivedAmount: receivedAmount !== undefined ? Number(receivedAmount) : 0,
      receivedDate: receivedAmount && Number(receivedAmount) > 0 ? new Date() : null,
    })

    const saved = await record.save()
    res.status(201).json(saved)
  } catch (err) {
    res.status(400).json({ error: err.message })
  }
})

// PATCH update a lending record (name / amount / date / received)
router.patch('/:id', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    const { name, amount, date, receivedAmount, receivedDate } = req.body
    const update = {}
    if (name !== undefined) update.name = name
    if (amount !== undefined) update.amount = Number(amount)
    if (date !== undefined) update.date = new Date(date)
    if (receivedAmount !== undefined) update.receivedAmount = Number(receivedAmount)
    if (receivedDate !== undefined) update.receivedDate = receivedDate ? new Date(receivedDate) : null

    const updated = await Lending.findOneAndUpdate(
      { _id: req.params.id, userId },
      update,
      { new: true, runValidators: true }
    )
    if (!updated) return res.status(404).json({ error: 'Lending record not found' })
    res.json(updated)
  } catch (err) {
    res.status(400).json({ error: err.message })
  }
})

// PATCH add a received payment — increments receivedAmount (capped at amount)
router.patch('/:id/receive', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    const { received } = req.body
    const value = Number(received)
    if (isNaN(value) || value < 0) {
      return res.status(400).json({ error: 'received must be a non-negative number' })
    }

    const record = await Lending.findOne({ _id: req.params.id, userId })
    if (!record) return res.status(404).json({ error: 'Lending record not found' })

    // Add this payment to the running total, capped at the lent amount
    const newTotal = Number(record.receivedAmount || 0) + value
    record.receivedAmount = Math.min(newTotal, record.amount)
    record.receivedDate = record.receivedAmount > 0 ? new Date() : null

    const saved = await record.save()
    res.json(saved)
  } catch (err) {
    res.status(400).json({ error: err.message })
  }
})

// DELETE a lending record
router.delete('/:id', async (req, res) => {
  try {
    const { userId } = getAuth(req)
    const deleted = await Lending.findOneAndDelete({ _id: req.params.id, userId })
    if (!deleted) return res.status(404).json({ error: 'Lending record not found' })
    res.json({ message: 'Lending record deleted', id: req.params.id })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

module.exports = router