'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Download, FileBarChart2, Printer, RefreshCw } from 'lucide-react';

type Row = Record<string, unknown>;
type Filters = { projects: { id: number; name: string }[]; employees: { id: number; fullName: string }[] };
type Report = { type: string; rows: Row[]; summary: { count: number; completed: number; overdue: number } };
const reportOptions = [
  ['project-performance','Project performance'],['project-progress','Project progress'],['task-completion','Task completion'],
  ['employee-performance','Employee performance'],['team-performance','Team performance'],['resource-utilization','Resource utilization'],
  ['risk-reports','Risk report'],['issue-reports','Issue report'],['project-budget','Project budget'],
  ['time-tracking','Time tracking'],['overdue-tasks','Overdue tasks'],['client-reports','Client report'],
] as const;
const headers = () => ({ Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` });
const labels: Record<string, string> = {
  projectName: 'Project', taskTitle: 'Task', employeeName: 'Employee', employeeCode: 'Employee code',
  fullName: 'Employee', projectId: 'Project ID', employeeId: 'Employee ID', taskId: 'Task ID',
  progressPercent: 'Progress %', totalTasks: 'Tasks', completedTasks: 'Completed', overdueTasks: 'Overdue',
  weeklyCapacityHours: 'Capacity hours/week', allocatedHours: 'Allocated hours/week',
  trackedMinutes: 'Tracked minutes', durationMinutes: 'Duration minutes', hoursPerWeek: 'Hours/week',
  dueDate: 'Due date', startDate: 'Start date', completedAt: 'Completed at', startedAt: 'Started at',
  endedAt: 'Ended at', taskCount: 'Task count', budget: 'Budget', clientName: 'Client',
  ownerName: 'Responsible person', priority: 'Priority', severity: 'Severity', status: 'Status',
  probability: 'Probability', impact: 'Impact', category: 'Category', resolution: 'Resolution',
  overAllocated: 'Over capacity', utilizationPercent: 'Utilization %', assignedTasks: 'Assigned tasks',
  department: 'Department', billable: 'Billable', assignees: 'Assignees', deadline: 'Deadline',
};

const clientReportTypes = new Set<string>(['project-performance', 'project-progress', 'task-completion', 'client-reports']);

export default function ReportsPage({ apiBase, role = '', signedIn, onSignIn }: { apiBase?: string; role?: string; signedIn: boolean; onSignIn: () => void }) {
  const options = role === 'client' ? reportOptions.filter(([value]) => clientReportTypes.has(value)) : reportOptions;
  const [filters, setFilters] = useState<Filters>({ projects: [], employees: [] });
  const [type, setType] = useState<string>('project-performance');
  const [from, setFrom] = useState(() => `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-01`);
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [projectId, setProjectId] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [report, setReport] = useState<Report | null>(null);
  const [metric, setMetric] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const loadFilters = useCallback(async () => {
    if (!apiBase || !signedIn) return;
    try {
      const response = await fetch(`${apiBase}/api/reports/filters`, { headers: headers() });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Could not load report filters.');
      setFilters(result.data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load report filters.');
    }
  }, [apiBase, signedIn]);

  const loadReport = useCallback(async () => {
    if (!apiBase || !signedIn) return;
    setLoading(true);
    setError('');
    try {
      const query = new URLSearchParams({ from, to });
      if (projectId) query.set('projectId', projectId);
      if (employeeId) query.set('employeeId', employeeId);
      const response = await fetch(`${apiBase}/api/reports/${type}?${query}`, { headers: headers() });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Could not generate report.');
      setReport(result.data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not generate report.');
      setReport(null);
    } finally {
      setLoading(false);
    }
  }, [apiBase, employeeId, from, projectId, signedIn, to, type]);

  useEffect(() => { void loadFilters(); }, [loadFilters]);
  useEffect(() => {
    if (role === 'client' && !clientReportTypes.has(type)) setType('project-performance');
  }, [role, type]);
  useEffect(() => { void loadReport(); }, [loadReport]);
  useEffect(() => {
    if (!signedIn) { setFilters({ projects: [], employees: [] }); setReport(null); setError(''); }
  }, [signedIn]);

  const numericColumns = useMemo(() => {
    const first = report?.rows[0];
    return first ? Object.keys(first).filter((key) => typeof first[key] === 'number' || key === 'overAllocated') : [];
  }, [report]);
  useEffect(() => {
    if (numericColumns.length && !numericColumns.includes(metric)) setMetric(numericColumns[0]);
  }, [metric, numericColumns]);
  const chartRows = useMemo(() => (report?.rows ?? []).slice(0, 20).map((row) => ({
    name: String(row.projectName ?? row.employeeName ?? row.taskTitle ?? row.title ?? row.clientName ?? `#${row.projectId ?? row.employeeId ?? ''}`).slice(0, 24),
    value: metric === 'overAllocated' ? row.overAllocated ? 1 : 0 : Number(row[metric] ?? 0),
  })), [metric, report]);

  function exportFile(excel = false) {
    if (!report?.rows.length) return;
    const columns = [...new Set(report.rows.flatMap((row) => Object.keys(row)))];
    const textValue = (value: unknown) => {
      let text = Array.isArray(value) ? value.join('; ') : String(value ?? '');
      if (typeof value === 'object' && value !== null && !Array.isArray(value)) text = JSON.stringify(value);
      return text;
    };
    const urlEscape = (value: string) => {
      let clean = '';
      for (let index = 0; index < value.length; index += 1) {
        const code = value.charCodeAt(index);
        if (code === 9 || code === 10 || code === 13 || code >= 32) clean += value[index];
      }
      return clean.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;').replaceAll("'", '&apos;');
    };
    const csvCell = (value: unknown) => {
      let text = textValue(value);
      if (/^\s*[=+\-@]/.test(text)) text = `'${text}`;
      return `"${text.replaceAll('"', '""')}"`;
    };
    const csv = [columns.map((column) => csvCell(labels[column] ?? column)).join(','), ...report.rows.map((row) => columns.map((column) => csvCell(row[column])).join(','))].join('\r\n');
    const workbook = `<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Report"><Table><Row>${columns.map((column) => `<Cell><Data ss:Type="String">${urlEscape(labels[column] ?? column)}</Data></Cell>`).join('')}</Row>${report.rows.map((row) => `<Row>${columns.map((column) => {
      const value = row[column];
      const numeric = typeof value === 'number' && Number.isFinite(value);
      return `<Cell><Data ss:Type="${numeric ? 'Number' : 'String'}">${urlEscape(numeric ? String(value) : textValue(value))}</Data></Cell>`;
    }).join('')}</Row>`).join('')}</Table></Worksheet></Workbook>`;
    const url = URL.createObjectURL(new Blob(
      [excel ? workbook : `\ufeff${csv}`],
      { type: excel ? 'application/vnd.ms-excel;charset=utf-8' : 'text/csv;charset=utf-8' },
    ));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${type}-${from}-${to}.${excel ? 'xls' : 'csv'}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <section className="reports-page">
    {!signedIn && <div className="connect-banner"><span>Sign in to generate live workspace reports.</span><button onClick={onSignIn}>Sign in</button></div>}
    <article className="panel">
      <div className="panel-heading"><div><h2>Advanced reporting</h2><p>Interactive views calculated from authorized database records.</p></div><button onClick={() => void loadReport()} aria-label="Refresh report"><RefreshCw size={16} /></button></div>
      {error && <div className="client-error">{error}<button onClick={() => setError('')} aria-label="Dismiss">×</button></div>}
      <div className="report-filters">
        <label>Report<select value={type} onChange={(event) => setType(event.target.value)}>{options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label>From<input type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} /></label>
        <label>To<input type="date" value={to} min={from} onChange={(event) => setTo(event.target.value)} /></label>
        <label>Project<select value={projectId} onChange={(event) => setProjectId(event.target.value)}><option value="">All authorized projects</option>{filters.projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label>
        <label>Employee<select value={employeeId} onChange={(event) => setEmployeeId(event.target.value)}><option value="">All authorized employees</option>{filters.employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.fullName}</option>)}</select></label>
        <button className="primary-button" onClick={() => void loadReport()} disabled={loading || !signedIn}><FileBarChart2 size={15} />{loading ? 'Loading…' : 'Run report'}</button>
      </div>
      {report && <div className="report-summary">
        <article><small>Records</small><strong>{report.summary.count}</strong></article>
        <article><small>Completed</small><strong>{report.summary.completed}</strong></article>
        <article><small>Overdue in result</small><strong>{report.summary.overdue}</strong></article>
        <div className="report-export"><button onClick={() => exportFile()} disabled={!report.rows.length}>CSV <Download size={14} /></button><button onClick={() => exportFile(true)} disabled={!report.rows.length}>Excel (.xls) <Download size={14} /></button><button onClick={() => window.print()}><Printer size={14} />PDF / Print</button></div>
      </div>}
    </article>
    {report && <article className="panel report-chart-panel">
      <div className="panel-heading"><div><h2>{options.find(([value]) => value === type)?.[1] ?? 'Report'} chart</h2><p>Showing up to 20 matching records.</p></div><label>Metric<select value={metric} onChange={(event) => setMetric(event.target.value)}>{numericColumns.map((column) => <option key={column} value={column}>{labels[column] ?? column}</option>)}</select></label></div>
      {numericColumns.length && report.rows.length ? <div className="report-chart"><ResponsiveContainer width="100%" height="100%"><BarChart data={chartRows} margin={{ top: 8, right: 12, left: 0, bottom: 52 }}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="name" angle={-25} textAnchor="end" interval={0} tick={{ fontSize: 11 }} /><YAxis /><Tooltip /><Bar dataKey="value" name={labels[metric] ?? metric} fill="#6258e8" radius={[5,5,0,0]} /></BarChart></ResponsiveContainer></div> : <p className="client-phone">No chartable records for these filters.</p>}
    </article>}
    {report && <article className="panel report-table-panel"><div className="panel-heading"><div><h2>Report details</h2><p>Database results are capped at 1,000 rows.</p></div></div><div className="clients-table-wrap"><table className="clients-table"><thead><tr>{report.rows[0] && Object.keys(report.rows[0]).map((column) => <th key={column}>{labels[column] ?? column}</th>)}</tr></thead><tbody>{report.rows.map((row, index) => <tr key={String(row.projectId ?? row.taskId ?? row.employeeId ?? row.riskId ?? row.issueId ?? row.timeEntryId ?? index)}>{Object.entries(row).map(([key, value]) => <td key={key}>{typeof value === 'boolean' ? value ? 'Yes' : 'No' : value == null ? '—' : typeof value === 'object' ? JSON.stringify(value) : String(value).slice(0, 180)}</td>)}</tr>)}</tbody></table>{!report.rows.length && <div className="empty-state"><FileBarChart2 size={18} /><strong>No matching records</strong><span>Adjust the report or date filters.</span></div>}</div></article>}
  </section>;
}
