import { useState, useEffect, useMemo, useRef } from 'react';
import api from '../../api/index.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { exportStockMovementPDF } from '../../utils/pdf.js';

// The stock table carries eleven columns, which is more than most people want in front
// of them at once. Each one can be hidden except the item name, which is what identifies
// the row. The choice is a per-browser preference, so it lives in localStorage.
const STOCK_COLUMNS = [
  { id: 'beginningStock', label: 'Beginning Stock (kg)' },
  // Each side reads weight, money, then the rate those two give, next to each other.
  { id: 'monthPurchases', label: 'Purchases (kg)' },
  { id: 'purchaseValue', label: 'Purchased (Rs)' },
  { id: 'avgPurchasePrice', label: 'Avg Purchase (Rs/kg)' },
  { id: 'monthSales', label: 'Sales (kg)' },
  { id: 'saleValue', label: 'Sales (Rs)' },
  { id: 'avgSalePrice', label: 'Avg Sale (Rs/kg)' },
  // The month's difference, always sales minus purchases: in kg, in Rs, and the average
  // of the two (the Rs difference divided by the kg difference).
  { id: 'monthDiffWeight', label: 'Month Difference (kg)' },
  { id: 'monthDiffValue', label: 'Month Difference (Rs)' },
  { id: 'avgDiff', label: 'Avg Month Difference (Rs/kg)' },
  { id: 'remaining', label: 'Calculated Closing (kg)' },
  // Closing stock valued at the month's average difference rate.
  { id: 'remainingValue', label: 'Calculated Closing (Rs)' },
  { id: 'realClosing', label: 'Real Closing Stock (kg)' },
  { id: 'realClosingValue', label: 'Real Closing Stock (Rs)' },
  { id: 'difference', label: 'Closing Difference (kg)' },
  { id: 'differenceValue', label: 'Closing Difference (Rs)' },
];

const COLUMN_PREF_KEY = 'stockHiddenColumns';

// Storage can throw or come back empty in a private window, and an unreadable preference
// must not take the table with it.
function loadHiddenColumns() {
  try {
    const raw = localStorage.getItem(COLUMN_PREF_KEY);
    const ids = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(ids)) return [];
    // Drop anything that is no longer a column, so a renamed one cannot hide forever.
    return ids.filter((id) => STOCK_COLUMNS.some((c) => c.id === id));
  } catch {
    return [];
  }
}

// What each column means and, for the calculated ones, how it is worked out. Shown in
// the Equations section above the table. Keep in step with stockData below.
const EQUATIONS = [
  { col: 'Beginning Stock (kg)', meaning: 'Stock at the start of the month.', formula: "Last month's Real Closing Stock if it was set; otherwise all purchases (kg) − all sales (kg) before this month, never below 0" },
  { col: 'Purchases (kg)', meaning: 'Weight bought this month.' },
  { col: 'Purchased (Rs)', meaning: 'Money paid for those purchases.' },
  { col: 'Avg Purchase (Rs/kg)', meaning: 'Average rate paid per kg.', formula: 'Purchased (Rs) ÷ Purchases (kg)' },
  { col: 'Sales (kg)', meaning: 'Weight sold this month.' },
  { col: 'Sales (Rs)', meaning: 'Money received for those sales.' },
  { col: 'Avg Sale (Rs/kg)', meaning: 'Average rate received per kg.', formula: 'Sales (Rs) ÷ Sales (kg)' },
  { col: 'Month Difference (kg)', meaning: 'How much more was sold than bought. Minus means stock built up.', formula: 'Sales (kg) − Purchases (kg)' },
  { col: 'Month Difference (Rs)', meaning: 'How much more money came in from sales than went out on purchases.', formula: 'Sales (Rs) − Purchased (Rs)' },
  { col: 'Avg Month Difference (Rs/kg)', meaning: 'The Rs difference per kg of difference. Blank when the kg difference is 0.', formula: 'Month Difference (Rs) ÷ Month Difference (kg)' },
  { col: 'Calculated Closing (kg)', meaning: 'What should be left at month end, by the records.', formula: 'Beginning Stock + Purchases (kg) − Sales (kg)' },
  { col: 'Calculated Closing (Rs)', meaning: 'Calculated closing stock valued at the average month difference rate. Blank when that rate is blank.', formula: 'Calculated Closing (kg) × Avg Month Difference (Rs/kg)' },
  { col: 'Real Closing Stock (kg)', meaning: 'What was actually counted at month end, entered by a super admin.' },
  { col: 'Real Closing Stock (Rs)', meaning: 'Counted closing stock valued at the average month difference rate. Blank until a count is entered or when the rate is blank.', formula: 'Real Closing Stock (kg) × Avg Month Difference (Rs/kg)' },
  { col: 'Closing Difference (kg)', meaning: 'Gap between the count and the records. Minus means less stock than expected.', formula: 'Real Closing Stock − Calculated Closing' },
  { col: 'Closing Difference (Rs)', meaning: 'That gap valued at the average month difference rate. Blank until a count is entered or when the rate is blank.', formula: 'Closing Difference (kg) × Avg Month Difference (Rs/kg)' },
];

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const fmt = (n) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const pad = (n) => String(n).padStart(2, '0');
const localDate = (d) => {
  const dt = new Date(d);
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
};
const monthRange = (month, year) => ({
  from: `${year}-${pad(month + 1)}-01`,
  to: `${year}-${pad(month + 1)}-${pad(new Date(year, month + 1, 0).getDate())}`,
});
const YARDS = [
  { id: '', label: 'All Yards' },
  { id: 'hospital', label: 'Hospital' },
  { id: 'nayawala', label: 'Nayawala' },
];
// Records from before yards existed count as hospital, as in the other tabs.
const inYard = (r, yard) => !yard || (r.yard || 'hospital') === yard;

// A rejected purchase or sale never happened, so it must not reach the figures here.
// Anything without a status predates rejection and is treated as pending, which — as
// before — does still count.
const counted = (r) => (r.status || 'pending') !== 'rejected';

export default function StockTab() {
  const { isSuperAdmin } = useAuth();
  const now = new Date();
  const [month, setMonth] = useState(now.getMonth());
  const [year, setYear] = useState(now.getFullYear());
  const [transactions, setTransactions] = useState([]);
  const [sales, setSales] = useState([]);
  const [materials, setMaterials] = useState([]);
  const [loading, setLoading] = useState(true);

  // { [materialName]: value } for the selected month and previous month
  const [closingStocks, setClosingStocks] = useState({});
  const [prevClosingStocks, setPrevClosingStocks] = useState({});
  const [lastUpdated, setLastUpdated] = useState(null);

  // Inline edit state
  const [editing, setEditing] = useState(null); // { name, value }
  const [saving, setSaving] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => {
    Promise.all([api.get('/transactions'), api.get('/sales'), api.get('/materials')])
      .then(([txRes, saleRes, matRes]) => {
        setTransactions(txRes.data);
        setSales(saleRes.data);
        setMaterials(matRes.data);
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const prevMonth = month === 0 ? 11 : month - 1;
    const prevYear = month === 0 ? year - 1 : year;
    Promise.all([
      api.get('/closing-stock', { params: { month, year } }),
      api.get('/closing-stock', { params: { month: prevMonth, year: prevYear } }),
    ]).then(([currRes, prevRes]) => {
      const curr = {};
      let latest = null;
      currRes.data.forEach((r) => {
        curr[r.materialName] = r.value;
        const t = new Date(r.updatedAt);
        if (!latest || t > latest) latest = t;
      });
      setClosingStocks(curr);
      setLastUpdated(latest);
      const prev = {};
      prevRes.data.forEach((r) => { prev[r.materialName] = r.value; });
      setPrevClosingStocks(prev);
    });
  }, [month, year]);

  useEffect(() => {
    if (editing && inputRef.current) inputRef.current.focus();
  }, [editing]);

  const stockData = useMemo(() => {
    const monthStart = new Date(year, month, 1);
    const monthEnd = new Date(year, month + 1, 1);

    const prevPurchases = {};
    const thisPurchases = {};
    const prevSales = {};
    const thisSales = {};

    // Money is tracked beside weight so the table can show what a month's movement was
    // worth, and the average rate actually achieved rather than any list price.
    const thisPurchaseValue = {};
    const thisSaleValue = {};

    for (const tx of transactions) {
      if (!counted(tx)) continue;
      const d = new Date(tx.createdAt);
      const inMonth = d >= monthStart && d < monthEnd;
      const bucket = d < monthStart ? prevPurchases : inMonth ? thisPurchases : null;
      if (!bucket) continue;
      for (const item of tx.items) {
        if (!item.materialName) continue;
        bucket[item.materialName] = (bucket[item.materialName] || 0) + (item.weight || 0);
        if (inMonth) {
          thisPurchaseValue[item.materialName] =
            (thisPurchaseValue[item.materialName] || 0) + (item.totalPrice || 0);
        }
      }
    }

    for (const s of sales) {
      if (!counted(s)) continue;
      const d = new Date(s.createdAt);
      const inMonth = d >= monthStart && d < monthEnd;
      const bucket = d < monthStart ? prevSales : inMonth ? thisSales : null;
      if (!bucket) continue;
      for (const item of s.items) {
        if (!item.materialName) continue;
        bucket[item.materialName] = (bucket[item.materialName] || 0) + (item.weight || 0);
        if (inMonth) {
          thisSaleValue[item.materialName] =
            (thisSaleValue[item.materialName] || 0) + (item.totalPrice || 0);
        }
      }
    }

    const allMaterials = new Set([
      // Every known item, so a month with no movement (e.g. before you started using the
      // system) still lists rows you can set a closing stock on.
      ...materials.map((m) => m.name).filter(Boolean),
      ...Object.keys(prevPurchases),
      ...Object.keys(thisPurchases),
      ...Object.keys(prevSales),
      ...Object.keys(thisSales),
      ...Object.keys(closingStocks),
    ]);

    return Array.from(allMaterials).sort().map((name) => {
      // Use previous month's real closing stock as beginning stock if it was set
      const beginningStock = prevClosingStocks[name] !== undefined
        ? prevClosingStocks[name]
        : Math.max(0, (prevPurchases[name] || 0) - (prevSales[name] || 0));

      const monthPurchases = thisPurchases[name] || 0;
      const monthSales = thisSales[name] || 0;
      const remaining = beginningStock + monthPurchases - monthSales;
      const realClosing = closingStocks[name]; // undefined if not set yet

      // Every Rs figure is rounded to 2 decimals where it is worked out, so any figure
      // built from others matches the figures on screen exactly.
      const purchaseValue = round2(thisPurchaseValue[name] || 0);
      const saleValue = round2(thisSaleValue[name] || 0);
      // Averages come from the money and weight actually recorded, so they reflect what
      // was paid and received rather than the item's configured price.
      const avgPurchasePrice = monthPurchases > 0 ? round2(purchaseValue / monthPurchases) : null;
      const avgSalePrice = monthSales > 0 ? round2(saleValue / monthSales) : null;

      const monthDiffWeight = monthSales - monthPurchases;
      const monthDiffValue = round2(saleValue - purchaseValue);
      // Rs difference per kg of difference. Undefined when the kg difference is zero.
      // The closing values below are the on-screen kg × this on-screen rate.
      const avgDiff = monthDiffWeight !== 0 ? round2(monthDiffValue / monthDiffWeight) : null;
      const remainingValue = avgDiff !== null ? round2(round2(remaining) * avgDiff) : null;
      const realClosingValue = avgDiff !== null && realClosing !== undefined
        ? round2(round2(realClosing) * avgDiff) : null;
      // The kg gap as shown in Closing Difference (kg), times the on-screen rate.
      const differenceValue = avgDiff !== null && realClosing !== undefined
        ? round2(round2(realClosing - remaining) * avgDiff) : null;

      const untouched = !beginningStock && !monthPurchases && !monthSales && realClosing === undefined;
      return {
        name, beginningStock, monthPurchases, monthSales, remaining, realClosing, untouched,
        purchaseValue, saleValue, avgPurchasePrice, avgSalePrice,
        monthDiffWeight, monthDiffValue, avgDiff, remainingValue, realClosingValue, differenceValue,
      };
    });
  }, [transactions, sales, materials, month, year, closingStocks, prevClosingStocks]);

  const yearOptions = [];
  for (let y = now.getFullYear(); y >= now.getFullYear() - 3; y--) yearOptions.push(y);

  // ---- Purchases & sales report ----
  const [reportMode, setReportMode] = useState('month'); // 'month' | 'range'
  const [reportMonth, setReportMonth] = useState(now.getMonth());
  const [reportYear, setReportYear] = useState(now.getFullYear());
  const [rangeFrom, setRangeFrom] = useState(monthRange(now.getMonth(), now.getFullYear()).from);
  const [rangeTo, setRangeTo] = useState(localDate(now));
  const [reportYard, setReportYard] = useState('');
  const [showPreview, setShowPreview] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [hiddenColumns, setHiddenColumns] = useState(loadHiddenColumns);
  const [columnsOpen, setColumnsOpen] = useState(false);

  const showCol = (id) => !hiddenColumns.includes(id);
  const toggleColumn = (id) => {
    setHiddenColumns((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try { localStorage.setItem(COLUMN_PREF_KEY, JSON.stringify(next)); } catch { /* preference only */ }
      return next;
    });
  };
  const showAllColumns = () => {
    setHiddenColumns([]);
    try { localStorage.setItem(COLUMN_PREF_KEY, '[]'); } catch { /* preference only */ }
  };

  const period = useMemo(() => {
    if (reportMode === 'month') {
      const { from, to } = monthRange(reportMonth, reportYear);
      return { from, to, label: `${MONTH_NAMES[reportMonth]} ${reportYear}` };
    }
    return { from: rangeFrom, to: rangeTo, label: `${rangeFrom} to ${rangeTo}` };
  }, [reportMode, reportMonth, reportYear, rangeFrom, rangeTo]);

  const report = useMemo(() => {
    const items = {};
    // Start from the full item list so items with no movement still get a row.
    const blank = (name) => ({ name, purchaseWeight: 0, purchaseValue: 0, saleWeight: 0, saleValue: 0 });
    materials.forEach((m) => { if (m.name) items[m.name] = blank(m.name); });
    const add = (name, kind, weight, value) => {
      if (!name) return;
      // Items deleted or renamed since still appear, so their history isn't hidden.
      items[name] ||= blank(name);
      items[name][`${kind}Weight`] += weight || 0;
      items[name][`${kind}Value`] += value || 0;
    };
    const within = (r) => {
      if (!counted(r)) return false;
      const d = localDate(r.createdAt);
      return d >= period.from && d <= period.to && inYard(r, reportYard);
    };
    transactions.filter(within).forEach((tx) => tx.items.forEach((i) => add(i.materialName, 'purchase', i.weight, i.totalPrice)));
    sales.filter(within).forEach((sale) => sale.items.forEach((i) => add(i.materialName, 'sale', i.weight, i.totalPrice)));

    const rows = Object.values(items)
      .map((r) => ({ ...r, active: r.purchaseWeight > 0 || r.saleWeight > 0 || r.purchaseValue > 0 || r.saleValue > 0 }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const totals = rows.reduce((t, r) => {
      for (const k of ['purchaseWeight', 'purchaseValue', 'saleWeight', 'saleValue']) t[k] += r[k];
      return t;
    }, { purchaseWeight: 0, purchaseValue: 0, saleWeight: 0, saleValue: 0 });
    return { rows, totals, activeCount: rows.filter((r) => r.active).length };
  }, [transactions, sales, materials, period, reportYard]);

  const rangeValid = reportMode === 'month' || (rangeFrom && rangeTo && rangeFrom <= rangeTo);

  const handleStartEdit = (name, currentValue) => {
    setEditing({ name, value: currentValue !== undefined ? String(currentValue) : '' });
  };

  const handleSaveClosing = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      const { data } = await api.post('/closing-stock', {
        materialName: editing.name,
        month,
        year,
        value: Number(editing.value) || 0,
      });
      setClosingStocks((prev) => ({ ...prev, [data.materialName]: data.value }));
      setLastUpdated(new Date(data.updatedAt));
      setEditing(null);
    } catch (err) {
      alert(err.response?.data?.message || 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter') handleSaveClosing();
    if (e.key === 'Escape') setEditing(null);
  };

  // One cell per column, in STOCK_COLUMNS order, so the header, rows and totals can
  // never fall out of step when columns are reordered or hidden.
  const signedCell = (key, v) => (
    <td key={key} style={{ textAlign: 'right', fontWeight: 600, color: v === null || v === 0 ? 'var(--text-muted)' : v > 0 ? '#15803d' : '#dc2626' }}>
      {v === null ? '—' : `${v > 0 ? '+' : ''}${fmt(v)}`}
    </td>
  );
  const renderCell = (id, row) => {
    switch (id) {
      case 'beginningStock': return (
        <td key="beginningStock" style={{ textAlign: 'right', color: 'var(--text-muted)' }}>{fmt(row.beginningStock)}</td>
      );
      case 'monthPurchases': return (
        <td key="monthPurchases" style={{ textAlign: 'right', color: '#15803d', fontWeight: 500 }}>{fmt(row.monthPurchases)}</td>
      );
      case 'purchaseValue': return (
        <td key="purchaseValue" style={{ textAlign: 'right', color: '#15803d' }}>
                      {row.monthPurchases ? fmt(row.purchaseValue) : <span style={{ color: 'var(--text-muted)' }}>—</span>}
                    </td>
      );
      case 'avgPurchasePrice': return (
        <td key="avgPurchasePrice" style={{ textAlign: 'right', color: 'var(--text-muted)' }}>
                      {row.avgPurchasePrice !== null ? fmt(row.avgPurchasePrice) : '—'}
                    </td>
      );
      case 'monthSales': return (
        <td key="monthSales" style={{ textAlign: 'right', color: '#dc2626', fontWeight: 500 }}>{fmt(row.monthSales)}</td>
      );
      case 'saleValue': return (
        <td key="saleValue" style={{ textAlign: 'right', color: '#dc2626' }}>
                      {row.monthSales ? fmt(row.saleValue) : <span style={{ color: 'var(--text-muted)' }}>—</span>}
                    </td>
      );
      case 'avgSalePrice': return (
        <td key="avgSalePrice" style={{ textAlign: 'right', color: 'var(--text-muted)' }}>
                      {row.avgSalePrice !== null ? fmt(row.avgSalePrice) : '—'}
                    </td>
      );
      case 'monthDiffWeight': return signedCell('monthDiffWeight', row.monthPurchases || row.monthSales ? row.monthDiffWeight : null);
      case 'monthDiffValue': return signedCell('monthDiffValue', row.monthPurchases || row.monthSales ? row.monthDiffValue : null);
      case 'avgDiff': return signedCell('avgDiff', row.avgDiff);
      case 'differenceValue': return signedCell('differenceValue', row.differenceValue);
      case 'remainingValue':
      case 'realClosingValue': return (
        <td key={id} style={{ textAlign: 'right', color: row[id] === null ? 'var(--text-muted)' : undefined }}>
          {row[id] === null ? '—' : fmt(row[id])}
        </td>
      );
      case 'remaining': return (
        <td key="remaining" style={{ textAlign: 'right', fontWeight: 700, color: row.remaining >= 0 ? 'var(--primary-dark)' : '#dc2626' }}>
                      {fmt(row.remaining)}
                    </td>
      );
      case 'realClosing': return (
        <td key="realClosing" style={{ textAlign: 'right', padding: '8px 16px' }}>
                      {isSuperAdmin ? (
                        editing?.name === row.name ? (
                          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 4 }}>
                            <input
                              ref={inputRef}
                              type="number"
                              min="0"
                              step="0.01"
                              value={editing.value}
                              onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                              onKeyDown={handleKeyDown}
                              onBlur={handleSaveClosing}
                              style={{ width: 110, marginBottom: 0, textAlign: 'right' }}
                              disabled={saving}
                            />
                          </div>
                        ) : (
                          <div
                            onClick={() => handleStartEdit(row.name, row.realClosing)}
                            style={{
                              cursor: 'pointer',
                              fontWeight: 700,
                              color: row.realClosing !== undefined ? '#0891b2' : 'var(--text-muted)',
                              borderBottom: '1px dashed var(--border)',
                              display: 'inline-block',
                              minWidth: 60,
                            }}
                          >
                            {row.realClosing !== undefined ? fmt(row.realClosing) : '—'}
                          </div>
                        )
                      ) : (
                        <span style={{ fontWeight: 700, color: row.realClosing !== undefined ? '#0891b2' : 'var(--text-muted)' }}>
                          {row.realClosing !== undefined ? fmt(row.realClosing) : '—'}
                        </span>
                      )}
                    </td>
      );
      case 'difference': return (
        <td key="difference" style={{ textAlign: 'right', fontWeight: 700, padding: '8px 16px' }}>
                      {row.realClosing !== undefined ? (() => {
                        const diff = row.realClosing - row.remaining;
                        return (
                          <span style={{ color: diff === 0 ? 'var(--text-muted)' : diff > 0 ? '#15803d' : '#dc2626' }}>
                            {diff > 0 ? '+' : ''}{fmt(diff)}
                          </span>
                        );
                      })() : (
                        <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>—</span>
                      )}
                    </td>
      );
      default: return null;
    }
  };

  return (
    <div>
      {/* Month/Year selector */}
      <div className="card" style={{ marginBottom: 16, padding: '14px 20px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div>
            <span style={{ fontWeight: 600, fontSize: 15 }}>Stock Report</span>
            {lastUpdated ? (
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                Last updated: {lastUpdated.toLocaleString('en-US', { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
              </div>
            ) : (
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>No closing stock set for this month</div>
            )}
          </div>
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
            <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>Month:</span>
            <select value={month} onChange={(e) => setMonth(Number(e.target.value))} style={{ width: 130 }}>
              {MONTH_NAMES.map((m, i) => <option key={i} value={i}>{m}</option>)}
            </select>
            <select value={year} onChange={(e) => setYear(Number(e.target.value))} style={{ width: 90 }}>
              {yearOptions.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>
        </div>
      </div>

      {/* Equations: what each column means and how the calculated ones are worked out. */}
      <details className="card" style={{ marginBottom: 16, padding: '12px 20px' }}>
        <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: 15 }}>Equations</summary>
        <div style={{ marginTop: 10, fontSize: 13, color: 'var(--text-muted)' }}>
          All figures cover both yards for the selected month. Rejected purchases and sales are left out.
        </div>
        <div style={{ marginTop: 10, overflowX: 'auto' }}>
          <table style={{ fontSize: 13 }}>
            <thead>
              <tr>
                <th>Column</th>
                <th>Meaning</th>
                <th>Formula</th>
              </tr>
            </thead>
            <tbody>
              {EQUATIONS.map((e) => (
                <tr key={e.col}>
                  <td style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{e.col}</td>
                  <td>{e.meaning}</td>
                  <td style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12 }}>
                    {e.formula || <span style={{ color: 'var(--text-muted)' }}>Recorded</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>

      {/* Purchases & sales report — collapsed until asked for */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ fontWeight: 600, fontSize: 15 }}>Purchases &amp; Sales Report</span>
          <button
            className="btn-ghost btn-sm"
            style={{ marginLeft: 'auto' }}
            onClick={() => { setReportOpen((o) => !o); setShowPreview(false); }}
          >
            {reportOpen ? 'Close' : '↓ Download PDF'}
          </button>
        </div>

        {reportOpen && (
        <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 4 }}>
            {[{ id: 'month', label: 'Month' }, { id: 'range', label: 'Date Range' }].map((m) => (
              <button
                key={m.id}
                onClick={() => setReportMode(m.id)}
                style={{
                  padding: '5px 14px', borderRadius: 6, fontSize: 13,
                  fontWeight: reportMode === m.id ? 600 : 400,
                  background: reportMode === m.id ? 'var(--primary)' : 'transparent',
                  color: reportMode === m.id ? 'white' : 'var(--text-muted)',
                  border: reportMode === m.id ? 'none' : '1px solid var(--border)',
                }}
              >
                {m.label}
              </button>
            ))}
          </div>

          {reportMode === 'month' ? (
            <div style={{ display: 'flex', gap: 8 }}>
              <select value={reportMonth} onChange={(e) => setReportMonth(Number(e.target.value))} style={{ width: 130 }}>
                {MONTH_NAMES.map((m, i) => <option key={i} value={i}>{m}</option>)}
              </select>
              <select value={reportYear} onChange={(e) => setReportYear(Number(e.target.value))} style={{ width: 90 }}>
                {yearOptions.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </div>
          ) : (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input type="date" value={rangeFrom} max={rangeTo} onChange={(e) => setRangeFrom(e.target.value)} style={{ width: 150 }} />
              <span style={{ color: 'var(--text-muted)' }}>to</span>
              <input type="date" value={rangeTo} min={rangeFrom} onChange={(e) => setRangeTo(e.target.value)} style={{ width: 150 }} />
            </div>
          )}

          <select value={reportYard} onChange={(e) => setReportYard(e.target.value)} style={{ width: 130 }}>
            {YARDS.map((y) => <option key={y.id} value={y.id}>{y.label}</option>)}
          </select>

          <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
            <button className="btn-ghost btn-sm" onClick={() => setShowPreview((v) => !v)} disabled={report.activeCount === 0}>
              {showPreview ? 'Hide Preview' : 'Preview'}
            </button>
            <button
              className="btn-primary btn-sm"
              disabled={report.activeCount === 0 || !rangeValid}
              onClick={() => exportStockMovementPDF({
                periodLabel: period.label,
                yardLabel: YARDS.find((y) => y.id === reportYard).label,
                rows: report.rows,
                totals: report.totals,
              })}
            >
              Download
            </button>
          </div>
        </div>

        <div style={{ marginTop: 10, fontSize: 13, color: 'var(--text-muted)' }}>
          {!rangeValid ? 'The start date must be on or before the end date.'
            : report.activeCount === 0 ? 'Nothing bought or sold in this period.'
            : `${report.activeCount} of ${report.rows.length} items moved · ${fmt(report.totals.purchaseWeight)} kg purchased · ${fmt(report.totals.saleWeight)} kg sold`}
        </div>

        {showPreview && report.activeCount > 0 && (
          <div style={{ marginTop: 14, border: '1px solid var(--border)', borderRadius: 8, overflowX: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th>Item</th>
                  <th style={{ textAlign: 'right' }}>Purchased (kg)</th>
                  <th style={{ textAlign: 'right' }}>Purchased Value</th>
                  <th style={{ textAlign: 'right' }}>Sold (kg)</th>
                  <th style={{ textAlign: 'right' }}>Sold Value</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.map((r) => (
                  <tr key={r.name} style={r.active ? { background: 'var(--primary-light)' } : undefined}>
                    <td style={{ fontWeight: r.active ? 700 : 400, color: r.active ? '#166534' : 'var(--text-muted)' }}>{r.name}</td>
                    <td style={{ textAlign: 'right', fontWeight: r.active ? 600 : 400, color: r.active ? '#15803d' : 'var(--text-muted)' }}>{fmt(r.purchaseWeight)}</td>
                    <td style={{ textAlign: 'right', color: r.active ? '#15803d' : 'var(--text-muted)' }}>{fmt(r.purchaseValue)}</td>
                    <td style={{ textAlign: 'right', fontWeight: r.active ? 600 : 400, color: r.active ? '#dc2626' : 'var(--text-muted)' }}>{fmt(r.saleWeight)}</td>
                    <td style={{ textAlign: 'right', color: r.active ? '#dc2626' : 'var(--text-muted)' }}>{fmt(r.saleValue)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr style={{ background: '#f8fafc' }}>
                  <td style={{ fontWeight: 600, padding: '10px 16px' }}>Total</td>
                  <td style={{ textAlign: 'right', fontWeight: 700, padding: '10px 16px', color: '#15803d' }}>{fmt(report.totals.purchaseWeight)}</td>
                  <td style={{ textAlign: 'right', fontWeight: 700, padding: '10px 16px', color: '#15803d' }}>{fmt(report.totals.purchaseValue)}</td>
                  <td style={{ textAlign: 'right', fontWeight: 700, padding: '10px 16px', color: '#dc2626' }}>{fmt(report.totals.saleWeight)}</td>
                  <td style={{ textAlign: 'right', fontWeight: 700, padding: '10px 16px', color: '#dc2626' }}>{fmt(report.totals.saleValue)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        </div>
        )}
      </div>

      {/* Table. overflow is visible so the Columns panel can hang past the card edge;
          the table does its own clipping inside .table-scroll. */}
      <div className="card" style={{ padding: 0 }}>
        <div style={{ padding: '14px 20px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ fontSize: 15, fontWeight: 600 }}>{MONTH_NAMES[month]} {year}</h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {isSuperAdmin && (
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Click "Real Closing Stock" cell to set</span>
            )}
            <span style={{ color: 'var(--text-muted)', fontSize: 13 }}>{stockData.length} items</span>

            <div style={{ position: 'relative' }}>
              <button
                className="btn-ghost btn-sm"
                aria-expanded={columnsOpen}
                onClick={() => setColumnsOpen((v) => !v)}
              >
                Columns{hiddenColumns.length ? ` (${STOCK_COLUMNS.length - hiddenColumns.length}/${STOCK_COLUMNS.length})` : ''} ▾
              </button>
              {columnsOpen && (
                <>
                  {/* Clicking anywhere else closes the panel, the way the nav overflow
                      menu already behaves. */}
                  <div
                    onClick={() => setColumnsOpen(false)}
                    style={{ position: 'fixed', inset: 0, zIndex: 10 }}
                  />
                  <div
                    className="card"
                    style={{
                      position: 'absolute', right: 0, top: '100%', marginTop: 6, zIndex: 11,
                      width: 240, padding: '10px 0', boxShadow: 'var(--shadow-md)', textAlign: 'left',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 14px 8px' }}>
                      <span style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)' }}>
                        Show columns
                      </span>
                      <button
                        className="btn-ghost btn-sm"
                        disabled={hiddenColumns.length === 0}
                        onClick={showAllColumns}
                        style={{ padding: '2px 6px', fontSize: 12 }}
                      >
                        Show all
                      </button>
                    </div>
                    {STOCK_COLUMNS.map((c) => (
                      <label
                        key={c.id}
                        style={{
                          display: 'flex', alignItems: 'center', gap: 8, padding: '6px 14px',
                          fontSize: 13, fontWeight: 400, cursor: 'pointer', marginBottom: 0,
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={showCol(c.id)}
                          onChange={() => toggleColumn(c.id)}
                          style={{ width: 'auto', margin: 0 }}
                        />
                        {c.label}
                      </label>
                    ))}
                    <p style={{ fontSize: 11, color: 'var(--text-muted)', padding: '8px 14px 0', margin: 0 }}>
                      Item is always shown. Your choice is remembered on this device.
                    </p>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {loading ? (
          <div className="empty-state">Loading...</div>
        ) : stockData.length === 0 ? (
          <div className="empty-state">No stock data for this period.</div>
        ) : (
          <div className="table-scroll">
            {/* Its own scroll box, so the header can stick while rows move under it. */}
            <table>
              <thead>
                <tr>
                  <th>Item</th>
                  {STOCK_COLUMNS.filter((c) => showCol(c.id)).map((c) => (
                    <th key={c.id} style={{ textAlign: 'right' }}>{c.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {stockData.map((row) => (
                  <tr key={row.name} style={row.untouched ? { color: 'var(--text-muted)' } : undefined}>
                    <td style={{ fontWeight: row.untouched ? 400 : 500 }}>{row.name}</td>
                    {STOCK_COLUMNS.filter((c) => showCol(c.id)).map((c) => renderCell(c.id, row))}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr style={{ background: '#f8fafc' }}>
                  <td style={{ fontWeight: 600, padding: '10px 16px' }}>Total</td>
                  {/* Driven off the same column list as the header, so a hidden column
                      cannot leave the totals row one cell out of step. The three averages
                      stay blank: a blended rate across different items means nothing. */}
                  {STOCK_COLUMNS.filter((c) => showCol(c.id)).map((c) => {
                    const cell = (value, color) => (
                      <td key={c.id} style={{ textAlign: 'right', fontWeight: 700, padding: '10px 16px', color }}>{value}</td>
                    );
                    const sum = (pick) => fmt(round2(stockData.reduce((s, r) => s + pick(r), 0)));
                    switch (c.id) {
                      case 'beginningStock': return cell(sum((r) => r.beginningStock), 'var(--text-muted)');
                      case 'monthPurchases': return cell(sum((r) => r.monthPurchases), '#15803d');
                      case 'monthSales': return cell(sum((r) => r.monthSales), '#dc2626');
                      case 'purchaseValue': return cell(sum((r) => r.purchaseValue), '#15803d');
                      case 'saleValue': return cell(sum((r) => r.saleValue), '#dc2626');
                      case 'monthDiffWeight':
                      case 'monthDiffValue': {
                        const v = round2(stockData.reduce((t, r) => t + r[c.id], 0));
                        return cell(`${v > 0 ? '+' : ''}${fmt(v)}`, v > 0 ? '#15803d' : v < 0 ? '#dc2626' : 'var(--text-muted)');
                      }
                      case 'remaining': return cell(sum((r) => r.remaining), 'var(--primary-dark)');
                      case 'differenceValue': {
                        if (!stockData.some((r) => r.differenceValue !== null)) return cell('—', 'var(--text-muted)');
                        const v = round2(stockData.reduce((t, r) => t + (r.differenceValue ?? 0), 0));
                        return cell(`${v > 0 ? '+' : ''}${fmt(v)}`, v > 0 ? '#15803d' : v < 0 ? '#dc2626' : 'var(--text-muted)');
                      }
                      // Adds only the rows that have a value; blank when none do.
                      case 'remainingValue':
                      case 'realClosingValue':
                        return cell(
                          stockData.some((r) => r[c.id] !== null) ? sum((r) => r[c.id] ?? 0) : '—',
                          undefined
                        );
                      case 'realClosing':
                        return cell(
                          stockData.some((r) => r.realClosing !== undefined)
                            ? sum((r) => r.realClosing ?? 0)
                            : '—',
                          '#0891b2'
                        );
                      default:
                        return (
                          <td key={c.id} style={{ textAlign: 'right', padding: '10px 16px', color: 'var(--text-muted)' }}>—</td>
                        );
                    }
                  })}
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
