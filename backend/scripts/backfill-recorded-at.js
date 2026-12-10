#!/usr/bin/env node
/**
 * Fills in recordedAt for purchases, sales, expenses and income saved before the field
 * existed. Records that already have one are skipped, so it is safe to run again.
 *
 * Salary records do not need it: their work day is kept in `date`, so createdAt was never
 * overwritten and already is the moment of entry.
 *
 * The value is not a guess. Every ObjectId embeds the time its document was created, so
 * _id.getTimestamp() is the moment the row actually reached the database — exactly what
 * recordedAt means. createdAt cannot stand in for it, because createdAt was overwritten
 * with the business date the user picked.
 *
 * Dry run by default. Pass --apply to write.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const Transaction = require('../models/Transaction');
const Sale = require('../models/Sale');
const Expense = require('../models/Expense');
const Income = require('../models/Income');

const APPLY = process.argv.includes('--apply');
const day = (d) => d.toISOString().slice(0, 10);
// en-CA formats as YYYY-MM-DD.
const plantDay = (d) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Colombo' });

async function run(Model, label) {
  const docs = await Model.find({ recordedAt: { $exists: false } }, { createdAt: 1 }).lean();
  console.log(`\n${label}: ${docs.length} without recordedAt`);
  if (!docs.length) return 0;

  let sameDay = 0, late = 0, maxLag = 0;
  const ops = docs.map((d) => {
    const recorded = d._id.getTimestamp();
    // Whole calendar days between the business date and the day it was keyed in, in the
    // plant's own timezone. The business date is stored as UTC midnight of the chosen day,
    // so its ISO prefix is that day; rounding raw hours instead would call every entry made
    // after midday "a day late".
    const lag = Math.round((Date.parse(plantDay(recorded)) - Date.parse(day(d.createdAt))) / 86400000);
    if (lag <= 0) sameDay++; else { late++; maxLag = Math.max(maxLag, lag); }
    return { updateOne: { filter: { _id: d._id }, update: { $set: { recordedAt: recorded } } } };
  });

  console.log(`  entered on or before the business date: ${sameDay}`);
  console.log(`  entered later: ${late}${late ? ` (longest gap ${maxLag} days)` : ''}`);
  docs.slice(-3).forEach((d) => {
    console.log(`    e.g. dated ${day(d.createdAt)} -> recorded ${d._id.getTimestamp().toISOString().slice(0, 16).replace('T', ' ')}`);
  });

  if (APPLY) {
    const res = await Model.bulkWrite(ops, { ordered: false });
    console.log(`  written: ${res.modifiedCount}`);
    return res.modifiedCount;
  }
  return 0;
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`Connected to ${mongoose.connection.name}`);
  console.log(APPLY ? 'Applying changes.' : 'Dry run — nothing will be written. Pass --apply to commit.');
  const a = await run(Transaction, 'Purchases');
  const b = await run(Sale, 'Sales');
  const c = await run(Expense, 'Expenses');
  const d = await run(Income, 'Income');
  console.log(`\n${APPLY ? 'Updated' : 'Would update'} ${APPLY ? a + b + c + d : 'the rows listed above'}.`);
  console.log('No other field is touched.');
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exit(2);
});
