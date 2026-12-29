// Fixed Asset Register. Super admin only, every route.
const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const auth = require('../middleware/auth');
const Asset = require('../models/Asset');
const AssetCategory = require('../models/AssetCategory');
const AssetLocation = require('../models/AssetLocation');

router.use(auth, (req, res, next) => {
  if (req.user.role !== 'super_admin') return res.status(403).json({ message: 'Super admin access required' });
  next();
});

const norm = (s) => String(s || '').trim().toLowerCase();
const isId = (v) => mongoose.isValidObjectId(v);
const fail = (res, err) => res.status(500).json({ message: err.message });

/* ---------------- categories ---------------- */

router.get('/categories', async (req, res) => {
  try {
    res.json(await AssetCategory.find().sort({ nameLower: 1 }).lean());
  } catch (err) { fail(res, err); }
});

// { name } makes a super category; { name, parent } a subcategory under that super category.
router.post('/categories', async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    if (!name) return res.status(400).json({ message: 'Name is required' });
    let parent = null;
    if (req.body.parent) {
      if (!isId(req.body.parent)) return res.status(400).json({ message: 'Unknown category' });
      const p = await AssetCategory.findById(req.body.parent).lean();
      if (!p) return res.status(400).json({ message: 'That category no longer exists' });
      if (p.parent) return res.status(400).json({ message: 'A subcategory cannot have subcategories of its own' });
      parent = p._id;
    }
    const cat = await AssetCategory.create({ name, nameLower: norm(name), parent, createdBy: req.user.username });
    res.status(201).json(cat);
  } catch (err) {
    if (err.code === 11000) return res.status(400).json({ message: 'That category already exists here' });
    res.status(400).json({ message: err.message });
  }
});

// Renames a category or subcategory. Assets point at it by id, so they follow the new name.
router.put('/categories/:id', async (req, res) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: 'Category not found' });
    const name = String(req.body.name || '').trim();
    if (!name) return res.status(400).json({ message: 'Name is required' });
    const cat = await AssetCategory.findByIdAndUpdate(req.params.id, { name, nameLower: norm(name), isSample: false }, { new: true });
    if (!cat) return res.status(404).json({ message: 'Category not found' });
    res.json(cat);
  } catch (err) {
    if (err.code === 11000) return res.status(400).json({ message: 'That category already exists here' });
    res.status(400).json({ message: err.message });
  }
});

// Never cascades: a category with subcategories or assets is refused, so deleting one can
// never silently orphan the register.
router.delete('/categories/:id', async (req, res) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: 'Category not found' });
    const cat = await AssetCategory.findById(req.params.id);
    if (!cat) return res.status(404).json({ message: 'Category not found' });
    const [subs, assets] = await Promise.all([
      AssetCategory.countDocuments({ parent: cat._id }),
      Asset.countDocuments({ $or: [{ superCategory: cat._id }, { subCategory: cat._id }] }),
    ]);
    if (subs || assets) {
      const parts = [subs && `${subs} subcategor${subs === 1 ? 'y' : 'ies'}`, assets && `${assets} asset${assets === 1 ? '' : 's'}`].filter(Boolean);
      return res.status(400).json({ message: `"${cat.name}" still has ${parts.join(' and ')}. Remove those first.` });
    }
    await cat.deleteOne();
    res.json({ message: 'Deleted successfully' });
  } catch (err) { fail(res, err); }
});

/* ---------------- locations ---------------- */

router.get('/locations', async (req, res) => {
  try {
    res.json(await AssetLocation.find().sort({ nameLower: 1 }).lean());
  } catch (err) { fail(res, err); }
});

router.post('/locations', async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    if (!name) return res.status(400).json({ message: 'Name is required' });
    const loc = await AssetLocation.create({ name, nameLower: norm(name), createdBy: req.user.username });
    res.status(201).json(loc);
  } catch (err) {
    if (err.code === 11000) return res.status(400).json({ message: 'That location already exists' });
    res.status(400).json({ message: err.message });
  }
});

router.put('/locations/:id', async (req, res) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: 'Location not found' });
    const name = String(req.body.name || '').trim();
    if (!name) return res.status(400).json({ message: 'Name is required' });
    const loc = await AssetLocation.findByIdAndUpdate(req.params.id, { name, nameLower: norm(name), isSample: false }, { new: true });
    if (!loc) return res.status(404).json({ message: 'Location not found' });
    res.json(loc);
  } catch (err) {
    if (err.code === 11000) return res.status(400).json({ message: 'That location already exists' });
    res.status(400).json({ message: err.message });
  }
});

router.delete('/locations/:id', async (req, res) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: 'Location not found' });
    const loc = await AssetLocation.findById(req.params.id);
    if (!loc) return res.status(404).json({ message: 'Location not found' });
    const used = await Asset.countDocuments({ location: loc._id });
    if (used) return res.status(400).json({ message: `"${loc.name}" is where ${used} asset${used === 1 ? ' is' : 's are'} kept. Move or remove ${used === 1 ? 'it' : 'them'} first.` });
    await loc.deleteOne();
    res.json({ message: 'Deleted successfully' });
  } catch (err) { fail(res, err); }
});

/* ---------------- assets ---------------- */

// The whole register, with names attached. Searching and filtering happen in the browser:
// a plant's register is hundreds of rows, not millions.
router.get('/assets', async (req, res) => {
  try {
    const assets = await Asset.find()
      .populate('superCategory', 'name')
      .populate('subCategory', 'name')
      .populate('location', 'name')
      .sort({ codeLower: 1 })
      .lean();
    res.json(assets);
  } catch (err) { fail(res, err); }
});

// Checks an asset's fields for add and edit alike. Returns { error } or { fields }.
async function readAsset(body) {
  const { name, code, superCategory, subCategory, cost, purchaseDate, location } = body;
  if (!String(name || '').trim()) return { error: 'Name is required' };
  if (!String(code || '').trim()) return { error: 'Code is required' };
  if (!isId(superCategory)) return { error: 'Choose a category' };
  if (!isId(subCategory)) return { error: 'Choose a subcategory' };
  if (!isId(location)) return { error: 'Choose where it is kept' };
  const costN = Number(cost);
  if (cost === '' || cost == null || !Number.isFinite(costN) || costN < 0) return { error: 'Cost must be a number, zero or more' };
  const date = new Date(purchaseDate);
  if (!purchaseDate || isNaN(date)) return { error: 'Purchase date is required' };

  // The subcategory must sit under the chosen category, or the register contradicts itself.
  const [sup, sub, loc] = await Promise.all([
    AssetCategory.findById(superCategory).lean(),
    AssetCategory.findById(subCategory).lean(),
    AssetLocation.findById(location).lean(),
  ]);
  if (!sup || sup.parent) return { error: 'Choose a category' };
  if (!sub || String(sub.parent) !== String(sup._id)) return { error: 'That subcategory is not under the chosen category' };
  if (!loc) return { error: 'Choose where it is kept' };

  return {
    fields: {
      name: String(name).trim(),
      code: String(code).trim(),
      codeLower: norm(code),
      superCategory: sup._id,
      subCategory: sub._id,
      cost: costN,
      purchaseDate: date,
      location: loc._id,
    },
  };
}

const populateAsset = (id) => Asset.findById(id)
  .populate('superCategory', 'name').populate('subCategory', 'name').populate('location', 'name').lean();

router.post('/assets', async (req, res) => {
  try {
    const { error, fields } = await readAsset(req.body);
    if (error) return res.status(400).json({ message: error });
    const asset = await Asset.create({ ...fields, createdBy: req.user.username });
    res.status(201).json(await populateAsset(asset._id));
  } catch (err) {
    if (err.code === 11000) return res.status(400).json({ message: 'Another asset already has that code' });
    res.status(400).json({ message: err.message });
  }
});

// Edits every field. An edited sample asset becomes a real one, so "Remove sample data"
// can never take away something that was worked on.
router.put('/assets/:id', async (req, res) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: 'Asset not found' });
    const { error, fields } = await readAsset(req.body);
    if (error) return res.status(400).json({ message: error });
    const asset = await Asset.findByIdAndUpdate(
      req.params.id,
      { ...fields, isSample: false, updatedBy: req.user.username },
      { new: true, runValidators: true }
    );
    if (!asset) return res.status(404).json({ message: 'Asset not found' });
    res.json(await populateAsset(asset._id));
  } catch (err) {
    if (err.code === 11000) return res.status(400).json({ message: 'Another asset already has that code' });
    res.status(400).json({ message: err.message });
  }
});

router.delete('/assets/:id', async (req, res) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: 'Asset not found' });
    const asset = await Asset.findByIdAndDelete(req.params.id);
    if (!asset) return res.status(404).json({ message: 'Asset not found' });
    res.json({ message: 'Deleted successfully' });
  } catch (err) { fail(res, err); }
});

/* ---------------- sample data ---------------- */

// Removes everything scripts/seed-far-sample.js created. Sample assets go first; then any
// sample location or category nothing real still uses. One you have since filed a real
// asset under stays, so removing samples can never take real data with it.
router.delete('/sample', async (req, res) => {
  try {
    const assets = await Asset.deleteMany({ isSample: true });

    const usedLocations = new Set((await Asset.distinct('location')).map(String));
    const sampleLocations = await AssetLocation.find({ isSample: true }, '_id').lean();
    const dropLocations = sampleLocations.filter((l) => !usedLocations.has(String(l._id))).map((l) => l._id);
    const locations = await AssetLocation.deleteMany({ _id: { $in: dropLocations } });

    const [usedSuper, usedSub] = await Promise.all([Asset.distinct('superCategory'), Asset.distinct('subCategory')]);
    const usedCats = new Set([...usedSuper, ...usedSub].map(String));
    // Subcategories first, so their super categories can then be judged empty.
    const sampleSubs = await AssetCategory.find({ isSample: true, parent: { $ne: null } }, '_id').lean();
    const subs = await AssetCategory.deleteMany({ _id: { $in: sampleSubs.filter((c) => !usedCats.has(String(c._id))).map((c) => c._id) } });
    const sampleSupers = await AssetCategory.find({ isSample: true, parent: null }, '_id').lean();
    const stillParents = new Set((await AssetCategory.distinct('parent', { parent: { $ne: null } })).map(String));
    const supers = await AssetCategory.deleteMany({
      _id: { $in: sampleSupers.filter((c) => !usedCats.has(String(c._id)) && !stillParents.has(String(c._id))).map((c) => c._id) },
    });

    res.json({
      assets: assets.deletedCount,
      locations: locations.deletedCount,
      categories: subs.deletedCount + supers.deletedCount,
    });
  } catch (err) { fail(res, err); }
});

module.exports = router;
