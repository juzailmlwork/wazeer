const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const Expense = require('../models/Expense');
const auth = require('../middleware/auth');
const { roundRs } = require('../services/precision');

router.get('/', auth, async (req, res) => {
  try {
    const expenses = await Expense.find().populate('tags', 'name color').sort({ createdAt: -1 });
    res.json(expenses);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/', auth, async (req, res) => {
  try {
    const { expenseDate, ...rest } = req.body;
    rest.amount = roundRs(rest.amount); // whole rupees
    // Exactly one tag per record. The form enforces this too; the check here holds the
    // rule for any other caller.
    if (!Array.isArray(rest.tags) || rest.tags.length !== 1) {
      return res.status(400).json({ message: rest.tags?.length > 1 ? 'Choose one tag only' : 'Choose a tag' });
    }
    const doc = { ...rest, createdBy: req.user.username, status: req.user.role === 'super_admin' ? 'approved' : 'pending', approvedBy: req.user.role === 'super_admin' ? req.user.username : null };
    // The chosen date is the business date; the moment of entry is recorded separately
    // so a row keyed in weeks late cannot pass for one entered on the day.
    if (expenseDate) doc.createdAt = new Date(expenseDate);
    doc.recordedAt = new Date();
    const expense = new Expense(doc);
    await expense.save();
    const populated = await expense.populate('tags', 'name color');
    res.status(201).json(populated);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// Approves a specific list of records in one call.
//
// Takes explicit ids rather than a filter: the caller approves exactly the rows it showed
// the user and nothing else, so a record added between loading the page and pressing the
// button cannot be swept up in it.
//
// Declared above '/:id/approve' so the literal path is matched before the parameterised
// one can ever treat "approve-many" as an id.
router.patch('/approve-many', auth, async (req, res) => {
  if (req.user.role !== 'super_admin') return res.status(403).json({ message: 'Only super admin can approve' });
  try {
    const ids = Array.isArray(req.body.ids) ? req.body.ids : [];
    const valid = ids.filter((id) => mongoose.isValidObjectId(id));
    if (!valid.length) return res.status(400).json({ message: 'No records given to approve' });
    if (valid.length > 500) return res.status(400).json({ message: 'Too many records in one go — narrow the filter first' });

    // Only pending ones move. Re-sending an id that someone else has since approved
    // leaves it alone instead of overwriting who approved it.
    const result = await Expense.updateMany(
      { _id: { $in: valid }, status: 'pending' },
      { status: 'approved', approvedBy: req.user.username, rejectedBy: null }
    );
    res.json({ approved: result.modifiedCount, requested: valid.length });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.patch('/:id/approve', auth, async (req, res) => {
  if (req.user.role !== 'super_admin') return res.status(403).json({ message: 'Only super admin can approve' });
  try {
    // Also reachable from 'rejected', so a rejection can be undone. Clearing rejectedBy
    // keeps the record from claiming to be both approved and rejected.
    const doc = await Expense.findByIdAndUpdate(
      req.params.id,
      { status: 'approved', approvedBy: req.user.username, rejectedBy: null },
      { new: true }
    ).populate('tags', 'name color');
    if (!doc) return res.status(404).json({ message: 'Record not found' });
    res.json(doc);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Rejecting marks the record rather than deleting it: the figures stop counting it, but
// the decision stays visible and can be reversed. Deleting is a separate call.
router.patch('/:id/reject', auth, async (req, res) => {
  if (req.user.role !== 'super_admin') return res.status(403).json({ message: 'Only super admin can reject' });
  try {
    const doc = await Expense.findByIdAndUpdate(
      req.params.id,
      { status: 'rejected', rejectedBy: req.user.username, approvedBy: null },
      { new: true }
    ).populate('tags', 'name color');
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
    await Expense.findByIdAndDelete(req.params.id);
    res.json({ message: 'Deleted successfully' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

module.exports = router;
