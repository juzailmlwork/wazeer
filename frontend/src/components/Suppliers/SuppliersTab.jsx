import { useState, useEffect, useMemo } from 'react';
import api from '../../api/index.js';
import { useAuth } from '../../context/AuthContext.jsx';
import useIsNarrow from '../../hooks/useIsNarrow.js';
import PartyReportDialog from '../PartyReportDialog.jsx';
import { exportSupplierPDF } from '../../utils/pdf.js';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export default function SuppliersTab() {
  const { isSuperAdmin } = useAuth();
  const [suppliers, setSuppliers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ name: '', phone: '' });
  const [editId, setEditId] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [detailSupplier, setDetailSupplier] = useState(null);
  // On a phone the form is a dialog behind an Add button instead of a permanent pane,
  // so the list is the first thing on screen. 900px matches where .split stops being
  // two columns.
  const narrow = useIsNarrow(900);
  const [formOpen, setFormOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [reportOpen, setReportOpen] = useState(false);

  useEffect(() => { fetchSuppliers(); }, []);

  // Name or phone, case- and space-insensitive. Phone is matched on digits alone so a
  // number saved as "077 123 4567" is still found by typing 0771234567.
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return suppliers;
    const digits = q.replace(/\D/g, '');
    return suppliers.filter((s) =>
      (s.name || '').toLowerCase().includes(q) ||
      (digits && String(s.phone || '').replace(/\D/g, '').includes(digits))
    );
  }, [suppliers, search]);

  const fetchSuppliers = async () => {
    try {
      const { data } = await api.get('/suppliers');
      setSuppliers(data);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      if (editId) {
        const { data } = await api.put(`/suppliers/${editId}`, form);
        setSuppliers(suppliers.map((s) => (s._id === editId ? data : s)));
      } else {
        const { data } = await api.post('/suppliers', form);
        setSuppliers([...suppliers, data].sort((a, b) => a.name.localeCompare(b.name)));
      }
      setForm({ name: '', phone: '' });
      setEditId(null);
      setFormOpen(false);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const closeForm = () => {
    setEditId(null);
    setForm({ name: '', phone: '' });
    setError('');
    setFormOpen(false);
  };

  const openAddForm = () => {
    setEditId(null);
    setForm({ name: '', phone: '' });
    setError('');
    setFormOpen(true);
  };

  const handleEdit = (s) => {
    setFormOpen(true);
    setEditId(s._id);
    setForm({ name: s.name, phone: s.phone || '' });
    setError('');
  };

  const handleDelete = async (id) => {
    if (!confirm('Delete this supplier?')) return;
    try {
      await api.delete(`/suppliers/${id}`);
      setSuppliers(suppliers.filter((s) => s._id !== id));
    } catch (err) {
      alert(err.response?.data?.message || 'Failed to delete');
    }
  };

  const formFields = (
    <>
      <h2 style={{ fontSize: 16, fontWeight: 600, marginBottom: 16 }}>
            {editId ? 'Edit Supplier' : 'Add Supplier'}
          </h2>
          <form onSubmit={handleSubmit}>
            <div className="form-group" style={{ marginBottom: 12 }}>
              <label>Name</label>
              <input
                type="text"
                placeholder="Supplier name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                required
              />
            </div>
            <div className="form-group" style={{ marginBottom: 16 }}>
              <label>Phone <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>(optional)</span></label>
              <input
                type="tel"
                placeholder="+1 234 567 8900"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
              />
            </div>
            {error && <p className="error-msg" style={{ marginBottom: 10 }}>{error}</p>}
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="submit" className="btn-primary" style={{ flex: 1 }} disabled={saving}>
                {saving ? 'Saving...' : editId ? 'Update' : 'Add Supplier'}
              </button>
              {(editId || narrow) && (
                <button type="button" className="btn-ghost" onClick={closeForm}>
                  Cancel
                </button>
              )}
            </div>
      </form>
    </>
  );

  return (
    <>
      {/* Two panes on a desktop; on a phone just the list, with the form behind Add. */}
      <div className={narrow ? undefined : 'split'} style={narrow ? undefined : { '--split-col': '320px' }}>
        {!narrow && <div className="card">{formFields}</div>}

        {/* Table */}
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <h2 style={{ fontSize: 16, fontWeight: 600 }}>Suppliers</h2>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <button className="btn-ghost btn-sm" onClick={() => setReportOpen(true)} style={{ whiteSpace: 'nowrap' }}>📄 Reports</button>
              <input
                type="search"
                placeholder="Search name or phone"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                style={{ width: 200, padding: '5px 10px', fontSize: 13 }}
              />
              <span style={{ color: 'var(--text-muted)', fontSize: 13, whiteSpace: 'nowrap' }}>
                {search.trim() ? `${visible.length} of ${suppliers.length}` : `${suppliers.length} suppliers`}
              </span>
              {narrow && (
                <button className="btn-primary btn-sm" onClick={openAddForm}>+ Add</button>
              )}
            </div>
          </div>
          {loading ? (
            <div className="empty-state">Loading...</div>
          ) : suppliers.length === 0 ? (
            <div className="empty-state">No suppliers yet. Add one!</div>
          ) : visible.length === 0 ? (
            <div className="empty-state">No supplier matches “{search.trim()}”.</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Phone</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((s) => (
                  <tr key={s._id}>
                    <td style={{ fontWeight: 500 }}>{s.name}</td>
                    <td style={{ color: 'var(--text-muted)' }}>{s.phone || '—'}</td>
                    <td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button className="btn-ghost btn-sm" onClick={() => setDetailSupplier(s)}>
                          Details
                        </button>
                        <button className="btn-ghost btn-sm" onClick={() => handleEdit(s)}>Edit</button>
                        {isSuperAdmin && (
                          <button className="btn-danger btn-sm" onClick={() => handleDelete(s._id)}>Delete</button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Detail Modal */}
      {narrow && formOpen && (
        <div
          style={{
            position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex',
            alignItems: 'center', justifyContent: 'center', zIndex: 999, padding: 12,
          }}
          onClick={(e) => e.target === e.currentTarget && closeForm()}
        >
          <div className="card" style={{ width: 360, boxShadow: 'var(--shadow-md)', maxHeight: '88vh', overflowY: 'auto' }}>
            {formFields}
          </div>
        </div>
      )}

      {detailSupplier && (
        <SupplierDetailModal
          supplier={detailSupplier}
          onClose={() => setDetailSupplier(null)}
        />
      )}

      {reportOpen && (
        <PartyReportDialog kind="supplier" parties={suppliers} onClose={() => setReportOpen(false)} />
      )}
    </>
  );
}

function SupplierDetailModal({ supplier, onClose }) {
  const now = new Date();
  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedYear, setSelectedYear] = useState(now.getFullYear());
  const [selectedMonth, setSelectedMonth] = useState(now.getMonth()); // 0-indexed

  useEffect(() => {
    api.get(`/transactions?supplier=${supplier._id}`)
      .then(({ data }) => setTransactions(data))
      .finally(() => setLoading(false));
  }, [supplier._id]);

  const monthsWithData = useMemo(() => (
    [...new Set(
      transactions.map((tx) => {
        const d = new Date(tx.createdAt);
        return `${d.getFullYear()}-${d.getMonth()}`;
      })
    )].map((key) => {
      const [y, m] = key.split('-');
      return { year: Number(y), month: Number(m) };
    }).sort((a, b) => b.year - a.year || b.month - a.month)
  ), [transactions]);

  const years = useMemo(
    () => [...new Set(monthsWithData.map((m) => m.year))],
    [monthsWithData]
  );

  const monthTxs = useMemo(
    () => transactions.filter((tx) => {
      const d = new Date(tx.createdAt);
      return d.getFullYear() === selectedYear && d.getMonth() === selectedMonth;
    }),
    [transactions, selectedYear, selectedMonth]
  );

  const { itemRows, monthGrandTotal, monthGrandWeight } = useMemo(() => {
    const itemMap = {};
    monthTxs.forEach((tx) => {
      tx.items.forEach((item) => {
        const key = item.materialName;
        if (!itemMap[key]) itemMap[key] = { name: key, totalWeight: 0, totalAmount: 0, count: 0 };
        itemMap[key].totalWeight += item.weight || 0;
        itemMap[key].totalAmount += item.totalPrice || 0;
        itemMap[key].count += 1;
      });
    });
    const rows = Object.values(itemMap).sort((a, b) => b.totalAmount - a.totalAmount);
    return {
      itemRows: rows,
      monthGrandTotal: rows.reduce((sum, r) => sum + r.totalAmount, 0),
      monthGrandWeight: rows.reduce((sum, r) => sum + r.totalWeight, 0),
    };
  }, [monthTxs]);

  return (
    <div
      style={{
        position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 999,
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div style={{
        background: 'white', borderRadius: 12, width: '100%', maxWidth: 680,
        maxHeight: '85vh', display: 'flex', flexDirection: 'column',
        boxShadow: '0 20px 60px rgba(0,0,0,0.2)',
      }}>
        {/* Header */}
        <div style={{ padding: '20px 24px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h2 style={{ fontSize: 18, fontWeight: 700 }}>{supplier.name}</h2>
            {supplier.phone && <p style={{ color: 'var(--text-muted)', fontSize: 13, marginTop: 2 }}>{supplier.phone}</p>}
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {monthTxs.length > 0 && (
              <button
                className="btn-ghost btn-sm"
                onClick={() => exportSupplierPDF({ supplier, itemRows, monthGrandTotal, monthGrandWeight, monthTxs, selectedMonth, selectedYear })}
              >
                ↓ PDF
              </button>
            )}
            <button onClick={onClose} style={{ background: 'none', border: 'none', fontSize: 22, cursor: 'pointer', color: 'var(--text-muted)', padding: '0 4px' }}>×</button>
          </div>
        </div>

        {/* Month picker */}
        <div style={{ padding: '14px 24px', borderBottom: '1px solid var(--border)', display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ fontWeight: 500, fontSize: 13, color: 'var(--text-muted)' }}>Month:</span>

          {years.length > 1 && (
            <select value={selectedYear} onChange={(e) => setSelectedYear(Number(e.target.value))} style={{ width: 100 }}>
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          )}

          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            {MONTH_NAMES.map((name, idx) => {
              const hasData = monthsWithData.some((m) => m.year === selectedYear && m.month === idx);
              const isSelected = selectedMonth === idx;
              return (
                <button
                  key={idx}
                  onClick={() => setSelectedMonth(idx)}
                  style={{
                    padding: '4px 10px', borderRadius: 6, fontSize: 12,
                    fontWeight: isSelected ? 600 : 400,
                    background: isSelected ? 'var(--primary)' : hasData ? 'var(--primary-light)' : 'transparent',
                    color: isSelected ? 'white' : hasData ? 'var(--primary-dark)' : 'var(--text-muted)',
                    border: isSelected ? 'none' : `1px solid ${hasData ? 'var(--primary-light)' : 'var(--border)'}`,
                    cursor: 'pointer',
                    opacity: hasData || isSelected ? 1 : 0.4,
                  }}
                >
                  {name}
                </button>
              );
            })}
          </div>
        </div>

        {/* Content */}
        <div style={{ flex: 1, overflow: 'auto', padding: '20px 24px' }}>
          {loading ? (
            <div className="empty-state">Loading...</div>
          ) : monthTxs.length === 0 ? (
            <div className="empty-state">
              No purchases from {supplier.name} in {MONTH_NAMES[selectedMonth]} {selectedYear}.
            </div>
          ) : (
            <>
              {/* Month summary */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 12, marginBottom: 20 }}>
                <div style={{ background: 'var(--bg)', borderRadius: 8, padding: '12px 16px' }}>
                  <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--primary-dark)' }}>{monthTxs.length}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>Transactions</div>
                </div>
                <div style={{ background: 'var(--bg)', borderRadius: 8, padding: '12px 16px' }}>
                  <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--primary-dark)' }}>
                    {monthGrandWeight.toLocaleString('en-US', { minimumFractionDigits: 2 })} kg
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>Total Weight</div>
                </div>
                <div style={{ background: 'var(--bg)', borderRadius: 8, padding: '12px 16px' }}>
                  <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--primary-dark)' }}>
                    {monthGrandTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>Total Paid</div>
                </div>
              </div>

              {/* Item breakdown table */}
              <h3 style={{ fontSize: 12, fontWeight: 600, marginBottom: 10, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Breakdown by Item — {MONTH_NAMES[selectedMonth]} {selectedYear}
              </h3>
              <table>
                <thead>
                  <tr>
                    <th>Item</th>
                    <th style={{ textAlign: 'right' }}>Transactions</th>
                    <th style={{ textAlign: 'right' }}>Total Weight</th>
                    <th style={{ textAlign: 'right' }}>Total Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {itemRows.map((row) => (
                    <tr key={row.name}>
                      <td style={{ fontWeight: 500 }}>{row.name}</td>
                      <td style={{ textAlign: 'right', color: 'var(--text-muted)' }}>{row.count}</td>
                      <td style={{ textAlign: 'right', color: 'var(--text-muted)' }}>
                        {row.totalWeight.toLocaleString('en-US', { minimumFractionDigits: 2 })} kg
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--primary-dark)' }}>
                        {row.totalAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr style={{ borderTop: '2px solid var(--border)' }}>
                    <td style={{ fontWeight: 700, paddingTop: 8 }}>Total</td>
                    <td />
                    <td style={{ textAlign: 'right', fontWeight: 700, paddingTop: 8 }}>
                      {monthGrandWeight.toLocaleString('en-US', { minimumFractionDigits: 2 })} kg
                    </td>
                    <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--primary-dark)', paddingTop: 8 }}>
                      {monthGrandTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
