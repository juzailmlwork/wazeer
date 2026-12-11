const mongoose = require('mongoose');

// Fixed Asset Register categories, two levels deep. A super category (Vehicles, Computers)
// has parent null; a subcategory (Lorries, Laptops) points at its super category. There is
// no third level.
const assetCategorySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    // Lowercased copy, so "Vehicles" and "vehicles " cannot both exist side by side.
    nameLower: { type: String, required: true },
    parent: { type: mongoose.Schema.Types.ObjectId, ref: 'AssetCategory', default: null },
    // Created by scripts/seed-far-sample.js; removed by "Remove sample data".
    isSample: { type: Boolean, default: false },
    createdBy: { type: String },
  },
  { timestamps: true }
);

assetCategorySchema.index({ parent: 1, nameLower: 1 }, { unique: true });

module.exports = mongoose.model('AssetCategory', assetCategorySchema);
