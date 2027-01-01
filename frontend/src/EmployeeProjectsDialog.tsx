import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, CircleAlert, Eye, FolderKanban, RefreshCw, Users, X } from 'lucide-react';
import ProjectDetailDialog from './ProjectDetailDialog';

type Person = {
  id: number; fullName: string; email: string; employeeCode?: string | null;
  designation?: string | null; department?: string | null; employmentStatus?: string | null;
};
type PersonProject = {
  id: number; code?: string | null; name: string; description?: string | null;
  status: 'planning' | 'active' | 'on_hold' | 'completed' | 'cancelled'; priority: string;
  startDate?: string | null; deadline?: string | null; budget?: number | null;
  clientName?: string | null; managerName?: string | null; isManager: boolean;
  taskCount: number; completedTasks: number; progress: number; teamSize: number;
  assignedTaskCount: number; completedAssignedTasks: number; openAssignedTasks: number;
  overdueAssignedTasks: number; assignedProgress: number;
};
type Payload = { employee: Person; projects: PersonProject[] };

const projectStatusLabel: Record<string, string> = { planning: 'Planning', active: 'Active', on_hold: 'On hold', completed: 'Completed', cancelled: 'Cancelled' };
const dateText = (value?: string | null) => value ? String(value).slice(0, 10) : 'Not set';
const moneyText = (value?: number | null) => value === null || value === undefined ? null : `₹${Number(value).toLocaleString('en-IN')}`;

export default function EmployeeProjectsDialog({ apiBase, signedIn, employeeId, role = '', onClose }: {
  apiBase?: string; signedIn: boolean; employeeId: number; role?: string; onClose: () => void;
}) {
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [openProjectId, setOpenProjectId] = useState<number | null>(null);
  const [nestedEmployee, setNestedEmployee] = useState<{ id: number; name: string } | null>(null);

  const load = useCallback(async (silent = false) => {
    if (!apiBase || !signedIn || !employeeId) return;
    if (!silent) setLoading(true);
    if (!silent) setError('');
    try {
      const response = await fetch(`${apiBase}/api/employees/${employeeId}/projects`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` },
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Could not load employee projects.');
      setData(result.data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load employee projects.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [apiBase, employeeId, signedIn]);

  useEffect(() => {
    setData(null); setError(''); setOpenProjectId(null); setNestedEmployee(null);
    void load();
  }, [load]);

  const employee = data?.employee;
  const projects = data?.projects ?? [];
  const activeCount = projects.filter((project) => project.status === 'active').length;
  const completedCount = projects.filter((project) => project.status === 'completed').length;

  return <>
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="login-dialog project-dialog" role="dialog" aria-modal="true" aria-label="Employee projects" style={{ width: 'min(100%, 980px)', maxHeight: '92vh', overflowY: 'auto', padding: 22, display: 'block' }}>
        <div className="dialog-top" style={{ marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 11, minWidth: 0 }}>
            <div className="brand-mark"><FolderKanban size={18} /></div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 9, letterSpacing: '.5px', textTransform: 'uppercase', color: '#999aa8', fontWeight: 700 }}>Employee projects</div>
              <h2 style={{ margin: '2px 0 0', overflowWrap: 'anywhere' }}>{employee?.fullName ?? 'Projects'}</h2>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 'none' }}>
            <button type="button" className="select-button" onClick={() => void load()} disabled={loading} title="Refresh projects"><RefreshCw size={13} /> {loading ? 'Loading…' : 'Refresh'}</button>
            <button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button>
          </div>
        </div>

        {error && <div className="client-error" style={{ margin: '0 0 12px' }}>{error}<button type="button" onClick={() => setError('')} aria-label="Dismiss"><X size={14} /></button></div>}
        {loading && !data && <div className="client-loading">Loading employee projects…</div>}
        {!loading && !data && !error && <div style={{ padding: '14px 0 4px', textAlign: 'center', color: '#999aa8', fontSize: 11 }}>Projects are not available.</div>}

        {data && employee && <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '12px 14px', borderRadius: 12, background: '#fafafe', border: '1px solid #eeeef4' }}>
            <span className="avatar" style={{ width: 38, height: 38, display: 'grid', placeItems: 'center', borderRadius: 10, background: '#f0efff', color: '#6258e8', fontSize: 14, fontWeight: 700 }}>{employee.fullName.slice(0, 1).toUpperCase()}</span>
            <div style={{ minWidth: 0, flex: '1 1 220px' }}>
              <strong style={{ display: 'block', fontSize: 13, color: '#303145' }}>{employee.fullName}</strong>
              <small style={{ display: 'block', marginTop: 3, fontSize: 10, color: '#8d8e9c' }}>{employee.designation || 'Team member'}{employee.department ? ` · ${employee.department}` : ''}</small>
              <small style={{ display: 'block', marginTop: 2, fontSize: 9, color: '#999aa8' }}>{employee.email}{employee.employeeCode ? ` · ${employee.employeeCode}` : ''}</small>
            </div>
            <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
              <span className="client-status" style={{ background: '#f0efff', color: '#5b52d8' }}>{projects.length} projects</span>
              <span className="client-status" style={{ background: '#eaf7f0', color: '#368568' }}>{activeCount} active</span>
              <span className="client-status" style={{ background: '#f1f2f5', color: '#737987' }}>{completedCount} completed</span>
            </div>
          </div>

          {projects.length === 0 && <div style={{ padding: '18px 0 4px', textAlign: 'center', color: '#999aa8', fontSize: 11 }}>No projects assigned to {employee.fullName} yet.</div>}

          <div style={{ display: 'grid', gap: 10, marginTop: 12 }}>
            {projects.map((project) => {
              const budget = moneyText(project.budget);
              return <article key={project.id} className="panel" style={{ padding: 14, margin: 0, boxShadow: 'none' }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                  <div style={{ minWidth: 0, flex: '1 1 280px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                      <button type="button" onClick={() => setOpenProjectId(project.id)} title={`Open project details for ${project.name}`} style={{ border: 0, padding: 0, background: 'transparent', cursor: 'pointer', font: 'inherit', fontWeight: 700, fontSize: 12, color: '#38394b', textAlign: 'left' }}>{project.name}</button>
                      <span className={`client-status project-status-${project.status.replaceAll('_', '-')}`}>{projectStatusLabel[project.status] ?? project.status}</span>
                      <span className={`priority priority-${project.priority}`}><i />{project.priority}</span>
                      {project.isManager && <span className="client-status" style={{ background: '#eaf7f0', color: '#368568' }}>PROJECT MANAGER</span>}
                    </div>
                    <div style={{ marginTop: 5, display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 9, color: '#8d8e9c' }}>
                      {project.code && <span>Code: {project.code}</span>}
                      {project.clientName && <span>Client: {project.clientName}</span>}
                      {project.managerName && <span>Manager: {project.managerName}</span>}
                      <span><CalendarDays size={11} style={{ verticalAlign: '-1px' }} /> Deadline: {dateText(project.deadline)}</span>
                      <span><Users size={11} style={{ verticalAlign: '-1px' }} /> {project.teamSize} members</span>
                      {budget && <span>Budget: {budget}</span>}
                    </div>
                  </div>
                  <button type="button" className="select-button" onClick={() => setOpenProjectId(project.id)} style={{ flex: 'none' }}><Eye size={13} /> Full details</button>
                </div>

                {project.description && <div style={{ marginTop: 8, fontSize: 10, lineHeight: 1.5, color: '#777887', whiteSpace: 'pre-wrap' }}>{project.description}</div>}

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginTop: 12 }}>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 10, fontWeight: 700, color: '#454659' }}><span>Overall project progress</span><span>{project.progress}%</span></div>
                    <div className="progress-track" style={{ marginTop: 6 }}><i style={{ width: `${project.progress}%` }} /></div>
                    <div style={{ marginTop: 4, fontSize: 9, color: '#999aa8' }}>{project.completedTasks} of {project.taskCount} tasks completed</div>
                  </div>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 10, fontWeight: 700, color: '#454659' }}><span>{employee.fullName.split(/\s+/)[0]}&apos;s work progress</span><span>{project.assignedProgress}%</span></div>
                    <div className="progress-track" style={{ marginTop: 6 }}><i style={{ width: `${project.assignedProgress}%` }} /></div>
                    <div style={{ marginTop: 4, fontSize: 9, color: '#999aa8' }}>{project.completedAssignedTasks} of {project.assignedTaskCount} assigned tasks done · {project.openAssignedTasks} open{project.overdueAssignedTasks > 0 ? ` · ${project.overdueAssignedTasks} overdue` : ''}</div>
                  </div>
                </div>
                {project.overdueAssignedTasks > 0 && <div style={{ marginTop: 8, display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 9, color: '#b65c45' }}><CircleAlert size={12} /> {project.overdueAssignedTasks} overdue assigned task{project.overdueAssignedTasks > 1 ? 's' : ''}</div>}
              </article>;
            })}
          </div>
        </>}
      </div>
    </div>

    {openProjectId !== null && <ProjectDetailDialog apiBase={apiBase} signedIn={signedIn} projectId={openProjectId} role={role} onClose={() => setOpenProjectId(null)} onChanged={() => void load(true)} onOpenEmployeeProjects={role !== 'employee' ? (id, name) => { setOpenProjectId(null); setNestedEmployee({ id, name }); } : undefined} />}
    {nestedEmployee && <EmployeeProjectsDialog apiBase={apiBase} signedIn={signedIn} employeeId={nestedEmployee.id} role={role} onClose={() => setNestedEmployee(null)} />}
  </>;
}
