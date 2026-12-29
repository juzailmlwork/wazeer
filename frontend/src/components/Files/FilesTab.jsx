import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import api from '../../api/index.js';
import useIsNarrow from '../../hooks/useIsNarrow.js';
import { useAuth } from '../../context/AuthContext.jsx';

const DOC = 'application/msword';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
// The extensions are listed as well as the types because a phone often does not know
// Word's type, and would otherwise grey out .docx files in the picker.
const ACCEPT = `image/jpeg,image/png,image/webp,image/gif,application/pdf,${DOC},${DOCX},.doc,.docx`;
const ROOT = 'root';
const isImage = (f) => f.mimeType.startsWith('image/');
const isPdf = (f) => f.mimeType === 'application/pdf';
// Picked files (not yet uploaded) carry `name` and `type`; stored ones carry `mimeType`.
const isWord = (f) => [DOC, DOCX].includes(f.mimeType ?? f.type) || /\.docx?$/i.test(f.originalName ?? f.name ?? '');

const fmtSize = (bytes) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
const errMsg = (err, fallback) => err.response?.data?.message || fallback;

// Files sit behind auth, so a plain src can't load them — fetch with the token and hand the
// browser a blob URL. Lazy, so a long grid doesn't pull every file at once.
function useAuthBlob(fileId, enabled = true) {
  const ref = useRef(null);
  const [visible, setVisible] = useState(false);
  const [url, setUrl] = useState(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const obs = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setVisible(true); obs.disconnect(); } }, { rootMargin: '200px' });
    obs.observe(el);
    return () => obs.disconnect();
  }, [enabled]);

  useEffect(() => {
    if (!visible || !enabled) return;
    let objectUrl;
    let cancelled = false;
    api.get(`/files/${fileId}/content`, { responseType: 'blob' })
      .then(({ data }) => { if (!cancelled) { objectUrl = URL.createObjectURL(data); setUrl(objectUrl); } })
      .catch(() => {});
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [visible, fileId, enabled]);

  return [ref, url];
}

// Two of these on this tab, so it is worth the component.
function Dialog({ children, onClose }) {
  return (
    <div
      style={{
        position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex',
        alignItems: 'center', justifyContent: 'center', zIndex: 999, padding: 12,
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="card" style={{ width: 360, boxShadow: 'var(--shadow-md)', maxHeight: '88vh', overflowY: 'auto' }}>
        {children}
        <button className="btn-ghost" style={{ width: '100%', marginTop: 12 }} onClick={onClose}>Close</button>
      </div>
    </div>
  );
}

function SearchGlyph({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
         strokeWidth="2" strokeLinecap="round" style={{ display: 'block' }} aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3.5-3.5" />
    </svg>
  );
}

// A document icon labelled with its kind: red for PDF, blue for Word.
function DocGlyph({ size = 40, word = false }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, color: word ? '#2563eb' : '#dc2626' }}>
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <path d="M14 2v6h6" />
      </svg>
      <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.08em' }}>{word ? 'DOC' : 'PDF'}</span>
    </div>
  );
}

function Thumb({ file, style }) {
  const [ref, url] = useAuthBlob(file._id, isImage(file));
  return (
    <div ref={ref} style={{ background: 'var(--bg)', display: 'flex', alignItems: 'center', justifyContent: 'center', ...style }}>
      {!isImage(file) ? <DocGlyph word={isWord(file)} />
        : url ? <img src={url} alt={file.name} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
        : <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>Loading…</span>}
    </div>
  );
}

function Preview({ file, onDownload }) {
  // A browser can show an image or a PDF itself, but not a Word document, so for anything
  // else there is no point fetching it here: offer the download instead of an empty frame.
  const viewable = isImage(file) || isPdf(file);
  const [ref, url] = useAuthBlob(file._id, viewable);
  return (
    <div ref={ref} style={{ background: 'var(--bg)', borderRadius: 6, minHeight: 320, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
      {!viewable ? (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, padding: 24, textAlign: 'center' }}>
          <DocGlyph size={56} word={isWord(file)} />
          <span style={{ color: 'var(--text-muted)', fontSize: 13 }}>Preview isn't available for this kind of file.</span>
          <button className="btn-primary btn-sm" onClick={onDownload}>⬇ Download to open</button>
        </div>
      )
        : !url ? <span style={{ color: 'var(--text-muted)', fontSize: 13 }}>Loading…</span>
        : isImage(file) ? <img src={url} alt={file.name} style={{ maxWidth: '100%', maxHeight: 'calc(100vh - 140px)', objectFit: 'contain' }} />
        : <iframe src={url} title={file.name} style={{ width: '100%', height: 'calc(100vh - 160px)', minHeight: 320, border: 'none' }} />}
    </div>
  );
}

const FolderIcon = ({ size = 22 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
  </svg>
);

export default function FilesTab() {
  const { isSuperAdmin } = useAuth();
  const [folders, setFolders] = useState([]);
  const [files, setFiles] = useState([]);
  const [currentId, setCurrentId] = useState(null);
  const [loading, setLoading] = useState(true);

  const [picked, setPicked] = useState([]);
  const [uploadName, setUploadName] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const fileInputRef = useRef(null);

  const [newFolder, setNewFolder] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  // On a phone the two side panels become dialogs behind buttons, and the search box
  // collapses to its icon, so the files themselves get the whole screen.
  const narrow = useIsNarrow(900);
  const [folderOpen, setFolderOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [openFile, setOpenFile] = useState(null);

  const loadFolders = useCallback(() => api.get('/folders').then(({ data }) => setFolders(data)), []);
  const loadFiles = useCallback(() => {
    const params = search.trim() ? { search: search.trim() } : { folder: currentId || ROOT };
    return api.get('/files', { params }).then(({ data }) => setFiles(data));
  }, [search, currentId]);

  useEffect(() => { loadFolders(); }, [loadFolders]);
  useEffect(() => {
    setLoading(true);
    const t = setTimeout(() => { loadFiles().finally(() => setLoading(false)); }, search ? 250 : 0);
    return () => clearTimeout(t);
  }, [loadFiles, search]);

  const byId = useMemo(() => new Map(folders.map((f) => [f._id, f])), [folders]);
  const pathOf = useCallback((id) => {
    const parts = [];
    let cur = byId.get(id);
    while (cur) { parts.unshift(cur); cur = cur.parent ? byId.get(cur.parent) : null; }
    return parts;
  }, [byId]);
  const labelOf = useCallback((id) => (id ? pathOf(id).map((f) => f.name).join(' / ') : 'Files'), [pathOf]);

  // A normal admin only receives the folders shared with them, so a shared folder whose
  // parent they cannot see is shown at their top level.
  const parentOf = useCallback((f) => (f.parent && byId.has(f.parent) ? f.parent : ''), [byId]);
  const subfolders = useMemo(
    () => folders.filter((f) => String(parentOf(f)) === String(currentId || '')).sort((a, b) => a.name.localeCompare(b.name)),
    [folders, currentId, parentOf]
  );
  const [sharing, setSharing] = useState(null);
  const searching = Boolean(search.trim());
  const breadcrumb = [{ _id: null, name: 'Files' }, ...pathOf(currentId)];

  const previews = useMemo(() => picked.map((f) => (f.type.startsWith('image/') ? URL.createObjectURL(f) : null)), [picked]);
  useEffect(() => () => previews.forEach((u) => u && URL.revokeObjectURL(u)), [previews]);

  const resetUpload = () => {
    setUploadOpen(false);
    setPicked([]);
    setUploadName('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleUpload = async (e) => {
    e.preventDefault();
    if (!picked.length) return;
    setUploadError('');
    setUploading(true);
    try {
      const body = new FormData();
      picked.forEach((f) => body.append('files', f));
      if (picked.length === 1 && uploadName.trim()) body.append('name', uploadName.trim());
      body.append('folder', currentId || ROOT);
      await api.post('/files', body);
      resetUpload();
      if (searching) setSearch('');
      else await loadFiles();
    } catch (err) {
      setUploadError(errMsg(err, 'Upload failed'));
    } finally {
      setUploading(false);
    }
  };

  const handleCreateFolder = async (e) => {
    e.preventDefault();
    const name = newFolder.trim();
    if (!name) return;
    setCreatingFolder(true);
    try {
      await api.post('/folders', { name, parent: currentId || ROOT });
      setNewFolder('');
      setFolderOpen(false);
      await loadFolders();
    } catch (err) {
      alert(errMsg(err, 'Could not create the folder'));
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleRenameFolder = async (folder) => {
    const name = prompt('Rename folder', folder.name);
    if (!name || name.trim() === folder.name) return;
    try {
      await api.patch(`/folders/${folder._id}`, { name: name.trim() });
      await loadFolders();
    } catch (err) {
      alert(errMsg(err, 'Could not rename the folder'));
    }
  };

  const handleDeleteFolder = async (folder) => {
    if (!confirm(`Delete folder "${folder.name}"?`)) return;
    try {
      await api.delete(`/folders/${folder._id}`);
      await loadFolders();
    } catch (err) {
      alert(errMsg(err, 'Could not delete the folder'));
    }
  };

  const afterFileChange = async (updated) => {
    await loadFiles();
    setOpenFile(updated || null);
  };

  const folderFields = (
    <>
      <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 12 }}>New Folder</h2>
      <form onSubmit={handleCreateFolder} style={{ display: 'flex', gap: 6 }}>
            <input type="text" placeholder="Folder name" value={newFolder} onChange={(e) => setNewFolder(e.target.value)} />
            <button type="submit" className="btn-primary" disabled={creatingFolder || !newFolder.trim()} style={{ whiteSpace: 'nowrap' }}>Create</button>
      </form>
      <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 8 }}>
        Created inside <strong>{labelOf(currentId)}</strong>
      </p>
    </>
  );

  const uploadFields = (
    <>
      <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 12 }}>Add Files</h2>
      <form onSubmit={handleUpload}>
            <div className="form-group" style={{ marginBottom: 12 }}>
              <input ref={fileInputRef} type="file" accept={ACCEPT} multiple onChange={(e) => setPicked(Array.from(e.target.files || []))} />
              <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>Photos, PDFs or Word documents · up to 15 MB each · 20 at a time</p>
            </div>

            {picked.length > 0 && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 6, marginBottom: 12 }}>
                {picked.map((f, i) => (
                  <div key={`${f.name}-${i}`} title={f.name} style={{ aspectRatio: '1', borderRadius: 6, overflow: 'hidden', background: 'var(--bg)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    {previews[i] ? <img src={previews[i]} alt={f.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <DocGlyph size={22} word={isWord(f)} />}
                  </div>
                ))}
              </div>
            )}

            <div className="form-group" style={{ marginBottom: 12 }}>
              <label>Name</label>
              {picked.length > 1 ? (
                <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>{picked.length} files — each keeps its own filename.</p>
              ) : (
                <input type="text" placeholder={picked[0] ? picked[0].name.replace(/\.[^.]+$/, '') : 'Defaults to the filename'} value={uploadName} onChange={(e) => setUploadName(e.target.value)} />
              )}
            </div>

            {uploadError && <p className="error-msg" style={{ marginBottom: 10 }}>{uploadError}</p>}
            <button type="submit" className="btn-primary" style={{ width: '100%' }} disabled={uploading || !picked.length}>
              {uploading ? 'Uploading…' : picked.length > 1 ? `Upload ${picked.length} Files` : 'Upload'}
            </button>
        <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 8, textAlign: 'center' }}>
          Into <strong>{labelOf(currentId)}</strong>
        </p>
      </form>
    </>
  );

  // A normal admin may add files only inside a folder they were given "Can add files" on
  // (the server works that out, inheritance included, as canUpload). Never at the top level.
  const canUploadHere = isSuperAdmin || Boolean(currentId && folders.find((f) => f._id === currentId)?.canUpload);
  const sidePanel = !narrow && (isSuperAdmin || canUploadHere);

  return (
    <div className={sidePanel ? 'split' : undefined} style={sidePanel ? { '--split-col': '320px' } : undefined}>
      {/* Left: new folder + upload. On a phone these are dialogs instead. Only a super admin
          makes folders; uploading is also open to people given upload access here. */}
      {sidePanel && (
        <div>
          {isSuperAdmin && <div className="card" style={{ marginBottom: 16 }}>{folderFields}</div>}
          <div className="card">{uploadFields}</div>
        </div>
      )}

      {/* Right: browser */}
      <div>
        <div className="card" style={{ marginBottom: 16, padding: '14px 20px' }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            {/* On a phone the search box is worth more as a tap target than as a
                permanently open field: expanded it takes the whole row. */}
            {(!narrow || searchOpen) && (
              <input
                type="search"
                placeholder="Search all files by name…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                autoFocus={narrow && searchOpen}
                style={{ flex: '1 1 240px' }}
              />
            )}
            {narrow && searchOpen && (
              <button
                className="btn-ghost btn-sm"
                onClick={() => { setSearch(''); setSearchOpen(false); }}
                aria-label="Close search"
              >
                Cancel
              </button>
            )}
            {narrow && !searchOpen && (
              <>
                <button className="btn-ghost btn-sm" onClick={() => setSearchOpen(true)} aria-label="Search files" title="Search files">
                  <SearchGlyph />
                </button>
                <span style={{ color: 'var(--text-muted)', fontSize: 13, whiteSpace: 'nowrap', flex: 1 }}>
                  {files.length} {files.length === 1 ? 'file' : 'files'}{!searching && subfolders.length ? ` · ${subfolders.length} folder${subfolders.length > 1 ? 's' : ''}` : ''}
                </span>
                {isSuperAdmin && (
                  <button className="btn-ghost btn-sm" onClick={() => setFolderOpen(true)} style={{ whiteSpace: 'nowrap' }}>+ Folder</button>
                )}
                {canUploadHere && (
                  <button className="btn-primary btn-sm" onClick={() => setUploadOpen(true)} style={{ whiteSpace: 'nowrap' }}>+ Files</button>
                )}
              </>
            )}
            {!narrow && (
              <span style={{ color: 'var(--text-muted)', fontSize: 13, whiteSpace: 'nowrap' }}>
                {files.length} {files.length === 1 ? 'file' : 'files'}{!searching && subfolders.length ? ` · ${subfolders.length} folder${subfolders.length > 1 ? 's' : ''}` : ''}
              </span>
            )}
          </div>

          {!searching && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 10, fontSize: 13, flexWrap: 'wrap' }}>
              {breadcrumb.map((crumb, i) => (
                <span key={crumb._id || 'root'} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {i > 0 && <span style={{ color: 'var(--text-muted)' }}>/</span>}
                  {i === breadcrumb.length - 1 ? (
                    <strong>{crumb.name}</strong>
                  ) : (
                    <button onClick={() => setCurrentId(crumb._id)} style={{ background: 'none', border: 'none', padding: 0, color: 'var(--primary-dark)', fontSize: 13, cursor: 'pointer' }}>
                      {crumb.name}
                    </button>
                  )}
                </span>
              ))}
            </div>
          )}
        </div>

        {searching && <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 10 }}>Searching every folder.</p>}

        {!searching && subfolders.length > 0 && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 12, marginBottom: 16 }}>
            {subfolders.map((f) => (
              // The name gets the card's whole width and may wrap to two lines; the actions sit
              // on their own row underneath, so they never squeeze the name to a few letters.
              <div key={f._id} className="card" style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                <button
                  onClick={() => setCurrentId(f._id)}
                  title={f.name}
                  style={{ background: 'none', border: 'none', padding: 0, display: 'flex', alignItems: 'flex-start', gap: 10, minWidth: 0, cursor: 'pointer', color: 'var(--text)', textAlign: 'left' }}
                >
                  <span style={{ color: 'var(--primary)', display: 'flex', flex: '0 0 auto' }}><FolderIcon /></span>
                  <span style={{
                    fontWeight: 600, fontSize: 14, lineHeight: 1.35, overflowWrap: 'anywhere',
                    display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden',
                  }}>{f.name}</span>
                </button>
                {isSuperAdmin && (
                  <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6, borderTop: '1px solid var(--border)', paddingTop: 6 }}>
                    <button
                      title={f.allowedUsers?.length ? `Shared with ${f.allowedUsers.length}` : 'Share with users'}
                      onClick={() => setSharing(f)}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', color: f.allowedUsers?.length ? 'var(--primary-dark)' : 'var(--text-muted)', padding: 2, fontSize: 12, whiteSpace: 'nowrap' }}
                    >
                      👥{f.allowedUsers?.length ? ` ${f.allowedUsers.length}` : ''}
                    </button>
                    <button title="Rename" onClick={() => handleRenameFolder(f)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', padding: 2 }}>✎</button>
                    <button title="Delete" onClick={() => handleDeleteFolder(f)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--danger)', padding: 2, fontSize: 16, lineHeight: 1 }}>×</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {loading ? (
          <div className="card"><div className="empty-state">Loading...</div></div>
        ) : files.length === 0 ? (
          <div className="card">
            <div className="empty-state">
              {searching
                ? 'No files match your search.'
                : subfolders.length
                  ? 'No files here — open a folder above.'
                  : !isSuperAdmin && !canUploadHere
                    ? (folders.length ? 'Nothing here yet.' : 'No folders have been shared with you yet.')
                    : narrow ? 'Nothing here yet. Tap + Files to add some.' : 'Nothing here yet. Add files on the left.'}
            </div>
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 14 }}>
            {files.map((f) => (
              <div key={f._id} className="card" onClick={() => setOpenFile(f)} style={{ padding: 0, overflow: 'hidden', cursor: 'pointer' }}>
                <Thumb file={f} style={{ width: '100%', aspectRatio: '4 / 3' }} />
                <div style={{ padding: '10px 12px' }}>
                  <div style={{ fontWeight: 600, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={f.name}>{f.name}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                    {new Date(f.createdAt).toLocaleDateString()} · {f.createdBy || '—'}
                  </div>
                  {searching && (
                    <div style={{ fontSize: 11, color: 'var(--primary-dark)', marginTop: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
                      <FolderIcon size={13} /> {labelOf(f.folder)}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {narrow && folderOpen && (
        <Dialog onClose={() => setFolderOpen(false)}>{folderFields}</Dialog>
      )}

      {narrow && uploadOpen && (
        <Dialog onClose={resetUpload}>{uploadFields}</Dialog>
      )}

      {openFile && (
        <FileModal
          file={openFile}
          folders={folders}
          labelOf={labelOf}
          canDelete={isSuperAdmin}
          canEdit={isSuperAdmin}
          onClose={() => setOpenFile(null)}
          onChanged={afterFileChange}
        />
      )}

      {sharing && (
        <ShareDialog
          folder={sharing}
          label={labelOf(sharing._id)}
          onClose={() => setSharing(null)}
          onSaved={async () => { setSharing(null); await loadFolders(); }}
        />
      )}
    </div>
  );
}

// Who can see a folder, and which of them can also add files. Only normal admins are
// listed: a super admin already has everything.
function ShareDialog({ folder, label, onClose, onSaved }) {
  const [users, setUsers] = useState(null);
  const [chosen, setChosen] = useState(() => new Set((folder.allowedUsers || []).map(String)));
  const [uploaders, setUploaders] = useState(() => new Set((folder.uploadUsers || []).map(String)));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get('/users')
      .then(({ data }) => setUsers(data.filter((u) => u.role === 'normal_admin')))
      .catch((err) => setError(errMsg(err, 'Could not load users')));
  }, []);

  // Taking away view access takes away upload too; giving upload access gives view.
  const toggle = (id) => {
    const had = chosen.has(id);
    setChosen((prev) => { const next = new Set(prev); if (had) next.delete(id); else next.add(id); return next; });
    if (had) setUploaders((prev) => { const next = new Set(prev); next.delete(id); return next; });
  };
  const toggleUpload = (id) => {
    const had = uploaders.has(id);
    setUploaders((prev) => { const next = new Set(prev); if (had) next.delete(id); else next.add(id); return next; });
    if (!had) setChosen((prev) => new Set(prev).add(id));
  };

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await api.put(`/folders/${folder._id}/access`, { users: [...chosen], uploaders: [...uploaders] });
      await onSaved();
    } catch (err) {
      setError(errMsg(err, 'Could not save'));
      setSaving(false);
    }
  };

  return (
    <Dialog onClose={onClose}>
      <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 4 }}>Share "{folder.name}"</h2>
      <p style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 12 }}>
        {label}. The people ticked can open this folder and everything inside it, and view and
        download its files. Tick <strong>Can add files</strong> to let someone upload here too.
        Nobody but a super admin can rename, move or delete anything.
      </p>
      {!users ? (
        <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>{error || 'Loading…'}</p>
      ) : users.length === 0 ? (
        <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>There are no normal admins to share with. Add them on the Users tab.</p>
      ) : (
        <div style={{ display: 'grid', gap: 6, marginBottom: 12 }}>
          {users.map((u) => (
            <div key={u._id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, cursor: 'pointer', marginBottom: 0 }}>
                <input type="checkbox" checked={chosen.has(String(u._id))} onChange={() => toggle(String(u._id))} style={{ width: 'auto' }} />
                <span>{u.name} <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>@{u.username}</span></span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer', color: 'var(--text-muted)', marginBottom: 0 }}>
                <input type="checkbox" checked={uploaders.has(String(u._id))} onChange={() => toggleUpload(String(u._id))} style={{ width: 'auto' }} />
                Can add files
              </label>
            </div>
          ))}
        </div>
      )}
      {users && error && <p className="error-msg" style={{ marginBottom: 10 }}>{error}</p>}
      {users && users.length > 0 && (
        <button className="btn-primary" style={{ width: '100%' }} onClick={save} disabled={saving}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      )}
    </Dialog>
  );
}

function FileModal({ file, folders, labelOf, canDelete, canEdit, onClose, onChanged }) {
  const [name, setName] = useState(file.name);
  const [folder, setFolder] = useState(file.folder || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const options = useMemo(
    () => folders.map((f) => ({ id: f._id, label: labelOf(f._id) })).sort((a, b) => a.label.localeCompare(b.label)),
    [folders, labelOf]
  );
  const dirty = name.trim() !== file.name || String(folder) !== String(file.folder || '');

  const save = async () => {
    setError('');
    setSaving(true);
    try {
      const { data } = await api.patch(`/files/${file._id}`, { name, folder: folder || 'root' });
      await onChanged(data);
    } catch (err) {
      setError(errMsg(err, 'Failed to save'));
    } finally {
      setSaving(false);
    }
  };

  const download = async () => {
    try {
      const { data } = await api.get(`/files/${file._id}/content`, { params: { download: 1 }, responseType: 'blob' });
      const url = URL.createObjectURL(data);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.originalName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      alert('Download failed');
    }
  };

  const remove = async () => {
    if (!confirm(`Delete "${file.name}"? This cannot be undone.`)) return;
    try {
      await api.delete(`/files/${file._id}`);
      await onChanged(null);
    } catch (err) {
      alert(errMsg(err, 'Failed to delete'));
    }
  };

  return (
    <div
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.6)', zIndex: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}
    >
      <div className="card" style={{ width: '100%', maxWidth: 1040, maxHeight: '100%', display: 'grid', gridTemplateColumns: '1fr 300px', gap: 20, padding: 20, overflow: 'auto' }}
      data-split-dialog>
        <Preview file={file} onDownload={download} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, overflowY: 'auto' }}>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button className="btn-ghost btn-sm" onClick={onClose}>Close</button>
          </div>
          {!canEdit && (
            <div style={{ fontSize: 14, lineHeight: 1.6 }}>
              <div style={{ fontWeight: 600 }}>{file.name}</div>
              <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>{labelOf(file.folder)}</div>
            </div>
          )}
          {canEdit && (<>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label>Name</label>
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label>Folder</label>
            <select value={folder} onChange={(e) => setFolder(e.target.value)}>
              <option value="">Files (top level)</option>
              {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </div>
          </>)}
          <div style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.7 }}>
            <div>File: {file.originalName}</div>
            <div>Size: {fmtSize(file.size)}</div>
            <div>Added {new Date(file.createdAt).toLocaleString()} by {file.createdBy || '—'}</div>
          </div>
          {error && <p className="error-msg" style={{ marginBottom: 0 }}>{error}</p>}
          {canEdit && (
            <button className="btn-primary" onClick={save} disabled={!dirty || saving || !name.trim()}>
              {saving ? 'Saving…' : 'Save Changes'}
            </button>
          )}
          <button className="btn-ghost" onClick={download}>⬇ Download Original</button>
          {canDelete && <button className="btn-danger" onClick={remove}>Delete</button>}
        </div>
      </div>
    </div>
  );
}
