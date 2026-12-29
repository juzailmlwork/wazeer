const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const SalaryRecord = require('../models/SalaryRecord');
const auth = require('../middleware/auth');
const { roundRs } = require('../services/precision');

const superAdminOnly = (req, res, next) => {
  if (req.user.role !== 'super_admin') return res.status(403).json({ message: 'Only super admin can approve' });
  next();
};

router.get('/', auth, async (req, res) => {
  try {
    const filter = {};
    if (req.query.employee) filter.employee = req.query.employee;
    if (['pending', 'approved', 'rejected'].includes(req.query.status)) filter.status = req.query.status;
    if (req.query.date) {
      // Dates are stored as UTC midnight of the chosen day (new Date('YYYY-MM-DD')).
      const day = new Date(req.query.date);
      if (isNaN(day)) return res.status(400).json({ message: 'Invalid date' });
      filter.date = { $gte: day, $lt: new Date(day.getTime() + 24 * 60 * 60 * 1000) };
    } else if (req.query.month && req.query.year) {
      const year = Number(req.query.year);
      const month = Number(req.query.month); // 0-indexed
      filter.date = {
        $gte: new Date(year, month, 1),
        $lt: new Date(year, month + 1, 1),
      };
    }
    const records = await SalaryRecord.find(filter).sort({ date: -1, createdAt: 1 });
    res.json(records);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/', auth, async (req, res) => {
  try {
    const { employeeId, employeeName, date, days, amount, yard } = req.body;
    const dayCount = Number(days);
    if (!Number.isInteger(dayCount) || dayCount < 1) {
      return res.status(400).json({ message: 'Days must be a whole number of at least 1' });
    }
    const isSuper = req.user.role === 'super_admin';
    const record = new SalaryRecord({
      employee: employeeId,
      employeeName,
      date: new Date(date),
      days: dayCount,
      amount: roundRs(amount), // whole rupees
      yard,
      createdBy: req.user.username,
      status: isSuper ? 'approved' : 'pending',
      approvedBy: isSuper ? req.user.username : null,
    });
    await record.save();
    res.status(201).json(record);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// Approves a specific list of records in one call.
//
// Takes explicit ids rather than a filter: the caller approves exactly the rows it showed
// the user and nothing else, so an entry added between loading the page and pressing the
// button cannot be swept up in it. Declared above '/:id/approve' so "approve-many" is never
// taken for an id.
router.patch('/approve-many', auth, superAdminOnly, async (req, res) => {
  try {
    const ids = Array.isArray(req.body.ids) ? req.body.ids : [];
    const valid = ids.filter((id) => mongoose.isValidObjectId(id));
    if (!valid.length) return res.status(400).json({ message: 'No records given to approve' });
    if (valid.length > 500) return res.status(400).json({ message: 'Too many records in one go' });

    // Only pending ones move, so an entry someone else has since decided keeps that decision.
    const result = await SalaryRecord.updateMany(
      { _id: { $in: valid }, status: 'pending' },
      { status: 'approved', approvedBy: req.user.username, rejectedBy: null }
    );
    res.json({ approved: result.modifiedCount, requested: valid.length });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Also reachable from 'rejected', so a rejection can be undone.
router.patch('/:id/approve', auth, superAdminOnly, async (req, res) => {
  try {
    const doc = await SalaryRecord.findByIdAndUpdate(
      req.params.id,
      { status: 'approved', approvedBy: req.user.username, rejectedBy: null },
      { new: true }
    );
    if (!doc) return res.status(404).json({ message: 'Record not found' });
    res.json(doc);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Rejecting marks the entry rather than deleting it. Deleting is a separate call.
router.patch('/:id/reject', auth, async (req, res) => {
  if (req.user.role !== 'super_admin') return res.status(403).json({ message: 'Only super admin can reject' });
  try {
    const doc = await SalaryRecord.findByIdAndUpdate(
      req.params.id,
      { status: 'rejected', rejectedBy: req.user.username, approvedBy: null },
      { new: true }
    );
    if (!doc) return res.status(404).json({ message: 'Record not found' });
    res.json(doc);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.delete('/:id', auth, async (req, res) => {
  if (req.user.role !== 'super_admin') {
    return res.status(403).json({ message: 'Only super admin can delete' });
  }
  try {
    await SalaryRecord.findByIdAndDelete(req.params.id);
    res.json({ message: 'Deleted successfully' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

module.exports = router;
