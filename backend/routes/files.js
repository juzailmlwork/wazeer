const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');
const multer = require('multer');
const File = require('../models/File');
const Folder = require('../models/Folder');
const auth = require('../middleware/auth');
const { accessibleFolderIds, uploadableFolderIds, canSeeFolder, superAdminOnly } = require('../services/folderAccess');

const { UPLOAD_DIR } = require('../config/paths');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// SVG is deliberately excluded: it can carry script and we serve files inline.
const DOC = 'application/msword';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const EXTENSIONS = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'application/pdf': '.pdf',
  [DOC]: '.doc',
  [DOCX]: '.docx',
};
const KINDS = 'an image (JPG, PNG, WEBP, GIF), a PDF or a Word document';

// Browsers often don't know Word's type: phones, and machines without Office, send a .docx
// as application/octet-stream or with no type at all. Only for those vague types, the
// extension decides, and the file is then stored under its proper type so it is served as
// what it is. A file that does declare a specific type must be one we accept.
const VAGUE_TYPES = new Set(['', 'application/octet-stream', 'application/zip', 'application/x-zip-compressed']);
const BY_EXTENSION = { '.doc': DOC, '.docx': DOCX };
const resolveType = (file) => {
  if (EXTENSIONS[file.mimetype]) return file.mimetype;
  if (VAGUE_TYPES.has(file.mimetype || '')) return BY_EXTENSION[path.extname(file.originalname || '').toLowerCase()] || null;
  return null;
};

const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (req, file, cb) => cb(null, crypto.randomBytes(16).toString('hex') + EXTENSIONS[resolveType(file)]),
  }),
  limits: { fileSize: 15 * 1024 * 1024, files: 20 },
  fileFilter: (req, file, cb) => {
    const type = resolveType(file);
    if (type) {
      file.mimetype = type;
      return cb(null, true);
    }
    cb(new Error(`${file.originalname} is not ${KINDS}`));
  },
});

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const stripExt = (name) => name.replace(/\.[^.]+$/, '');

// "" / "root" / anything invalid means the top level.
const asFolderId = (v) => (v && v !== 'root' && mongoose.isValidObjectId(v) ? new mongoose.Types.ObjectId(v) : null);

async function resolveFolder(raw) {
  const id = asFolderId(raw);
  if (id && !(await Folder.exists({ _id: id }))) throw new Error('That folder no longer exists');
  return id;
}

const removeFromDisk = (storedName) =>
  fs.promises.unlink(path.join(UPLOAD_DIR, storedName)).catch(() => {});

router.get('/', auth, async (req, res) => {
  try {
    const filter = {};
    // A search looks everywhere the caller can see; otherwise just the folder they're in.
    if (req.query.search) filter.name = { $regex: escapeRegex(req.query.search.trim()), $options: 'i' };
    else if (req.query.folder !== undefined) filter.folder = asFolderId(req.query.folder);

    const allowed = await accessibleFolderIds(req.user);
    if (allowed !== null) {
      if (filter.folder !== undefined) {
        if (!canSeeFolder(allowed, filter.folder)) return res.json([]);
      } else {
        filter.folder = { $in: [...allowed].map((id) => new mongoose.Types.ObjectId(id)) };
      }
    }
    const files = await File.find(filter).sort({ createdAt: -1 });
    res.json(files);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// A super admin can add files anywhere; anyone else only to a folder they have been given
// "Can add files" on (or one inside it). Never to the top level.
router.post('/', auth, (req, res) => {
  upload.array('files')(req, res, async (uploadErr) => {
    const uploaded = req.files || [];
    if (uploadErr) {
      await Promise.all(uploaded.map((f) => removeFromDisk(f.filename)));
      const message = uploadErr.code === 'LIMIT_FILE_SIZE' ? 'Each file must be 15 MB or smaller'
        : uploadErr.code === 'LIMIT_FILE_COUNT' ? 'You can upload up to 20 files at a time'
        : uploadErr.message;
      return res.status(400).json({ message });
    }
    if (uploaded.length === 0) return res.status(400).json({ message: 'No files uploaded' });

    try {
      const folder = await resolveFolder(req.body.folder);
      const uploadable = await uploadableFolderIds(req.user);
      if (uploadable !== null && (!folder || !uploadable.has(String(folder)))) {
        await Promise.all(uploaded.map((f) => removeFromDisk(f.filename)));
        return res.status(403).json({ message: 'You can only add files to folders you have been given upload access to' });
      }
      // A custom name only makes sense for a single file; batches keep their filenames.
      const customName = uploaded.length === 1 ? (req.body.name || '').trim() : '';
      const docs = await File.insertMany(uploaded.map((f) => ({
        name: customName || stripExt(f.originalname),
        originalName: f.originalname,
        storedName: f.filename,
        mimeType: f.mimetype,
        size: f.size,
        folder,
        createdBy: req.user.username,
      })));
      res.status(201).json(docs);
    } catch (err) {
      await Promise.all(uploaded.map((f) => removeFromDisk(f.filename)));
      res.status(400).json({ message: err.message });
    }
  });
});

router.get('/:id/content', auth, async (req, res) => {
  try {
    const file = await File.findById(req.params.id);
    // Not found and not shared look the same, so an id cannot be used to probe.
    if (!file || !canSeeFolder(await accessibleFolderIds(req.user), file.folder)) {
      return res.status(404).json({ message: 'File not found' });
    }
    res.set({
      'Content-Type': file.mimeType,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=86400',
    });
    if (req.query.download) res.attachment(file.originalName);
    res.sendFile(path.join(UPLOAD_DIR, file.storedName), (err) => {
      if (err && !res.headersSent) res.status(404).json({ message: 'File missing on disk' });
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.patch('/:id', auth, superAdminOnly, async (req, res) => {
  try {
    const update = {};
    if (typeof req.body.name === 'string') {
      if (!req.body.name.trim()) return res.status(400).json({ message: 'Name is required' });
      update.name = req.body.name.trim();
    }
    if (req.body.folder !== undefined) update.folder = await resolveFolder(req.body.folder);
    const file = await File.findByIdAndUpdate(req.params.id, update, { new: true, runValidators: true });
    if (!file) return res.status(404).json({ message: 'File not found' });
    res.json(file);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.delete('/:id', auth, async (req, res) => {
  if (req.user.role !== 'super_admin') {
    return res.status(403).json({ message: 'Only super admin can delete' });
  }
  try {
    const file = await File.findByIdAndDelete(req.params.id);
    if (!file) return res.status(404).json({ message: 'File not found' });
    await removeFromDisk(file.storedName);
    res.json({ message: 'Deleted successfully' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

module.exports = router;
