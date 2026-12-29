import { useState, useEffect, useRef, useMemo } from 'react';
import useDraft from '../../hooks/useDraft.js';
import { wholeInput, roundRs } from '../../utils/numbers.js';
import api from '../../api/index.js';
import { useAuth } from '../../context/AuthContext.jsx';
import ApproveAllDialog from '../ApproveAllDialog.jsx';
import { exportSalaryPDF, exportSalaryDailyPDF, exportSalaryMonthDailyPDF } from '../../utils/pdf.js';

const pad = (n) => String(n).padStart(2, '0');
const localDate = (v) => {
  const d = new Date(v);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const todayStr = () => localDate(new Date());

// Entries from before days were recorded count as the one day they are dated.
const daysOf = (r) => r.days ?? 1;
const fmtMoney = (n) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2 });
// Anything without a status predates approval and was backfilled as approved.
const statusOf = (r) => r.status || 'approved';
// A rejected entry never happened, so it does not add to the month's totals.
const counted = (r) => statusOf(r) !== 'rejected';

const STATUS_STYLE = {
  pending: [{ background: '#fef9c3', color: '#a16207' }, 'Pending'],
  approved: [{ background: '#dcfce7', color: '#15803d' }, 'Approved'],
  rejected: [{ background: 'var(--danger-light)', color: 'var(--danger)' }, 'Rejected'],
};
function StatusBadge({ record }) {
  const [style, label] = STATUS_STYLE[statusOf(record)];
  return <span className="badge" style={style}>{label}</span>;
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

export default function SalaryTab() {
  const { user, isSuperAdmin } = useAuth();
  const now = new Date();

  const [employees, setEmployees] = useState([]);
  // The chosen employee and the entry being typed survive a page reload (hooks/useDraft.js).
  const draftKey = `salary:${user?.username || ''}`;
  const [selectedEmployee, setSelectedEmployee] = useDraft(`${draftKey}:employee`, null);
  const [records, setRecords] = useState([]);
  const [loadingEmp, setLoadingEmp] = useState(true);
  const [loadingRec, setLoadingRec] = useState(false);

  // Combobox state
  const [query, setQuery] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [empSaving, setEmpSaving] = useState(false);
  const comboRef = useRef(null);

  const [month, setMonth] = useState(now.getMonth());
  const [year, setYear] = useState(now.getFullYear());

  const emptyForm = () => ({ date: todayStr(), days: '1', amount: '', yard: 'hospital' });
  const [form, setForm] = useDraft(`${draftKey}:form`, emptyForm);
  const [recSaving, setRecSaving] = useState(false);
  const [recError, setRecError] = useState('');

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

  // Every employee's entries waiting for approval. The table below only ever shows one
  // employee and one month, which is exactly what would hide an entry waiting elsewhere.
  const [pending, setPending] = useState([]);
  const [approveAllOpen, setApproveAllOpen] = useState(false);
  const [approvingAll, setApprovingAll] = useState(false);
  const loadPending = () => {
    if (!isSuperAdmin) return Promise.resolve();
    return api.get('/salary-records', { params: { status: 'pending' } }).then(({ data }) => setPending(data)).catch(() => {});
  };
  useEffect(() => { loadPending(); }, [isSuperAdmin]);

  const [pdfMenuOpen, setPdfMenuOpen] = useState(false);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [reportDate, setReportDate] = useState(todayStr());
  const pdfMenuRef = useRef(null);

  useEffect(() => {
    api.get('/employees').then(({ data }) => setEmployees(data)).finally(() => setLoadingEmp(false));
  }, []);

  useEffect(() => {
    if (!selectedEmployee) { setRecords([]); return; }
    setLoadingRec(true);
    api.get('/salary-records', { params: { employee: selectedEmployee._id, month, year } })
      .then(({ data }) => setRecords(data))
      .finally(() => setLoadingRec(false));
  }, [selectedEmployee, month, year]);

  // Close dropdowns on outside click
  useEffect(() => {
    const handler = (e) => {
      if (comboRef.current && !comboRef.current.contains(e.target)) setDropdownOpen(false);
      if (pdfMenuRef.current && !pdfMenuRef.current.contains(e.target)) setPdfMenuOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const filteredEmployees = useMemo(() => {
    if (!query.trim()) return employees;
    return employees.filter((e) => e.name.toLowerCase().includes(query.toLowerCase()));
  }, [employees, query]);

  const exactMatch = employees.some((e) => e.name.toLowerCase() === query.toLowerCase().trim());

  const handleSelectEmployee = (emp) => {
    setSelectedEmployee(emp);
    setQuery('');
    setDropdownOpen(false);
  };

  const handleCreateEmployee = async () => {
    const name = query.trim();
    if (!name) return;
    setEmpSaving(true);
    try {
      const { data } = await api.post('/employees', { name });
      setEmployees((prev) => [...prev, data].sort((a, b) => a.name.localeCompare(b.name)));
      handleSelectEmployee(data);
    } catch (err) {
      alert(err.response?.data?.message || 'Failed to create employee');
    } finally {
      setEmpSaving(false);
    }
  };

  const handleDeleteEmployee = async () => {
    if (!selectedEmployee) return;
    if (!confirm(`Delete employee "${selectedEmployee.name}"? All their salary records will remain.`)) return;
    try {
      await api.delete(`/employees/${selectedEmployee._id}`);
      setEmployees((prev) => prev.filter((e) => e._id !== selectedEmployee._id));
      setSelectedEmployee(null);
    } catch (err) {
      alert(err.response?.data?.message || 'Failed to delete employee');
    }
  };

  const handleAddRecord = async (e) => {
    e.preventDefault();
    setRecError('');
    setSuccessMsg('');
    setRecSaving(true);
    try {
      const { data } = await api.post('/salary-records', {
        employeeId: selectedEmployee._id,
        employeeName: selectedEmployee.name,
        date: form.date,
        days: form.days,
        amount: roundRs(form.amount),
        yard: form.yard,
      });
      const recDate = new Date(data.date);
      if (recDate.getFullYear() === year && recDate.getMonth() === month) {
        setRecords((prev) => [data, ...prev].sort((a, b) => new Date(b.date) - new Date(a.date)));
      }
      setForm(emptyForm());
      flashSuccess(data.status === 'pending'
        ? 'Salary entry added — waiting for a super admin to approve it.'
        : 'Salary entry added successfully!');
    } catch (err) {
      setRecError(err.response?.data?.message || 'Failed to add record');
    } finally {
      setRecSaving(false);
    }
  };

  const handleDeleteRecord = async (id) => {
    if (!confirm('Delete this salary record? This cannot be undone.')) return;
    try {
      await api.delete(`/salary-records/${id}`);
      setRecords((prev) => prev.filter((r) => r._id !== id));
      setPending((prev) => prev.filter((r) => r._id !== id));
    } catch (err) {
      alert(err.response?.data?.message || 'Failed to delete');
    }
  };

  // Approve and reject both answer with the updated entry, so the row is swapped in place.
  const decide = async (id, action) => {
    try {
      const { data } = await api.patch(`/salary-records/${id}/${action}`);
      setRecords((prev) => prev.map((r) => (r._id === id ? { ...r, ...data } : r)));
      setPending((prev) => prev.filter((r) => r._id !== id));
    } catch (err) {
      alert(err.response?.data?.message || `Could not ${action}`);
    }
  };
  const handleApprove = (id) => decide(id, 'approve');
  // Rejecting keeps the entry, marked Rejected; it stops counting and can be approved again.
  const handleReject = (id) => {
    if (!confirm('Reject this salary entry? It stays on record and stops counting towards the totals.')) return;
    decide(id, 'reject');
  };

  const approveAll = async () => {
    setApprovingAll(true);
    try {
      const ids = pending.map((r) => r._id);
      const { data } = await api.patch('/salary-records/approve-many', { ids });
      setApproveAllOpen(false);
      const done = new Set(ids);
      setRecords((prev) => prev.map((r) => (done.has(r._id) && statusOf(r) === 'pending' ? { ...r, status: 'approved' } : r)));
      await loadPending();
      if (data.approved !== data.requested) {
        alert(`Approved ${data.approved} of ${data.requested}. The rest had already been decided by someone else.`);
      }
    } catch (err) {
      alert(err.response?.data?.message || 'Could not approve');
    } finally {
      setApprovingAll(false);
    }
  };

  const runPDF = async (generate) => {
    setPdfMenuOpen(false);
    setPdfLoading(true);
    try {
      await generate();
    } catch (err) {
      alert(err.message || 'Failed to generate PDF');
    } finally {
      setPdfLoading(false);
    }
  };

  const handleSummaryPDF = (allEmployees) => runPDF(() => exportSalaryPDF({
    employee: allEmployees ? null : selectedEmployee,
    month,
    year,
    apiGet: api.get,
  }));

  const handleDailyPDF = () => runPDF(async () => {
    const { data } = await api.get('/salary-records', { params: { date: reportDate } });
    if (data.length === 0) throw new Error(`No salary entries on ${reportDate}`);
    exportSalaryDailyPDF({ date: reportDate, records: data });
  });

  const handleMonthDailyPDF = (allEmployees) => runPDF(async () => {
    const employee = allEmployees ? null : selectedEmployee;
    const params = { month, year, ...(employee && { employee: employee._id }) };
    const { data } = await api.get('/salary-records', { params });
    if (data.length === 0) throw new Error(`No salary entries in ${MONTH_NAMES[month]} ${year}`);
    exportSalaryMonthDailyPDF({ month, year, records: data, employee });
  });

  const totalDays = useMemo(() => records.filter(counted).reduce((s, r) => s + daysOf(r), 0), [records]);
  const totalAmount = useMemo(() => records.filter(counted).reduce((s, r) => s + r.amount, 0), [records]);

  const yearOptions = [];
  for (let y = now.getFullYear(); y >= now.getFullYear() - 3; y--) yearOptions.push(y);

  return (
    <div style={{ maxWidth: 860, margin: '0 auto' }}>

      {/* Approval queue, across every employee and month. */}
      {isSuperAdmin && pending.length > 0 && (
        <div className="card" style={{ marginBottom: 16, padding: 0, overflow: 'hidden', borderColor: '#fcd34d' }}>
          <div style={{ padding: '12px 20px', background: '#fffbeb', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <span style={{ fontWeight: 600, fontSize: 14, color: '#a16207' }}>
              {pending.length} salary entr{pending.length === 1 ? 'y' : 'ies'} awaiting approval
            </span>
            <button className="btn-primary btn-sm" onClick={() => setApproveAllOpen(true)}>
              Approve all ({pending.length})
            </button>
          </div>
          <div style={{ maxHeight: 260, overflowY: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Employee</th>
                  <th>Yard</th>
                  <th style={{ textAlign: 'right' }}>Days</th>
                  <th style={{ textAlign: 'right' }}>Amount</th>
                  <th>Added By</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {pending.map((r) => (
                  <tr key={r._id}>
                    <td style={{ color: 'var(--text-muted)', fontSize: 13, whiteSpace: 'nowrap' }}>
                      {new Date(`${String(r.date).slice(0, 10)}T00:00:00`).toLocaleDateString()}
                    </td>
                    <td>{r.employeeName}</td>
                    <td style={{ textTransform: 'capitalize', fontSize: 13 }}>{r.yard || 'hospital'}</td>
                    <td style={{ textAlign: 'right' }}>{daysOf(r)}</td>
                    <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--primary-dark)' }}>{fmtMoney(r.amount)}</td>
                    <td style={{ color: 'var(--text-muted)', fontSize: 13 }}>{r.createdBy || '—'}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button className="btn-primary btn-sm" onClick={() => handleApprove(r._id)}>Approve</button>
                        <button className="btn-danger btn-sm" onClick={() => handleReject(r._id)}>Reject</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {approveAllOpen && (
        <ApproveAllDialog
          rows={pending}
          scope="every pending salary entry, all employees and months"
          noun="salary record"
          amountKey="amount"
          labelOf={(r) => `${r.employeeName} · ${daysOf(r)} day${daysOf(r) === 1 ? '' : 's'}`}
          busy={approvingAll}
          onConfirm={approveAll}
          onCancel={() => setApproveAllOpen(false)}
        />
      )}

      {/* Employee combobox */}
      <div className="card" style={{ marginBottom: 16, padding: '16px 20px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <span style={{ fontWeight: 600, fontSize: 15, whiteSpace: 'nowrap' }}>Employee</span>

          {selectedEmployee ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{
                display: 'inline-flex', alignItems: 'center', gap: 6,
                background: 'var(--primary-light)', color: 'var(--primary-dark)',
                borderRadius: 20, padding: '4px 12px', fontWeight: 600, fontSize: 14,
              }}>
                {selectedEmployee.name}
                <button
                  onClick={() => setSelectedEmployee(null)}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--primary-dark)', fontSize: 16, lineHeight: 1, padding: 0 }}
                >
                  ×
                </button>
              </span>
              {isSuperAdmin && (
                <button className="btn-danger btn-sm" onClick={handleDeleteEmployee}>Delete Employee</button>
              )}
            </div>
          ) : (
            <div ref={comboRef} style={{ position: 'relative', flex: '1 1 240px', maxWidth: 340 }}>
              <input
                type="text"
                placeholder={loadingEmp ? 'Loading...' : 'Type employee name...'}
                value={query}
                disabled={loadingEmp}
                onChange={(e) => { setQuery(e.target.value); setDropdownOpen(true); }}
                onFocus={() => setDropdownOpen(true)}
                style={{ width: '100%', marginBottom: 0 }}
              />
              {dropdownOpen && (query.trim() !== '' || filteredEmployees.length > 0) && (
                <div style={{
                  position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 200,
                  background: 'white', border: '1px solid var(--border)', borderRadius: 6,
                  boxShadow: 'var(--shadow)', maxHeight: 220, overflowY: 'auto', marginTop: 2,
                }}>
                  {filteredEmployees.map((emp) => (
                    <div
                      key={emp._id}
                      onMouseDown={() => handleSelectEmployee(emp)}
                      style={{
                        padding: '9px 14px', cursor: 'pointer', fontSize: 14,
                        borderBottom: '1px solid var(--border)',
                      }}
                      onMouseEnter={(e) => e.currentTarget.style.background = 'var(--primary-light)'}
                      onMouseLeave={(e) => e.currentTarget.style.background = 'white'}
                    >
                      {emp.name}
                    </div>
                  ))}
                  {query.trim() && !exactMatch && (
                    <div
                      onMouseDown={handleCreateEmployee}
                      style={{
                        padding: '9px 14px', cursor: 'pointer', fontSize: 14,
                        color: 'var(--primary-dark)', fontWeight: 500,
                      }}
                      onMouseEnter={(e) => e.currentTarget.style.background = 'var(--primary-light)'}
                      onMouseLeave={(e) => e.currentTarget.style.background = 'white'}
                    >
                      {empSaving ? 'Creating...' : `+ Create "${query.trim()}"`}
                    </div>
                  )}
                  {filteredEmployees.length === 0 && !query.trim() && (
                    <div style={{ padding: '9px 14px', fontSize: 13, color: 'var(--text-muted)' }}>No employees yet.</div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* PDF download button */}
          <div ref={pdfMenuRef} style={{ position: 'relative', marginLeft: 'auto' }}>
            <button
              className="btn-ghost btn-sm"
              onClick={() => setPdfMenuOpen((o) => !o)}
              disabled={pdfLoading}
              style={{ display: 'flex', alignItems: 'center', gap: 6 }}
            >
              {pdfLoading ? 'Generating...' : '⬇ Download PDF'}
            </button>
            {pdfMenuOpen && (
              <div style={{
                position: 'absolute', right: 0, top: '100%', marginTop: 4, zIndex: 200,
                background: 'white', border: '1px solid var(--border)', borderRadius: 6,
                boxShadow: 'var(--shadow-md)', width: 300, padding: 14,
                display: 'grid', gap: 14,
              }}>
                <PdfSection title="Daily report — all employees">
                  <input type="date" value={reportDate} max={todayStr()} onChange={(e) => setReportDate(e.target.value)} />
                  <button className="btn-primary btn-sm" onClick={handleDailyPDF}>Download</button>
                </PdfSection>

                <PdfSection title="Month, day by day">
                  <div style={{ display: 'flex', gap: 6 }}>
                    <select value={month} onChange={(e) => setMonth(Number(e.target.value))}>
                      {MONTH_NAMES.map((m, i) => <option key={i} value={i}>{m}</option>)}
                    </select>
                    <select value={year} onChange={(e) => setYear(Number(e.target.value))} style={{ width: 90 }}>
                      {yearOptions.map((y) => <option key={y} value={y}>{y}</option>)}
                    </select>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {selectedEmployee && (
                      <button className="btn-primary btn-sm" style={{ flex: 1 }} onClick={() => handleMonthDailyPDF(false)}>
                        {selectedEmployee.name}
                      </button>
                    )}
                    <button className="btn-primary btn-sm" style={{ flex: 1 }} onClick={() => handleMonthDailyPDF(true)}>
                      All Employees
                    </button>
                  </div>
                </PdfSection>

                <PdfSection title="All-time monthly summary">
                  <div style={{ display: 'flex', gap: 6 }}>
                    {selectedEmployee && (
                      <button className="btn-ghost btn-sm" style={{ flex: 1 }} onClick={() => handleSummaryPDF(false)}>
                        {selectedEmployee.name}
                      </button>
                    )}
                    <button className="btn-ghost btn-sm" style={{ flex: 1 }} onClick={() => handleSummaryPDF(true)}>
                      All Employees
                    </button>
                  </div>
                </PdfSection>
              </div>
            )}
          </div>
        </div>
      </div>

      {!selectedEmployee ? (
        <div className="card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 200 }}>
          <p style={{ color: 'var(--text-muted)', fontSize: 14 }}>Search or create an employee above to view their salary records.</p>
        </div>
      ) : (
        <div>
          {/* Month selector */}
          <div className="card" style={{ marginBottom: 16, padding: '14px 20px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>Month:</span>
              <select value={month} onChange={(e) => setMonth(Number(e.target.value))} style={{ width: 130 }}>
                {MONTH_NAMES.map((m, i) => <option key={i} value={i}>{m}</option>)}
              </select>
              <select value={year} onChange={(e) => setYear(Number(e.target.value))} style={{ width: 90 }}>
                {yearOptions.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </div>
          </div>

          {/* Stats */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12, marginBottom: 16 }}>
            <div className="card" style={{ padding: '16px 20px' }}>
              <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--primary-dark)' }}>
                {totalDays}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>Total Days</div>
            </div>
            <div className="card" style={{ padding: '16px 20px' }}>
              <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--primary-dark)' }}>
                {totalAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                Total Paid — {MONTH_NAMES[month]} {year}
              </div>
            </div>
          </div>

          {/* Add entry form */}
          <div className="card" style={{ marginBottom: 16 }}>
            <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 14 }}>Add Entry</h3>
            {successMsg && (
              <div style={{ background: 'var(--primary-light)', color: 'var(--primary-dark)', padding: '10px 12px', borderRadius: 8, marginBottom: 12, fontSize: 13, fontWeight: 500 }}>
                ✓ {successMsg}
              </div>
            )}
            <form onSubmit={handleAddRecord}>
              <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                <div className="form-group" style={{ marginBottom: 0, flex: '1 1 140px' }}>
                  <label>Date</label>
                  <input
                    type="date"
                    value={form.date}
                    max={todayStr()}
                    onChange={(e) => setForm({ ...form, date: e.target.value })}
                    required
                  />
                </div>
                <div className="form-group" style={{ marginBottom: 0, flex: '1 1 150px' }}>
                  <label>Yard</label>
                  <div style={{ display: 'flex', gap: 4 }}>
                    {['hospital', 'nayawala'].map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => setForm({ ...form, yard: v })}
                        style={{
                          flex: 1, padding: '8px 0', borderRadius: 6, fontSize: 13,
                          fontWeight: form.yard === v ? 600 : 400,
                          background: form.yard === v ? 'var(--primary)' : 'transparent',
                          color: form.yard === v ? 'white' : 'var(--text-muted)',
                          border: form.yard === v ? '1px solid var(--primary)' : '1px solid var(--border)',
                          cursor: 'pointer', textTransform: 'capitalize',
                        }}
                      >
                        {v}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="form-group" style={{ marginBottom: 0, flex: '0 1 90px' }}>
                  <label>Days</label>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    inputMode="numeric"
                    value={form.days}
                    onChange={(e) => setForm({ ...form, days: e.target.value })}
                    required
                  />
                </div>
                <div className="form-group" style={{ marginBottom: 0, flex: '1 1 130px' }}>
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
                <button type="submit" className="btn-primary" style={{ whiteSpace: 'nowrap', padding: '8px 20px' }} disabled={recSaving}>
                  {recSaving ? 'Saving...' : 'Add Entry'}
                </button>
              </div>
              {recError && <p className="error-msg" style={{ marginTop: 8, marginBottom: 0 }}>{recError}</p>}
            </form>
          </div>

          {/* Records table */}
          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            <div style={{ padding: '14px 20px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ fontSize: 15, fontWeight: 600 }}>
                {MONTH_NAMES[month]} {year}
              </h3>
              <span style={{ color: 'var(--text-muted)', fontSize: 13 }}>{records.length} entries</span>
            </div>

            {loadingRec ? (
              <div className="empty-state">Loading...</div>
            ) : records.length === 0 ? (
              <div className="empty-state">No entries for this month.</div>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Recorded Date</th>
                    <th>Yard</th>
                    <th style={{ textAlign: 'right' }}>Days</th>
                    <th style={{ textAlign: 'right' }}>Amount</th>
                    <th>Status</th>
                    <th>Added By</th>
                    {isSuperAdmin && <th />}
                  </tr>
                </thead>
                <tbody>
                  {records.map((r) => (
                    <tr key={r._id}>
                      <td style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                        {new Date(r.date).toLocaleDateString('en-US', { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' })}
                      </td>
                      {/* Salary keeps the day worked in `date`, so createdAt was never overwritten
                          and is the moment the row was keyed in. */}
                      <td style={{ color: 'var(--text-muted)', whiteSpace: 'nowrap', fontSize: 13 }}>
                        {r.createdAt ? (
                          <>
                            {new Date(r.createdAt).toLocaleDateString()}{' '}
                            <span style={{ fontSize: 12 }}>
                              {new Date(r.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                            {localDate(r.createdAt) !== String(r.date).slice(0, 10) && (
                              <span title="Entered on a different day from the day worked"
                                    style={{ marginLeft: 4, color: 'var(--warning)', fontWeight: 600 }}>•</span>
                            )}
                          </>
                        ) : '—'}
                      </td>
                      <td>
                        <span className="badge" style={{ background: (r.yard || 'hospital') === 'hospital' ? '#dbeafe' : '#dcfce7', color: (r.yard || 'hospital') === 'hospital' ? '#1d4ed8' : '#15803d', textTransform: 'capitalize' }}>
                          {r.yard || 'hospital'}
                        </span>
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 500 }}>{daysOf(r)}</td>
                      <td style={{ textAlign: 'right', fontWeight: 700, color: counted(r) ? 'var(--primary-dark)' : 'var(--text-muted)', textDecoration: counted(r) ? 'none' : 'line-through' }}>
                        {fmtMoney(r.amount)}
                      </td>
                      <td><StatusBadge record={r} /></td>
                      <td style={{ color: 'var(--text-muted)', fontSize: 13 }}>{r.createdBy || '—'}</td>
                      {isSuperAdmin && (
                        <td style={{ whiteSpace: 'nowrap' }}>
                          {statusOf(r) === 'pending' ? (
                            <div style={{ display: 'flex', gap: 4 }}>
                              <button className="btn-primary btn-sm" onClick={() => handleApprove(r._id)}>Approve</button>
                              <button className="btn-danger btn-sm" onClick={() => handleReject(r._id)}>Reject</button>
                            </div>
                          ) : statusOf(r) === 'rejected' ? (
                            <div style={{ display: 'flex', gap: 4 }}>
                              <button className="btn-ghost btn-sm" onClick={() => handleApprove(r._id)}>Approve</button>
                              <button className="btn-danger btn-sm" onClick={() => handleDeleteRecord(r._id)}>Delete</button>
                            </div>
                          ) : (
                            <button className="btn-danger btn-sm" onClick={() => handleDeleteRecord(r._id)}>Delete</button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr style={{ background: '#f8fafc' }}>
                    <td colSpan={3} style={{ fontWeight: 600, padding: '10px 16px' }}>Total</td>
                    <td style={{ textAlign: 'right', fontWeight: 700, padding: '10px 16px' }}>
                      {totalDays}
                    </td>
                    <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--primary-dark)', padding: '10px 16px' }}>
                      {totalAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                    </td>
                    <td colSpan={isSuperAdmin ? 3 : 2} />
                  </tr>
                </tfoot>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function PdfSection({ title, children }) {
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
        {title}
      </div>
      {children}
    </div>
  );
}
