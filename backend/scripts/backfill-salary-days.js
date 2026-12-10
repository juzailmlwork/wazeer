#!/usr/bin/env node
/**
 * Brings salary records saved before days and approval existed up to the current shape.
 *
 *   days    -> 1, where missing. Every old entry carries a single date and paid for that one
 *              day's shift, so one day is what it was. (Entries on the same date for the same
 *              employee are not merged: each is left as its own day, as decided when this was
 *              introduced. The script lists them so they can be checked by hand.)
 *   status  -> 'approved', where missing. They were entered before anything needed approving,
 *              and have been counted in P/L all along.
 *
 * The old startTime, endTime and hours are left in place. Records that already have days or a
 * status are not touched, so it is safe to run again.
 *
 * Dry run by default. Pass --apply to write.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const SalaryRecord = require('../models/SalaryRecord');

const APPLY = process.argv.includes('--apply');

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`Connected to ${mongoose.connection.name}`);
  console.log(APPLY ? 'Applying changes.' : 'Dry run — nothing will be written. Pass --apply to commit.');

  // The collection directly, so the schema's new required fields do not get in the way.
  const col = SalaryRecord.collection;
  const noDays = await col.countDocuments({ days: { $exists: false } });
  const noStatus = await col.countDocuments({ status: { $exists: false } });
  console.log(`\nWithout days:   ${noDays}  -> days: 1`);
  console.log(`Without status: ${noStatus}  -> status: approved`);

  const sameDay = await col.aggregate([
    { $match: { days: { $exists: false } } },
    { $group: { _id: { e: '$employeeName', d: '$date' }, n: { $sum: 1 } } },
    { $match: { n: { $gt: 1 } } },
    { $sort: { '_id.d': 1 } },
  ]).toArray();
  if (sameDay.length) {
    console.log(`\nSame employee, same date — each will count as its own day (${sameDay.length}):`);
    sameDay.forEach((g) => console.log(`  ${g._id.e}  ${g._id.d.toISOString().slice(0, 10)}  x${g.n}`));
  }

  if (APPLY) {
    const a = await col.updateMany({ days: { $exists: false } }, { $set: { days: 1 } });
    const b = await col.updateMany({ status: { $exists: false } }, { $set: { status: 'approved', approvedBy: null } });
    console.log(`\nWritten: days on ${a.modifiedCount}, status on ${b.modifiedCount}.`);
  }
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exit(2);
});
