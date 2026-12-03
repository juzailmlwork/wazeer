#!/usr/bin/env node
/**
 * Fills in recordedAt for purchases and sales saved before the field existed.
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

const APPLY = process.argv.includes('--apply');
const day = (d) => d.toISOString().slice(0, 10);

async function run(Model, label) {
  const docs = await Model.find({ recordedAt: { $exists: false } }, { createdAt: 1 }).lean();
  console.log(`\n${label}: ${docs.length} without recordedAt`);
  if (!docs.length) return 0;

  let sameDay = 0, late = 0, maxLag = 0;
  const ops = docs.map((d) => {
    const recorded = d._id.getTimestamp();
    const lag = Math.round((recorded - d.createdAt) / 86400000);
    if (lag <= 0) sameDay++; else { late++; maxLag = Math.max(maxLag, lag); }
    return { updateOne: { filter: { _id: d._id }, update: { $set: { recordedAt: recorded } } } };
  });

  console.log(`  entered on or before the transaction date: ${sameDay}`);
  console.log(`  entered later: ${late}${late ? ` (longest gap ${maxLag} days)` : ''}`);
  docs.slice(-3).forEach((d) => {
    console.log(`    e.g. transaction ${day(d.createdAt)} -> recorded ${d._id.getTimestamp().toISOString().slice(0, 16).replace('T', ' ')}`);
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
  console.log(`\n${APPLY ? 'Updated' : 'Would update'} ${APPLY ? a + b : 'the rows listed above'}.`);
  console.log('No other field is touched.');
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exit(2);
});
