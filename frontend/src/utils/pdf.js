import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

const BRAND_COLOR = [22, 163, 74]; // --primary green
const MUTED = [120, 120, 120];
const DARK = [30, 30, 30];

function addHeader(doc, title, subtitle, pageWidth = 210) {
  doc.setFillColor(...BRAND_COLOR);
  doc.rect(0, 0, pageWidth, 16, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.text('FWR Recyclers', 14, 10.5);

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }), pageWidth - 14, 10.5, { align: 'right' });

  doc.setTextColor(...DARK);
  doc.setFontSize(16);
  doc.setFont('helvetica', 'bold');
  doc.text(title, 14, 28);

  if (subtitle) {
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...MUTED);
    doc.text(subtitle, 14, 35);
  }
}

function addStatRow(doc, stats, y, pageWidth = 210) {
  const colW = (pageWidth - 28) / stats.length;
  stats.forEach(({ label, value }, i) => {
    const x = 14 + i * colW;
    doc.setFillColor(245, 247, 250);
    doc.roundedRect(x, y, colW - 4, 18, 2, 2, 'F');
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...BRAND_COLOR);
    doc.text(String(value), x + 6, y + 10);
    doc.setFontSize(8);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...MUTED);
    doc.text(label, x + 6, y + 15.5);
  });
  return y + 24;
}

const REJECTED_TEXT = [185, 28, 28];

const statusLabel = (r) => {
  const st = r.status || 'pending';
  return st.charAt(0).toUpperCase() + st.slice(1);
};

// Printed on paper there is no badge colour to rely on, so a rejected row is reddened
// outright — otherwise it reads as a purchase that happened.
const markRejected = (data) => {
  if (data.section !== 'body') return;
  const row = data.table.body[data.row.index];
  const cells = row && row.cells;
  const statusCell = cells && Object.values(cells).find((c) => c.text && String(c.text).includes('Rejected'));
  if (statusCell) data.cell.styles.textColor = REJECTED_TEXT;
};

export function exportPurchasesPDF({ filtered, filterMaterial, selectedMaterial, filterSupplier, selectedSupplier, filterYard, period, totalValue, totalWeight }) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });

  const parts = [];
  if (period !== 'all') parts.push(`Period: ${period}`);
  if (filterYard) parts.push(`Yard: ${filterYard.charAt(0).toUpperCase() + filterYard.slice(1)}`);
  if (selectedSupplier) parts.push(`Supplier: ${selectedSupplier.name}`);
  if (selectedMaterial) parts.push(`Item: ${selectedMaterial.name}`);
  const subtitle = parts.length ? parts.join('  ·  ') : 'All records';

  addHeader(doc, 'Purchases Report', subtitle);

  const stats = [
    { label: 'Transactions', value: filtered.length },
    { label: filterMaterial ? `Total — ${selectedMaterial?.name}` : 'Total Value', value: Number(totalValue).toLocaleString('en-US', { minimumFractionDigits: 2 }) },
  ];
  if (filterMaterial && totalWeight != null) {
    stats.push({ label: `Weight — ${selectedMaterial?.name}`, value: `${Number(totalWeight).toLocaleString('en-US', { minimumFractionDigits: 2 })} kg` });
  }

  let y = addStatRow(doc, stats, 40);

  autoTable(doc, {
    startY: y,
    head: [['Date', 'Supplier', 'Items', 'Created By', 'Status', 'Total']],
    body: filtered.map((tx) => {
      const matchedItem = filterMaterial ? tx.items.find((item) => item.material === filterMaterial) : null;
      const displayTotal = matchedItem ? matchedItem.totalPrice : tx.grandTotal;
      return [
        new Date(tx.createdAt).toLocaleDateString(),
        tx.supplierName || '—',
        tx.items.map((i) => i.materialName).join(', '),
        tx.createdBy || '—',
        statusLabel(tx),
        Number(displayTotal).toLocaleString('en-US', { minimumFractionDigits: 2 }),
      ];
    }),
    headStyles: { fillColor: BRAND_COLOR, fontSize: 9, fontStyle: 'bold' },
    bodyStyles: { fontSize: 8.5 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: { 5: { halign: 'right', fontStyle: 'bold' } },
    margin: { left: 14, right: 14 },
    didParseCell: markRejected,
  });

  doc.save(`purchases-report-${new Date().toISOString().slice(0, 10)}.pdf`);
}

export function exportSalesPDF({ filtered, filterMaterial, selectedMaterial, filterCustomer, selectedCustomer, filterYard, period, totalValue, totalWeight }) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });

  const parts = [];
  if (period !== 'all') parts.push(`Period: ${period}`);
  if (filterYard) parts.push(`Yard: ${filterYard.charAt(0).toUpperCase() + filterYard.slice(1)}`);
  if (selectedCustomer) parts.push(`Customer: ${selectedCustomer.name}`);
  if (selectedMaterial) parts.push(`Item: ${selectedMaterial.name}`);
  const subtitle = parts.length ? parts.join('  ·  ') : 'All records';

  addHeader(doc, 'Sales Report', subtitle);

  const stats = [
    { label: 'Sales', value: filtered.length },
    { label: filterMaterial ? `Total — ${selectedMaterial?.name}` : 'Total Value', value: Number(totalValue).toLocaleString('en-US', { minimumFractionDigits: 2 }) },
  ];
  if (filterMaterial && totalWeight != null) {
    stats.push({ label: `Weight — ${selectedMaterial?.name}`, value: `${Number(totalWeight).toLocaleString('en-US', { minimumFractionDigits: 2 })} kg` });
  }

  let y = addStatRow(doc, stats, 40);

  autoTable(doc, {
    startY: y,
    head: [['Date', 'Customer', 'Yard', 'Items', 'Created By', 'Status', 'Total']],
    body: filtered.map((sale) => {
      const matchedItem = filterMaterial ? sale.items.find((item) => item.material === filterMaterial) : null;
      const displayTotal = matchedItem ? matchedItem.totalPrice : sale.grandTotal;
      return [
        new Date(sale.createdAt).toLocaleDateString(),
        sale.customerName || '—',
        sale.yard || 'hospital',
        sale.items.map((i) => i.materialName).join(', '),
        sale.createdBy || '—',
        statusLabel(sale),
        Number(displayTotal).toLocaleString('en-US', { minimumFractionDigits: 2 }),
      ];
    }),
    headStyles: { fillColor: BRAND_COLOR, fontSize: 9, fontStyle: 'bold' },
    bodyStyles: { fontSize: 8.5 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: { 6: { halign: 'right', fontStyle: 'bold' } },
    margin: { left: 14, right: 14 },
    didParseCell: markRejected,
  });

  doc.save(`sales-report-${new Date().toISOString().slice(0, 10)}.pdf`);
}


// Pending rows are not final yet, so they are printed amber rather than silently looking
// like settled figures.
// Rejected rows are reddened, for the same reason as markRejected above.
function markPending(data) {
  if (data.section !== 'body') return;
  if (data.row.raw && data.row.raw[5] === 'Pending') {
    data.cell.styles.textColor = [161, 98, 7];
  }
  if (data.row.raw && data.row.raw[5] === 'Rejected') {
    data.cell.styles.textColor = REJECTED_TEXT;
  }
}

/* ============================================================
   Item-wise report
   ============================================================ */

const ACTIVE_FILL = [236, 253, 245];   // pale green — this item moved
const ACTIVE_TEXT = [21, 128, 61];
const IDLE_TEXT = [150, 150, 150];     // grey — nothing bought or sold

// Rolls the filtered records up per material. Keyed on the material id where there is
// one so a renamed item does not split into two lines; line items whose material was
// deleted fall back to the name they were saved with.
function rollUpByItem(records) {
  const totals = new Map();
  records.forEach((r) => {
    (r.items || []).forEach((i) => {
      const key = i.material ? String(i.material) : `name:${i.materialName || '—'}`;
      const row = totals.get(key) || { key, name: i.materialName || '—', entries: 0, weight: 0, value: 0 };
      row.entries += 1;
      row.weight += Number(i.weight) || 0;
      row.value += Number(i.totalPrice) || 0;
      totals.set(key, row);
    });
  });
  return totals;
}

/**
 * Every item in the catalogue over the chosen period, whether it moved or not.
 *
 * The point of the report is the contrast: an item with at least one purchase or sale is
 * printed in green, one with none in grey. A list of only the items that moved cannot
 * answer "what is sitting untouched", which is the question this is for.
 */
export function exportItemwisePDF({ kind, filtered, materials, subtitle, includeRejected = false }) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const isSale = kind === 'sale';
  const verb = isSale ? 'sold' : 'purchased';

  // A rejected record never happened, so it must not add weight or value here — the same
  // rule P/L and Stock follow. The exception is someone deliberately filtering to
  // Rejected, who is asking to see exactly those.
  const records = includeRejected
    ? filtered
    : filtered.filter((r) => (r.status || 'pending') !== 'rejected');

  addHeader(doc, `${isSale ? 'Sales' : 'Purchases'} — Item-wise Report`,
    [subtitle, includeRejected ? 'rejected only' : 'rejected excluded'].filter(Boolean).join('  ·  '));

  const totals = rollUpByItem(records);

  // Start from the catalogue so untouched items appear, then add anything traded whose
  // material has since been deleted.
  const seen = new Set();
  const rows = (materials || []).map((m) => {
    const hit = totals.get(String(m._id));
    if (hit) seen.add(String(m._id));
    return hit
      ? { ...hit, name: m.name }
      : { key: String(m._id), name: m.name, entries: 0, weight: 0, value: 0 };
  });
  totals.forEach((row, key) => { if (!seen.has(key)) rows.push(row); });

  // Busiest first, then the untouched ones alphabetically.
  const active = rows.filter((r) => r.entries > 0).sort((a, b) => b.value - a.value);
  const idle = rows.filter((r) => r.entries === 0).sort((a, b) => a.name.localeCompare(b.name));
  const ordered = [...active, ...idle];

  const sumWeight = active.reduce((n, r) => n + r.weight, 0);
  const sumValue = active.reduce((n, r) => n + r.value, 0);

  let y = addStatRow(doc, [
    { label: `Items ${verb}`, value: `${active.length} of ${ordered.length}` },
    { label: 'Total Weight', value: `${sumWeight.toLocaleString('en-US', { minimumFractionDigits: 2 })} kg` },
    { label: 'Total Value', value: sumValue.toLocaleString('en-US', { minimumFractionDigits: 2 }) },
  ], 40);

  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...ACTIVE_TEXT);
  doc.text(includeRejected
    ? 'Green: appears in a rejected record'
    : `Green: ${verb} at least once in this period`, 14, y);
  doc.setTextColor(...IDLE_TEXT);
  doc.text(includeRejected ? 'Grey: does not' : `Grey: not ${verb} at all`, 80, y);
  y += 5;

  autoTable(doc, {
    startY: y,
    head: [['Item', 'Entries', 'Weight (kg)', 'Value']],
    body: ordered.map((r) => [
      r.name,
      r.entries || '—',
      r.entries ? r.weight.toLocaleString('en-US', { minimumFractionDigits: 2 }) : '—',
      r.entries ? r.value.toLocaleString('en-US', { minimumFractionDigits: 2 }) : '—',
    ]),
    foot: [[
      'Total',
      active.reduce((n, r) => n + r.entries, 0),
      sumWeight.toLocaleString('en-US', { minimumFractionDigits: 2 }),
      sumValue.toLocaleString('en-US', { minimumFractionDigits: 2 }),
    ]],
    headStyles: { fillColor: BRAND_COLOR, fontSize: 9, fontStyle: 'bold' },
    footStyles: { fillColor: [240, 243, 246], textColor: DARK, fontStyle: 'bold', fontSize: 9 },
    bodyStyles: { fontSize: 8.5 },
    columnStyles: {
      1: { halign: 'right' },
      2: { halign: 'right' },
      3: { halign: 'right', fontStyle: 'bold' },
    },
    margin: { left: 14, right: 14 },
    // alternateRowStyles would fight the green/grey split, so the rows are coloured here.
    didParseCell: (data) => {
      if (data.section === 'head' && data.column.index > 0) {
        data.cell.styles.halign = 'right';
      }
      if (data.section !== 'body') return;
      if (data.row.index < active.length) {
        data.cell.styles.fillColor = ACTIVE_FILL;
        data.cell.styles.textColor = data.column.index === 0 ? DARK : ACTIVE_TEXT;
      } else {
        data.cell.styles.textColor = IDLE_TEXT;
      }
    },
  });

  doc.save(`${isSale ? 'sales' : 'purchases'}-itemwise-${new Date().toISOString().slice(0, 10)}.pdf`);
}

export async function exportSalaryPDF({ employee, month, year, apiGet }) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const fmt = (n) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2 });

  // Fetch all records (no month filter) for the scope. Rejected entries never happened.
  const params = employee ? { employee: employee._id } : {};
  const { data: fetched } = await apiGet('/salary-records', { params });
  const allRecords = fetched.filter(salaryCounted);

  if (employee) {
    // Single employee: group by month-year
    addHeader(doc, `Salary Report — ${employee.name}`, 'All months summary');
    const byMonth = {};
    allRecords.forEach((r) => {
      const d = new Date(r.date);
      const key = `${d.getFullYear()}-${String(d.getMonth()).padStart(2, '0')}`;
      if (!byMonth[key]) byMonth[key] = { label: `${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`, days: 0, amount: 0 };
      byMonth[key].days += salaryDays(r);
      byMonth[key].amount += r.amount;
    });
    const rows = Object.keys(byMonth).sort().reverse().map((k) => [
      byMonth[k].label,
      byMonth[k].days,
      fmt(byMonth[k].amount),
    ]);
    const totalD = allRecords.reduce((s, r) => s + salaryDays(r), 0);
    const totalA = allRecords.reduce((s, r) => s + r.amount, 0);
    const stats = [
      { label: 'Total Days', value: totalD },
      { label: 'Total Paid', value: fmt(totalA) },
    ];
    let y = addStatRow(doc, stats, 40);
    autoTable(doc, {
      startY: y,
      head: [['Month', 'Days', 'Amount']],
      body: rows,
      foot: [['Total', totalD, fmt(totalA)]],
      headStyles: { fillColor: BRAND_COLOR, fontSize: 9, fontStyle: 'bold' },
      bodyStyles: { fontSize: 8.5 },
      footStyles: { fillColor: [240, 253, 244], textColor: BRAND_COLOR, fontStyle: 'bold', fontSize: 9 },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right', fontStyle: 'bold' } },
      margin: { left: 14, right: 14 },
    });
    doc.save(`salary-${employee.name.toLowerCase().replace(/\s+/g, '-')}-all-months.pdf`);
  } else {
    // All employees: group by employee, then month-year
    addHeader(doc, 'Salary Report — All Employees', 'Monthly summary per employee');
    const byEmp = {};
    allRecords.forEach((r) => {
      const empKey = r.employeeName;
      const d = new Date(r.date);
      const mKey = `${d.getFullYear()}-${String(d.getMonth()).padStart(2, '0')}`;
      const mLabel = `${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`;
      if (!byEmp[empKey]) byEmp[empKey] = { months: {}, totalD: 0, totalA: 0 };
      if (!byEmp[empKey].months[mKey]) byEmp[empKey].months[mKey] = { label: mLabel, days: 0, amount: 0 };
      byEmp[empKey].months[mKey].days += salaryDays(r);
      byEmp[empKey].months[mKey].amount += r.amount;
      byEmp[empKey].totalD += salaryDays(r);
      byEmp[empKey].totalA += r.amount;
    });
    const grandD = allRecords.reduce((s, r) => s + salaryDays(r), 0);
    const grandA = allRecords.reduce((s, r) => s + r.amount, 0);
    const stats = [
      { label: 'Employees', value: Object.keys(byEmp).length },
      { label: 'Total Days', value: grandD },
      { label: 'Total Paid', value: fmt(grandA) },
    ];
    let y = addStatRow(doc, stats, 40);
    Object.keys(byEmp).sort().forEach((empName) => {
      const emp = byEmp[empName];
      const rows = Object.keys(emp.months).sort().reverse().map((k) => [
        emp.months[k].label,
        emp.months[k].days,
        fmt(emp.months[k].amount),
      ]);
      doc.setFontSize(10);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...BRAND_COLOR);
      doc.text(empName, 14, y + 5);
      y += 8;
      autoTable(doc, {
        startY: y,
        head: [['Month', 'Days', 'Amount']],
        body: rows,
        foot: [['Total', emp.totalD, fmt(emp.totalA)]],
        headStyles: { fillColor: BRAND_COLOR, fontSize: 8.5, fontStyle: 'bold' },
        bodyStyles: { fontSize: 8 },
        footStyles: { fillColor: [240, 253, 244], textColor: BRAND_COLOR, fontStyle: 'bold', fontSize: 8.5 },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right', fontStyle: 'bold' } },
        margin: { left: 14, right: 14 },
      });
      y = doc.lastAutoTable.finalY + 10;
    });
    doc.save(`salary-all-employees-${new Date().toISOString().slice(0, 10)}.pdf`);
  }
}

// Salary dates are stored as UTC midnight of the chosen day, so the ISO prefix is the day itself.
const salaryDayKey = (r) => String(r.date).slice(0, 10);
const fmtSalaryDay = (key, opts = { weekday: 'short', day: 'numeric', month: 'short' }) =>
  new Date(`${key}T00:00:00`).toLocaleDateString('en-US', opts);
const bySalaryDayThenName = (a, b) =>
  salaryDayKey(a).localeCompare(salaryDayKey(b)) || a.employeeName.localeCompare(b.employeeName);
// Entries from before days were recorded each covered the one date they carry.
const salaryDays = (r) => r.days ?? 1;
// A rejected salary entry never happened, so no salary report counts it.
const salaryCounted = (r) => r.status !== 'rejected';

const SALARY_TABLE_STYLE = {
  headStyles: { fillColor: BRAND_COLOR, fontSize: 8.5, fontStyle: 'bold' },
  bodyStyles: { fontSize: 8 },
  footStyles: { fillColor: [240, 253, 244], textColor: BRAND_COLOR, fontStyle: 'bold', fontSize: 8.5 },
  alternateRowStyles: { fillColor: [248, 250, 252] },
  margin: { left: 14, right: 14 },
  // Default repeats the totals row on every page, which reads as a wrong subtotal mid-table.
  showFoot: 'lastPage',
};

// columnStyles only reach body cells; this keeps header and total cells in line with the numbers.
const alignRight = (cols) => ({
  columnStyles: Object.fromEntries(cols.map((c, i) => [c, { halign: 'right', ...(i === cols.length - 1 && { fontStyle: 'bold' }) }])),
  didParseCell: (data) => { if (cols.includes(data.column.index)) data.cell.styles.halign = 'right'; },
});

function salaryTotals(records) {
  return {
    days: records.reduce((s, r) => s + salaryDays(r), 0),
    amount: records.reduce((s, r) => s + r.amount, 0),
  };
}

function addSectionTitle(doc, text, y) {
  if (y > 260) { doc.addPage(); y = 20; }
  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...BRAND_COLOR);
  doc.text(text, 14, y + 5);
  return y + 8;
}

// One day, every employee who worked it.
export function exportSalaryDailyPDF({ date, records }) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const fmt = (n) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2 });

  const sorted = records.filter(salaryCounted).sort((a, b) => a.employeeName.localeCompare(b.employeeName));
  const totals = salaryTotals(sorted);

  addHeader(doc, 'Daily Salary Report', fmtSalaryDay(date, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }));
  const y = addStatRow(doc, [
    { label: 'Employees', value: new Set(sorted.map((r) => r.employeeName)).size },
    { label: 'Total Days', value: totals.days },
    { label: 'Total Paid', value: fmt(totals.amount) },
  ], 40);

  autoTable(doc, {
    ...SALARY_TABLE_STYLE,
    startY: y,
    head: [['Employee', 'Days', 'Amount']],
    body: sorted.map((r) => [r.employeeName, salaryDays(r), fmt(r.amount)]),
    foot: [['Total', totals.days, fmt(totals.amount)]],
    ...alignRight([1, 2]),
  });

  doc.save(`salary-daily-${date}.pdf`);
}

// One month, day by day. With an employee: just their days. Without: per-day totals across
// everyone, followed by a day-by-day section for each employee.
export function exportSalaryMonthDailyPDF({ month, year, records, employee }) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const fmt = (n) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2 });
  const monthLabel = `${MONTH_NAMES[month]} ${year}`;
  const sorted = records.filter(salaryCounted).sort(bySalaryDayThenName);
  const totals = salaryTotals(sorted);
  const dates = new Set(sorted.map(salaryDayKey));

  const entryTable = (rows, startY) => {
    const t = salaryTotals(rows);
    autoTable(doc, {
      ...SALARY_TABLE_STYLE,
      startY,
      head: [['Date', 'Days', 'Amount']],
      body: rows.map((r) => [fmtSalaryDay(salaryDayKey(r)), salaryDays(r), fmt(r.amount)]),
      foot: [['Total', t.days, fmt(t.amount)]],
      ...alignRight([1, 2]),
    });
    return doc.lastAutoTable.finalY + 10;
  };

  if (employee) {
    addHeader(doc, `Salary Report — ${employee.name}`, `${monthLabel}  ·  day by day`);
    const y = addStatRow(doc, [
      { label: 'Entries', value: sorted.length },
      { label: 'Total Days', value: totals.days },
      { label: 'Total Paid', value: fmt(totals.amount) },
    ], 40);
    entryTable(sorted, y);
    doc.save(`salary-${employee.name.toLowerCase().replace(/\s+/g, '-')}-${year}-${String(month + 1).padStart(2, '0')}-daily.pdf`);
    return;
  }

  addHeader(doc, 'Salary Report — All Employees', `${monthLabel}  ·  day by day`);
  const byEmp = {};
  sorted.forEach((r) => { (byEmp[r.employeeName] ||= []).push(r); });
  let y = addStatRow(doc, [
    { label: 'Employees', value: Object.keys(byEmp).length },
    { label: 'Dates', value: dates.size },
    { label: 'Total Days', value: totals.days },
    { label: 'Total Paid', value: fmt(totals.amount) },
  ], 40);

  const byDay = {};
  sorted.forEach((r) => {
    const k = salaryDayKey(r);
    byDay[k] ||= { employees: new Set(), days: 0, amount: 0 };
    byDay[k].employees.add(r.employeeName);
    byDay[k].days += salaryDays(r);
    byDay[k].amount += r.amount;
  });
  y = addSectionTitle(doc, 'Daily Totals — All Employees', y);
  autoTable(doc, {
    ...SALARY_TABLE_STYLE,
    startY: y,
    head: [['Date', 'Employees', 'Days', 'Amount']],
    body: Object.keys(byDay).sort().map((k) => [fmtSalaryDay(k), byDay[k].employees.size, byDay[k].days, fmt(byDay[k].amount)]),
    foot: [['Total', '', totals.days, fmt(totals.amount)]],
    ...alignRight([1, 2, 3]),
  });
  y = doc.lastAutoTable.finalY + 12;

  Object.keys(byEmp).sort().forEach((name) => {
    y = addSectionTitle(doc, name, y);
    y = entryTable(byEmp[name], y);
  });

  doc.save(`salary-all-employees-${year}-${String(month + 1).padStart(2, '0')}-daily.pdf`);
}

// Per-item purchases and sales over a period. Every item is listed, in alphabetical order;
// rows with movement in the period are tinted so they stand out from the untouched ones.
export function exportStockMovementPDF({ periodLabel, yardLabel, rows, totals }) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape' });
  const W = 297;
  const fmt = (n) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const int = (n) => Number(n).toLocaleString('en-US');
  const active = rows.filter((r) => r.active);

  addHeader(doc, 'Purchases & Sales Report', `${periodLabel}  ·  ${yardLabel}`, W);
  const y = addStatRow(doc, [
    { label: 'Items', value: int(rows.length) },
    { label: 'With Movement', value: int(active.length) },
    { label: 'Purchased (kg)', value: fmt(totals.purchaseWeight) },
    { label: 'Purchased Value', value: fmt(totals.purchaseValue) },
    { label: 'Sold (kg)', value: fmt(totals.saleWeight) },
    { label: 'Sold Value', value: fmt(totals.saleValue) },
  ], 40, W);

  const numeric = [1, 2, 3, 4];
  autoTable(doc, {
    startY: y,
    head: [[
      { content: 'Item', rowSpan: 2 },
      { content: 'Purchased', colSpan: 2, styles: { halign: 'center' } },
      { content: 'Sold', colSpan: 2, styles: { halign: 'center' } },
    ], ['Weight (kg)', 'Value', 'Weight (kg)', 'Value']],
    body: rows.map((r) => [r.name, fmt(r.purchaseWeight), fmt(r.purchaseValue), fmt(r.saleWeight), fmt(r.saleValue)]),
    foot: [['Total', fmt(totals.purchaseWeight), fmt(totals.purchaseValue), fmt(totals.saleWeight), fmt(totals.saleValue)]],
    headStyles: { fillColor: BRAND_COLOR, fontSize: 9, fontStyle: 'bold' },
    bodyStyles: { fontSize: 8.5, textColor: DARK },
    footStyles: { fillColor: [240, 253, 244], textColor: BRAND_COLOR, fontStyle: 'bold', fontSize: 9.5 },
    columnStyles: Object.fromEntries(numeric.map((c) => [c, { halign: 'right' }])),
    didParseCell: (data) => {
      if (data.section === 'body') {
        const row = rows[data.row.index];
        if (row?.active) {
          data.cell.styles.fillColor = [220, 252, 231]; // moved in this period
          data.cell.styles.textColor = [22, 101, 52];
          data.cell.styles.fontStyle = 'bold';
        } else {
          data.cell.styles.textColor = MUTED;
        }
      }
      if (data.section !== 'head' || data.row.index === 1) {
        if (numeric.includes(data.column.index)) data.cell.styles.halign = 'right';
      }
    },
    showFoot: 'lastPage',
    margin: { left: 14, right: 14 },
  });

  doc.save(`purchases-sales-${periodLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.pdf`);
}

const MONTH_NAMES_PDF = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function exportIncomePDF({ filtered, totalFiltered, subtitle }) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });

  addHeader(doc, 'Income Report', subtitle || 'All records');

  let y = addStatRow(doc, [
    { label: 'Records', value: filtered.length },
    { label: 'Total Income', value: Number(totalFiltered).toLocaleString('en-US', { minimumFractionDigits: 2 }) },
  ], 40);

  autoTable(doc, {
    startY: y,
    head: [['Date', 'Description', 'Yard', 'Tags', 'Created By', 'Status', 'Amount']],
    body: filtered.map((inc) => [
      new Date(inc.createdAt).toLocaleDateString(),
      inc.description || '—',
      inc.yard || 'hospital',
      inc.tags?.map((t) => t.name).join(', ') || '—',
      inc.createdBy || '—',
      inc.status === 'approved' ? 'Approved' : inc.status === 'rejected' ? 'Rejected' : 'Pending',
      Number(inc.amount).toLocaleString('en-US', { minimumFractionDigits: 2 }),
    ]),
    headStyles: { fillColor: BRAND_COLOR, fontSize: 9, fontStyle: 'bold' },
    bodyStyles: { fontSize: 8.5 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: { 6: { halign: 'right', fontStyle: 'bold' } },
    margin: { left: 14, right: 14 },
    didParseCell: markPending,
  });

  doc.save(`income-report-${new Date().toISOString().slice(0, 10)}.pdf`);
}

export function exportExpensesPDF({ filtered, totalFiltered, subtitle }) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });

  addHeader(doc, 'Expenses Report', subtitle || 'All records');

  let y = addStatRow(doc, [
    { label: 'Expenses', value: filtered.length },
    { label: 'Total Amount', value: Number(totalFiltered).toLocaleString('en-US', { minimumFractionDigits: 2 }) },
  ], 40);

  autoTable(doc, {
    startY: y,
    head: [['Date', 'Description', 'Yard', 'Tags', 'Created By', 'Status', 'Amount']],
    body: filtered.map((e) => [
      new Date(e.createdAt).toLocaleDateString(),
      e.description || '—',
      e.yard || 'hospital',
      e.tags?.map((t) => t.name).join(', ') || '—',
      e.createdBy || '—',
      e.status === 'approved' ? 'Approved' : e.status === 'rejected' ? 'Rejected' : 'Pending',
      Number(e.amount).toLocaleString('en-US', { minimumFractionDigits: 2 }),
    ]),
    headStyles: { fillColor: BRAND_COLOR, fontSize: 9, fontStyle: 'bold' },
    bodyStyles: { fontSize: 8.5 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: { 6: { halign: 'right', fontStyle: 'bold' } },
    margin: { left: 14, right: 14 },
    didParseCell: markPending,
  });

  doc.save(`expenses-report-${new Date().toISOString().slice(0, 10)}.pdf`);
}

/* ============================================================
   Tag-wise report — expenses and income
   ============================================================ */

/**
 * Every tag over the chosen period, whether anything was filed under it or not.
 *
 * Like the item-wise report, the contrast is the point: a tag used at least once prints
 * in green, an unused one in grey, so "what did we not spend on this month" is answerable
 * from the same page as "what did we".
 */
export function exportTagwisePDF({ kind, filtered, tags, subtitle }) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const isIncome = kind === 'income';

  addHeader(doc, `${isIncome ? 'Income' : 'Expenses'} — Tag-wise Report`, subtitle || 'All records');

  // A record carrying two tags counts in full under each, because the question this
  // answers is "how much went to this tag". That makes the column a set of overlapping
  // totals rather than a partition, so when it happens the footer says so outright.
  const totals = new Map();
  let noTagCount = 0, noTagValue = 0, multiTagged = 0;

  filtered.forEach((r) => {
    const list = r.tags || [];
    const amount = Number(r.amount) || 0;
    if (list.length > 1) multiTagged += 1;
    if (!list.length) { noTagCount += 1; noTagValue += amount; return; }
    list.forEach((t) => {
      const id = String(t?._id || t);
      const row = totals.get(id) || { key: id, name: t?.name || '—', records: 0, value: 0 };
      row.records += 1;
      row.value += amount;
      totals.set(id, row);
    });
  });

  // Start from the full tag list so an unused tag still gets a line, then add anything
  // referenced by a record whose tag has since been deleted.
  const seen = new Set();
  const rows = (tags || []).map((t) => {
    const hit = totals.get(String(t._id));
    if (hit) seen.add(String(t._id));
    return hit ? { ...hit, name: t.name } : { key: String(t._id), name: t.name, records: 0, value: 0 };
  });
  totals.forEach((row, key) => { if (!seen.has(key)) rows.push(row); });

  const active = rows.filter((r) => r.records > 0);
  if (noTagCount) active.push({ key: '__none__', name: '(no tag)', records: noTagCount, value: noTagValue });
  active.sort((a, b) => b.value - a.value);
  const idle = rows.filter((r) => r.records === 0).sort((a, b) => a.name.localeCompare(b.name));
  const ordered = [...active, ...idle];

  const grandTotal = filtered.reduce((n, r) => n + (Number(r.amount) || 0), 0);
  const pct = (v) => (grandTotal ? `${((v / grandTotal) * 100).toFixed(1)}%` : '—');

  let y = addStatRow(doc, [
    { label: 'Tags used', value: `${active.length} of ${ordered.length}` },
    { label: 'Records', value: filtered.length },
    { label: isIncome ? 'Total Income' : 'Total Amount', value: grandTotal.toLocaleString('en-US', { minimumFractionDigits: 2 }) },
  ], 40);

  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...ACTIVE_TEXT);
  doc.text('Green: used in this period', 14, y);
  doc.setTextColor(...IDLE_TEXT);
  doc.text('Grey: not used at all', 80, y);
  y += 5;

  if (multiTagged) {
    doc.setTextColor(150, 80, 0);
    doc.text(`${multiTagged} record${multiTagged === 1 ? '' : 's'} carry more than one tag and are counted under each, so the rows add up to more than the total.`, 14, y);
    y += 5;
  }

  autoTable(doc, {
    startY: y,
    head: [['Tag', 'Records', 'Total', 'Share']],
    body: ordered.map((r) => [
      r.name,
      r.records || '—',
      r.records ? r.value.toLocaleString('en-US', { minimumFractionDigits: 2 }) : '—',
      r.records ? pct(r.value) : '—',
    ]),
    foot: [[
      'Total',
      filtered.length,
      grandTotal.toLocaleString('en-US', { minimumFractionDigits: 2 }),
      grandTotal ? '100.0%' : '—',
    ]],
    headStyles: { fillColor: BRAND_COLOR, fontSize: 9, fontStyle: 'bold' },
    footStyles: { fillColor: [240, 243, 246], textColor: DARK, fontStyle: 'bold', fontSize: 9 },
    bodyStyles: { fontSize: 8.5 },
    columnStyles: {
      1: { halign: 'right' },
      2: { halign: 'right', fontStyle: 'bold' },
      3: { halign: 'right' },
    },
    margin: { left: 14, right: 14 },
    // alternateRowStyles would fight the green/grey split, so rows are coloured here.
    didParseCell: (data) => {
      if (data.section === 'head' && data.column.index > 0) data.cell.styles.halign = 'right';
      if (data.section !== 'body') return;
      if (data.row.index < active.length) {
        data.cell.styles.fillColor = ACTIVE_FILL;
        data.cell.styles.textColor = data.column.index === 0 ? DARK : ACTIVE_TEXT;
      } else {
        data.cell.styles.textColor = IDLE_TEXT;
      }
    },
  });

  doc.save(`${isIncome ? 'income' : 'expenses'}-tagwise-${new Date().toISOString().slice(0, 10)}.pdf`);
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function exportSupplierPDF({ supplier, itemRows, monthGrandTotal, monthGrandWeight, monthTxs, selectedMonth, selectedYear }) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });

  addHeader(doc, `Supplier Report — ${supplier.name}`, `${MONTH_NAMES[selectedMonth]} ${selectedYear}${supplier.phone ? `  ·  ${supplier.phone}` : ''}`);

  const stats = [
    { label: 'Transactions', value: monthTxs.length },
    { label: 'Total Weight', value: `${Number(monthGrandWeight).toLocaleString('en-US', { minimumFractionDigits: 2 })} kg` },
    { label: 'Total Paid', value: Number(monthGrandTotal).toLocaleString('en-US', { minimumFractionDigits: 2 }) },
  ];

  let y = addStatRow(doc, stats, 40);

  autoTable(doc, {
    startY: y,
    head: [['Item', 'Transactions', 'Total Weight', 'Total Amount']],
    body: itemRows.map((row) => [
      row.name,
      row.count,
      `${Number(row.totalWeight).toLocaleString('en-US', { minimumFractionDigits: 2 })} kg`,
      Number(row.totalAmount).toLocaleString('en-US', { minimumFractionDigits: 2 }),
    ]),
    foot: [[
      'Total', '',
      `${Number(monthGrandWeight).toLocaleString('en-US', { minimumFractionDigits: 2 })} kg`,
      Number(monthGrandTotal).toLocaleString('en-US', { minimumFractionDigits: 2 }),
    ]],
    headStyles: { fillColor: BRAND_COLOR, fontSize: 9, fontStyle: 'bold' },
    bodyStyles: { fontSize: 8.5 },
    footStyles: { fillColor: [240, 253, 244], textColor: BRAND_COLOR, fontStyle: 'bold', fontSize: 9 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right', fontStyle: 'bold' } },
    margin: { left: 14, right: 14 },
  });

  doc.save(`supplier-${supplier.name.toLowerCase().replace(/\s+/g, '-')}-${MONTH_NAMES[selectedMonth].toLowerCase()}-${selectedYear}.pdf`);
}

export function exportCustomerPDF({ customer, itemRows, monthGrandTotal, monthGrandWeight, monthSales, selectedMonth, selectedYear }) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });

  addHeader(doc, `Customer Report — ${customer.name}`, `${MONTH_NAMES[selectedMonth]} ${selectedYear}${customer.phone ? `  ·  ${customer.phone}` : ''}`);

  const stats = [
    { label: 'Sales', value: monthSales.length },
    { label: 'Total Weight', value: `${Number(monthGrandWeight).toLocaleString('en-US', { minimumFractionDigits: 2 })} kg` },
    { label: 'Total Received', value: Number(monthGrandTotal).toLocaleString('en-US', { minimumFractionDigits: 2 }) },
  ];

  let y = addStatRow(doc, stats, 40);

  autoTable(doc, {
    startY: y,
    head: [['Item', 'Sales', 'Total Weight', 'Total Amount']],
    body: itemRows.map((row) => [
      row.name,
      row.count,
      `${Number(row.totalWeight).toLocaleString('en-US', { minimumFractionDigits: 2 })} kg`,
      Number(row.totalAmount).toLocaleString('en-US', { minimumFractionDigits: 2 }),
    ]),
    foot: [[
      'Total', '',
      `${Number(monthGrandWeight).toLocaleString('en-US', { minimumFractionDigits: 2 })} kg`,
      Number(monthGrandTotal).toLocaleString('en-US', { minimumFractionDigits: 2 }),
    ]],
    headStyles: { fillColor: BRAND_COLOR, fontSize: 9, fontStyle: 'bold' },
    bodyStyles: { fontSize: 8.5 },
    footStyles: { fillColor: [240, 253, 244], textColor: BRAND_COLOR, fontStyle: 'bold', fontSize: 9 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right', fontStyle: 'bold' } },
    margin: { left: 14, right: 14 },
  });

  doc.save(`customer-${customer.name.toLowerCase().replace(/\s+/g, '-')}-${MONTH_NAMES[selectedMonth].toLowerCase()}-${selectedYear}.pdf`);
}

export function exportPLPDF({
  from, to, yardLabel,
  filteredTransactions, filteredSales, filteredExpenses, filteredIncomes, filteredSalaries,
  totalRevenue, totalIncome, totalPurchases, totalExpenses, totalSalaries, netPL,
}) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const fmt = (n) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2 });
  const fmtDate = (d) => new Date(d).toLocaleDateString();
  const isProfit = netPL >= 0;

  addHeader(doc, 'Profit & Loss Report', `${from}  to  ${to}  ·  ${yardLabel}`);

  let y = addStatRow(doc, [
    { label: 'Sales Revenue', value: fmt(totalRevenue) },
    { label: 'Other Income', value: fmt(totalIncome) },
    { label: 'Purchases Cost', value: fmt(totalPurchases) },
  ], 40);
  y = addStatRow(doc, [
    { label: 'Expenses', value: fmt(totalExpenses) },
    { label: 'Salaries', value: fmt(totalSalaries) },
    { label: isProfit ? 'Net Profit' : 'Net Loss', value: (isProfit ? '+' : '') + fmt(netPL) },
  ], y);

  // Net P/L highlight box
  doc.setFillColor(...(isProfit ? [220, 252, 231] : [254, 226, 226]));
  doc.roundedRect(14, y, 182, 14, 2, 2, 'F');
  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...(isProfit ? BRAND_COLOR : [220, 38, 38]));
  doc.text(`${isProfit ? 'NET PROFIT' : 'NET LOSS'}: ${(isProfit ? '+' : '') + fmt(netPL)}`, 105, y + 9, { align: 'center' });
  y += 20;

  const section = ({ title, color, footFill, head, rows, total }) => {
    if (y > 260) { doc.addPage(); y = 20; }
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...color);
    doc.text(`${title}  (${rows.length} records)`, 14, y + 5);
    const last = head.length - 1;
    autoTable(doc, {
      startY: y + 8,
      head: [head],
      body: rows,
      foot: [[...Array(last - 1).fill(''), 'Total', fmt(total)]],
      headStyles: { fillColor: color, fontSize: 8.5, fontStyle: 'bold' },
      bodyStyles: { fontSize: 8 },
      footStyles: { fillColor: footFill, textColor: color, fontStyle: 'bold', fontSize: 9 },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: { [last]: { halign: 'right', fontStyle: 'bold' } },
      didParseCell: (data) => { if (data.column.index === last) data.cell.styles.halign = 'right'; },
      showFoot: 'lastPage',
      margin: { left: 14, right: 14 },
    });
    y = doc.lastAutoTable.finalY + 10;
  };

  section({
    title: 'Sales', color: BRAND_COLOR, footFill: [220, 252, 231], total: totalRevenue,
    head: ['Date', 'Customer', 'Items', 'Amount'],
    rows: filteredSales.map((s) => [fmtDate(s.createdAt), s.customerName || '—', s.items.map((i) => i.materialName).join(', '), fmt(s.grandTotal)]),
  });
  section({
    title: 'Other Income', color: [8, 145, 178], footFill: [224, 242, 254], total: totalIncome,
    head: ['Date', 'Description', 'Tags', 'Amount'],
    rows: filteredIncomes.map((inc) => [fmtDate(inc.createdAt), inc.description || '—', inc.tags?.map((t) => t.name).join(', ') || '—', fmt(inc.amount)]),
  });
  section({
    title: 'Purchases', color: [180, 83, 9], footFill: [254, 243, 199], total: totalPurchases,
    head: ['Date', 'Supplier', 'Items', 'Amount'],
    rows: filteredTransactions.map((tx) => [fmtDate(tx.createdAt), tx.supplierName || '—', tx.items.map((i) => i.materialName).join(', '), fmt(tx.grandTotal)]),
  });
  section({
    title: 'Expenses', color: [220, 38, 38], footFill: [254, 226, 226], total: totalExpenses,
    head: ['Date', 'Description', 'Tags', 'Amount'],
    rows: filteredExpenses.map((e) => [fmtDate(e.createdAt), e.description || '—', e.tags?.map((t) => t.name).join(', ') || '—', fmt(e.amount)]),
  });
  section({
    title: 'Salaries', color: [124, 58, 237], footFill: [237, 233, 254], total: totalSalaries,
    head: ['Date', 'Employee', 'Days', 'Amount'],
    rows: filteredSalaries.map((r) => [
      fmtSalaryDay(salaryDayKey(r), { year: 'numeric', month: 'numeric', day: 'numeric' }),
      r.employeeName,
      salaryDays(r),
      fmt(r.amount),
    ]),
  });

  const yardSuffix = yardLabel === 'All Yards' ? '' : `-${yardLabel.toLowerCase()}`;
  doc.save(`pl-report-${from}-to-${to}${yardSuffix}.pdf`);
}

/* ============================================================
   Payable / Receivable reports
   ============================================================ */

// Whole rupees: Payable/Receivable carries no cents.
const ledgerMoney = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');
const ledgerFile = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * Everyone in the chosen group over a period: opening balance, what was added and repaid
 * in the period, and the closing balance. One line per person, no individual records.
 */
export function exportLedgerBalancesPDF({ heading, groupLabel, periodLabel, rows, addedLabel, repaidLabel }) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  addHeader(doc, `${heading} — ${groupLabel}`, periodLabel);

  const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
  let y = addStatRow(doc, [
    { label: 'People', value: rows.length },
    { label: addedLabel, value: ledgerMoney(sum('charges')) },
    { label: repaidLabel, value: ledgerMoney(sum('payments')) },
    { label: 'Closing balance', value: ledgerMoney(sum('closing')) },
  ], 40);

  autoTable(doc, {
    startY: y,
    head: [['Name', 'Phone', 'Opening', addedLabel, repaidLabel, 'Closing']],
    body: rows.map((r) => [
      `${r.name}${r.others && groupLabel === 'Everyone' ? ' (Others)' : ''}${r.awaitingApproval ? ' *' : ''}`,
      r.phone || '—',
      ledgerMoney(r.opening),
      ledgerMoney(r.charges),
      ledgerMoney(r.payments),
      ledgerMoney(r.closing),
    ]),
    foot: [['Total', '', ledgerMoney(sum('opening')), ledgerMoney(sum('charges')), ledgerMoney(sum('payments')), ledgerMoney(sum('closing'))]],
    headStyles: { fillColor: BRAND_COLOR, fontSize: 9, fontStyle: 'bold' },
    bodyStyles: { fontSize: 8.5 },
    footStyles: { fillColor: [240, 253, 244], textColor: BRAND_COLOR, fontStyle: 'bold', fontSize: 9 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: { 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right', fontStyle: 'bold' } },
    margin: { left: 14, right: 14 },
  });

  if (rows.some((r) => r.awaitingApproval)) {
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    doc.text('* includes records still awaiting approval. Rejected records are left out.', 14, doc.lastAutoTable.finalY + 6);
  }
  doc.save(`${ledgerFile(heading)}-${ledgerFile(groupLabel)}-${new Date().toISOString().slice(0, 10)}.pdf`);
}

/**
 * One person's records over a period, oldest first, with a running balance that starts
 * from their balance before the period.
 */
export function exportLedgerStatementPDF({ heading, periodLabel, statement, debitLabel, creditLabel }) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const { party, opening, entries, closing } = statement;
  addHeader(doc, `${heading} — ${party.name}${party.others ? ' (Others)' : ''}`, `${periodLabel}${party.phone ? `  ·  ${party.phone}` : ''}`);

  const debit = entries.filter((e) => e.side === 'debit').reduce((s, e) => s + e.amount, 0);
  const credit = entries.filter((e) => e.side === 'credit').reduce((s, e) => s + e.amount, 0);
  let y = addStatRow(doc, [
    { label: 'Opening balance', value: ledgerMoney(opening) },
    { label: debitLabel, value: ledgerMoney(debit) },
    { label: creditLabel, value: ledgerMoney(credit) },
    { label: 'Closing balance', value: ledgerMoney(closing) },
  ], 40);

  autoTable(doc, {
    startY: y,
    head: [['Date', 'Details', 'Status', debitLabel, creditLabel, 'Balance']],
    body: [
      ['', 'Opening balance', '', '', '', ledgerMoney(opening)],
      ...entries.map((e) => [
        new Date(e.entryDate).toLocaleDateString(),
        e.description || '—',
        e.status === 'pending' ? 'Pending' : 'Approved',
        e.side === 'debit' ? ledgerMoney(e.amount) : '',
        e.side === 'credit' ? ledgerMoney(e.amount) : '',
        ledgerMoney(e.balance),
      ]),
    ],
    foot: [['', 'Closing balance', '', ledgerMoney(debit), ledgerMoney(credit), ledgerMoney(closing)]],
    headStyles: { fillColor: BRAND_COLOR, fontSize: 9, fontStyle: 'bold' },
    bodyStyles: { fontSize: 8.5 },
    footStyles: { fillColor: [240, 253, 244], textColor: BRAND_COLOR, fontStyle: 'bold', fontSize: 9 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: { 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right', fontStyle: 'bold' } },
    margin: { left: 14, right: 14 },
    // Pending records print in amber, as on the other reports.
    didParseCell: (data) => {
      if (data.section === 'body' && data.row.raw?.[2] === 'Pending') data.cell.styles.textColor = [161, 98, 7];
    },
  });

  doc.save(`${ledgerFile(heading)}-${ledgerFile(party.name)}-${new Date().toISOString().slice(0, 10)}.pdf`);
}

/* ============================================================
   Supplier / customer reports
   ============================================================ */

/**
 * A report made of a row of summary figures and any number of titled tables. The
 * supplier and customer Reports dialog builds the tables; this only lays them out.
 *
 * sections: [{ title, head: [..], body: [[..]], foot?: [..], right?: [colIndex, ..] }]
 */
export function exportSectionsPDF({ title, subtitle, stats, sections, filename }) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  addHeader(doc, title, subtitle);
  let y = stats?.length ? addStatRow(doc, stats, 40) : 42;

  sections.forEach((s) => {
    if (y > 260) { doc.addPage(); y = 20; }
    if (s.title) y = addSectionTitle(doc, s.title, y);
    autoTable(doc, {
      startY: y,
      head: [s.head],
      body: s.body,
      foot: s.foot ? [s.foot] : undefined,
      headStyles: { fillColor: BRAND_COLOR, fontSize: 9, fontStyle: 'bold' },
      bodyStyles: { fontSize: 8.5 },
      footStyles: { fillColor: [240, 253, 244], textColor: BRAND_COLOR, fontStyle: 'bold', fontSize: 9 },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: Object.fromEntries((s.right || []).map((i) => [i, { halign: 'right' }])),
      margin: { left: 14, right: 14 },
    });
    y = doc.lastAutoTable.finalY + 10;
  });

  doc.save(filename);
}
