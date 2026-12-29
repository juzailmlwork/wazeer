#!/usr/bin/env node
/**
 * Gives Payable/Receivable records saved before approval existed a status.
 *
 *   status -> 'approved', where missing. They were entered before anything needed
 *             approving and have counted toward every balance all along.
 *
 * Records that already have a status are not touched, so it is safe to run again.
 *
 * Dry run by default. Pass --apply to write.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const LedgerEntry = require('../models/LedgerEntry');

const APPLY = process.argv.includes('--apply');

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`Connected to ${mongoose.connection.name}`);
  console.log(APPLY ? 'Applying changes.' : 'Dry run — nothing will be written. Pass --apply to commit.');

  const col = LedgerEntry.collection;
  for (const ledger of ['payable', 'receivable']) {
    const n = await col.countDocuments({ ledger, status: { $exists: false } });
    console.log(`${ledger.padEnd(10)} without status: ${n}  -> approved`);
  }

  if (APPLY) {
    const r = await col.updateMany({ status: { $exists: false } }, { $set: { status: 'approved', approvedBy: null } });
    console.log(`\nWritten: status on ${r.modifiedCount}.`);
  }
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exit(2);
});
