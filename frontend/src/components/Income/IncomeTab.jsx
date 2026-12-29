import { useState, useEffect, useMemo, useRef } from 'react';
import api from '../../api/index.js';
import useDraft from '../../hooks/useDraft.js';
import SearchableSelect from '../SearchableSelect.jsx';
import { wholeInput, roundRs } from '../../utils/numbers.js';
import useIsNarrow from '../../hooks/useIsNarrow.js';
import { useAuth } from '../../context/AuthContext.jsx';
import ApproveAllDialog from '../ApproveAllDialog.jsx';
import { exportIncomePDF, exportTagwisePDF } from '../../utils/pdf.js';

const TAG_COLORS = ['#6366f1', '#ec4899', '#f59e0b', '#10b981', '#3b82f6', '#ef4444', '#8b5cf6', '#06b6d4'];

const pad = (n) => String(n).padStart(2, '0');

const localDate = (d) => {
  const dt = new Date(d);
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
};

const todayStr = () => localDate(new Date());

const thisMonthRange = () => {
  const now = new Date();
  const year = now.getFullYear();
  const month = pad(now.getMonth() + 1);
  const lastDay = pad(new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate());
  return { from: `${year}-${month}-01`, to: `${year}-${month}-${lastDay}` };
};

function inRange(dateStr, from, to) {
  return dateStr >= from && dateStr <= to;
}

const PERIODS = [
  { id: 'all', label: 'All' },
  { id: 'today', label: 'Today' },
  { id: 'month', label: 'This Month' },
  { id: 'custom', label: 'Custom' },
];

export default function IncomeTab() {
  const { isSuperAdmin, user } = useAuth();
  const [incomes, setIncomes] = useState([]);
  const [tags, setTags] = useState([]);
  const [loading, setLoading] = useState(true);
  // What is being typed survives a page reload (hooks/useDraft.js). The date still resets
  // when leaving the tab, as before.
  const draftKey = `income:${user?.username || ''}`;
  const [form, setForm] = useDraft(`${draftKey}:form`, { description: '', amount: '' });
  const [incomeDate, setIncomeDate] = useDraft(`${draftKey}:date`, todayStr, { forgetOnLeave: true });
  const [yard, setYard] = useDraft(`${draftKey}:yard`, 'hospital');
  const [selectedTags, setSelectedTags] = useDraft(`${draftKey}:tags`, []);
  const [newTagName, setNewTagName] = useState('');
  const [newTagColor, setNewTagColor] = useState(TAG_COLORS[0]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  // Confirms a save, like Buy and Sell do. One timer at a time, so a second save in quick
  // succession is not cut short by the first one's timeout.
  const [successMsg, setSuccessMsg] = useState('');
  const successTimer = useRef(null);
  const flashSuccess = (msg) => {
    clearTimeout(successTimer.current);
    setSuccessMsg(msg);
    successTimer.current = setTimeout(() => setSuccessMsg(''), 3000);
  };
  useEffect(() => () => clearTimeout(successTimer.current), []);
  const [showTagForm, setShowTagForm] = useState(false);
  // On a phone the form is a dialog behind an Add button, so the list is the first
  // thing on screen. Tag management stays out of the dialog entirely — it is a
  // tidying-up job, not something you do while recording a transaction.
  const narrow = useIsNarrow(900);
  const [formOpen, setFormOpen] = useState(false);
  const [period, setPeriod] = useState('today');
  const [customFrom, setCustomFrom] = useState(todayStr());
  const [customTo, setCustomTo] = useState(todayStr());
  const [filterTag, setFilterTag] = useState('');
  const [filterYard, setFilterYard] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [approveAllOpen, setApproveAllOpen] = useState(false);
  const [approvingAll, setApprovingAll] = useState(false);

  useEffect(() => { fetchData(); }, []);

  const fetchData = async () => {
    try {
      const [incRes, tagRes] = await Promise.all([api.get('/incomes'), api.get('/income-tags')]);
      setIncomes(incRes.data);
      setTags(tagRes.data);
    } finally {
      setLoading(false);
    }
  };

  const handleCreateTag = async () => {
    if (!newTagName.trim()) return;
    try {
      const { data } = await api.post('/income-tags', { name: newTagName.trim(), color: newTagColor });
      setTags([...tags, data].sort((a, b) => a.name.localeCompare(b.name)));
      setSelectedTags([data._id]);
      setNewTagName('');
      setShowTagForm(false);
      setFormOpen(false);
    } catch (err) {
      alert(err.response?.data?.message || 'Failed to create tag');
    }
  };

  // One tag per record: picking a tag replaces the current one, and picking it again
  // (its × on the chip) clears it. Stored as a one-element list, as records always were.
  const toggleTag = (tagId) => {
    setSelectedTags((prev) => (prev.includes(tagId) ? [] : [tagId]));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    if (selectedTags.length !== 1) {
      setError('Choose a tag');
      return;
    }
    setSaving(true);
    try {
      const { data } = await api.post('/incomes', {
        description: form.description,
        amount: roundRs(form.amount),
        tags: selectedTags,
        yard,
        incomeDate,
      });
      setIncomes([data, ...incomes]);
      setForm({ description: '', amount: '' });
      setYard('hospital');
      setSelectedTags([]);
      flashSuccess('Income added successfully!');
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    if (!confirm('Delete this income record?')) return;
    try {
      await api.delete(`/incomes/${id}`);
      setIncomes(incomes.filter((inc) => inc._id !== id));
    } catch (err) {
      alert(err.response?.data?.message || 'Failed to delete');
    }
  };

  const handleApprove = async (id) => {
    const { data } = await api.patch(`/incomes/${id}/approve`);
    setIncomes((prev) => prev.map((inc) => inc._id === id ? { ...inc, status: data.status, approvedBy: data.approvedBy, rejectedBy: data.rejectedBy } : inc));
  };

  // Rejecting keeps the record, marked Rejected: it stops counting towards the totals but
  // stays visible, and can be approved again. Deleting it is a separate step.
  const handleReject = async (id) => {
    if (!confirm('Reject this income record? It stays on record and stops counting towards the totals.')) return;
    try {
      const { data } = await api.patch(`/incomes/${id}/reject`);
      setIncomes((prev) => prev.map((inc) => inc._id === id ? { ...inc, status: data.status, approvedBy: data.approvedBy, rejectedBy: data.rejectedBy } : inc));
    } catch (err) {
      alert(err.response?.data?.message || 'Could not reject');
    }
  };

  const handleDeleteTag = async (id) => {
    if (!confirm('Delete this tag?')) return;
    try {
      await api.delete(`/income-tags/${id}`);
      setTags(tags.filter((t) => t._id !== id));
      setSelectedTags(selectedTags.filter((tid) => tid !== id));
      if (filterTag === id) setFilterTag('');
    } catch (err) {
      alert(err.response?.data?.message || 'Failed to delete tag');
    }
  };

  // Every filter except the tag one. The tag dropdown is built from this, so it offers
  // only tags that actually occur under the filters currently in effect.
  const baseFiltered = useMemo(() => {
    const today = todayStr();
    return incomes.filter((inc) => {
      if (period !== 'all') {
        const d = localDate(inc.createdAt);
        if (period === 'today' && d !== today) return false;
        if (period === 'month') { const { from, to } = thisMonthRange(); if (!inRange(d, from, to)) return false; }
        if (period === 'custom' && !inRange(d, customFrom, customTo)) return false;
      }
      if (filterYard && inc.yard !== filterYard) return false;
      if (filterStatus && (inc.status || 'pending') !== filterStatus) return false;
      return true;
    });
  }, [incomes, period, customFrom, customTo, filterYard, filterStatus]);

  const filtered = useMemo(
    () => (filterTag ? baseFiltered.filter((inc) => inc.tags?.some((t) => t._id === filterTag)) : baseFiltered),
    [baseFiltered, filterTag]
  );

  // The tag currently selected stays in the list even when the other filters leave it
  // with nothing, so the dropdown never goes blank on a selection that is still active.
  const tagsInScope = useMemo(() => {
    const counts = new Map();
    baseFiltered.forEach((inc) => (inc.tags || []).forEach((t) => {
      const id = t?._id || t;
      counts.set(id, (counts.get(id) || 0) + 1);
    }));
    return tags
      .filter((t) => counts.has(t._id) || t._id === filterTag)
      .map((t) => ({ ...t, count: counts.get(t._id) || 0 }));
  }, [baseFiltered, tags, filterTag]);

  // A rejected record never happened, so it does not add to the totals or the tag-wise
  // report — unless the list is filtered to Rejected, which asks to see exactly those.
  const countedRows = useMemo(
    () => (filterStatus === 'rejected' ? filtered : filtered.filter((inc) => inc.status !== 'rejected')),
    [filtered, filterStatus]
  );
  const totalFiltered = useMemo(
    () => countedRows.reduce((sum, inc) => sum + inc.amount, 0),
    [countedRows]
  );
  const selectedTagObj = useMemo(
    () => tags.find((t) => t._id === filterTag),
    [tags, filterTag]
  );

  // How many records carry each tag. The whole list is already in memory, so this costs
  // nothing and lets the × be disabled before the server has to refuse the delete.
  const tagUsage = useMemo(() => {
    const counts = new Map();
    incomes.forEach((rec) => (rec.tags || []).forEach((t) => {
      const id = t?._id || t;
      counts.set(id, (counts.get(id) || 0) + 1);
    }));
    return counts;
  }, [incomes]);

  const isPending = (rec) => (rec.status || 'pending') === 'pending';

  // Counted across every period on purpose, not just the one on screen: something awaiting
  // approval from last week is exactly what a date filter hides.
  const pendingCount = useMemo(() => incomes.filter(isPending).length, [incomes]);

  // Bulk approval acts on what is actually listed, never on the all-time tile count, so
  // the set being approved is always the set on screen.
  const pendingInView = useMemo(() => filtered.filter(isPending), [filtered]);

  const scopeLabel = useMemo(() => {
    const bits = [
      period === 'today' ? 'today'
        : period === 'month' ? 'this month'
        : period === 'all' ? 'all time'
        : `${customFrom} to ${customTo}`,
    ];
    if (filterStatus) bits.push(filterStatus);
    if (filterYard) bits.push(filterYard);
    if (selectedTagObj) bits.push(selectedTagObj.name);
    return bits.join(' · ');
  }, [period, customFrom, customTo, filterStatus, filterYard, selectedTagObj]);

  // The tile is a shortcut to the queue, so it narrows to pending across every period
  // rather than just widening the dates, which would bury the few pending rows in all
  // the approved ones.
  const showPending = () => { setFilterStatus('pending'); setPeriod('all'); };

  const approveAll = async () => {
    setApprovingAll(true);
    try {
      const ids = pendingInView.map((rec) => rec._id);
      const { data } = await api.patch('/incomes/approve-many', { ids });
      setApproveAllOpen(false);
      // Refetch rather than patching state: anything a second super admin decided in the
      // meantime is left alone by the server, and guessing locally would misreport it.
      await fetchData();
      if (data.approved !== data.requested) {
        alert(`Approved ${data.approved} of ${data.requested}. The rest had already been decided by someone else.`);
      }
    } catch (err) {
      alert(err.response?.data?.message || 'Could not approve');
    } finally {
      setApprovingAll(false);
    }
  };

  const formFields = (
    <>
      <h2 style={{ fontSize: 16, fontWeight: 600, marginBottom: 16 }}>Add Income</h2>
      {successMsg && (
        <div style={{ background: 'var(--primary-light)', color: 'var(--primary-dark)', padding: '10px 12px', borderRadius: 8, marginBottom: 12, fontSize: 13, fontWeight: 500 }}>
          ✓ {successMsg}
        </div>
      )}
      <form onSubmit={handleSubmit}>
          <div className="form-group" style={{ marginBottom: 12 }}>
            <label>Description <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>(optional)</span></label>
            <textarea
              placeholder="What is this income from?"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              rows={2}
              style={{ resize: 'vertical' }}
            />
          </div>

          <div className="form-group" style={{ marginBottom: 16 }}>
            <label>Amount</label>
            <input
              type="number"
              placeholder="0"
              min="0"
              step="1"
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: wholeInput(e.target.value) })}
              required
            />
          </div>

          <div className="form-group" style={{ marginBottom: 16 }}>
            <label>Date</label>
            <input
              type="date"
              value={incomeDate}
              max={todayStr()}
              onChange={(e) => setIncomeDate(e.target.value)}
            />
          </div>

          {/* Yard */}
          <div className="form-group" style={{ marginBottom: 16 }}>
            <label>Yard</label>
            <div style={{ display: 'flex', gap: 6 }}>
              {['hospital', 'nayawala'].map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setYard(v)}
                  style={{
                    flex: 1, padding: '6px 0', borderRadius: 6, fontSize: 13,
                    fontWeight: yard === v ? 600 : 400,
                    background: yard === v ? 'var(--primary)' : 'transparent',
                    color: yard === v ? 'white' : 'var(--text-muted)',
                    border: yard === v ? 'none' : '1px solid var(--border)',
                    cursor: 'pointer', textTransform: 'capitalize',
                  }}
                >
                  {v}
                </button>
              ))}
            </div>
          </div>

          {/* Tags */}
          <div style={{ marginBottom: 16 }}>
            <label style={{ marginBottom: 8 }}>Tag</label>

            {selectedTags.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                {selectedTags.map((tagId) => {
                  const tag = tags.find((t) => t._id === tagId);
                  if (!tag) return null;
                  return (
                    <span
                      key={tagId}
                      style={{
                        display: 'inline-flex', alignItems: 'center', gap: 4,
                        padding: '3px 8px', borderRadius: 999, fontSize: 12, fontWeight: 500,
                        background: tag.color, color: 'white',
                      }}
                    >
                      {tag.name}
                      <button
                        type="button"
                        onClick={() => toggleTag(tagId)}
                        style={{ background: 'none', border: 'none', color: 'white', cursor: 'pointer', padding: 0, fontSize: 14, lineHeight: 1, opacity: 0.8 }}
                      >
                        ×
                      </button>
                    </span>
                  );
                })}
              </div>
            )}

            {/* Type to filter, instead of scrolling the whole list on a phone. */}
            <SearchableSelect
              value=""
              clearable={false}
              placeholder={selectedTags.length ? 'Change tag...' : 'Select a tag...'}
              options={[
                ...tags.filter((t) => !selectedTags.includes(t._id)).map((t) => ({ value: t._id, label: t.name })),
                { value: '__new__', label: '+ Add new tag', pinned: true },
              ]}
              onChange={(val) => {
                if (val === '__new__') setShowTagForm(true);
                else if (val) toggleTag(val);
              }}
            />

            {showTagForm && (
              <div style={{ background: 'var(--bg)', borderRadius: 8, padding: 12, marginTop: 8 }}>
                <input
                  type="text"
                  placeholder="Tag name"
                  value={newTagName}
                  onChange={(e) => setNewTagName(e.target.value)}
                  style={{ marginBottom: 8 }}
                  onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), handleCreateTag())}
                  autoFocus
                />
                <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
                  {TAG_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setNewTagColor(c)}
                      style={{
                        width: 20, height: 20, borderRadius: '50%', background: c, border: 'none',
                        outline: newTagColor === c ? `2px solid ${c}` : 'none',
                        outlineOffset: 2, cursor: 'pointer', padding: 0,
                      }}
                    />
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="btn-primary btn-sm" onClick={handleCreateTag}>Create</button>
                  <button type="button" className="btn-ghost btn-sm" onClick={() => { setShowTagForm(false); setNewTagName(''); }}>Cancel</button>
                </div>
              </div>
            )}
          </div>

          {error && <p className="error-msg" style={{ marginBottom: 10 }}>{error}</p>}
          <button type="submit" className="btn-primary" style={{ width: '100%' }} disabled={saving}>
            {saving ? 'Saving...' : 'Add Income'}
          </button>
      </form>
    </>
  );

  return (
    <div className={narrow ? undefined : 'split'} style={narrow ? undefined : { '--split-col': '360px' }}>
      {/* Form. On a phone this is a dialog behind the Add button, and tag management
          is left out of it entirely — it is tidying-up, not part of recording one. */}
      {!narrow && (
      <div className="card">
        {formFields}

        {isSuperAdmin && tags.length > 0 && (
          <div style={{ marginTop: 20, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
            <p style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600, marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Manage Tags
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {tags.map((tag) => {
                const used = tagUsage.get(tag._id) || 0;
                return (
                <span key={tag._id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px', borderRadius: 999, background: tag.color + '20', color: tag.color, fontSize: 12, fontWeight: 500 }}>
                  {tag.name}
                  {used > 0 && (
                    <span style={{ opacity: 0.65, fontWeight: 400 }}>{used}</span>
                  )}
                  <button
                    type="button"
                    disabled={used > 0}
                    title={used > 0
                      ? `In use by ${used} income record${used === 1 ? '' : 's'} — cannot be deleted`
                      : 'Delete this tag'}
                    onClick={() => handleDeleteTag(tag._id)}
                    style={{ background: 'none', border: 'none', color: tag.color, cursor: used > 0 ? 'not-allowed' : 'pointer', opacity: used > 0 ? 0.35 : 1, padding: '0 0 0 2px', fontSize: 14, lineHeight: 1 }}
                  >
                    ×
                  </button>
                </span>
                );
              })}
            </div>
          </div>
        )}
      </div>
      )}

      {/* Right side */}
      <div>
        {/* Period filter */}
        <div className="card" style={{ marginBottom: 16, padding: '14px 20px' }}>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ fontWeight: 500, fontSize: 13, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>Period:</span>
            <div style={{ display: 'flex', gap: 4 }}>
              {PERIODS.map((p) => (
                <button
                  key={p.id}
                  onClick={() => setPeriod(p.id)}
                  style={{
                    padding: '5px 14px', borderRadius: 6, fontSize: 13,
                    fontWeight: period === p.id ? 600 : 400,
                    background: period === p.id ? 'var(--primary)' : 'transparent',
                    color: period === p.id ? 'white' : 'var(--text-muted)',
                    border: period === p.id ? 'none' : '1px solid var(--border)',
                    cursor: 'pointer',
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>

            {period === 'custom' && (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} style={{ width: 150 }} />
                <span style={{ color: 'var(--text-muted)' }}>to</span>
                <input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} style={{ width: 150 }} />
              </div>
            )}

            <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
              {/* Status filter */}
              <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} style={{ width: 150 }}>
                <option value="">All Statuses</option>
                <option value="pending">Pending</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
              </select>
              {/* Yard filter */}
              <select value={filterYard} onChange={(e) => setFilterYard(e.target.value)} style={{ width: 140 }}>
                <option value="">All Yards</option>
                <option value="hospital">Hospital</option>
                <option value="nayawala">Nayawala</option>
              </select>
              {/* Tag filter */}
              {tags.length > 0 && (
                <select value={filterTag} onChange={(e) => setFilterTag(e.target.value)} style={{ width: 200 }}>
                  <option value="">All Tags ({tagsInScope.length})</option>
                  {tagsInScope.map((t) => (
                    <option key={t._id} value={t._id}>{t.name} ({t.count})</option>
                  ))}
                </select>
              )}
            </div>
          </div>
        </div>

        {/* Stats */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, marginBottom: 16 }}>
          {pendingCount > 0 && (
            <div
              className="card"
              style={{ padding: '16px 20px', cursor: 'pointer' }}
              onClick={showPending}
              role="button"
              tabIndex={0}
              onKeyDown={(ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); showPending(); } }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--warning)' }}>{pendingCount}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                    Awaiting approval · click to review
                  </div>
                </div>
                {isSuperAdmin && (
                  <div style={{ flex: '0 0 auto' }} onClick={(ev) => ev.stopPropagation()}>
                    <button
                      className="btn-primary btn-sm"
                      disabled={pendingInView.length === 0}
                      title={pendingInView.length === 0 ? 'Nothing pending in this view — clear the filters or widen the period' : undefined}
                      onClick={() => setApproveAllOpen(true)}
                    >
                      Approve all{pendingInView.length ? ` (${pendingInView.length})` : ''}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
          <div className="card" style={{ padding: '16px 20px' }}>
            <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--primary-dark)' }}>{filtered.length}</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
              Records {filterTag && `(${selectedTagObj?.name})`}
            </div>
          </div>
          <div className="card" style={{ padding: '16px 20px' }}>
            <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--primary-dark)' }}>
              {totalFiltered.toLocaleString('en-US', { minimumFractionDigits: 2 })}
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
              Total Income {filterTag && `(${selectedTagObj?.name})`}
            </div>
          </div>
        </div>

        {/* Table */}
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '14px 20px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h2 style={{ fontSize: 16, fontWeight: 600 }}>
              Income
              {filterTag && <span style={{ color: selectedTagObj?.color, fontSize: 13, fontWeight: 400, marginLeft: 8 }}>— {selectedTagObj?.name}</span>}
            </h2>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ color: 'var(--text-muted)', fontSize: 13 }}>{filtered.length} records</span>
              {narrow && (
                <button className="btn-primary btn-sm" onClick={() => { setError(''); setFormOpen(true); }}>+ Add</button>
              )}
              {filtered.length > 0 && (
                <>
                  <button
                    className="btn-ghost btn-sm"
                    title="Every record in this view, one row each"
                    onClick={() => exportIncomePDF({ filtered, totalFiltered, subtitle: scopeLabel })}
                  >
                    ↓ PDF
                  </button>
                  <button
                    className="btn-ghost btn-sm"
                    title="One row per tag, with totals and share"
                    onClick={() => exportTagwisePDF({ kind: 'income', filtered: countedRows, tags, subtitle: scopeLabel })}
                  >
                    ↓ Tag-wise
                  </button>
                </>
              )}
            </div>
          </div>

          {loading ? (
            <div className="empty-state">Loading...</div>
          ) : filtered.length === 0 ? (
            <div className="empty-state">No income records found.</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Income Date</th>
                  <th>Recorded Date</th>
                  <th>Description</th>
                  <th>Yard</th>
                  <th>Tags</th>
                  <th>Created By</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Amount</th>
                  {isSuperAdmin && <th style={{ width: 120 }} />}
                </tr>
              </thead>
              <tbody>
                {filtered.map((inc) => (
                  <tr key={inc._id}>
                    <td style={{ color: 'var(--text-muted)', whiteSpace: 'nowrap', fontSize: 13 }}>
                      {new Date(inc.createdAt).toLocaleDateString()}
                    </td>
                    <td style={{ color: 'var(--text-muted)', whiteSpace: 'nowrap', fontSize: 13 }}>
                      {inc.recordedAt ? (
                        <>
                          {new Date(inc.recordedAt).toLocaleDateString()}{' '}
                          <span style={{ fontSize: 12 }}>
                            {new Date(inc.recordedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                          {localDate(inc.recordedAt) !== localDate(inc.createdAt) && (
                            <span title="Entered on a different day from the income date"
                                  style={{ marginLeft: 4, color: 'var(--warning)', fontWeight: 600 }}>•</span>
                          )}
                        </>
                      ) : '—'}
                    </td>
                    <td>{inc.description || <span style={{ color: 'var(--text-muted)' }}>—</span>}</td>
                    <td>
                      <span className="badge" style={{ background: inc.yard === 'hospital' ? '#dbeafe' : '#dcfce7', color: inc.yard === 'hospital' ? '#1d4ed8' : '#15803d', textTransform: 'capitalize' }}>
                        {inc.yard || 'hospital'}
                      </span>
                    </td>
                    <td>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                        {inc.tags?.map((tag) => (
                          <span
                            key={tag._id}
                            className="badge"
                            style={{ background: tag.color + '20', color: tag.color }}
                          >
                            {tag.name}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td style={{ color: 'var(--text-muted)', fontSize: 13 }}>{inc.createdBy || '—'}</td>
                    <td>
                      <span className="badge" style={inc.status === 'approved'
                        ? { background: '#dcfce7', color: '#15803d' }
                        : inc.status === 'rejected' ? { background: 'var(--danger-light)', color: 'var(--danger)' }
                        : { background: '#fef9c3', color: '#a16207' }}>
                        {inc.status === 'approved' ? 'Approved' : inc.status === 'rejected' ? 'Rejected' : 'Pending'}
                      </span>
                    </td>
                    <td style={{ fontWeight: 600, color: 'var(--primary-dark)', whiteSpace: 'nowrap', textAlign: 'right' }}>
                      {Number(inc.amount).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                    </td>
                    {isSuperAdmin && (
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {inc.status === 'pending' ? (
                          <div style={{ display: 'flex', gap: 4 }}>
                            <button className="btn-primary btn-sm" onClick={() => handleApprove(inc._id)}>Approve</button>
                            <button className="btn-danger btn-sm" onClick={() => handleReject(inc._id)}>Reject</button>
                          </div>
                        ) : inc.status === 'rejected' ? (
                          <div style={{ display: 'flex', gap: 4 }}>
                            <button className="btn-ghost btn-sm" onClick={() => handleApprove(inc._id)}>Approve</button>
                            <button className="btn-danger btn-sm" onClick={() => handleDelete(inc._id)}>Delete</button>
                          </div>
                        ) : (
                          <button className="btn-danger btn-sm" onClick={() => handleDelete(inc._id)}>Delete</button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {narrow && formOpen && (
        <div
          style={{
            position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex',
            alignItems: 'center', justifyContent: 'center', zIndex: 999, padding: 12,
          }}
          onClick={(e) => e.target === e.currentTarget && setFormOpen(false)}
        >
          <div className="card" style={{ width: 360, boxShadow: 'var(--shadow-md)', maxHeight: '88vh', overflowY: 'auto' }}>
            {formFields}
            <button className="btn-ghost" style={{ width: '100%', marginTop: 12 }} onClick={() => setFormOpen(false)}>Cancel</button>
          </div>
        </div>
      )}

      {approveAllOpen && (
        <ApproveAllDialog
          rows={pendingInView}
          scope={scopeLabel}
          noun="income record"
          amountKey="amount"
          labelOf={(rec) => rec.description || rec.tags?.map((t) => t.name).join(', ')}
          busy={approvingAll}
          onConfirm={approveAll}
          onCancel={() => setApproveAllOpen(false)}
        />
      )}
    </div>
  );
}
