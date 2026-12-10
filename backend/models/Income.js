const mongoose = require('mongoose');

const incomeSchema = new mongoose.Schema(
  {
    description: { type: String, trim: true },
    amount: { type: Number, required: true, min: 0 },
    tags: [{ type: mongoose.Schema.Types.ObjectId, ref: 'IncomeTag' }],
    createdBy: { type: String },
    yard: { type: String, enum: ['hospital', 'nayawala'], default: 'hospital' },
    // 'rejected' is a state, not a deletion. A rejected record stays on the books so the
    // decision is auditable and reversible; removing it is a separate, explicit act.
    status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
    approvedBy: { type: String, default: null },
    rejectedBy: { type: String, default: null },
    // createdAt carries the date of the income itself, which the person entering it
    // chooses and may backdate; recordedAt is when the row was actually keyed in. Keeping
    // both is what makes a late entry visible as a late entry.
    recordedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Income', incomeSchema);
