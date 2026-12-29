const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const Party = require('../models/Party');
const LedgerEntry = require('../models/LedgerEntry');
const auth = require('../middleware/auth');

const LEDGERS = ['payable', 'receivable'];

// Money, so two decimals. Summing floats drifts (0.1 + 0.2), and a balance that reads
// 1999.9999999999998 on screen destroys confidence in the whole page.
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function readLedger(req, res) {
  const ledger = String(req.query.ledger || req.body.ledger || '').trim();
  if (!LEDGERS.includes(ledger)) {
    res.status(400).json({ message: "ledger must be 'payable' or 'receivable'" });
    return null;
  }
  return ledger;
}

// Loads a party and checks it belongs to the ledger being asked about, so a payable id
// cannot be used to read or write someone's receivable history.
async function findParty(id, ledger) {
  if (!mongoose.isValidObjectId(id)) return null;
  return Party.findOne({ _id: id, ledger }).lean();
}

// Which column an entry falls in. The single source of truth for the convention described
// in models/LedgerEntry.js.
const sideOf = (ledger, kind) => {
  if (ledger === 'payable') return kind === 'charge' ? 'credit' : 'debit';
  return kind === 'charge' ? 'debit' : 'credit';
};

const shape = (e) => ({
  _id: e._id,
  party: e.party,
  ledger: e.ledger,
  kind: e.kind,
  side: sideOf(e.ledger, e.kind),
  amount: round2(e.amount),
  description: e.description || '',
  entryDate: e.entryDate,
  createdBy: e.createdBy || '',
  createdAt: e.createdAt,
  // Records from before approval existed were backfilled as approved.
  status: e.status || 'approved',
  approvedBy: e.approvedBy || null,
  rejectedBy: e.rejectedBy || null,
});

// Rejected records stay on the statement but count toward nothing.
const COUNTED = { status: { $ne: 'rejected' } };
const superAdminOnly = (req, res, verb) => {
  if (req.user.role === 'super_admin') return true;
  res.status(403).json({ message: `Only super admin can ${verb}` });
  return false;
};

// GET /api/parties?ledger=payable&search=foo&group=others
// The directory for one ledger with each person's running totals attached, so the list
// needs one round trip rather than one per row.
//
// `group` picks which half of the directory: people tagged Others (group=others), or
// everyone else (the default). The two never appear together.
//
// Within Others, `status` picks open people (the default) or those marked completed
// (status=completed). Completed applies only to Others.
const groupFilter = (group, status) => {
  if (group !== 'others') return { others: { $ne: true } };
  return { others: true, completed: status === 'completed' ? true : { $ne: true } };
};

// What a person still owes or is owed: charges minus payments.
async function pendingOf(partyId) {
  const [t] = await LedgerEntry.aggregate([
    { $match: { party: new mongoose.Types.ObjectId(String(partyId)), ...COUNTED } },
    {
      $group: {
        _id: null,
        charges: { $sum: { $cond: [{ $eq: ['$kind', 'charge'] }, '$amount', 0] } },
        payments: { $sum: { $cond: [{ $eq: ['$kind', 'payment'] }, '$amount', 0] } },
      },
    },
  ]);
  return round2((t?.charges || 0) - (t?.payments || 0));
}

// After a record is added or removed: a completed person who has a balance again goes
// back to the open list, so nobody with money outstanding hides under Completed.
async function reopenIfOwing(partyId) {
  const party = await Party.findById(partyId).select('completed').lean();
  if (!party?.completed) return;
  if ((await pendingOf(partyId)) !== 0) {
    await Party.updateOne({ _id: partyId }, { completed: false, completedAt: null, completedBy: '' });
  }
}
router.get('/', auth, async (req, res) => {
  const ledger = readLedger(req, res);
  if (!ledger) return;
  try {
    const search = String(req.query.search || '').trim();
    const group = req.query.group === 'others' ? 'others' : 'main';
    const status = group === 'others' && req.query.status === 'completed' ? 'completed' : 'open';
    const inGroup = groupFilter(group, status);

    // Every query starts with `ledger`, the leading field of both indexes, so none of them
    // ever looks at the other tab's rows.
    const filter = { ledger, ...inGroup };
    if (search) {
      const or = [{ nameLower: new RegExp(escapeRegex(search.toLowerCase())) }];
      const digits = Party.normPhone(search);
      if (digits) or.push({ phoneDigits: new RegExp(escapeRegex(digits)) });
      filter.$or = or;
    }

    const [parties, totals, groupIds, completedCount] = await Promise.all([
      // Sorted by the index, so MongoDB walks it in order instead of collecting and
      // sorting the whole directory in memory.
      Party.find(filter).sort({ nameLower: 1 }).lean(),
      LedgerEntry.aggregate([
        { $match: { ledger, ...COUNTED } },
        {
          $group: {
            _id: '$party',
            charges: { $sum: { $cond: [{ $eq: ['$kind', 'charge'] }, '$amount', 0] } },
            payments: { $sum: { $cond: [{ $eq: ['$kind', 'payment'] }, '$amount', 0] } },
            entryCount: { $sum: 1 },
            awaiting: { $sum: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] } },
          },
        },
      ]),
      // Everyone in this group, ignoring the search, so the totals cover the whole group.
      Party.find({ ledger, ...inGroup }, { _id: 1 }).lean(),
      // Shown on the Completed filter so it is clear people are tucked away there.
      group === 'others' ? Party.countDocuments({ ledger, others: true, completed: true }) : 0,
    ]);

    const byParty = new Map(totals.map((t) => [String(t._id), t]));
    const rows = parties.map((p) => {
      const t = byParty.get(String(p._id));
      const charges = round2(t?.charges || 0);
      const payments = round2(t?.payments || 0);
      return {
        _id: p._id,
        name: p.name,
        phone: p.phone,
        others: Boolean(p.others),
        completed: Boolean(p.completed),
        charges,
        payments,
        pending: round2(charges - payments),
        entryCount: t?.entryCount || 0,
        // Records of this person's still waiting for a super admin.
        awaitingApproval: t?.awaiting || 0,
      };
    });

    // Group-wide figures come from the aggregation rather than from `rows`, so a search
    // never changes the totals shown at the top of the tab. They cover only the group
    // on screen: the Others group's money is never mixed into everyone else's.
    const groupSet = new Set(groupIds.map((p) => String(p._id)));
    const groupTotals = totals.filter((t) => groupSet.has(String(t._id)));
    const allCharges = round2(groupTotals.reduce((s, t) => s + t.charges, 0));
    const allPayments = round2(groupTotals.reduce((s, t) => s + t.payments, 0));

    res.json({
      parties: rows,
      summary: {
        ledger,
        group,
        status,
        completedCount,
        charges: allCharges,
        payments: allPayments,
        pending: round2(allCharges - allPayments),
        partiesWithActivity: groupTotals.length,
        partyCount: groupIds.length,
        // The whole ledger, People and Others together (completed Others too), for the
        // combined total box.
        combinedPending: round2(totals.reduce((s, t) => s + t.charges - t.payments, 0)),
      },
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/', auth, async (req, res) => {
  const ledger = readLedger(req, res);
  if (!ledger) return;
  try {
    const name = String(req.body.name || '').trim();
    const phone = String(req.body.phone || '').trim();
    if (!name) return res.status(400).json({ message: 'Name is required' });
    const others = req.body.others === true;
    if (!phone && !others) return res.status(400).json({ message: 'Phone number is required' });

    const party = await Party.create({
      ledger,
      name,
      phone,
      nameLower: Party.normName(name),
      phoneDigits: Party.normPhone(phone),
      others,
    });
    res.status(201).json(party);
  } catch (err) {
    if (err.code === 11000) {
      return res.status(400).json({ message: `Someone with that name is already on the ${ledger} list` });
    }
    res.status(400).json({ message: err.message });
  }
});

router.put('/:id', auth, async (req, res) => {
  const ledger = readLedger(req, res);
  if (!ledger) return;
  try {
    const update = {};
    if (req.body.name !== undefined) {
      const name = String(req.body.name).trim();
      if (!name) return res.status(400).json({ message: 'Name is required' });
      update.name = name;
      update.nameLower = Party.normName(name);
    }
    if (req.body.phone !== undefined) {
      const phone = String(req.body.phone).trim();
      update.phone = phone;
      update.phoneDigits = phone ? Party.normPhone(phone) : '';
    }
    if (req.body.others !== undefined) {
      update.others = req.body.others === true;
      // Completed means nothing outside Others; untagging drops it.
      if (!update.others) Object.assign(update, { completed: false, completedAt: null, completedBy: '' });
    }
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ message: 'Person not found' });
    }
    // The phone may be empty only for someone tagged Others once this edit is applied,
    // so untagging a person who has no number is refused too.
    const current = await Party.findOne({ _id: req.params.id, ledger }).select('phone others');
    if (!current) return res.status(404).json({ message: 'Person not found' });
    const finalPhone = update.phone !== undefined ? update.phone : (current.phone || '');
    const finalOthers = update.others !== undefined ? update.others : Boolean(current.others);
    if (!finalPhone && !finalOthers) {
      return res.status(400).json({ message: 'Phone number is required' });
    }
    const party = await Party.findOneAndUpdate(
      { _id: req.params.id, ledger },
      update,
      { new: true, runValidators: true }
    );
    if (!party) return res.status(404).json({ message: 'Person not found' });
    res.json(party);
  } catch (err) {
    if (err.code === 11000) {
      return res.status(400).json({ message: `Someone with that name is already on the ${ledger} list` });
    }
    res.status(400).json({ message: err.message });
  }
});

// PATCH /api/parties/:id/complete { ledger, completed }
// Marks an Others person completed (only once their balance is zero) or reopens them.
router.patch('/:id/complete', auth, async (req, res) => {
  const ledger = readLedger(req, res);
  if (!ledger) return;
  try {
    const party = await findParty(req.params.id, ledger);
    if (!party) return res.status(404).json({ message: 'Person not found' });
    if (!party.others) {
      return res.status(400).json({ message: 'Only people tagged Others can be marked completed' });
    }
    const completed = req.body.completed !== false;
    if (completed) {
      const awaiting = await LedgerEntry.countDocuments({ party: party._id, status: 'pending' });
      if (awaiting) {
        return res.status(400).json({
          message: `${awaiting} record${awaiting === 1 ? ' is' : 's are'} still awaiting approval. Approve or reject ${awaiting === 1 ? 'it' : 'them'} first.`,
        });
      }
      const pending = await pendingOf(party._id);
      if (pending !== 0) {
        return res.status(400).json({ message: `Still ${pending.toFixed(2)} pending. Settle it before marking completed.` });
      }
    }
    const updated = await Party.findByIdAndUpdate(
      party._id,
      completed
        ? { completed: true, completedAt: new Date(), completedBy: req.user.username }
        : { completed: false, completedAt: null, completedBy: '' },
      { new: true }
    );
    res.json(updated);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Refuses while any record remains. Removing the person silently would take a loan history
// with it, and a balance that vanishes is the one mistake in a ledger nobody can
// reconstruct afterwards.
router.delete('/:id', auth, async (req, res) => {
  const ledger = readLedger(req, res);
  if (!ledger) return;
  if (req.user.role !== 'super_admin') {
    return res.status(403).json({ message: 'Only super admin can delete' });
  }
  try {
    const party = await findParty(req.params.id, ledger);
    if (!party) return res.status(404).json({ message: 'Person not found' });

    // Stops at the first hit rather than counting the whole history.
    const hasEntries = await LedgerEntry.exists({ party: party._id });
    if (hasEntries) {
      const entries = await LedgerEntry.countDocuments({ party: party._id });
      return res.status(400).json({
        message: `This person still has ${entries} record${entries === 1 ? '' : 's'}. Delete the records first.`,
      });
    }

    await Party.deleteOne({ _id: party._id });
    res.json({ message: 'Deleted successfully' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// GET /api/parties/:id/entries?ledger=payable
// Oldest first with a running balance, the way a statement is read.
router.get('/:id/entries', auth, async (req, res) => {
  const ledger = readLedger(req, res);
  if (!ledger) return;
  try {
    const party = await findParty(req.params.id, ledger);
    if (!party) return res.status(404).json({ message: 'Person not found' });

    // Matches the { party, entryDate, createdAt } index exactly, so this arrives sorted.
    const entries = await LedgerEntry.find({ party: party._id })
      .sort({ entryDate: 1, createdAt: 1 })
      .lean();

    let balance = 0;
    let charges = 0;
    let payments = 0;
    const rows = entries.map((e) => {
      // A rejected record is listed in place but leaves the running balance untouched.
      if (e.status === 'rejected') return { ...shape(e), balance };
      balance = round2(balance + (e.kind === 'charge' ? e.amount : -e.amount));
      if (e.kind === 'charge') charges = round2(charges + e.amount);
      else payments = round2(payments + e.amount);
      return { ...shape(e), balance };
    });

    res.json({
      party,
      ledger,
      entries: rows,
      summary: {
        charges,
        payments,
        pending: round2(charges - payments),
        entryCount: rows.length,
        awaitingApproval: rows.filter((r) => r.status === 'pending').length,
      },
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/:id/entries', auth, async (req, res) => {
  const ledger = readLedger(req, res);
  if (!ledger) return;
  try {
    const { kind, description } = req.body;
    if (!['charge', 'payment'].includes(kind)) {
      return res.status(400).json({ message: "kind must be 'charge' or 'payment'" });
    }
    // Whole rupees: Payable/Receivable carries no cents.
    const amount = Math.round(Number(req.body.amount));
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ message: 'Amount must be greater than zero' });
    }

    const party = await findParty(req.params.id, ledger);
    if (!party) return res.status(404).json({ message: 'Person not found' });

    const entryDate = req.body.entryDate ? new Date(req.body.entryDate) : new Date();
    if (Number.isNaN(entryDate.getTime())) {
      return res.status(400).json({ message: 'Invalid date' });
    }

    const entry = await LedgerEntry.create({
      party: party._id,
      // From the party, never from the request, so the copy cannot disagree with it.
      ledger: party.ledger,
      kind,
      amount,
      description: typeof description === 'string' ? description.trim() : '',
      entryDate,
      createdBy: req.user.username,
      status: req.user.role === 'super_admin' ? 'approved' : 'pending',
      approvedBy: req.user.role === 'super_admin' ? req.user.username : null,
    });
    await reopenIfOwing(party._id);

    res.status(201).json(shape(entry.toObject()));
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// GET /api/parties/report?ledger=payable&from=YYYY-MM-DD&to=YYYY-MM-DD&group=all|main|others[&party=id]
// Figures for the Reports dialog, over a period (from is optional: from the beginning).
//
//   people:    everyone in the group with an opening balance (before `from`), what was
//              added and repaid in the period, and the closing balance. People with no
//              balance and no activity are left out.
//   statement: with `party`, that person's records in the period, oldest first, with a
//              running balance that starts from their opening balance.
//
// Rejected records count toward nothing, as everywhere else; pending ones count and are
// flagged. Dates compare as calendar days, the way entryDate is stored.
router.get('/report', auth, async (req, res) => {
  const ledger = readLedger(req, res);
  if (!ledger) return;
  try {
    const day = /^\d{4}-\d{2}-\d{2}$/;
    const from = day.test(String(req.query.from || '')) ? new Date(req.query.from) : null;
    if (!day.test(String(req.query.to || ''))) return res.status(400).json({ message: 'Choose an end date' });
    const toEx = new Date(req.query.to);
    toEx.setUTCDate(toEx.getUTCDate() + 1);
    if (from && from >= toEx) return res.status(400).json({ message: 'The start date must be on or before the end date' });

    const group = ['main', 'others'].includes(req.query.group) ? req.query.group : 'all';
    const inGroup = group === 'others' ? { others: true } : group === 'main' ? { others: { $ne: true } } : {};
    const parties = await Party.find({ ledger, ...inGroup }).sort({ nameLower: 1 }).lean();

    const before = from ? { $lt: ['$entryDate', from] } : false;
    const inPeriod = from
      ? { $and: [{ $gte: ['$entryDate', from] }, { $lt: ['$entryDate', toEx] }] }
      : { $lt: ['$entryDate', toEx] };
    const signed = { $cond: [{ $eq: ['$kind', 'charge'] }, '$amount', { $multiply: ['$amount', -1] }] };
    const totals = await LedgerEntry.aggregate([
      { $match: { ledger, ...COUNTED, entryDate: { $lt: toEx } } },
      {
        $group: {
          _id: '$party',
          opening: { $sum: { $cond: [before, signed, 0] } },
          charges: { $sum: { $cond: [{ $and: [inPeriod, { $eq: ['$kind', 'charge'] }] }, '$amount', 0] } },
          payments: { $sum: { $cond: [{ $and: [inPeriod, { $eq: ['$kind', 'payment'] }] }, '$amount', 0] } },
          awaiting: { $sum: { $cond: [{ $and: [inPeriod, { $eq: ['$status', 'pending'] }] }, 1, 0] } },
        },
      },
    ]);
    const byParty = new Map(totals.map((t) => [String(t._id), t]));
    const people = parties.map((p) => {
      const t = byParty.get(String(p._id)) || {};
      const opening = round2(t.opening || 0);
      const charges = round2(t.charges || 0);
      const payments = round2(t.payments || 0);
      return {
        _id: p._id, name: p.name, phone: p.phone || '', others: Boolean(p.others), completed: Boolean(p.completed),
        opening, charges, payments, closing: round2(opening + charges - payments), awaitingApproval: t.awaiting || 0,
      };
    }).filter((p) => p.opening || p.charges || p.payments || String(p._id) === String(req.query.party));

    let statement = null;
    if (req.query.party) {
      const party = await findParty(req.query.party, ledger);
      if (!party) return res.status(404).json({ message: 'Person not found' });
      const row = people.find((p) => String(p._id) === String(party._id));
      let balance = row ? row.opening : 0;
      const entries = await LedgerEntry.find({
        party: party._id, ...COUNTED, entryDate: from ? { $gte: from, $lt: toEx } : { $lt: toEx },
      }).sort({ entryDate: 1, createdAt: 1 }).lean();
      statement = {
        party: { _id: party._id, name: party.name, phone: party.phone || '', others: Boolean(party.others) },
        opening: balance,
        entries: entries.map((e) => {
          balance = round2(balance + (e.kind === 'charge' ? e.amount : -e.amount));
          return { ...shape(e), balance };
        }),
        closing: balance,
      };
    }

    res.json({ ledger, group, from: req.query.from || null, to: req.query.to, people, statement });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// GET /api/parties/pending-entries?ledger=payable
// Every record on this ledger still awaiting approval, oldest first, with the person's
// name, for the queue at the top of the tab. Covers People and Others alike.
router.get('/pending-entries', auth, async (req, res) => {
  const ledger = readLedger(req, res);
  if (!ledger) return;
  try {
    const entries = await LedgerEntry.find({ ledger, status: 'pending' })
      .sort({ entryDate: 1, createdAt: 1 })
      .populate('party', 'name others')
      .lean();
    res.json(entries.map((e) => ({
      ...shape({ ...e, party: e.party?._id }),
      partyName: e.party?.name || '(deleted)',
      partyOthers: Boolean(e.party?.others),
    })));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// PATCH /api/parties/entries/approve-many { ledger, ids }
// Takes explicit ids, so exactly the rows on screen are approved. Only pending ones move:
// a record someone has since rejected or approved is left as it is.
router.patch('/entries/approve-many', auth, async (req, res) => {
  const ledger = readLedger(req, res);
  if (!ledger) return;
  if (!superAdminOnly(req, res, 'approve')) return;
  try {
    const ids = Array.isArray(req.body.ids) ? req.body.ids.filter((id) => mongoose.isValidObjectId(id)) : [];
    if (!ids.length) return res.status(400).json({ message: 'No records given to approve' });
    if (ids.length > 500) return res.status(400).json({ message: 'Too many records in one go' });
    const result = await LedgerEntry.updateMany(
      { _id: { $in: ids }, ledger, status: 'pending' },
      { status: 'approved', approvedBy: req.user.username, rejectedBy: null }
    );
    res.json({ approved: result.modifiedCount, requested: ids.length });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Approve also works on a rejected record, so a rejection can be undone. Reject keeps the
// record, marked, out of every balance; deleting it is a separate step.
const decide = (status) => async (req, res) => {
  const ledger = readLedger(req, res);
  if (!ledger) return;
  if (!superAdminOnly(req, res, status === 'approved' ? 'approve' : 'reject')) return;
  try {
    if (!mongoose.isValidObjectId(req.params.id) || !mongoose.isValidObjectId(req.params.entryId)) {
      return res.status(404).json({ message: 'Record not found' });
    }
    const entry = await LedgerEntry.findOneAndUpdate(
      { _id: req.params.entryId, party: req.params.id, ledger },
      status === 'approved'
        ? { status, approvedBy: req.user.username, rejectedBy: null }
        : { status, rejectedBy: req.user.username, approvedBy: null },
      { new: true }
    ).lean();
    if (!entry) return res.status(404).json({ message: 'Record not found' });
    // Rejecting or restoring a record changes the balance, which may reopen a completed person.
    await reopenIfOwing(entry.party);
    res.json(shape(entry));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};
router.patch('/:id/entries/:entryId/approve', auth, decide('approved'));
router.patch('/:id/entries/:entryId/reject', auth, decide('rejected'));

router.delete('/:id/entries/:entryId', auth, async (req, res) => {
  const ledger = readLedger(req, res);
  if (!ledger) return;
  if (req.user.role !== 'super_admin') {
    return res.status(403).json({ message: 'Only super admin can delete' });
  }
  try {
    if (!mongoose.isValidObjectId(req.params.id) || !mongoose.isValidObjectId(req.params.entryId)) {
      return res.status(404).json({ message: 'Record not found' });
    }
    const entry = await LedgerEntry.findOneAndDelete({
      _id: req.params.entryId,
      party: req.params.id,
      ledger,
    });
    if (!entry) return res.status(404).json({ message: 'Record not found' });
    await reopenIfOwing(entry.party);
    res.json({ message: 'Deleted successfully' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

module.exports = router;
