const mongoose = require('mongoose');

const folderSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    // null = top level. Nesting depth is unlimited.
    parent: { type: mongoose.Schema.Types.ObjectId, ref: 'Folder', default: null },
    createdBy: { type: String },
    // Normal admins this folder is shared with, read-only. Sharing a folder shares
    // everything inside it. Super admins see every folder regardless. See
    // services/folderAccess.js.
    allowedUsers: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    // Of those, the ones who may also add files here (and in its subfolders). They still
    // can't rename, move or delete anything; that stays super-admin-only.
    uploadUsers: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  },
  { timestamps: true }
);

// No two folders with the same name side by side.
folderSchema.index({ parent: 1, name: 1 }, { unique: true });

module.exports = mongoose.model('Folder', folderSchema);
