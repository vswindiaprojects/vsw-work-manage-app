'use client';

import { useCallback, useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CalendarDays, Plus, RefreshCw, Trash2, Users } from 'lucide-react';

type Resource = { employeeId: number; employeeCode: string; fullName: string; department: string | null; designation: string; weeklyCapacityHours: number; activeTasks: number; allocatedHours: number; minutesTracked: number; utilizationPercent: number; overAllocated: boolean; canManage?: boolean };
type Project = { id: number; name: string };
type Employee = { id: number; fullName: string };
type Task = { id: number; projectId: number; title: string; status: string; assigneeIds: number[] };
type Allocation = { id: number; projectId: number; projectName: string; taskId: number | null; taskTitle: string | null; employeeId: number; employeeName: string; startDate: string; endDate: string; hoursPerWeek: number };
type Availability = { id: number; employeeId: number; fullName: string; date: string; availableHours: number; note: string | null; canEdit: boolean };
const headers = () => ({ Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` });

export default function ResourcePlanningPage({ apiBase }: { apiBase?: string }) {
  const [resources, setResources] = useState<Resource[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [manageableEmployees, setManageableEmployees] = useState<Employee[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [allocations, setAllocations] = useState<Allocation[]>([]);
  const [availability, setAvailability] = useState<Availability[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [role, setRole] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [period, setPeriod] = useState(() => new Date().toISOString().slice(0, 7));
  const [allocation, setAllocation] = useState({ projectId: '', employeeId: '', taskId: '', startDate: new Date().toISOString().slice(0, 10), endDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10), hoursPerWeek: 8 });
  const [availabilityForm, setAvailabilityForm] = useState({ employeeId: '', date: new Date().toISOString().slice(0, 10), availableHours: 8, note: '' });
  const [taskId, setTaskId] = useState('');
  const [taskEmployeeIds, setTaskEmployeeIds] = useState<number[]>([]);
  const [editingAllocation, setEditingAllocation] = useState<Allocation | null>(null);

  const from = `${period}-01`;
  const lastDay = new Date(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0).getDate();
  const to = `${period}-${String(lastDay).padStart(2, '0')}`;

  const api = useCallback(async (url: string, init?: RequestInit): Promise<any> => {
    const response = await fetch(`${apiBase}${url}`, { ...init, headers: { ...headers(), ...(init?.headers ?? {}) } });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.error ?? 'Resource request failed.');
    }
    return response.status === 204 ? null : response.json();
  }, [apiBase]);

  const load = useCallback(async () => {
    if (!apiBase) return;
    setBusy(true);
    try {
      setError('');
      const [resourceResult, allocationResult, filterResult, availabilityResult, portal] = await Promise.all([
        api('/api/resources'),
        api('/api/resources/allocations'),
        api('/api/reports/filters'),
        api(`/api/resources/availability?from=${from}&to=${to}`),
        api('/api/portals/me'),
      ]);
      setResources(resourceResult.data);
      setAllocations(allocationResult.data);
      setProjects(filterResult.data.projects);
      setEmployees(resourceResult.data.map((item: Resource) => ({ id: item.employeeId, fullName: item.fullName })));
      setManageableEmployees(resourceResult.data.filter((item: Resource) => item.canManage !== false).map((item: Resource) => ({ id: item.employeeId, fullName: item.fullName })));
      setAvailability(availabilityResult.data);
      setCanManage(['company_admin', 'project_manager', 'team_leader'].includes(portal.data.role));
      setRole(portal.data.role);
      if (['company_admin', 'project_manager', 'team_leader', 'employee'].includes(portal.data.role)) {
        const taskResult = await api('/api/tasks');
        setTasks(taskResult.data);
      } else setTasks([]);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load resource planning data.');
    } finally {
      setBusy(false);
    }
  }, [api, apiBase, from, to]);

  useEffect(() => { void load(); }, [load]);

  async function setCapacity(resource: Resource, value: string) {
    const weeklyCapacityHours = Number(value);
    if (!Number.isFinite(weeklyCapacityHours) || weeklyCapacityHours < 0 || weeklyCapacityHours > 168) {
      setError('Weekly capacity must be between 0 and 168 hours.');
      return;
    }
    try {
      await api(`/api/resources/employees/${resource.employeeId}/capacity`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ weeklyCapacityHours }) });
      setNotice(`Capacity updated for ${resource.fullName}.`);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not update capacity.');
    }
  }

  async function createAllocation(event: React.FormEvent) {
    event.preventDefault();
    try {
      await api('/api/resources/allocations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        projectId: Number(allocation.projectId), employeeId: Number(allocation.employeeId),
        taskId: allocation.taskId ? Number(allocation.taskId) : null,
        startDate: allocation.startDate, endDate: allocation.endDate, hoursPerWeek: Number(allocation.hoursPerWeek),
      }) });
      setNotice('Project resource allocation saved.');
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not allocate resource.');
    }
  }

  async function saveAllocation(event: React.FormEvent) {
    event.preventDefault();
    if (!editingAllocation) return;
    try {
      await api(`/api/resources/allocations/${editingAllocation.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        taskId: editingAllocation.taskId, startDate: editingAllocation.startDate.slice(0, 10),
        endDate: editingAllocation.endDate.slice(0, 10), hoursPerWeek: Number(editingAllocation.hoursPerWeek),
      }) });
      setEditingAllocation(null);
      setNotice('Allocation updated.');
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not update allocation.');
    }
  }

  async function removeAllocation(item: Allocation) {
    if (!confirm(`Remove ${item.employeeName}'s allocation to ${item.projectName}?`)) return;
    try {
      await api(`/api/resources/allocations/${item.id}`, { method: 'DELETE' });
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not remove allocation.');
    }
  }

  async function saveAvailability(event: React.FormEvent) {
    event.preventDefault();
    try {
      await api('/api/resources/availability', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        employeeId: Number(availabilityForm.employeeId), date: availabilityForm.date,
        availableHours: Number(availabilityForm.availableHours), note: availabilityForm.note || null,
      }) });
      setNotice('Availability saved.');
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not save availability.');
    }
  }

  async function editAvailability(item: Availability) {
    const hours = window.prompt(`Available hours on ${String(item.date).slice(0, 10)}`, String(item.availableHours));
    if (hours === null) return;
    const note = window.prompt('Availability note', item.note ?? '');
    if (note === null) return;
    try {
      await api(`/api/resources/availability/${item.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ availableHours: Number(hours), note: note || null }) });
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not update availability.');
    }
  }

  async function removeAvailability(item: Availability) {
    try {
      await api(`/api/resources/availability/${item.id}`, { method: 'DELETE' });
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not delete availability.');
    }
  }

  async function allocateTask(event: React.FormEvent) {
    event.preventDefault();
    if (!taskId) return;
    try {
      await api(`/api/resources/tasks/${taskId}/allocation`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ employeeIds: taskEmployeeIds }) });
      setNotice('Task allocation updated.');
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not allocate task.');
    }
  }

  const activeTasks = tasks.filter((task) => task.status !== 'completed' && task.status !== 'cancelled');
  const taskSelected = tasks.find((task) => String(task.id) === taskId);
  const canSetAvailability = canManage || role === 'employee';
  const monthAllocations = allocations.filter((item) => String(item.startDate).slice(0, 10) <= to && String(item.endDate).slice(0, 10) >= from);

  return <section className="resource-page">
    <article className="panel">
      <div className="panel-heading"><div><h2>Resource planning</h2><p>Availability, team capacity, workload, and project allocation from live workspace data.</p></div><button onClick={() => void load()} aria-label="Refresh resources"><RefreshCw size={16} /></button></div>
      {error && <div className="client-error">{error}<button onClick={() => setError('')} aria-label="Dismiss">×</button></div>}
      {notice && <div className="client-notice">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss">×</button></div>}
      <div className="resource-alerts">{resources.filter((resource) => resource.overAllocated).map((resource) => <div className="client-error" key={resource.employeeId}><strong>Over-allocation:</strong> {resource.fullName} has {Number(resource.allocatedHours).toFixed(1)}h allocated against {Number(resource.weeklyCapacityHours).toFixed(1)}h weekly capacity.</div>)}</div>
      <div className="resource-chart"><ResponsiveContainer width="100%" height="100%"><BarChart data={resources} margin={{ top: 8, right: 12, left: 0, bottom: 45 }}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="fullName" angle={-25} textAnchor="end" interval={0} tick={{ fontSize: 11 }} /><YAxis /><Tooltip /><Bar dataKey="weeklyCapacityHours" name="Capacity (h/week)" fill="#a9b7fa" radius={[5,5,0,0]} /><Bar dataKey="allocatedHours" name="Allocated (h/week)" fill="#6258e8" radius={[5,5,0,0]} /></BarChart></ResponsiveContainer></div>
      <div className="clients-table-wrap"><table className="clients-table"><thead><tr><th>EMPLOYEE</th><th>OPEN TASKS</th><th>ALLOCATED / WEEK</th><th>CAPACITY / WEEK</th><th>UTILIZATION</th><th>TRACKED (7D)</th></tr></thead><tbody>{resources.map((resource) => <tr key={resource.employeeId}><td><strong>{resource.fullName}</strong><small>{resource.employeeCode} · {resource.department ?? resource.designation ?? 'Team member'}</small></td><td>{resource.activeTasks}</td><td>{Number(resource.allocatedHours).toFixed(1)} h</td><td>{canManage ? <form className="capacity-inline" onSubmit={(event) => { event.preventDefault(); const form = new FormData(event.currentTarget); void setCapacity(resource, String(form.get('capacity'))); }}><input type="number" min="0" max="168" step="0.5" name="capacity" defaultValue={resource.weeklyCapacityHours} /><button>Save</button></form> : `${resource.weeklyCapacityHours} h`}</td><td><span className={resource.overAllocated ? 'due-today' : ''}>{resource.utilizationPercent}%{resource.overAllocated ? ' · Over' : ''}</span></td><td>{(Number(resource.minutesTracked) / 60).toFixed(1)} h</td></tr>)}</tbody></table>{!resources.length && !busy && <div className="empty-state"><Users size={18} /><strong>No resource records</strong><span>Employees in projects will appear here.</span></div>}</div>
    </article>

    {canManage && <article className="panel">
      <div className="panel-heading"><div><h2>Project resource allocation</h2><p>Schedule weekly capacity against a project or task. Over-allocation is highlighted, not silently blocked.</p></div></div>
      <form className="resource-form" onSubmit={(event) => void createAllocation(event)}>
        <label>Project<select required value={allocation.projectId} onChange={(event) => setAllocation({ ...allocation, projectId: event.target.value, taskId: '' })}><option value="">Choose project</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label>
        <label>Employee<select required value={allocation.employeeId} onChange={(event) => setAllocation({ ...allocation, employeeId: event.target.value })}><option value="">Choose employee</option>{manageableEmployees.map((employee) => <option key={employee.id} value={employee.id}>{employee.fullName}</option>)}</select></label>
        <label>Task (optional)<select value={allocation.taskId} onChange={(event) => setAllocation({ ...allocation, taskId: event.target.value })}><option value="">Project allocation</option>{activeTasks.filter((task) => String(task.projectId) === allocation.projectId).map((task) => <option key={task.id} value={task.id}>{task.title}</option>)}</select></label>
        <label>Start<input required type="date" value={allocation.startDate} onChange={(event) => setAllocation({ ...allocation, startDate: event.target.value })} /></label>
        <label>End<input required type="date" value={allocation.endDate} onChange={(event) => setAllocation({ ...allocation, endDate: event.target.value })} /></label>
        <label>Hours / week<input required type="number" min="0.5" max="168" step="0.5" value={allocation.hoursPerWeek} onChange={(event) => setAllocation({ ...allocation, hoursPerWeek: Number(event.target.value) })} /></label>
        <button className="primary-button"><Plus size={15} />Allocate</button>
      </form>
      <div className="resource-allocation-list">{allocations.map((item) => <article key={item.id} className="resource-allocation-row"><span><strong>{item.employeeName}</strong><small>{item.projectName}{item.taskTitle ? ` · ${item.taskTitle}` : ''} · {String(item.startDate).slice(0,10)} to {String(item.endDate).slice(0,10)}</small></span><b>{Number(item.hoursPerWeek).toFixed(1)} h/week</b><button onClick={() => setEditingAllocation({ ...item })}>Edit</button><button aria-label="Delete allocation" onClick={() => void removeAllocation(item)}><Trash2 size={15} /></button></article>)}</div>
      {editingAllocation && <div className="enterprise-modal"><form onSubmit={(event) => void saveAllocation(event)}><h3>Edit allocation · {editingAllocation.employeeName}</h3><label>Task<select value={editingAllocation.taskId ?? ''} onChange={(event) => setEditingAllocation({ ...editingAllocation, taskId: event.target.value ? Number(event.target.value) : null })}><option value="">Project allocation</option>{activeTasks.filter((task) => task.projectId === editingAllocation.projectId).map((task) => <option key={task.id} value={task.id}>{task.title}</option>)}</select></label><label>Start<input type="date" required value={String(editingAllocation.startDate).slice(0,10)} onChange={(event) => setEditingAllocation({ ...editingAllocation, startDate: event.target.value })} /></label><label>End<input type="date" required value={String(editingAllocation.endDate).slice(0,10)} onChange={(event) => setEditingAllocation({ ...editingAllocation, endDate: event.target.value })} /></label><label>Hours / week<input type="number" min="0.5" max="168" step="0.5" required value={editingAllocation.hoursPerWeek} onChange={(event) => setEditingAllocation({ ...editingAllocation, hoursPerWeek: Number(event.target.value) })} /></label><button className="primary-button">Save allocation</button><button type="button" onClick={() => setEditingAllocation(null)}>Cancel</button></form></div>}
    </article>}

    {canManage && <article className="panel">
      <div className="panel-heading"><div><h2>Task allocation</h2><p>Assign an existing project task to team members.</p></div></div>
      <form className="resource-form" onSubmit={(event) => void allocateTask(event)}>
        <label>Task<select required value={taskId} onChange={(event) => { const value = event.target.value; setTaskId(value); setTaskEmployeeIds(tasks.find((task) => String(task.id) === value)?.assigneeIds ?? []); }}><option value="">Choose task</option>{activeTasks.map((task) => <option key={task.id} value={task.id}>{task.title}</option>)}</select></label>
        <label>Assigned employees<select multiple value={taskEmployeeIds.map(String)} onChange={(event) => setTaskEmployeeIds(Array.from(event.target.selectedOptions, (option) => Number(option.value)))}>{manageableEmployees.map((employee) => <option key={employee.id} value={employee.id}>{employee.fullName}</option>)}</select><small>Use Ctrl/Cmd to select multiple.</small></label>
        <button className="primary-button" disabled={!taskSelected}>Save task allocation</button>
      </form>
    </article>}

    <article className="panel">
      <div className="panel-heading"><div><h2>Availability calendar</h2><p>Employee date-specific availability overrides.</p></div><label className="resource-month"><CalendarDays size={15} /><input type="month" value={period} onChange={(event) => setPeriod(event.target.value)} /></label></div>
      <div className="resource-calendar"><h3>Project schedule · {period}</h3>{monthAllocations.map((item) => <article key={item.id} className="resource-allocation-row"><span><strong>{item.employeeName}</strong><small>{item.projectName}{item.taskTitle ? ` · ${item.taskTitle}` : ''} · {String(item.startDate).slice(0,10)} to {String(item.endDate).slice(0,10)}</small></span><b>{Number(item.hoursPerWeek).toFixed(1)} h/week</b></article>)}{!monthAllocations.length && <p className="client-phone">No project allocations are scheduled for this month.</p>}</div>
      {canSetAvailability && <form className="resource-form" onSubmit={(event) => void saveAvailability(event)}><label>Employee<select required value={availabilityForm.employeeId} onChange={(event) => setAvailabilityForm({ ...availabilityForm, employeeId: event.target.value })}><option value="">Choose employee</option>{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.fullName}</option>)}</select></label><label>Date<input required type="date" value={availabilityForm.date} onChange={(event) => setAvailabilityForm({ ...availabilityForm, date: event.target.value })} /></label><label>Available hours<input required type="number" min="0" max="24" step="0.5" value={availabilityForm.availableHours} onChange={(event) => setAvailabilityForm({ ...availabilityForm, availableHours: Number(event.target.value) })} /></label><label>Note<input maxLength={500} value={availabilityForm.note} onChange={(event) => setAvailabilityForm({ ...availabilityForm, note: event.target.value })} /></label><button className="primary-button"><Plus size={15} />Set availability</button></form>}
      <div className="resource-allocation-list">{availability.map((item) => <article key={item.id} className="resource-allocation-row"><span><strong>{item.fullName}</strong><small>{String(item.date).slice(0,10)}{item.note ? ` · ${item.note}` : ''}</small></span><b>{Number(item.availableHours).toFixed(1)} h</b>{item.canEdit && <><button onClick={() => void editAvailability(item)}>Edit</button><button aria-label="Delete availability" onClick={() => void removeAvailability(item)}><Trash2 size={15} /></button></>}</article>)}{!availability.length && <p className="client-phone">No availability overrides recorded in this month.</p>}</div>
    </article>
  </section>;
}
