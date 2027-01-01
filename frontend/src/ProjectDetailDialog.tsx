import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { CalendarDays, Check, CircleAlert, Download, FileText, FolderKanban, Pencil, RefreshCw, ShieldAlert, Target, Users, X } from 'lucide-react';

type ProjectStatus = 'planning' | 'active' | 'on_hold' | 'completed' | 'cancelled';
type TaskStatus = 'backlog' | 'todo' | 'in_progress' | 'under_review' | 'on_hold' | 'completed' | 'cancelled';

type DetailTask = {
  id: number; projectId: number; title: string; description?: string | null; status: TaskStatus; priority: string;
  startDate?: string | null; dueDate?: string | null; completedAt?: string | null; createdAt?: string | null; updatedAt?: string | null;
  assigneeIds: number[]; assigneeNames: string; isMine: boolean;
};
type DetailMember = { id: number; name: string; designation?: string | null; employeeCode?: string | null; departmentName?: string | null; isManager: boolean };
type DetailMilestone = { id: number; name: string; dueDate?: string | null; status: string; ownerName?: string | null; completedAt?: string | null };
type DetailRisk = { id: number; title: string; description?: string | null; category?: string | null; probability?: string | null; impact?: string | null; severity?: string | null; mitigation?: string | null; dueDate?: string | null; status: string; ownerName?: string | null };
type DetailIssue = { id: number; title: string; description?: string | null; resolution?: string | null; priority?: string | null; severity?: string | null; status: string; dueDate?: string | null; escalationLevel?: number; ownerName?: string | null; reporterName?: string | null; resolvedAt?: string | null };
type DetailFile = { id: number; name: string; mimeType?: string | null; byteSize: number; version: number; issueId?: number | null; uploadedBy?: string | null; createdAt?: string | null };
type ProjectDetail = {
  id: number; code: string; name: string; description?: string | null; status: ProjectStatus; priority: 'low' | 'medium' | 'high' | 'urgent';
  startDate?: string | null; deadline?: string | null; budget?: number | string | null;
  clientId?: number | null; clientName?: string | null; clientContactName?: string | null; managerName?: string | null;
  createdAt?: string | null; updatedAt?: string | null;
  taskCount: number; completedTasks: number; progress: number; teamSize?: number;
  myTaskCount?: number; myCompletedTasks?: number; myOpenTasks?: number; myOverdueTasks?: number; myProgress?: number;
  tasks: DetailTask[]; members: DetailMember[]; milestones: DetailMilestone[]; risks: DetailRisk[]; issues: DetailIssue[]; files: DetailFile[];
};

const projectStatusLabel: Record<string, string> = { planning: 'Planning', active: 'Active', on_hold: 'On hold', completed: 'Completed', cancelled: 'Cancelled' };
const editableStatuses: TaskStatus[] = ['todo', 'in_progress', 'under_review', 'on_hold', 'completed'];
const allStatuses: TaskStatus[] = ['backlog', 'todo', 'in_progress', 'under_review', 'on_hold', 'completed', 'cancelled'];
const statusLabel = (status: string) => status.replaceAll('_', ' ');
const dateText = (value?: string | null) => value ? String(value).slice(0, 10) : 'Not set';
const dateTimeText = (value?: string | null) => {
  if (!value) return 'Not set';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toLocaleString();
};
const sizeText = (bytes: number) => {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

function Info({ label, value }: { label: string; value: ReactNode }) {
  return <div style={{ padding: '10px 12px', borderRadius: 10, background: '#fafafe', border: '1px solid #eeeef4' }}>
    <div style={{ fontSize: 8, letterSpacing: '.4px', textTransform: 'uppercase', color: '#a0a1ae', fontWeight: 700 }}>{label}</div>
    <div style={{ marginTop: 5, fontSize: 11, lineHeight: 1.45, color: '#38394b', fontWeight: 600, wordBreak: 'break-word' }}>{value}</div>
  </div>;
}

function Section({ icon, title, count, subtitle, children }: { icon: ReactNode; title: string; count: number; subtitle?: string; children: ReactNode }) {
  return <article className="panel" style={{ padding: 16, marginTop: 14, boxShadow: 'none' }}>
    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, marginBottom: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ width: 28, height: 28, display: 'grid', placeItems: 'center', borderRadius: 8, background: '#f0efff', color: '#6258e8' }}>{icon}</span>
        <div>
          <h3 style={{ margin: 0, font: '700 13px Manrope, sans-serif', color: '#292a3e' }}>{title} <span style={{ color: '#999aa8', fontWeight: 500 }}>({count})</span></h3>
          {subtitle && <p style={{ margin: '3px 0 0', fontSize: 10, color: '#9a9ba8' }}>{subtitle}</p>}
        </div>
      </div>
    </div>
    {children}
  </article>;
}

function Empty({ children }: { children: ReactNode }) {
  return <div style={{ padding: '14px 0 4px', textAlign: 'center', color: '#999aa8', fontSize: 11 }}>{children}</div>;
}

type EmployeeOption = { id: number; fullName: string };

function TaskEditDialog({ apiBase, signedIn, task, employees, onClose, onSaved }: {
  apiBase?: string; signedIn: boolean; task: DetailTask; employees: EmployeeOption[]; onClose: () => void; onSaved: (message: string) => void | Promise<void>;
}) {
  const [form, setForm] = useState({
    title: task.title,
    description: task.description ?? '',
    status: task.status as TaskStatus,
    priority: task.priority,
    dueDate: task.dueDate?.slice(0, 10) ?? '',
    assigneeIds: task.assigneeIds.map(String),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const update = (field: keyof typeof form, value: string | string[]) => setForm((current) => ({ ...current, [field]: value }));

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!apiBase || !signedIn) { setError('Sign in to update this task.'); return; }
    setBusy(true); setError('');
    try {
      const response = await fetch(`${apiBase}/api/tasks/${task.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` },
        body: JSON.stringify({
          title: form.title,
          description: form.description || null,
          status: form.status,
          priority: form.priority,
          dueDate: form.dueDate || null,
          assigneeIds: form.assigneeIds.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Could not update task.');
      await onSaved(`Task updated: ${form.title}.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not update task.');
    } finally {
      setBusy(false);
    }
  }

  return <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <form className="login-dialog project-dialog" onSubmit={submit} style={{ width: 'min(100%, 560px)', maxHeight: '92vh', overflowY: 'auto' }}>
      <div className="dialog-top">
        <div className="brand-mark"><Pencil size={17} /></div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button>
      </div>
      <h2>Edit task</h2>
      <p>Update task details, assignment and work status.</p>
      {error && <div className="client-error" style={{ margin: '0 0 10px' }}>{error}<button type="button" onClick={() => setError('')} aria-label="Dismiss"><X size={14} /></button></div>}
      <label>Task title<input autoFocus required minLength={2} maxLength={240} value={form.title} onChange={(event) => update('title', event.target.value)} /></label>
      <label>Description<textarea rows={3} value={form.description} onChange={(event) => update('description', event.target.value)} /></label>
      <div className="client-form-row">
        <label>Status<select value={form.status} onChange={(event) => update('status', event.target.value)}>{allStatuses.map((status) => <option key={status} value={status}>{statusLabel(status)}</option>)}</select></label>
        <label>Priority<select value={form.priority} onChange={(event) => update('priority', event.target.value)}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="urgent">Urgent</option></select></label>
      </div>
      <label>Due date<input type="date" value={form.dueDate} onChange={(event) => update('dueDate', event.target.value)} /></label>
      <label>Assignees<select multiple value={form.assigneeIds} onChange={(event) => update('assigneeIds', [...event.target.selectedOptions].map((option) => option.value))}>{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.fullName}</option>)}</select><small className="form-help">Hold Ctrl to select more than one person.</small></label>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
        <button type="button" className="select-button" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="submit" className="primary-button" disabled={busy}>{busy ? 'Saving…' : 'Save task'}</button>
      </div>
    </form>
  </div>;
}

export default function ProjectDetailDialog({ apiBase, signedIn, projectId, role = '', onClose, onChanged, onEditProject, onOpenEmployeeProjects }: {
  apiBase?: string; signedIn: boolean; projectId: number; role?: string; onClose: () => void; onChanged?: () => void; onEditProject?: (project: ProjectDetail) => void;
  onOpenEmployeeProjects?: (employeeId: number, name: string) => void;
}) {
  const isEmployee = role === 'employee';
  const canManageAll = ['company_admin', 'project_manager', 'team_leader'].includes(role);
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyTask, setBusyTask] = useState<number | null>(null);
  const [downloading, setDownloading] = useState<number | null>(null);
  const [editingTask, setEditingTask] = useState<DetailTask | null>(null);
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const token = () => localStorage.getItem('worksphere_access_token') ?? '';

  const load = useCallback(async (silent = false) => {
    if (!apiBase || !signedIn || !projectId) return;
    if (!silent) setLoading(true);
    if (!silent) setError('');
    try {
      const response = await fetch(`${apiBase}/api/projects/${projectId}`, { headers: { Authorization: `Bearer ${token()}` } });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Could not load project details.');
      setProject(result.data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load project details.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [apiBase, projectId, signedIn]);

  useEffect(() => {
    setProject(null); setError(''); setNotice('');
    void load();
  }, [load]);

  useEffect(() => {
    if (!canManageAll || !apiBase || !signedIn) { setEmployees([]); return; }
    let cancelled = false;
    fetch(`${apiBase}/api/employees`, { headers: { Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` } })
      .then((response) => response.ok ? response.json() : null)
      .then((result) => {
        if (cancelled || !result) return;
        const options = Array.isArray(result.data) ? result.data
          .filter((employee: any) => employee.employmentStatus === 'active' && employee.id && employee.fullName)
          .map((employee: any) => ({ id: Number(employee.id), fullName: String(employee.fullName) })) : [];
        setEmployees(options);
      })
      .catch(() => { if (!cancelled) setEmployees([]); });
    return () => { cancelled = true; };
  }, [apiBase, canManageAll, signedIn]);

  async function changeTaskStatus(task: DetailTask, status: TaskStatus) {
    if (!apiBase || !signedIn) return;
    setBusyTask(task.id); setError(''); setNotice('');
    try {
      const response = await fetch(`${apiBase}/api/tasks/${task.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
        body: JSON.stringify({ status }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Could not update task progress.');
      setNotice(`Progress saved: ${task.title} → ${statusLabel(status)}.`);
      await load(true);
      onChanged?.();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not update task progress.');
    } finally {
      setBusyTask(null);
    }
  }

  async function downloadFile(file: DetailFile) {
    if (!apiBase || !signedIn) return;
    setDownloading(file.id); setError('');
    try {
      const response = await fetch(`${apiBase}/api/files/${file.id}/download`, { headers: { Authorization: `Bearer ${token()}` } });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(result?.error ?? 'Could not download file.');
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url; anchor.download = file.name; document.body.appendChild(anchor); anchor.click(); anchor.remove();
      URL.revokeObjectURL(url);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not download file.');
    } finally {
      setDownloading(null);
    }
  }

  const hasPersonal = project && project.myTaskCount !== undefined && project.myTaskCount !== null;
  const employeeOptions = (() => {
    const map = new Map<number, string>();
    for (const employee of employees) map.set(employee.id, employee.fullName);
    for (const member of project?.members ?? []) if (!map.has(member.id)) map.set(member.id, member.name);
    return Array.from(map, ([id, fullName]) => ({ id, fullName }));
  })();

  return <>
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="login-dialog project-dialog" role="dialog" aria-modal="true" aria-label="Project details" style={{ width: 'min(100%, 980px)', maxHeight: '92vh', overflowY: 'auto', padding: 22, display: 'block' }}>
      <div className="dialog-top" style={{ marginBottom: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 11, minWidth: 0 }}>
          <div className="brand-mark"><FolderKanban size={18} /></div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 9, letterSpacing: '.5px', textTransform: 'uppercase', color: '#999aa8', fontWeight: 700 }}>{project ? `${project.code} · Full project details` : 'Project details'}</div>
            <h2 style={{ margin: '2px 0 0', overflowWrap: 'anywhere' }}>{project?.name ?? 'Open project'}</h2>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 'none' }}>
          {onEditProject && project && <button type="button" className="select-button" onClick={() => onEditProject(project)} title="Edit project details"><Pencil size={13} /> Edit project</button>}
          <button type="button" className="select-button" onClick={() => void load()} disabled={loading} title="Refresh project details"><RefreshCw size={13} /> {loading ? 'Loading…' : 'Refresh'}</button>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
      </div>

      {error && <div className="client-error" style={{ margin: '0 0 12px' }}>{error}<button onClick={() => setError('')} aria-label="Dismiss"><X size={14} /></button></div>}
      {notice && <div className="client-notice" style={{ margin: '0 0 12px' }}>{notice}<button onClick={() => setNotice('')} aria-label="Dismiss"><X size={14} /></button></div>}
      {loading && !project && <div className="client-loading">Loading full project details…</div>}
      {!loading && !project && !error && <Empty>Project details are not available.</Empty>}

      {project && <>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
          <span className={`client-status project-status-${project.status.replaceAll('_', '-')}`}>{projectStatusLabel[project.status] ?? project.status}</span>
          <span className={`priority priority-${project.priority}`}><i />{project.priority} priority</span>
          {project.clientName && <span style={{ fontSize: 10, color: '#858695' }}>Client: <strong style={{ color: '#4d4e60' }}>{project.clientName}</strong></span>}
          {project.managerName && <span style={{ fontSize: 10, color: '#858695' }}>Manager: <strong style={{ color: '#4d4e60' }}>{project.managerName}</strong></span>}
        </div>

        <article className="panel" style={{ padding: 14, boxShadow: 'none' }}>
          <div style={{ fontSize: 8, letterSpacing: '.4px', textTransform: 'uppercase', color: '#a0a1ae', fontWeight: 700, marginBottom: 6 }}>Project description</div>
          <div style={{ whiteSpace: 'pre-wrap', fontSize: 12, lineHeight: 1.65, color: '#4d4e60' }}>{project.description || 'No description provided.'}</div>
        </article>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(155px, 1fr))', gap: 9, marginTop: 12 }}>
          <Info label="Project code" value={project.code} />
          <Info label="Client" value={project.clientName ? `${project.clientName}${project.clientContactName ? ` · ${project.clientContactName}` : ''}` : 'No client'} />
          <Info label="Project manager" value={project.managerName || 'Not assigned'} />
          <Info label="Start date" value={dateText(project.startDate)} />
          <Info label="Deadline" value={dateText(project.deadline)} />
          {!isEmployee && <Info label="Budget" value={project.budget !== null && project.budget !== undefined ? `₹${Number(project.budget).toLocaleString('en-IN')}` : 'Not set'} />}
          <Info label="Team size" value={`${Number(project.teamSize ?? project.members.length)} members`} />
          <Info label="Created" value={dateTimeText(project.createdAt)} />
          <Info label="Last updated" value={dateTimeText(project.updatedAt)} />
        </div>

        <article className="panel" style={{ padding: 14, marginTop: 12, boxShadow: 'none' }}>
          <div style={{ display: 'grid', gridTemplateColumns: hasPersonal ? 'repeat(auto-fit, minmax(220px, 1fr))' : '1fr', gap: 14 }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 11, fontWeight: 700, color: '#38394b' }}>
                <span>Overall project progress</span><span>{Number(project.progress)}%</span>
              </div>
              <div className="progress-track" style={{ marginTop: 7 }}><i style={{ width: `${Number(project.progress)}%` }} /></div>
              <div style={{ marginTop: 5, fontSize: 9, color: '#999aa8' }}>{Number(project.completedTasks)} of {Number(project.taskCount)} tasks completed</div>
            </div>
            {hasPersonal && <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 11, fontWeight: 700, color: '#38394b' }}>
                <span>My work progress</span><span>{Number(project.myProgress ?? 0)}%</span>
              </div>
              <div className="progress-track" style={{ marginTop: 7 }}><i style={{ width: `${Number(project.myProgress ?? 0)}%` }} /></div>
              <div style={{ marginTop: 5, fontSize: 9, color: '#999aa8' }}>{Number(project.myCompletedTasks ?? 0)} of {Number(project.myTaskCount ?? 0)} done · {Number(project.myOpenTasks ?? 0)} open{Number(project.myOverdueTasks ?? 0) > 0 ? ` · ${Number(project.myOverdueTasks)} overdue` : ''}</div>
            </div>}
          </div>
        </article>

        <Section icon={<Check size={15} />} title="Project tasks" count={project.tasks.length} subtitle={canManageAll ? 'Full access: update status for any task in this project.' : isEmployee ? 'You can update status only for tasks assigned to you. Other tasks are read-only.' : 'All tasks in this project.'}>
          {project.tasks.length ? <div className="task-table-wrap" style={{ margin: '0 -16px' }}>
            <table className="task-table tasks-table">
              <thead><tr><th>TASK</th><th>ASSIGNEES</th><th>DUE DATE</th><th>PRIORITY</th><th>STATUS</th></tr></thead>
              <tbody>
                {project.tasks.map((task) => {
                  const statusOptions = canManageAll ? allStatuses : editableStatuses;
                  const statuses = Array.from(new Set([task.status, ...statusOptions]));
                  const editable = canManageAll || (isEmployee && task.isMine);
                  return <tr key={task.id}>
                    <td style={{ paddingTop: 9, paddingBottom: 9, whiteSpace: 'normal', minWidth: 250 }}>
                      <div className="task-name" style={{ alignItems: 'flex-start' }}>
                        <span className={`task-check ${task.status === 'completed' ? 'task-done' : ''}`}>{task.status === 'completed' && <Check size={12} />}</span>
                        <span style={{ minWidth: 0 }}>
                          <strong>{task.title}{task.isMine ? <em style={{ marginLeft: 6, padding: '2px 5px', borderRadius: 4, background: '#f0efff', color: '#6258e8', fontStyle: 'normal', fontSize: 8 }}>YOU</em> : null}</strong>
                          {task.description && <small style={{ display: 'block', whiteSpace: 'pre-wrap', lineHeight: 1.45, color: '#8d8e9c' }}>{task.description}</small>}
                        </span>
                      </div>
                    </td>
                    <td style={{ whiteSpace: 'normal', minWidth: 130 }}>
                      {task.assigneeNames && onOpenEmployeeProjects && canManageAll && task.assigneeIds.length === task.assigneeNames.split(', ').length
                        ? task.assigneeIds.map((employeeId, index, list) => <span key={`${task.id}-${employeeId}`}>
                            <button type="button" onClick={() => onOpenEmployeeProjects(employeeId, task.assigneeNames.split(', ')[index])} title={`View projects for ${task.assigneeNames.split(', ')[index]}`} style={{ border: 0, padding: 0, background: 'transparent', cursor: 'pointer', font: 'inherit', color: '#5b52d8', textDecoration: 'underline', textUnderlineOffset: 2 }}>{task.assigneeNames.split(', ')[index]}</button>{index < list.length - 1 ? ', ' : ''}
                          </span>)
                        : (task.assigneeNames || 'Unassigned')}
                    </td>
                    <td>{dateText(task.dueDate)}</td>
                    <td><span className={`priority priority-${task.priority}`}><i />{task.priority}</span></td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        {editable ? <select className={`status-select status-${task.status.replaceAll('_', '-')}`} value={task.status} disabled={busyTask === task.id} onChange={(event) => void changeTaskStatus(task, event.target.value as TaskStatus)}>
                          {statuses.map((status) => <option key={status} value={status} disabled={!canManageAll && !editableStatuses.includes(status)}>{statusLabel(status)}</option>)}
                        </select> : <span className={`status-select status-${task.status.replaceAll('_', '-')}`} style={{ display: 'inline-flex', alignItems: 'center', cursor: 'default' }}>{statusLabel(task.status)}</span>}
                        {canManageAll && <button type="button" className="select-button" onClick={() => setEditingTask(task)} title={`Edit ${task.title}`} style={{ height: 25, padding: '0 7px', flex: 'none' }}><Pencil size={11} /></button>}
                      </div>
                    </td>
                  </tr>;
                })}
              </tbody>
            </table>
          </div> : <Empty>No tasks in this project yet.</Empty>}
        </Section>

        <Section icon={<Users size={15} />} title="Team members" count={project.members.length} subtitle="People assigned to this project.">
          {project.members.length ? <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 9 }}>
            {project.members.map((member) => <div key={member.id} style={{ padding: '10px 12px', borderRadius: 10, background: '#fafafe', border: '1px solid #eeeef4' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="avatar" style={{ width: 28, height: 28, display: 'grid', placeItems: 'center', borderRadius: 8, background: '#f0efff', color: '#6258e8', fontWeight: 700 }}>{member.name.slice(0, 1).toUpperCase()}</span>
                <span style={{ minWidth: 0 }}>
                  <strong style={{ display: 'block', fontSize: 11, color: '#38394b' }}>{canManageAll && onOpenEmployeeProjects ? <button type="button" onClick={() => onOpenEmployeeProjects(member.id, member.name)} title={`View projects for ${member.name}`} style={{ border: 0, padding: 0, background: 'transparent', cursor: 'pointer', font: 'inherit', color: '#5b52d8', textDecoration: 'underline', textUnderlineOffset: 2 }}>{member.name}</button> : member.name}{member.isManager ? <em style={{ marginLeft: 6, padding: '2px 5px', borderRadius: 4, background: '#eaf7f0', color: '#368568', fontStyle: 'normal', fontSize: 8 }}>MANAGER</em> : null}</strong>
                  <small style={{ display: 'block', marginTop: 2, fontSize: 9, color: '#8d8e9c' }}>{member.designation || member.departmentName || 'Team member'}</small>
                </span>
              </div>
              <div style={{ marginTop: 7, display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: 9, color: '#8d8e9c' }}>
                {member.employeeCode && <span>Code: {member.employeeCode}</span>}
                {member.departmentName && <span>Dept: {member.departmentName}</span>}
              </div>
            </div>)}
          </div> : <Empty>No team members assigned yet.</Empty>}
        </Section>

        <Section icon={<Target size={15} />} title="Milestones" count={project.milestones.length}>
          {project.milestones.length ? <div className="task-table-wrap" style={{ margin: '0 -16px' }}>
            <table className="task-table tasks-table">
              <thead><tr><th>MILESTONE</th><th>DUE DATE</th><th>STATUS</th><th>OWNER</th></tr></thead>
              <tbody>{project.milestones.map((milestone) => <tr key={milestone.id}>
                <td style={{ whiteSpace: 'normal', paddingTop: 8, paddingBottom: 8 }}><strong>{milestone.name}</strong></td>
                <td><span className="task-date"><CalendarDays size={12} />{dateText(milestone.dueDate)}</span></td>
                <td>{statusLabel(milestone.status)}</td><td>{milestone.ownerName || 'Unassigned'}</td>
              </tr>)}</tbody>
            </table>
          </div> : <Empty>No milestones added for this project.</Empty>}
        </Section>

        <Section icon={<ShieldAlert size={15} />} title="Risks" count={project.risks.length} subtitle="Project risks and mitigation notes.">
          {project.risks.length ? <div style={{ display: 'grid', gap: 8 }}>
            {project.risks.map((risk) => <div key={risk.id} style={{ padding: '10px 12px', borderRadius: 10, background: '#fafafe', border: '1px solid #eeeef4' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                <strong style={{ fontSize: 11, color: '#38394b' }}>{risk.title}</strong>
                <span className="client-status" style={{ background: '#fff1ed', color: '#aa513d' }}>{risk.severity || risk.impact || 'risk'}</span>
                <span className="client-status" style={{ background: '#f1f2f5', color: '#737987' }}>{statusLabel(risk.status)}</span>
              </div>
              {risk.description && <div style={{ marginTop: 5, whiteSpace: 'pre-wrap', fontSize: 10, lineHeight: 1.5, color: '#777887' }}>{risk.description}</div>}
              <div style={{ marginTop: 6, display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 9, color: '#999aa8' }}>
                {risk.category && <span>Category: {risk.category}</span>}
                {risk.probability && <span>Probability: {risk.probability}</span>}
                {risk.impact && <span>Impact: {risk.impact}</span>}
                {risk.dueDate && <span>Due: {dateText(risk.dueDate)}</span>}
                {risk.ownerName && <span>Owner: {risk.ownerName}</span>}
              </div>
              {risk.mitigation && <div style={{ marginTop: 5, fontSize: 10, color: '#666879' }}><strong>Mitigation:</strong> {risk.mitigation}</div>}
            </div>)}
          </div> : <Empty>No risks recorded for this project.</Empty>}
        </Section>

        <Section icon={<CircleAlert size={15} />} title="Issues" count={project.issues.length} subtitle="Project issues and resolutions.">
          {project.issues.length ? <div style={{ display: 'grid', gap: 8 }}>
            {project.issues.map((issue) => <div key={issue.id} style={{ padding: '10px 12px', borderRadius: 10, background: '#fafafe', border: '1px solid #eeeef4' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                <strong style={{ fontSize: 11, color: '#38394b' }}>{issue.title}</strong>
                {issue.priority && <span className={`priority priority-${issue.priority}`}><i />{issue.priority}</span>}
                <span className="client-status" style={{ background: '#f1f2f5', color: '#737987' }}>{statusLabel(issue.status)}</span>
                {Number(issue.escalationLevel ?? 0) > 0 && <span className="client-status" style={{ background: '#fff1ed', color: '#aa513d' }}>Escalated L{issue.escalationLevel}</span>}
              </div>
              {issue.description && <div style={{ marginTop: 5, whiteSpace: 'pre-wrap', fontSize: 10, lineHeight: 1.5, color: '#777887' }}>{issue.description}</div>}
              <div style={{ marginTop: 6, display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 9, color: '#999aa8' }}>
                {issue.severity && <span>Severity: {issue.severity}</span>}
                {issue.dueDate && <span>Due: {dateText(issue.dueDate)}</span>}
                {issue.ownerName && <span>Owner: {issue.ownerName}</span>}
                {issue.reporterName && <span>Reported by: {issue.reporterName}</span>}
              </div>
              {issue.resolution && <div style={{ marginTop: 5, fontSize: 10, color: '#666879' }}><strong>Resolution:</strong> {issue.resolution}</div>}
            </div>)}
          </div> : <Empty>No issues recorded for this project.</Empty>}
        </Section>

        <Section icon={<FileText size={15} />} title="Files" count={project.files.length} subtitle="Project documents and attachments.">
          {project.files.length ? <div className="task-table-wrap" style={{ margin: '0 -16px' }}>
            <table className="task-table tasks-table">
              <thead><tr><th>FILE</th><th>SIZE</th><th>VERSION</th><th>UPLOADED BY</th><th>DATE</th><th>ACTION</th></tr></thead>
              <tbody>{project.files.map((file) => <tr key={file.id}>
                <td style={{ whiteSpace: 'normal', paddingTop: 8, paddingBottom: 8 }}><strong>{file.name}</strong><div style={{ fontSize: 9, color: '#999aa8' }}>{file.mimeType || 'File'}</div></td>
                <td>{sizeText(Number(file.byteSize ?? 0))}</td>
                <td>v{file.version}</td>
                <td>{file.uploadedBy || 'Unknown'}</td>
                <td>{dateText(file.createdAt)}</td>
                <td><button type="button" className="select-button" onClick={() => void downloadFile(file)} disabled={downloading === file.id}><Download size={12} /> {downloading === file.id ? 'Downloading…' : 'Download'}</button></td>
              </tr>)}</tbody>
            </table>
          </div> : <Empty>No files uploaded for this project.</Empty>}
        </Section>
      </>}
    </div>
  </div>
  {editingTask && <TaskEditDialog apiBase={apiBase} signedIn={signedIn} task={editingTask} employees={employeeOptions} onClose={() => setEditingTask(null)} onSaved={async (message) => { setNotice(message); setEditingTask(null); await load(true); onChanged?.(); }} />}
  </>;
}
