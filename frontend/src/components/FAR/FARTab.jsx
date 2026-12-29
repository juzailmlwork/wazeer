import { useState, useEffect, useMemo } from 'react';
import api from '../../api/index.js';
import useIsNarrow from '../../hooks/useIsNarrow.js';

// Fixed Asset Register. Super admin only (the tab is hidden from everyone else, and the API
// refuses them).
//
// Categories are two levels: a super category (Vehicles) and subcategories under it
// (Lorries). Every asset names both, plus where it is kept. Categories and locations can be
// picked from the lists or created on the spot from the same dropdowns.

const NEW = '__new__';
const pad = (n) => String(n).padStart(2, '0');
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const money = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const errMsg = (err, fallback) => err.response?.data?.message || fallback;
const emptyForm = () => ({ name: '', code: '', superCategory: '', subCategory: '', cost: '', purchaseDate: todayStr(), location: '' });

export default function FARTab() {
  const narrow = useIsNarrow(900);
  const [assets, setAssets] = useState([]);
  const [categories, setCategories] = useState([]);
  const [locations, setLocations] = useState([]);
  const [loading, setLoading] = useState(true);

  const [form, setForm] = useState(emptyForm);
  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [search, setSearch] = useState('');
  const [fSuper, setFSuper] = useState('');
  const [fSub, setFSub] = useState('');
  const [fLocation, setFLocation] = useState('');
  const [manageOpen, setManageOpen] = useState(false);

  const load = async () => {
    const [a, c, l] = await Promise.all([api.get('/far/assets'), api.get('/far/categories'), api.get('/far/locations')]);
    setAssets(a.data);
    setCategories(c.data);
    setLocations(l.data);
  };
  useEffect(() => { load().finally(() => setLoading(false)); }, []);

  const supers = useMemo(() => categories.filter((c) => !c.parent), [categories]);
  const subsOf = (superId) => categories.filter((c) => String(c.parent) === String(superId));
  const sampleCount = useMemo(() => assets.filter((a) => a.isSample).length, [assets]);

  /* ---------- creating categories and locations from a dropdown ---------- */

  const createCategory = async (parent) => {
    const name = prompt(parent ? 'New subcategory name' : 'New category name');
    if (!name || !name.trim()) return null;
    try {
      const { data } = await api.post('/far/categories', { name: name.trim(), parent: parent || undefined });
      setCategories((prev) => [...prev, data]);
      return data._id;
    } catch (err) {
      alert(errMsg(err, 'Could not create the category'));
      return null;
    }
  };

  const createLocation = async () => {
    const name = prompt('Where is it kept? (new location name)');
    if (!name || !name.trim()) return null;
    try {
      const { data } = await api.post('/far/locations', { name: name.trim() });
      setLocations((prev) => [...prev, data].sort((a, b) => a.name.localeCompare(b.name)));
      return data._id;
    } catch (err) {
      alert(errMsg(err, 'Could not create the location'));
      return null;
    }
  };

  const pickSuper = async (value) => {
    const id = value === NEW ? await createCategory(null) : value;
    if (id === null) return;
    // A subcategory belongs to one category, so changing the category clears it.
    setForm((f) => ({ ...f, superCategory: id, subCategory: '' }));
  };
  const pickSub = async (value) => {
    const id = value === NEW ? await createCategory(form.superCategory) : value;
    if (id !== null) setForm((f) => ({ ...f, subCategory: id }));
  };
  const pickLocation = async (value) => {
    const id = value === NEW ? await createLocation() : value;
    if (id !== null) setForm((f) => ({ ...f, location: id }));
  };

  /* ---------- assets ---------- */

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    setSaving(true);
    try {
      const body = { ...form, cost: form.cost === '' ? '' : Number(form.cost) };
      if (form.id) {
        const { data } = await api.put(`/far/assets/${form.id}`, body);
        setAssets((prev) => prev.map((a) => (a._id === data._id ? data : a)).sort((a, b) => a.code.localeCompare(b.code)));
        setForm(emptyForm());
        setFormOpen(false);
        setSuccessMsg(`Saved ${data.code}.`);
        setTimeout(() => setSuccessMsg(''), 3000);
        return;
      }
      const { data } = await api.post('/far/assets', body);
      setAssets((prev) => [...prev, data].sort((a, b) => a.code.localeCompare(b.code)));
      // Category, subcategory, location and date stay as they were: assets are usually
      // entered in batches of the same kind.
      setForm((f) => ({ ...f, name: '', code: '', cost: '' }));
      setSuccessMsg(`Added ${data.code}.`);
      setTimeout(() => setSuccessMsg(''), 3000);
    } catch (err) {
      setError(errMsg(err, 'Failed to save'));
    } finally {
      setSaving(false);
    }
  };

  // Loads an asset into the form for editing. On a phone the form opens as a dialog.
  const editAsset = (a) => {
    setError('');
    setSuccessMsg('');
    setForm({
      id: a._id,
      name: a.name,
      code: a.code,
      superCategory: a.superCategory?._id || '',
      subCategory: a.subCategory?._id || '',
      cost: String(a.cost),
      purchaseDate: String(a.purchaseDate).slice(0, 10),
      location: a.location?._id || '',
    });
    setFormOpen(true);
    // On a desktop the form is at the top left; bring it into view.
    if (!narrow) window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const cancelEdit = () => { setForm(emptyForm()); setError(''); setFormOpen(false); };

  const deleteAsset = async (a) => {
    if (!confirm(`Delete ${a.code} — ${a.name}? This cannot be undone.`)) return;
    try {
      await api.delete(`/far/assets/${a._id}`);
      setAssets((prev) => prev.filter((x) => x._id !== a._id));
    } catch (err) {
      alert(errMsg(err, 'Failed to delete'));
    }
  };

  const removeSamples = async () => {
    if (!confirm(`Remove the sample data? This deletes the ${sampleCount} sample asset${sampleCount === 1 ? '' : 's'}, and the sample categories and locations that nothing real uses.`)) return;
    try {
      const { data } = await api.delete('/far/sample');
      await load();
      setFSuper(''); setFSub(''); setFLocation('');
      alert(`Removed ${data.assets} assets, ${data.categories} categories and ${data.locations} locations.`);
    } catch (err) {
      alert(errMsg(err, 'Could not remove the sample data'));
    }
  };

  /* ---------- filtering ---------- */

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return assets.filter((a) => {
      if (q && !a.name.toLowerCase().includes(q) && !a.code.toLowerCase().includes(q)) return false;
      if (fSuper && a.superCategory?._id !== fSuper) return false;
      if (fSub && a.subCategory?._id !== fSub) return false;
      if (fLocation && a.location?._id !== fLocation) return false;
      return true;
    });
  }, [assets, search, fSuper, fSub, fLocation]);
  const totalCost = useMemo(() => filtered.reduce((s, a) => s + a.cost, 0), [filtered]);

  if (loading) return <div className="empty-state">Loading...</div>;

  const formFields = (
    <>
      <h2 style={{ fontSize: 16, fontWeight: 600, marginBottom: 16 }}>{form.id ? `Edit Asset · ${form.code}` : 'Add Asset'}</h2>
      {successMsg && (
        <div style={{ background: 'var(--primary-light)', color: 'var(--primary-dark)', padding: '10px 12px', borderRadius: 8, marginBottom: 12, fontSize: 13, fontWeight: 500 }}>
          ✓ {successMsg}
        </div>
      )}
      <form onSubmit={handleSubmit}>
        <div className="form-group" style={{ marginBottom: 12 }}>
          <label>Category</label>
          <select value={form.superCategory} onChange={(e) => pickSuper(e.target.value)} required>
            <option value="">Select a category…</option>
            {supers.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
            <option value={NEW}>+ New category</option>
          </select>
        </div>
        <div className="form-group" style={{ marginBottom: 12 }}>
          <label>Subcategory</label>
          <select value={form.subCategory} onChange={(e) => pickSub(e.target.value)} required disabled={!form.superCategory}>
            <option value="">{form.superCategory ? 'Select a subcategory…' : 'Choose a category first'}</option>
            {form.superCategory && subsOf(form.superCategory).map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
            {form.superCategory && <option value={NEW}>+ New subcategory</option>}
          </select>
        </div>
        <div className="form-group" style={{ marginBottom: 12 }}>
          <label>Name</label>
          <input type="text" placeholder="e.g. Tata 1613 Lorry" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
        </div>
        <div className="form-group" style={{ marginBottom: 12 }}>
          <label>Unique code</label>
          <input type="text" placeholder="e.g. FWR-VEH-001" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} required />
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          <div className="form-group" style={{ marginBottom: 12, flex: 1 }}>
            <label>Cost</label>
            <input type="number" min="0" step="0.01" placeholder="0.00" value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })} required />
          </div>
          <div className="form-group" style={{ marginBottom: 12, flex: 1 }}>
            <label>Purchased</label>
            <input type="date" value={form.purchaseDate} max={todayStr()} onChange={(e) => setForm({ ...form, purchaseDate: e.target.value })} required />
          </div>
        </div>
        <div className="form-group" style={{ marginBottom: 16 }}>
          <label>Where kept</label>
          <select value={form.location} onChange={(e) => pickLocation(e.target.value)} required>
            <option value="">Select a location…</option>
            {locations.map((l) => <option key={l._id} value={l._id}>{l.name}</option>)}
            <option value={NEW}>+ New location</option>
          </select>
        </div>
        {error && <p className="error-msg" style={{ marginBottom: 10 }}>{error}</p>}
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="submit" className="btn-primary" style={{ flex: 1 }} disabled={saving}>
            {saving ? 'Saving...' : form.id ? 'Save Changes' : 'Add Asset'}
          </button>
          {form.id && <button type="button" className="btn-ghost" onClick={cancelEdit}>Cancel</button>}
        </div>
      </form>
      <button className="btn-ghost btn-sm" style={{ width: '100%', marginTop: 12 }} onClick={() => setManageOpen(true)}>
        Manage categories & locations
      </button>
    </>
  );

  return (
    <div className={narrow ? undefined : 'split'} style={narrow ? undefined : { '--split-col': '340px' }}>
      {!narrow && <div className="card" style={{ alignSelf: 'start' }}>{formFields}</div>}

      <div>
        <div className="stat-grid" style={{ marginBottom: 16 }}>
          <div className="card" style={{ padding: '14px 18px' }}>
            <div style={{ fontSize: 22, fontWeight: 700 }}>{filtered.length}</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
              Assets{filtered.length !== assets.length ? ` of ${assets.length}` : ''}
            </div>
          </div>
          <div className="card" style={{ padding: '14px 18px' }}>
            <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--primary-dark)' }}>{money(totalCost)}</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>Total cost</div>
          </div>
        </div>

        <div className="card" style={{ padding: '14px 18px', marginBottom: 16, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input type="search" placeholder="Search by name or code…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ flex: '1 1 200px' }} />
          <select value={fSuper} onChange={(e) => { setFSuper(e.target.value); setFSub(''); }} style={{ width: 160 }}>
            <option value="">All categories</option>
            {supers.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
          </select>
          <select value={fSub} onChange={(e) => setFSub(e.target.value)} style={{ width: 170 }} disabled={!fSuper}>
            <option value="">{fSuper ? 'All subcategories' : 'Subcategory'}</option>
            {fSuper && subsOf(fSuper).map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
          </select>
          <select value={fLocation} onChange={(e) => setFLocation(e.target.value)} style={{ width: 170 }}>
            <option value="">All locations</option>
            {locations.map((l) => <option key={l._id} value={l._id}>{l.name}</option>)}
          </select>
          {narrow && <button className="btn-primary btn-sm" onClick={() => { setError(''); setForm(emptyForm()); setFormOpen(true); }}>+ Add</button>}
        </div>

        {sampleCount > 0 && (
          <div className="card" style={{ padding: '10px 18px', marginBottom: 16, background: '#fffbeb', borderColor: '#fcd34d', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13, color: '#a16207' }}>
              {sampleCount} sample asset{sampleCount === 1 ? ' is' : 's are'} in the register, marked <strong>Sample</strong>.
            </span>
            <button className="btn-danger btn-sm" onClick={removeSamples}>Remove sample data</button>
          </div>
        )}

        <div className="card" style={{ padding: 0, overflow: 'auto' }}>
          {filtered.length === 0 ? (
            <div className="empty-state">{assets.length ? 'No assets match these filters.' : 'No assets yet. Add one on the left.'}</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Name</th>
                  <th>Category</th>
                  <th>Where kept</th>
                  <th>Purchased</th>
                  <th style={{ textAlign: 'right' }}>Cost</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {filtered.map((a) => (
                  <tr key={a._id}>
                    <td style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                      {a.code}
                      {a.isSample && <span className="badge" style={{ marginLeft: 6, background: '#fef9c3', color: '#a16207', fontSize: 10 }}>Sample</span>}
                    </td>
                    <td>{a.name}</td>
                    <td style={{ fontSize: 13 }}>
                      {a.superCategory?.name || '—'}
                      <span style={{ color: 'var(--text-muted)' }}> › {a.subCategory?.name || '—'}</span>
                    </td>
                    <td style={{ fontSize: 13 }}>{a.location?.name || '—'}</td>
                    <td style={{ fontSize: 13, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>{new Date(a.purchaseDate).toLocaleDateString()}</td>
                    <td style={{ textAlign: 'right', fontWeight: 600, whiteSpace: 'nowrap' }}>{money(a.cost)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button className="btn-ghost btn-sm" onClick={() => editAsset(a)} style={{ marginRight: 4 }}>Edit</button>
                      <button className="btn-danger btn-sm" onClick={() => deleteAsset(a)}>Delete</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {narrow && formOpen && (
        <Overlay onClose={cancelEdit}>{formFields}</Overlay>
      )}

      {manageOpen && (
        <ManageDialog
          supers={supers}
          subsOf={subsOf}
          locations={locations}
          onClose={() => setManageOpen(false)}
          onChanged={load}
        />
      )}
    </div>
  );
}

function Overlay({ children, onClose, width = 380 }) {
  return (
    <div
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 999, padding: 12 }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="card" style={{ width, maxWidth: '100%', boxShadow: 'var(--shadow-md)', maxHeight: '88vh', overflowY: 'auto' }}>
        {children}
        <button className="btn-ghost" style={{ width: '100%', marginTop: 12 }} onClick={onClose}>Close</button>
      </div>
    </div>
  );
}

// Lists every category, subcategory and location, each renamable and deletable. The server refuses one
// that is still in use and says why.
function ManageDialog({ supers, subsOf, locations, onClose, onChanged }) {
  const remove = async (path, label) => {
    if (!confirm(`Delete "${label}"?`)) return;
    try {
      await api.delete(path);
      await onChanged();
    } catch (err) {
      alert(errMsg(err, 'Could not delete'));
    }
  };
  const add = async (path, body, ask) => {
    const name = prompt(ask);
    if (!name || !name.trim()) return;
    try {
      await api.post(path, { ...body, name: name.trim() });
      await onChanged();
    } catch (err) {
      alert(errMsg(err, 'Could not add'));
    }
  };
  const rename = async (path, current) => {
    const name = prompt('New name', current);
    if (!name || !name.trim() || name.trim() === current) return;
    try {
      await api.put(path, { name: name.trim() });
      await onChanged();
    } catch (err) {
      alert(errMsg(err, 'Could not rename'));
    }
  };
  const pen = (onClick) => (
    <button onClick={onClick} title="Rename" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', fontSize: 14, lineHeight: 1, padding: '0 4px' }}>✎</button>
  );
  const x = (onClick) => (
    <button onClick={onClick} title="Delete" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--danger)', fontSize: 16, lineHeight: 1, padding: '0 4px' }}>×</button>
  );
  const heading = { fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', margin: '4px 0 8px' };

  return (
    <Overlay onClose={onClose} width={440}>
      <h2 style={{ fontSize: 16, fontWeight: 600, marginBottom: 12 }}>Categories & Locations</h2>

      <div style={heading}>Categories</div>
      {supers.length === 0 && <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>None yet.</p>}
      {supers.map((s) => (
        <div key={s._id} style={{ marginBottom: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontWeight: 600, fontSize: 14 }}>
            <span>{s.name}</span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <button className="btn-ghost btn-sm" onClick={() => add('/far/categories', { parent: s._id }, `New subcategory under ${s.name}`)}>+ Sub</button>
              {pen(() => rename(`/far/categories/${s._id}`, s.name))}
              {x(() => remove(`/far/categories/${s._id}`, s.name))}
            </span>
          </div>
          {subsOf(s._id).map((c) => (
            <div key={c._id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13, paddingLeft: 16, color: 'var(--text-muted)' }}>
              <span>› {c.name}</span>
              <span>
                {pen(() => rename(`/far/categories/${c._id}`, c.name))}
                {x(() => remove(`/far/categories/${c._id}`, c.name))}
              </span>
            </div>
          ))}
        </div>
      ))}
      <button className="btn-ghost btn-sm" onClick={() => add('/far/categories', {}, 'New category name')} style={{ marginBottom: 16 }}>+ Category</button>

      <div style={heading}>Locations</div>
      {locations.length === 0 && <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>None yet.</p>}
      {locations.map((l) => (
        <div key={l._id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 14 }}>
          <span>{l.name}</span>
          <span>
            {pen(() => rename(`/far/locations/${l._id}`, l.name))}
            {x(() => remove(`/far/locations/${l._id}`, l.name))}
          </span>
        </div>
      ))}
      <button className="btn-ghost btn-sm" onClick={() => add('/far/locations', {}, 'New location name')} style={{ marginTop: 8 }}>+ Location</button>
    </Overlay>
  );
}
