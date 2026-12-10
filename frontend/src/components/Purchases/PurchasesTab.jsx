import { useState, useEffect, useMemo } from 'react';
import React from 'react';
import api from '../../api/index.js';
import { exportPurchasesPDF, exportItemwisePDF } from '../../utils/pdf.js';
import ApproveAllDialog from '../ApproveAllDialog.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import SearchableSelect from '../SearchableSelect.jsx';

const pad = (n) => String(n).padStart(2, '0');

const localDate = (d) => {
  const dt = new Date(d);
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
};

const today = () => localDate(new Date());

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
  { id: 'today', label: 'Today' },
  { id: 'month', label: 'This Month' },
  { id: 'all', label: 'All Time' },
  { id: 'custom', label: 'Custom' },
];

// A rejected record is kept rather than deleted, so the list needs a way to reach it —
// and a way to see what is still waiting on a decision.
const STATUSES = [
  { id: '', label: 'All Statuses' },
  { id: 'pending', label: 'Pending' },
  { id: 'approved', label: 'Approved' },
  { id: 'rejected', label: 'Rejected' },
];

// Records written before rejection existed have no status field at all.
const statusOf = (r) => r.status || 'pending';

export default function PurchasesTab() {
  const { isSuperAdmin } = useAuth();
  const [transactions, setTransactions] = useState([]);
  const [materials, setMaterials] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filterMaterial, setFilterMaterial] = useState('');
  const [filterSupplier, setFilterSupplier] = useState('');
  const [period, setPeriod] = useState('today');
  const [customFrom, setCustomFrom] = useState(today());
  const [customTo, setCustomTo] = useState(today());
  const [expanded, setExpanded] = useState({});
  const [filterYard, setFilterYard] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [approveAllOpen, setApproveAllOpen] = useState(false);
  const [approvingAll, setApprovingAll] = useState(false);

  useEffect(() => { fetchData(); }, []);

  const fetchData = async () => {
    try {
      const [txRes, matRes, supRes] = await Promise.all([
        api.get('/transactions'),
        api.get('/materials'),
        api.get('/suppliers'),
      ]);
      setTransactions(txRes.data);
      setMaterials(matRes.data);
      setSuppliers(supRes.data);
    } finally {
      setLoading(false);
    }
  };

  const toggleExpand = (id) => setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));

  const handleDelete = async (id) => {
    if (!window.confirm('Delete this purchase record? This cannot be undone.')) return;
    await api.delete(`/transactions/${id}`);
    setTransactions((prev) => prev.filter((tx) => tx._id !== id));
  };

  const handleApprove = async (id) => {
    const { data } = await api.patch(`/transactions/${id}/approve`);
    setTransactions((prev) => prev.map((tx) => (tx._id === id ? { ...tx, ...data } : tx)));
  };

  const handleReject = async (id) => {
    if (!window.confirm('Reject this purchase? It stays on record and stops counting towards the totals.')) return;
    const { data } = await api.patch(`/transactions/${id}/reject`);
    setTransactions((prev) => prev.map((tx) => (tx._id === id ? { ...tx, ...data } : tx)));
  };

  const filtered = useMemo(() => {
    const todayStr = today();
    const dateFiltered = transactions.filter((tx) => {
      if (period === 'all') return true;
      const txDate = localDate(tx.createdAt);
      if (period === 'today') return txDate === todayStr;
      if (period === 'month') { const { from, to } = thisMonthRange(); return inRange(txDate, from, to); }
      if (period === 'custom') return inRange(txDate, customFrom, customTo);
      return true;
    });
    const supplierFiltered = filterSupplier
      ? dateFiltered.filter((tx) => tx.supplier?._id === filterSupplier)
      : dateFiltered;
    const materialFiltered = filterMaterial
      ? supplierFiltered.filter((tx) => tx.items.some((item) => item.material === filterMaterial))
      : supplierFiltered;
    const yardFiltered = filterYard
      ? materialFiltered.filter((tx) => (tx.yard || 'hospital') === filterYard)
      : materialFiltered;
    return filterStatus
      ? yardFiltered.filter((tx) => statusOf(tx) === filterStatus)
      : yardFiltered;
  }, [transactions, period, customFrom, customTo, filterSupplier, filterMaterial, filterYard, filterStatus]);

  // Counted across every period on purpose, not just the one on screen: something awaiting
  // approval from last week is exactly what a date filter hides.
  const pendingCount = useMemo(
    () => transactions.filter((tx) => statusOf(tx) === 'pending').length,
    [transactions]
  );

  // Bulk approval acts on what is actually listed, never on the all-time tile count, so
  // the set being approved is always the set on screen.
  const pendingInView = useMemo(
    () => filtered.filter((tx) => statusOf(tx) === 'pending'),
    [filtered]
  );

  const selectedMaterial = useMemo(
    () => materials.find((m) => m._id === filterMaterial),
    [materials, filterMaterial]
  );
  const selectedSupplier = useMemo(
    () => suppliers.find((s) => s._id === filterSupplier),
    [suppliers, filterSupplier]
  );

  // A rejected record never happened, so it does not add to the totals — unless the list
  // is filtered to Rejected, which asks to see exactly those.
  const countedRows = useMemo(
    () => (filterStatus === 'rejected' ? filtered : filtered.filter((tx) => statusOf(tx) !== 'rejected')),
    [filtered, filterStatus]
  );

  const { totalValue, totalWeight } = useMemo(() => {
    if (filterMaterial) {
      let value = 0, weight = 0;
      countedRows.forEach((tx) => {
        const match = tx.items.find((item) => item.material === filterMaterial);
        if (match) { value += match.totalPrice; weight += match.weight; }
      });
      return { totalValue: value, totalWeight: weight };
    }
    return {
      totalValue: countedRows.reduce((sum, tx) => sum + tx.grandTotal, 0),
      totalWeight: null,
    };
  }, [countedRows, filterMaterial]);

  const scopeLabel = useMemo(() => {
    const bits = [
      period === 'today' ? 'today'
        : period === 'month' ? 'this month'
        : period === 'all' ? 'all time'
        : `${customFrom} to ${customTo}`,
    ];
    if (filterYard) bits.push(filterYard);
    if (selectedSupplier) bits.push(selectedSupplier.name);
    if (selectedMaterial) bits.push(selectedMaterial.name);
    return bits.join(' · ');
  }, [period, customFrom, customTo, filterYard, selectedSupplier, selectedMaterial]);

  const approveAll = async () => {
    setApprovingAll(true);
    try {
      const ids = pendingInView.map((tx) => tx._id);
      const { data } = await api.patch('/transactions/approve-many', { ids });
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

  const hasFilters = filterMaterial || filterSupplier || filterYard || filterStatus;

  return (
    <div>
      {/* Filters bar */}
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

          <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
            <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} style={{ width: 140 }}>
              {STATUSES.map((st) => <option key={st.id} value={st.id}>{st.label}</option>)}
            </select>

            <select value={filterYard} onChange={(e) => setFilterYard(e.target.value)} style={{ width: 130 }}>
              <option value="">All Yards</option>
              <option value="hospital">Hospital</option>
              <option value="nayawala">Nayawala</option>
            </select>

            <SearchableSelect
              value={filterSupplier}
              onChange={setFilterSupplier}
              options={suppliers.map((s) => ({ value: s._id, label: s.name }))}
              placeholder="All Suppliers"
              style={{ width: 180 }}
            />

            <SearchableSelect
              value={filterMaterial}
              onChange={setFilterMaterial}
              options={materials.map((m) => ({ value: m._id, label: m.name }))}
              placeholder="All Items"
              style={{ width: 180 }}
            />

            {hasFilters && (
              <button className="btn-ghost btn-sm" onClick={() => { setFilterMaterial(''); setFilterSupplier(''); setFilterYard(''); setFilterStatus(''); }}>
                Clear
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Stats */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginBottom: 20 }}>
        {pendingCount > 0 && (
          <StatCard
            label="Awaiting approval · click to review"
            value={pendingCount}
            color="var(--warning)"
            onClick={() => { setFilterStatus('pending'); setPeriod('all'); }}
            action={isSuperAdmin && (
              <button
                className="btn-primary btn-sm"
                disabled={pendingInView.length === 0}
                title={pendingInView.length === 0 ? 'Nothing pending in this view — widen the period' : undefined}
                onClick={() => setApproveAllOpen(true)}
              >
                Approve all{pendingInView.length ? ` (${pendingInView.length})` : ''}
              </button>
            )}
          />
        )}
        <StatCard label="Transactions" value={filtered.length} color="var(--primary-dark)" />
        <StatCard
          label={filterMaterial ? `Total — ${selectedMaterial?.name}` : filterSupplier ? `Total — ${selectedSupplier?.name}` : 'Total Value'}
          value={totalValue.toLocaleString('en-US', { minimumFractionDigits: 2 })}
          color="var(--primary-dark)"
        />
        {filterMaterial && totalWeight !== null && (
          <StatCard
            label={`Weight — ${selectedMaterial?.name}`}
            value={`${totalWeight.toLocaleString('en-US', { minimumFractionDigits: 2 })} kg`}
            color="var(--warning)"
          />
        )}
      </div>

      {/* Table */}
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{ padding: '14px 20px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ fontSize: 16, fontWeight: 600 }}>
            Purchases
            {filterSupplier && <span style={{ color: 'var(--text-muted)', fontSize: 13, fontWeight: 400, marginLeft: 8 }}>· {selectedSupplier?.name}</span>}
            {filterMaterial && <span style={{ color: 'var(--primary)', fontSize: 13, fontWeight: 400, marginLeft: 8 }}>· {selectedMaterial?.name}</span>}
          </h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ color: 'var(--text-muted)', fontSize: 13 }}>{filtered.length} records</span>
            {filtered.length > 0 && (
              <button
                className="btn-ghost btn-sm"
                onClick={() => exportPurchasesPDF({ filtered, filterMaterial, selectedMaterial, filterSupplier, selectedSupplier, filterYard, period, totalValue, totalWeight })}
              >
                ↓ PDF
              </button>
            )}
            {filtered.length > 0 && (
              <button
                className="btn-ghost btn-sm"
                title="Every item over this period, showing which ones moved"
                onClick={() => exportItemwisePDF({ kind: 'purchase', filtered, materials, subtitle: scopeLabel, includeRejected: filterStatus === 'rejected' })}
              >
                ↓ Item PDF
              </button>
            )}
          </div>
        </div>

        {loading ? (
          <div className="empty-state">Loading...</div>
        ) : filtered.length === 0 ? (
          <div className="empty-state">No purchases found.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th style={{ width: 32 }} />
                <th>Transaction Date</th>
                <th>Recorded Date</th>
                <th>Items</th>
                <th>Supplier</th>
                <th>Yard</th>
                <th>Created By</th>
                <th>Status</th>
                <th style={{ textAlign: 'right' }}>{filterMaterial ? `${selectedMaterial?.name} Amount` : 'Total'}</th>
                {isSuperAdmin && <th style={{ width: 120 }} />}
              </tr>
            </thead>
            <tbody>
              {filtered.map((tx) => {
                const matchedItem = filterMaterial
                  ? tx.items.find((item) => item.material === filterMaterial)
                  : null;
                const displayTotal = matchedItem ? matchedItem.totalPrice : tx.grandTotal;

                return (
                  <React.Fragment key={tx._id}>
                    <tr style={{ cursor: 'pointer' }} onClick={() => toggleExpand(tx._id)}>
                      <td style={{ color: 'var(--text-muted)', fontSize: 12, paddingLeft: 16 }}>
                        {expanded[tx._id] ? '▼' : '▶'}
                      </td>
                      {/* The transaction date is a date the user picked, with no time of day
                          behind it — printing one only ever showed the timezone offset. The
                          recorded date is a real instant, so it keeps its clock time. */}
                      <td style={{ whiteSpace: 'nowrap', color: 'var(--text-muted)', fontSize: 13 }}>
                        {new Date(tx.createdAt).toLocaleDateString()}
                      </td>
                      <td style={{ whiteSpace: 'nowrap', color: 'var(--text-muted)', fontSize: 13 }}>
                        {tx.recordedAt ? (
                          <>
                            {new Date(tx.recordedAt).toLocaleDateString()}{' '}
                            <span style={{ fontSize: 12 }}>
                              {new Date(tx.recordedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                            {localDate(tx.recordedAt) !== localDate(tx.createdAt) && (
                              <span title="Entered on a different day from the transaction date"
                                    style={{ marginLeft: 4, color: 'var(--warning)', fontWeight: 600 }}>•</span>
                            )}
                          </>
                        ) : '—'}
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                          {tx.items.map((item) => (
                            <span
                              key={item.material || item.materialName}
                              className="badge"
                              style={{
                                background: filterMaterial && item.material === filterMaterial ? 'var(--primary-light)' : '#f1f5f9',
                                color: filterMaterial && item.material === filterMaterial ? 'var(--primary-dark)' : 'var(--text)',
                              }}
                            >
                              {item.materialName}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td style={{ color: tx.supplierName ? 'var(--text)' : 'var(--text-muted)' }}>
                        {tx.supplierName || '—'}
                      </td>
                      <td>
                        <span className="badge" style={{ background: tx.yard === 'hospital' ? '#dbeafe' : '#dcfce7', color: tx.yard === 'hospital' ? '#1d4ed8' : '#15803d', textTransform: 'capitalize' }}>
                          {tx.yard || 'hospital'}
                        </span>
                      </td>
                      <td style={{ color: 'var(--text-muted)', fontSize: 13 }}>{tx.createdBy || '—'}</td>
                      <td>
                        <span className="badge" style={
                          statusOf(tx) === 'approved' ? { background: '#dcfce7', color: '#15803d' }
                          : statusOf(tx) === 'rejected' ? { background: 'var(--danger-light)', color: 'var(--danger)' }
                          : { background: '#fef9c3', color: '#a16207' }}>
                          {statusOf(tx) === 'approved' ? 'Approved' : statusOf(tx) === 'rejected' ? 'Rejected' : 'Pending'}
                        </span>
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--primary-dark)', whiteSpace: 'nowrap' }}>
                        {Number(displayTotal).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                        {matchedItem && (
                          <div style={{ fontSize: 11, fontWeight: 400, color: 'var(--text-muted)' }}>
                            {matchedItem.weight} kg · Grand: {Number(tx.grandTotal).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                          </div>
                        )}
                      </td>
                      {isSuperAdmin && (
                        <td onClick={(e) => e.stopPropagation()} style={{ whiteSpace: 'nowrap' }}>
                          {statusOf(tx) === 'pending' ? (
                            <div style={{ display: 'flex', gap: 4 }}>
                              <button className="btn-primary btn-sm" onClick={() => handleApprove(tx._id)}>Approve</button>
                              <button className="btn-danger btn-sm" onClick={() => handleReject(tx._id)}>Reject</button>
                            </div>
                          ) : statusOf(tx) === 'rejected' ? (
                            <div style={{ display: 'flex', gap: 4 }}>
                              <button className="btn-ghost btn-sm" onClick={() => handleApprove(tx._id)}>Approve</button>
                              <button className="btn-danger btn-sm" onClick={() => handleDelete(tx._id)}>Delete</button>
                            </div>
                          ) : (
                            <button className="btn-danger btn-sm" onClick={() => handleDelete(tx._id)}>Delete</button>
                          )}
                        </td>
                      )}
                    </tr>

                    {expanded[tx._id] && (
                      <tr>
                        <td colSpan={isSuperAdmin ? 10 : 9} style={{ padding: 0, background: '#f8fafc' }}>
                          <div style={{ padding: '12px 20px 12px 48px' }}>
                            <table style={{ width: '100%' }}>
                              <thead>
                                <tr>
                                  <th style={{ background: 'transparent', padding: '6px 8px', fontSize: 11 }}>Material</th>
                                  <th style={{ background: 'transparent', padding: '6px 8px', fontSize: 11 }}>Weight</th>
                                  <th style={{ background: 'transparent', padding: '6px 8px', fontSize: 11 }}>Today's Price</th>
                                  <th style={{ background: 'transparent', padding: '6px 8px', fontSize: 11 }}>Avg Price</th>
                                  <th style={{ background: 'transparent', padding: '6px 8px', fontSize: 11, textAlign: 'right' }}>Amount</th>
                                </tr>
                              </thead>
                              <tbody>
                                {tx.items.map((item) => (
                                  <tr
                                    key={item.material || item.materialName}
                                    style={{ background: filterMaterial && item.material === filterMaterial ? '#f0fdf4' : 'transparent' }}
                                  >
                                    <td style={{ padding: '6px 8px', fontWeight: 500, borderBottom: 'none' }}>{item.materialName}</td>
                                    <td style={{ padding: '6px 8px', color: 'var(--text-muted)', borderBottom: 'none' }}>{item.weight} kg</td>
                                    <td style={{ padding: '6px 8px', color: 'var(--text-muted)', borderBottom: 'none' }}>
                                      {Number(item.pricePerKg).toLocaleString('en-US', { minimumFractionDigits: 2 })} / kg
                                    </td>
                                    <td style={{ padding: '6px 8px', color: 'var(--text-muted)', borderBottom: 'none' }}>
                                      {item.weight ? (item.totalPrice / item.weight).toLocaleString('en-US', { minimumFractionDigits: 2 }) : '—'} / kg
                                    </td>
                                    <td style={{ padding: '6px 8px', textAlign: 'right', fontWeight: 600, color: 'var(--primary-dark)', borderBottom: 'none' }}>
                                      {Number(item.totalPrice).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {approveAllOpen && (
        <ApproveAllDialog
          rows={pendingInView}
          scope={scopeLabel}
          noun="purchase"
          partyKey="supplierName"
          busy={approvingAll}
          onConfirm={approveAll}
          onCancel={() => setApproveAllOpen(false)}
        />
      )}
    </div>
  );
}

function StatCard({ label, value, color, onClick, action }) {
  return (
    <div
      className="card"
      style={{ padding: '16px 20px', cursor: onClick ? 'pointer' : undefined }}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } } : undefined}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 22, fontWeight: 700, color }}>{value}</div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>{label}</div>
        </div>
        {action && (
          <div style={{ flex: '0 0 auto' }} onClick={(e) => e.stopPropagation()}>{action}</div>
        )}
      </div>
    </div>
  );
}
