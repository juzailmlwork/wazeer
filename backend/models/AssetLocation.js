const mongoose = require('mongoose');

// Where an asset is kept: "Hospital yard office", "Nayawala garage".
const assetLocationSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    nameLower: { type: String, required: true, unique: true },
    isSample: { type: Boolean, default: false },
    createdBy: { type: String },
  },
  { timestamps: true }
);

module.exports = mongoose.model('AssetLocation', assetLocationSchema);
