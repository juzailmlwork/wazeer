const Folder = require('../models/Folder');

// Who can see what in Files.
//
// A super admin sees everything. Anyone else sees only folders a super admin has shared
// with them, and everything inside those: sharing a folder shares its subfolders too, at
// any depth. Files at the top level, outside every folder, are never shared.
//
// Shared access is view-and-download, plus adding files for anyone a super admin has
// ticked "Can add files" for on that folder (or a folder above it). Creating folders,
// renaming, moving and deleting stay super-admin-only; the routes enforce that.

const isSuper = (user) => user.role === 'super_admin';

// The ids (as strings) of every folder this user may open, or null for "all of them".
//
// Folders are few (tens), so this reads them all and walks each one's ancestors in
// memory rather than doing anything clever in the database.
async function accessibleFolderIds(user, field = 'allowedUsers') {
  if (isSuper(user)) return null;

  const all = await Folder.find({}, `parent ${field}`).lean();
  const byId = new Map(all.map((f) => [String(f._id), f]));
  const sharedDirectly = (f) => (f[field] || []).some((u) => String(u) === String(user.id));

  const memo = new Map();
  const reachable = (id) => {
    if (memo.has(id)) return memo.get(id);
    // Marked false first, so a corrupt parent cycle ends instead of recursing forever.
    memo.set(id, false);
    const f = byId.get(id);
    const ok = Boolean(f) && (sharedDirectly(f) || (f.parent ? reachable(String(f.parent)) : false));
    memo.set(id, ok);
    return ok;
  };

  return new Set(all.map((f) => String(f._id)).filter(reachable));
}

// The folders this user may add files to, or null for "all of them" (a super admin).
const uploadableFolderIds = (user) => accessibleFolderIds(user, 'uploadUsers');

// Whether a file in `folderId` (null = top level) is visible to someone with `allowed`.
const canSeeFolder = (allowed, folderId) => allowed === null || (folderId != null && allowed.has(String(folderId)));

// Middleware for the routes that change anything in Files.
const superAdminOnly = (req, res, next) => {
  if (!isSuper(req.user)) return res.status(403).json({ message: 'Only a super admin can change files and folders' });
  next();
};

module.exports = { accessibleFolderIds, uploadableFolderIds, canSeeFolder, superAdminOnly, isSuper };
