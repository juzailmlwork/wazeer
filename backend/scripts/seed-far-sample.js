#!/usr/bin/env node
/**
 * Fills the Fixed Asset Register with made-up sample data, so the FAR tab has something
 * to show before real assets are entered.
 *
 * Everything it creates is marked isSample. The FAR tab's "Remove sample data" button
 * deletes exactly that, and keeps any sample category or location a real asset has since
 * been filed under.
 *
 * Safe to run again: categories and locations that already exist are reused, and an
 * asset whose code is already taken is skipped.
 *
 * Dry run by default. Pass --apply to write.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const Asset = require('../models/Asset');
const AssetCategory = require('../models/AssetCategory');
const AssetLocation = require('../models/AssetLocation');

const APPLY = process.argv.includes('--apply');

const CATEGORIES = {
  Vehicles: ['Lorries', 'Tractors', 'Motorbikes'],
  Machinery: ['Balers', 'Cutters', 'Weighing Scales'],
  Computers: ['Laptops', 'Desktops', 'Printers'],
  Furniture: ['Desks', 'Chairs', 'Cabinets'],
};

const LOCATIONS = ['Hospital Yard', 'Nayawala Yard', 'Head Office', 'Hospital Yard Office', 'Garage'];

// [code, name, super, sub, cost, purchase date, location]
const ASSETS = [
  ['FWR-VEH-001', 'Tata 1613 Lorry', 'Vehicles', 'Lorries', 4850000, '2022-03-14', 'Garage'],
  ['FWR-VEH-002', 'Isuzu Elf Lorry', 'Vehicles', 'Lorries', 3920000, '2023-07-02', 'Hospital Yard'],
  ['FWR-VEH-003', 'Mahindra 575 Tractor', 'Vehicles', 'Tractors', 2650000, '2021-11-20', 'Nayawala Yard'],
  ['FWR-VEH-004', 'Honda CD 125 Motorbike', 'Vehicles', 'Motorbikes', 385000, '2024-01-08', 'Head Office'],
  ['FWR-MAC-001', 'Hydraulic Baler 20T', 'Machinery', 'Balers', 1750000, '2022-09-05', 'Hospital Yard'],
  ['FWR-MAC-002', 'Vertical Baler 10T', 'Machinery', 'Balers', 980000, '2023-04-18', 'Nayawala Yard'],
  ['FWR-MAC-003', 'Alligator Shear Cutter', 'Machinery', 'Cutters', 640000, '2021-06-30', 'Hospital Yard'],
  ['FWR-MAC-004', 'Platform Scale 3T', 'Machinery', 'Weighing Scales', 275000, '2022-02-11', 'Hospital Yard'],
  ['FWR-MAC-005', 'Platform Scale 1T', 'Machinery', 'Weighing Scales', 145000, '2024-05-22', 'Nayawala Yard'],
  ['FWR-COM-001', 'Dell Latitude 5440', 'Computers', 'Laptops', 285000, '2024-03-01', 'Head Office'],
  ['FWR-COM-002', 'Lenovo ThinkPad E14', 'Computers', 'Laptops', 245000, '2023-10-12', 'Hospital Yard Office'],
  ['FWR-COM-003', 'HP ProDesk 400', 'Computers', 'Desktops', 195000, '2022-12-19', 'Hospital Yard Office'],
  ['FWR-COM-004', 'Epson L3250 Printer', 'Computers', 'Printers', 62000, '2023-08-07', 'Head Office'],
  ['FWR-FUR-001', 'Office Desk (Teak)', 'Furniture', 'Desks', 58000, '2021-04-15', 'Head Office'],
  ['FWR-FUR-002', 'Executive Chair', 'Furniture', 'Chairs', 34500, '2022-01-27', 'Head Office'],
  ['FWR-FUR-003', 'Steel Filing Cabinet', 'Furniture', 'Cabinets', 41000, '2023-02-03', 'Hospital Yard Office'],
];

const norm = (s) => s.trim().toLowerCase();

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`Connected to ${mongoose.connection.name}`);
  console.log(APPLY ? 'Applying changes.' : 'Dry run — nothing will be written. Pass --apply to commit.');

  const made = { categories: 0, locations: 0, assets: 0, skipped: 0 };
  const cat = {};
  for (const [sup, subs] of Object.entries(CATEGORIES)) {
    let s = await AssetCategory.findOne({ parent: null, nameLower: norm(sup) });
    if (!s) { made.categories++; if (APPLY) s = await AssetCategory.create({ name: sup, nameLower: norm(sup), parent: null, isSample: true, createdBy: 'sample' }); }
    cat[sup] = { _id: s?._id };
    for (const sub of subs) {
      let c = s && await AssetCategory.findOne({ parent: s._id, nameLower: norm(sub) });
      if (!c) { made.categories++; if (APPLY) c = await AssetCategory.create({ name: sub, nameLower: norm(sub), parent: s._id, isSample: true, createdBy: 'sample' }); }
      cat[`${sup}/${sub}`] = { _id: c?._id };
    }
  }
  const loc = {};
  for (const name of LOCATIONS) {
    let l = await AssetLocation.findOne({ nameLower: norm(name) });
    if (!l) { made.locations++; if (APPLY) l = await AssetLocation.create({ name, nameLower: norm(name), isSample: true, createdBy: 'sample' }); }
    loc[name] = l?._id;
  }
  for (const [code, name, sup, sub, cost, date, where] of ASSETS) {
    if (await Asset.exists({ codeLower: norm(code) })) { made.skipped++; continue; }
    made.assets++;
    if (APPLY) {
      await Asset.create({
        code, codeLower: norm(code), name,
        superCategory: cat[sup]._id, subCategory: cat[`${sup}/${sub}`]._id,
        cost, purchaseDate: new Date(date), location: loc[where],
        isSample: true, createdBy: 'sample',
      });
    }
  }

  console.log(`\n${APPLY ? 'Created' : 'Would create'}: ${made.categories} categories, ${made.locations} locations, ${made.assets} assets.`);
  if (made.skipped) console.log(`Skipped ${made.skipped} assets whose code already exists.`);
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exit(2);
});
