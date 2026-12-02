const mongoose = require('mongoose')

// Lending = personal account. Money lent to someone and received back.
// NOT linked to the Home / Office budget pools.
const lendingSchema = new mongoose.Schema(
  {
    userId: {
      type: String,
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    amount: {
      type: Number,
      required: true,
      min: 0,
    },
    date: {
      type: Date,
      required: true,
    },
    // How much of `amount` has been received back so far
    receivedAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    // When money was last received (null until first receipt)
    receivedDate: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    toJSON: {
      // Never send the old pool fields (from before lending became a personal account)
      transform: (doc, ret) => {
        delete ret.lentPool
        delete ret.receivedPool
        return ret
      },
    },
  }
)

module.exports = mongoose.model('Lending', lendingSchema)