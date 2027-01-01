import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, Check, CircleAlert, Eye, FolderKanban, RefreshCw, Search, X } from 'lucide-react';
import ProjectDetailDialog from './ProjectDetailDialog';

type ProjectStatus = 'planning' | 'active' | 'on_hold' | 'completed' | 'cancelled';
type TaskStatus = 'backlog' | 'todo' | 'in_progress' | 'under_review' | 'on_hold' | 'completed' | 'cancelled';
type Project = {
  id: number; code: string; name: string; description?: string | null; status: ProjectStatus; priority: string;
  startDate?: string | null; deadline?: string | null; clientName?: string | null;
  taskCount: number; completedTasks: number; progress: number;
  myTaskCount: number; myCompletedTasks: number; myOpenTasks: number; myOverdueTasks: number; myProgress: number; teamSize?: number;
};
type Task = { id: number; projectId: number; projectName: string; title: string; description?: string | null; status: TaskStatus; priority: string; dueDate?: string | null; assigneeIds: number[]; assigneeNames: string };

const projectStatusLabel: Record<string, string> = { planning: 'Planning', active: 'Active', on_hold: 'On hold', completed: 'Completed', cancelled: 'Cancelled' };
const editableStatuses: TaskStatus[] = ['todo', 'in_progress', 'under_review', 'on_hold', 'completed'];
const statusLabel = (status: string) => status.replaceAll('_', ' ');
const todayKey = () => new Date().toISOString().slice(0, 10);

export default function EmployeeProjectsPage({ apiBase, signedIn }: { apiBase?: string; signedIn: boolean }) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [loading, setLoading] = useState(false);
  const [busyTask, setBusyTask] = useState<number | null>(null);
  const [openProjectId, setOpenProjectId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async (silent = false) => {
    if (!apiBase || !signedIn) return;
    if (!silent) setLoading(true);
    setError('');
    const headers = { Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` };
    try {
      const [projectsResponse, tasksResponse] = await Promise.all([
        fetch(`${apiBase}/api/projects`, { headers }),
        fetch(`${apiBase}/api/tasks`, { headers }),
      ]);
      const [projectsResult, tasksResult] = await Promise.all([projectsResponse.json(), tasksResponse.json()]);
      if (!projectsResponse.ok) throw new Error(projectsResult.error ?? 'Could not load assigned projects.');
      if (!tasksResponse.ok) throw new Error(tasksResult.error ?? 'Could not load your tasks.');
      setProjects(Array.isArray(projectsResult.data) ? projectsResult.data : []);
      setTasks(Array.isArray(tasksResult.data) ? tasksResult.data : []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load assigned projects.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [apiBase, signedIn]);

  useEffect(() => { void load(); }, [load]);

  const tasksByProject = useMemo(() => {
    const map = new Map<number, Task[]>();
    for (const task of tasks) {
      const list = map.get(task.projectId) ?? [];
      list.push(task);
      map.set(task.projectId, list);
    }
    return map;
  }, [tasks]);

  const visible = useMemo(() => projects
    .filter((project) => (filter === 'all' || project.status === filter) && `${project.name} ${project.code} ${project.clientName ?? ''}`.toLowerCase().includes(search.toLowerCase()))
    .slice()
    .sort((a, b) => a.id - b.id), [projects, filter, search]);

  const totals = useMemo(() => ({
    projects: projects.length,
    myOpen: projects.reduce((sum, project) => sum + Number(project.myOpenTasks || 0), 0),
    myCompleted: projects.reduce((sum, project) => sum + Number(project.myCompletedTasks || 0), 0),
    myOverdue: projects.reduce((sum, project) => sum + Number(project.myOverdueTasks || 0), 0),
  }), [projects]);

  async function changeStatus(task: Task, status: TaskStatus) {
    if (!apiBase || !signedIn) return;
    setBusyTask(task.id); setError(''); setNotice('');
    try {
      const response = await fetch(`${apiBase}/api/tasks/${task.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` },
        body: JSON.stringify({ status }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Could not update task progress.');
      setTasks((current) => current.map((item) => item.id === task.id ? { ...item, status } : item));
      setNotice(`Progress saved: ${task.title} → ${statusLabel(status)}.`);
      await load(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not update task progress.');
    } finally {
      setBusyTask(null);
    }
  }

  return <section className="projects-page employee-projects">
    <div className="client-summary">
      <article><span className="client-summary-icon lavender"><FolderKanban size={17} /></span><span><small>Assigned projects</small><strong>{totals.projects}</strong></span></article>
      <article><span className="client-summary-icon mint"><Check size={17} /></span><span><small>My completed tasks</small><strong>{totals.myCompleted}</strong></span></article>
      <article><span className="client-summary-icon peach-tint"><CircleAlert size={17} /></span><span><small>My open tasks</small><strong>{totals.myOpen}</strong></span></article>
      <article><span className="client-summary-icon lavender"><CalendarDays size={17} /></span><span><small>My overdue tasks</small><strong>{totals.myOverdue}</strong></span></article>
    </div>
    {!signedIn && <div className="connect-banner"><span>Sign in to see your assigned projects and work progress.</span></div>}
    <article className="panel projects-panel">
      <div className="client-toolbar">
        <div><h2>My assigned projects</h2><p>Only projects assigned to you. Update progress on your own tasks.</p></div>
        <button className="select-button" type="button" onClick={() => void load()} disabled={loading}><RefreshCw size={13} /> {loading ? 'Loading…' : 'Refresh'}</button>
      </div>
      <div className="client-filters">
        <label className="client-search"><Search size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search my projects" /></label>
        <select className="select-button" value={filter} onChange={(event) => setFilter(event.target.value)}>
          <option value="all">All statuses</option><option value="active">Active</option><option value="planning">Planning</option><option value="on_hold">On hold</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option>
        </select>
        <span className="client-count">{visible.length} projects</span>
      </div>
      {error && <div className="client-error">{error}<button onClick={() => setError('')} aria-label="Dismiss"><X size={14} /></button></div>}
      {notice && <div className="client-notice">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss"><X size={14} /></button></div>}
      <div className="projects-list">
        {visible.map((project, index) => {
          const myTasks = tasksByProject.get(project.id) ?? [];
          return <article className="project-row" key={project.id} style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
            <div className={`project-avatar project-avatar-${index % 3}`}><FolderKanban size={17} /></div>
            <div className="project-main" style={{ flex: '1 1 320px', minWidth: 0 }}>
              <div className="project-title-line" style={{ flexWrap: 'wrap' }}>
                <button type="button" onClick={() => setOpenProjectId(project.id)} title="Open full project details" style={{ border: 0, padding: 0, background: 'transparent', cursor: 'pointer', font: 'inherit', fontWeight: 700, fontSize: 11, color: '#38394b', textAlign: 'left' }}>{project.name}</button>
                <span className={`client-status project-status-${project.status.replace('_', '-')}`}>{projectStatusLabel[project.status] ?? project.status}</span>
                <span className={`priority priority-${project.priority}`}><i />{project.priority}</span>
                <button type="button" className="select-button" onClick={() => setOpenProjectId(project.id)} style={{ marginLeft: 'auto', height: 25, display: 'inline-flex', alignItems: 'center', gap: 5, padding: '0 8px', border: '1px solid #e7e6f5', borderRadius: 6, background: '#f7f6ff', color: '#5b52d8', fontSize: 9, fontWeight: 600, cursor: 'pointer' }}><Eye size={12} /> Full details</button>
              </div>
              <div className="project-meta">
                <span>{project.code}</span><span className="meta-separator">·</span><span>{project.clientName ?? 'Internal project'}</span>
                {typeof project.teamSize === 'number' && <><span className="meta-separator">·</span><span>{project.teamSize} team members</span></>}
              </div>
              <div className="project-progress"><div className="progress-track"><i style={{ width: `${project.progress}%` }} /></div><span>{project.progress}% project</span></div>
              <div style={{ marginTop: 8, padding: '10px 12px', borderRadius: 10, background: '#f7f7fc', border: '1px solid #ececf5' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', fontSize: 11, color: '#38394b', fontWeight: 600 }}>
                  <span>My work progress</span>
                  <span>{project.myCompletedTasks}/{project.myTaskCount} done · {project.myOpenTasks} open{project.myOverdueTasks > 0 ? ` · ${project.myOverdueTasks} overdue` : ''}</span>
                </div>
                <div className="progress-track" style={{ marginTop: 6 }}><i style={{ width: `${project.myProgress}%` }} /></div>
                {myTasks.length ? <div className="task-table-wrap" style={{ marginTop: 10 }}>
                  <table className="task-table tasks-table">
                    <thead><tr><th>TASK</th><th>DUE DATE</th><th>PRIORITY</th><th>WORK STATUS</th></tr></thead>
                    <tbody>
                      {myTasks.map((task) => {
                        const overdue = task.dueDate && task.dueDate.slice(0, 10) < todayKey() && !['completed', 'cancelled'].includes(task.status);
                        const statuses = editableStatuses.includes(task.status) ? editableStatuses : [task.status, ...editableStatuses];
                        return <tr key={task.id}>
                          <td><div className="task-name"><span className={`task-check ${task.status === 'completed' ? 'task-done' : ''}`}>{task.status === 'completed' && <Check size={12} />}</span><span><strong>{task.title}</strong><small>{task.description?.slice(0, 90) || task.projectName}</small></span></div></td>
                          <td className={overdue ? 'due-today' : ''}><span className="task-date"><CalendarDays size={12} />{task.dueDate?.slice(0, 10) || 'No date'}</span></td>
                          <td><span className={`priority priority-${task.priority}`}><i />{task.priority}</span></td>
                          <td>
                            <select className={`status-select status-${task.status.replaceAll('_', '-')}`} value={task.status} disabled={busyTask === task.id} onChange={(event) => void changeStatus(task, event.target.value as TaskStatus)}>
                              {statuses.map((status) => <option key={status} value={status} disabled={!editableStatuses.includes(status)}>{statusLabel(status)}</option>)}
                            </select>
                          </td>
                        </tr>;
                      })}
                    </tbody>
                  </table>
                </div> : <p style={{ margin: '8px 0 0', fontSize: 10, color: '#777887' }}>No tasks assigned to you in this project yet.</p>}
              </div>
            </div>
            <div className="project-due"><small>DEADLINE</small><span>{project.deadline ? project.deadline.slice(0, 10) : 'Not set'}</span></div>
            <div className="project-tasks"><strong>{project.myOpenTasks}</strong><small>my open</small></div>
          </article>;
        })}
        {loading && <div className="client-loading">Loading your assigned projects…</div>}
        {!loading && visible.length === 0 && <div className="empty-state"><Search size={18} /><strong>No assigned projects</strong><span>{projects.length === 0 ? 'Your manager has not assigned you to a project yet.' : 'Clear search or adjust the status filter.'}</span></div>}
      </div>
    </article>
    {openProjectId !== null && <ProjectDetailDialog apiBase={apiBase} signedIn={signedIn} projectId={openProjectId} role="employee" onClose={() => setOpenProjectId(null)} onChanged={() => void load(true)} />}
  </section>;
}
