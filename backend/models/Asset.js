const mongoose = require('mongoose');

// One fixed asset. Everything is required: an entry in a register with a missing cost,
// date or location is a gap someone has to chase later.
const assetSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    // The tag or code painted on the asset. Unique regardless of case, so FWR-001 and
    // fwr-001 are the same code.
    code: { type: String, required: true, trim: true },
    codeLower: { type: String, required: true, unique: true },
    superCategory: { type: mongoose.Schema.Types.ObjectId, ref: 'AssetCategory', required: true },
    subCategory: { type: mongoose.Schema.Types.ObjectId, ref: 'AssetCategory', required: true },
    cost: { type: Number, required: true, min: 0 },
    purchaseDate: { type: Date, required: true },
    location: { type: mongoose.Schema.Types.ObjectId, ref: 'AssetLocation', required: true },
    isSample: { type: Boolean, default: false },
    createdBy: { type: String },
    updatedBy: { type: String },
  },
  { timestamps: true }
);

assetSchema.index({ superCategory: 1, subCategory: 1 });
assetSchema.index({ location: 1 });

module.exports = mongoose.model('Asset', assetSchema);
