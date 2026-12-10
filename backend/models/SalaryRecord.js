const mongoose = require('mongoose');

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const salaryRecordSchema = new mongoose.Schema(
  {
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    employeeName: { type: String, required: true },
    date: { type: Date, required: true },
    // How many days this entry pays for. Whole days only. Entries from before days were
    // recorded each covered the one date they carry, so they were backfilled as 1.
    days: {
      type: Number,
      required: true,
      min: 1,
      validate: { validator: Number.isInteger, message: 'Days must be a whole number' },
    },
    amount: { type: Number, required: true, min: 0 },
    yard: { type: String, enum: ['hospital', 'nayawala'], default: 'hospital' },
    createdBy: { type: String },
    // A normal admin's entry waits for a super admin; a super admin's own is approved as it
    // is saved. Pending entries still count towards P/L, as pending expenses do. 'rejected'
    // is a state, not a deletion: the entry stays visible and stops counting, and removing
    // it is a separate, explicit act.
    status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
    approvedBy: { type: String, default: null },
    rejectedBy: { type: String, default: null },

    // Legacy: entries used to record a shift's start and end and the hours between them.
    // No longer entered or shown, and kept only so that history is not thrown away.
    startTime: { type: String, match: TIME_RE },
    endTime: { type: String, match: TIME_RE },
    hours: { type: Number, min: 0 },
  },
  { timestamps: true }
);

salaryRecordSchema.index({ employee: 1, date: -1 });
salaryRecordSchema.index({ date: -1 });
salaryRecordSchema.index({ status: 1 });

module.exports = mongoose.model('SalaryRecord', salaryRecordSchema);
module.exports.TIME_RE = TIME_RE;
