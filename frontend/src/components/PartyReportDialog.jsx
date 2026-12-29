import { useState, useEffect, useMemo } from 'react';
import api from '../api/index.js';
import SearchableSelect from './SearchableSelect.jsx';
import { exportSectionsPDF } from '../utils/pdf.js';
import { fmtKg, fmtRs, fmtRate } from '../utils/numbers.js';

// Reports for the Suppliers and Customers tabs: a month or a whole year, for everyone
// (the default) or one supplier / customer. Shown on screen and downloadable as a PDF.
//
//   everyone:  one line per supplier with purchases, kg and Rs for the period
//   one:       an item-by-item breakdown, plus month by month for a year, or every
//              purchase for a month
//
// Rejected records never happened, so they are left out. Pending ones count, as on the
// rest of the app.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const KIND = {
  supplier: { endpoint: '/transactions', field: 'supplier', nameField: 'supplierName', one: 'supplier', many: 'suppliers', Many: 'Suppliers', record: 'Purchases', amount: 'Paid (Rs)' },
  customer: { endpoint: '/sales', field: 'customer', nameField: 'customerName', one: 'customer', many: 'customers', Many: 'Customers', record: 'Sales', amount: 'Received (Rs)' },
};

export default function PartyReportDialog({ kind, parties, onClose }) {
  const k = KIND[kind];
  const now = new Date();
  const [mode, setMode] = useState('month'); // 'month' | 'year'
  const [month, setMonth] = useState(now.getMonth());
  const [year, setYear] = useState(now.getFullYear());
  const [partyId, setPartyId] = useState(''); // '' = everyone
  const [records, setRecords] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get(k.endpoint)
      .then(({ data }) => setRecords(data.filter((r) => r.status !== 'rejected')))
      .catch((err) => setError(err.response?.data?.message || 'Could not load the records'));
  }, [k.endpoint]);

  const years = useMemo(() => {
    const ys = new Set([now.getFullYear()]);
    (records || []).forEach((r) => ys.add(new Date(r.createdAt).getFullYear()));
    return [...ys].sort((a, b) => b - a);
  }, [records]); // eslint-disable-line react-hooks/exhaustive-deps

  const idOf = (r) => String(r[k.field]?._id || r[k.field] || '');
  const nameOf = (r) => r[k.field]?.name || r[k.nameField] || '—';
  const party = parties.find((p) => p._id === partyId);
  const periodLabel = mode === 'month' ? `${MONTHS[month]} ${year}` : `${year}`;

  const inPeriod = useMemo(() => (records || []).filter((r) => {
    const d = new Date(r.createdAt);
    if (d.getFullYear() !== year) return false;
    if (mode === 'month' && d.getMonth() !== month) return false;
    return !partyId || idOf(r) === partyId;
  }), [records, mode, month, year, partyId]); // eslint-disable-line react-hooks/exhaustive-deps

  const weightOf = (r) => r.items.reduce((s, i) => s + (i.weight || 0), 0);
  const totals = useMemo(() => ({
    count: inPeriod.length,
    weight: inPeriod.reduce((s, r) => s + weightOf(r), 0),
    amount: inPeriod.reduce((s, r) => s + (r.grandTotal || 0), 0),
  }), [inPeriod]);

  // Everyone: one row per supplier/customer, biggest first.
  const byParty = useMemo(() => {
    const m = new Map();
    inPeriod.forEach((r) => {
      const key = idOf(r) || `name:${nameOf(r)}`;
      if (!m.has(key)) m.set(key, { name: nameOf(r), count: 0, weight: 0, amount: 0 });
      const row = m.get(key);
      row.count += 1;
      row.weight += weightOf(r);
      row.amount += r.grandTotal || 0;
    });
    return [...m.values()].sort((a, b) => b.amount - a.amount);
  }, [inPeriod]); // eslint-disable-line react-hooks/exhaustive-deps

  // One: item by item.
  const byItem = useMemo(() => {
    const m = new Map();
    inPeriod.forEach((r) => r.items.forEach((i) => {
      if (!m.has(i.materialName)) m.set(i.materialName, { name: i.materialName, count: 0, weight: 0, amount: 0 });
      const row = m.get(i.materialName);
      row.count += 1;
      row.weight += i.weight || 0;
      row.amount += i.totalPrice || 0;
    }));
    return [...m.values()].sort((a, b) => b.amount - a.amount);
  }, [inPeriod]);

  // One, for a year: month by month.
  const byMonth = useMemo(() => MONTHS.map((name, i) => {
    const rs = inPeriod.filter((r) => new Date(r.createdAt).getMonth() === i);
    return { name, count: rs.length, weight: rs.reduce((s, r) => s + weightOf(r), 0), amount: rs.reduce((s, r) => s + (r.grandTotal || 0), 0) };
  }), [inPeriod]); // eslint-disable-line react-hooks/exhaustive-deps

  const rate = (r) => (r.weight > 0 ? fmtRate(r.amount / r.weight) : '—');

  // Built once, used for both the screen and the PDF.
  const sections = useMemo(() => {
    const foot = (label) => [label, String(totals.count), fmtKg(totals.weight), fmtRs(totals.amount)];
    if (!partyId) {
      return [{
        title: `${k.Many}`,
        head: [k.Many.slice(0, -1), k.record, 'Weight (kg)', k.amount],
        body: byParty.map((r) => [r.name, String(r.count), fmtKg(r.weight), fmtRs(r.amount)]),
        foot: foot('Total'),
        right: [1, 2, 3],
      }];
    }
    const out = [];
    if (mode === 'year') {
      out.push({
        title: 'Month by month',
        head: ['Month', k.record, 'Weight (kg)', k.amount],
        body: byMonth.map((r) => [r.name, String(r.count), fmtKg(r.weight), fmtRs(r.amount)]),
        foot: foot('Total'),
        right: [1, 2, 3],
      });
    }
    out.push({
      title: 'Item by item',
      head: ['Item', 'Times', 'Weight (kg)', 'Avg (Rs/kg)', k.amount],
      body: byItem.map((r) => [r.name, String(r.count), fmtKg(r.weight), rate(r), fmtRs(r.amount)]),
      foot: ['Total', '', fmtKg(totals.weight), totals.weight > 0 ? fmtRate(totals.amount / totals.weight) : '—', fmtRs(totals.amount)],
      right: [1, 2, 3, 4],
    });
    if (mode === 'month') {
      out.push({
        title: k.record,
        head: ['Date', 'Items', 'Weight (kg)', k.amount],
        body: [...inPeriod].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt)).map((r) => [
          new Date(r.createdAt).toLocaleDateString(),
          r.items.map((i) => i.materialName).join(', '),
          fmtKg(weightOf(r)),
          fmtRs(r.grandTotal),
        ]),
        foot: foot('Total'),
        right: [2, 3],
      });
    }
    return out;
  }, [partyId, mode, byParty, byMonth, byItem, inPeriod, totals]); // eslint-disable-line react-hooks/exhaustive-deps

  const title = `${k.Many.slice(0, -1)} Report — ${party ? party.name : `All ${k.many}`}`;
  const download = () => exportSectionsPDF({
    title,
    subtitle: `${periodLabel}${party?.phone ? `  ·  ${party.phone}` : ''}`,
    stats: [
      { label: k.record, value: totals.count },
      { label: 'Weight', value: `${fmtKg(totals.weight)} kg` },
      { label: k.amount, value: fmtRs(totals.amount) },
    ],
    sections,
    filename: `${kind}-report-${(party?.name || `all-${k.many}`).toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${periodLabel.toLowerCase().replace(/\s+/g, '-')}.pdf`,
  });

  const toggle = (id, label) => (
    <button
      type="button"
      onClick={() => setMode(id)}
      style={{
        flex: 1, padding: '6px 0', fontSize: 13, borderRadius: 6, cursor: 'pointer',
        fontWeight: mode === id ? 600 : 400,
        background: mode === id ? 'var(--primary)' : 'transparent',
        color: mode === id ? 'white' : 'var(--text-muted)',
        border: mode === id ? '1px solid var(--primary)' : '1px solid var(--border)',
      }}
    >
      {label}
    </button>
  );

  return (
    <div
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 999, padding: 12 }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="card" style={{ width: 760, maxWidth: '100%', maxHeight: '90vh', overflowY: 'auto', boxShadow: 'var(--shadow-md)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h2 style={{ fontSize: 17, fontWeight: 700 }}>{k.Many.slice(0, -1)} Reports</h2>
          <button className="btn-ghost btn-sm" onClick={onClose} aria-label="Close">×</button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginBottom: 14 }}>
          <div>
            <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)' }}>Report for</label>
            <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
              {toggle('month', 'Month')}
              {toggle('year', 'Year')}
            </div>
          </div>
          <div>
            <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)' }}>Period</label>
            <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
              {mode === 'month' && (
                <select value={month} onChange={(e) => setMonth(Number(e.target.value))}>
                  {MONTHS.map((m, i) => <option key={m} value={i}>{m}</option>)}
                </select>
              )}
              <select value={year} onChange={(e) => setYear(Number(e.target.value))}>
                {years.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)' }}>{k.Many.slice(0, -1)}</label>
            <div style={{ marginTop: 4 }}>
              <SearchableSelect
                value={partyId}
                onChange={setPartyId}
                placeholder={`All ${k.many}`}
                options={parties.map((p) => ({ value: p._id, label: p.name }))}
              />
            </div>
          </div>
        </div>

        {error ? (
          <p className="error-msg">{error}</p>
        ) : !records ? (
          <div className="empty-state">Loading…</div>
        ) : (
          <>
            <div className="stat-grid" style={{ marginBottom: 14 }}>
              <div className="card" style={{ padding: '12px 16px', background: 'var(--bg)' }}>
                <div style={{ fontSize: 20, fontWeight: 700 }}>{totals.count}</div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{k.record} · {periodLabel}</div>
              </div>
              <div className="card" style={{ padding: '12px 16px', background: 'var(--bg)' }}>
                <div style={{ fontSize: 20, fontWeight: 700 }}>{fmtKg(totals.weight)} kg</div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Weight</div>
              </div>
              <div className="card" style={{ padding: '12px 16px', background: 'var(--bg)' }}>
                <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--primary-dark)' }}>{fmtRs(totals.amount)}</div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{k.amount}</div>
              </div>
            </div>

            {totals.count === 0 ? (
              <div className="empty-state">Nothing in {periodLabel}{party ? ` for ${party.name}` : ''}.</div>
            ) : sections.map((s) => (
              <div key={s.title} style={{ marginBottom: 16 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--primary-dark)', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 6 }}>{s.title}</div>
                <div style={{ border: '1px solid var(--border)', borderRadius: 8, overflowX: 'auto' }}>
                  <table>
                    <thead>
                      <tr>{s.head.map((h, i) => <th key={h} style={s.right.includes(i) ? { textAlign: 'right' } : undefined}>{h}</th>)}</tr>
                    </thead>
                    <tbody>
                      {s.body.map((row, r) => (
                        <tr key={r}>{row.map((v, i) => <td key={i} style={s.right.includes(i) ? { textAlign: 'right', whiteSpace: 'nowrap' } : undefined}>{v}</td>)}</tr>
                      ))}
                    </tbody>
                    {s.foot && (
                      <tfoot>
                        <tr style={{ background: '#f8fafc' }}>
                          {s.foot.map((v, i) => <td key={i} style={{ fontWeight: 700, ...(s.right.includes(i) ? { textAlign: 'right', whiteSpace: 'nowrap' } : {}) }}>{v}</td>)}
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </div>
            ))}

            <button className="btn-primary" style={{ width: '100%' }} onClick={download} disabled={totals.count === 0}>
              ↓ Download PDF
            </button>
          </>
        )}
      </div>
    </div>
  );
}
