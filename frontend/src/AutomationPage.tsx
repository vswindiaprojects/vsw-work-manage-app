import { useCallback, useEffect, useState } from 'react';
import { Activity, Plus, Power, Trash2, X, Zap } from 'lucide-react';

type Priority = 'low' | 'medium' | 'high' | 'urgent';
type Action = { type: 'notify_assignees' | 'notify_admins' | 'notify_project_manager' | 'create_task_approval' | 'assign_employees' | 'set_priority'; employeeIds?: number[]; priority?: Priority };
type Rule = { id: number; name: string; triggerKey: string; conditions: { status?: string; priority?: string; daysBefore?: number }; actions: Action[]; isEnabled: boolean };
type Log = { id: number; ruleName: string | null; triggerKey: string; entityType: string | null; entityId: number | null; status: string; details: unknown[]; createdAt: string };
type Employee = { id: number; fullName: string };
type FormState = { name: string; triggerKey: string; status: string; priority: string; daysBefore: string; actions: string[]; employeeIds: number[]; setPriority: Priority };
const defaultForm: FormState = { name: '', triggerKey: 'task_created', status: '', priority: '', daysBefore: '1', actions: ['notify_assignees'], employeeIds: [], setPriority: 'high' };
const headers = () => ({ Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` });

export default function AutomationPage({ apiBase, signedIn, onSignIn }: { apiBase?: string; signedIn: boolean; onSignIn: () => void }) {
  const [rules, setRules] = useState<Rule[]>([]);
  const [logs, setLogs] = useState<Log[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [editing, setEditing] = useState<Rule | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState<FormState>({ ...defaultForm });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!apiBase || !signedIn) return;
    setLoading(true); setError('');
    try {
      const responses = await Promise.all([
        fetch(`${apiBase}/api/automation`, { headers: headers() }),
        fetch(`${apiBase}/api/automation/logs?limit=30`, { headers: headers() }),
        fetch(`${apiBase}/api/employees`, { headers: headers() }),
      ]);
      const results = await Promise.all(responses.map((response) => response.json()));
      if (!responses[0].ok) throw new Error(results[0].error ?? 'Could not load automation rules.');
      setRules(Array.isArray(results[0].data) ? results[0].data : []);
      setLogs(responses[1].ok && Array.isArray(results[1].data) ? results[1].data : []);
      setEmployees(responses[2].ok && Array.isArray(results[2].data) ? results[2].data.map((employee: Employee) => ({ id: employee.id, fullName: employee.fullName })) : []);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not load automation.'); }
    finally { setLoading(false); }
  }, [apiBase, signedIn]);
  useEffect(() => { void load(); }, [load]);

  function open(rule?: Rule) {
    setEditing(rule ?? null); setDialogOpen(true);
    setForm(rule ? {
      name: rule.name, triggerKey: rule.triggerKey, status: rule.conditions.status ?? '', priority: rule.conditions.priority ?? '',
      daysBefore: String(rule.conditions.daysBefore ?? 1), actions: rule.actions.map((action) => action.type),
      employeeIds: rule.actions.find((action) => action.type === 'assign_employees')?.employeeIds ?? [],
      setPriority: rule.actions.find((action) => action.type === 'set_priority')?.priority ?? 'high',
    } : { ...defaultForm });
    setError('');
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!apiBase) return;
    if (form.actions.includes('assign_employees') && !form.employeeIds.length) { setError('Select at least one employee for the assign employees action.'); return; }
    setBusy(true); setError('');
    const actions: Action[] = form.actions.filter((type) => !['assign_employees', 'set_priority'].includes(type)).map((type) => ({ type: type as Action['type'] }));
    if (form.actions.includes('set_priority')) actions.push({ type: 'set_priority', priority: form.setPriority });
    if (form.actions.includes('assign_employees')) actions.push({ type: 'assign_employees', employeeIds: form.employeeIds });
    const conditions: { status?: string; priority?: string; daysBefore?: number } = {};
    if (form.status) conditions.status = form.status;
    if (form.priority) conditions.priority = form.priority;
    if (form.triggerKey === 'deadline_approaching') conditions.daysBefore = Number(form.daysBefore);
    try {
      const response = await fetch(`${apiBase}/api/automation${editing ? `/${editing.id}` : ''}`, {
        method: editing ? 'PATCH' : 'POST', headers: { ...headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: form.name, triggerKey: form.triggerKey, conditions, actions, isEnabled: Boolean(editing?.isEnabled ?? true) }),
      });
      const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not save automation rule.');
      setEditing(null); setDialogOpen(false); setForm({ ...defaultForm }); await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not save automation rule.'); }
    finally { setBusy(false); }
  }

  async function updateRule(rule: Rule, patch: Partial<Rule>) {
    if (!apiBase) return;
    try {
      const response = await fetch(`${apiBase}/api/automation/${rule.id}`, { method: 'PATCH', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not update rule.');
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not update rule.'); }
  }

  async function remove(rule: Rule) {
    if (!apiBase || !window.confirm(`Delete automation "${rule.name}"?`)) return;
    try {
      const response = await fetch(`${apiBase}/api/automation/${rule.id}`, { method: 'DELETE', headers: headers() });
      if (!response.ok) throw new Error('Could not delete rule.');
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not delete rule.'); }
  }

  const triggerLabel = (key: string) => ({ task_created: 'When a task is created', task_assigned: 'When a task is assigned', task_status_changed: 'When task status changes', task_completed: 'When a task is completed', deadline_approaching: 'Before a task deadline' }[key] ?? key);

  return <section className="clients-page">
    {!signedIn && <div className="connect-banner"><span>Sign in as a company administrator to manage automation.</span><button onClick={onSignIn}>Sign in</button></div>}
    {error && !dialogOpen && <div className="client-error">{error}<button onClick={() => setError('')} aria-label="Dismiss"><X size={14} /></button></div>}
    <article className="panel clients-panel">
      <div className="client-toolbar">
        <div><h2>Automation rules</h2><p>Combine triggers, conditions and multiple actions. Every run is recorded in the execution log.</p></div>
        <button className="primary-button" onClick={() => open()}><Plus size={15} /> New rule</button>
      </div>
      {loading && <div className="client-loading">Loading automation…</div>}
      <div className="automation-list">
        {rules.map((rule) => <article className="automation-rule" key={rule.id}>
          <div className="automation-rule-icon"><Zap size={16} /></div>
          <div className="automation-rule-main">
            <strong>{rule.name}</strong>
            <span>{triggerLabel(rule.triggerKey)}</span>
            <small>{rule.actions.map((action) => action.type === 'set_priority' ? `set priority ${action.priority}` : action.type.replaceAll('_', ' ')).join(' · ')}</small>
          </div>
          <span className={`client-status ${rule.isEnabled ? 'leave-approved' : 'leave-rejected'}`}>{rule.isEnabled ? 'Enabled' : 'Paused'}</span>
          <div className="client-actions">
            <button onClick={() => open(rule)}>Edit</button>
            <button onClick={() => void updateRule(rule, { isEnabled: !rule.isEnabled })} aria-label={rule.isEnabled ? 'Disable rule' : 'Enable rule'}><Power size={15} /></button>
            <button onClick={() => void remove(rule)} aria-label="Delete rule"><Trash2 size={15} /></button>
          </div>
        </article>)}
        {!rules.length && !loading && <div className="empty-state"><Zap size={18} /><strong>No rules configured</strong><span>Create a rule to automate notifications, assignments, priority changes or approvals.</span></div>}
      </div>
    </article>
    <article className="panel clients-panel automation-log-panel">
      <div className="client-toolbar"><div><h2>Execution log</h2><p>Recent success, skipped conditions and failed actions.</p></div><Activity size={18} /></div>
      <div className="clients-table-wrap">
        <table className="clients-table"><thead><tr><th>RULE</th><th>TRIGGER</th><th>ENTITY</th><th>RESULT</th><th>WHEN</th></tr></thead>
          <tbody>{logs.map((log) => <tr key={log.id}><td>{log.ruleName ?? 'Deleted rule'}</td><td>{triggerLabel(log.triggerKey)}</td><td>{log.entityType ?? 'task'} #{log.entityId ?? '—'}</td><td><span className={`client-status leave-${log.status === 'success' ? 'approved' : log.status === 'failed' ? 'rejected' : 'pending'}`}>{log.status}</span></td><td>{new Date(log.createdAt).toLocaleString()}</td></tr>)}</tbody>
        </table>
        {!logs.length && !loading && <div className="empty-state"><span>No automation runs yet.</span></div>}
      </div>
    </article>
    <AutomationDialog open={dialogOpen} editing={editing} form={form} setForm={setForm} employees={employees} error={error} busy={busy} onClose={() => { setDialogOpen(false); setEditing(null); setForm({ ...defaultForm }); setError(''); }} onSubmit={save} />
  </section>;
}

function AutomationDialog({ open, editing, form, setForm, employees, error, busy, onClose, onSubmit }: { open: boolean; editing: Rule | null; form: FormState; setForm: React.Dispatch<React.SetStateAction<FormState>>; employees: Employee[]; error: string; busy: boolean; onClose: () => void; onSubmit: (event: React.FormEvent<HTMLFormElement>) => void }) {
  if (!open) return null;
  const toggleAction = (type: string) => setForm((current) => ({ ...current, actions: current.actions.includes(type) ? current.actions.filter((item) => item !== type) : [...current.actions, type] }));
  return <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <form className="login-dialog client-dialog" onSubmit={onSubmit}>
      <div className="dialog-top"><div className="brand-mark"><Zap size={17} /></div><button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
      <h2>{editing ? 'Edit automation' : 'Create automation'}</h2>
      <label>Rule name<input required minLength={2} maxLength={180} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="e.g. Escalate urgent completed tasks" /></label>
      <label>Trigger<select value={form.triggerKey} onChange={(event) => setForm({ ...form, triggerKey: event.target.value })}><option value="task_created">Task created</option><option value="task_assigned">Task assigned</option><option value="task_status_changed">Task status changed</option><option value="task_completed">Task completed</option><option value="deadline_approaching">Deadline approaching</option></select></label>
      {form.triggerKey === 'deadline_approaching' && <label>Days before deadline<input type="number" min="0" max="365" value={form.daysBefore} onChange={(event) => setForm({ ...form, daysBefore: event.target.value })} /></label>}
      <div className="client-form-row">
        <label>Status condition<select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}><option value="">Any status</option>{['backlog', 'todo', 'in_progress', 'under_review', 'on_hold', 'completed', 'cancelled'].map((value) => <option key={value} value={value}>{value.replaceAll('_', ' ')}</option>)}</select></label>
        <label>Priority condition<select value={form.priority} onChange={(event) => setForm({ ...form, priority: event.target.value })}><option value="">Any priority</option>{['low', 'medium', 'high', 'urgent'].map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
      </div>
      <fieldset className="automation-actions">
        <legend>Actions</legend>
        {[['notify_assignees', 'Notify task assignees'], ['notify_admins', 'Notify company admins'], ['notify_project_manager', 'Notify project manager'], ['create_task_approval', 'Request admin approval'], ['set_priority', 'Change task priority'], ['assign_employees', 'Assign employees']].map(([type, label]) => <label key={type}><input type="checkbox" checked={form.actions.includes(type)} onChange={() => toggleAction(type)} />{label}</label>)}
      </fieldset>
      {form.actions.includes('set_priority') && <label>New task priority<select value={form.setPriority} onChange={(event) => setForm({ ...form, setPriority: event.target.value as Priority })}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="urgent">Urgent</option></select></label>}
      {form.actions.includes('assign_employees') && <label>Employees to assign<select multiple value={form.employeeIds.map(String)} onChange={(event) => setForm({ ...form, employeeIds: [...event.target.selectedOptions].map((option) => Number(option.value)) })}>{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.fullName}</option>)}</select></label>}
      {error && <div className="login-error">{error}</div>}
      <div className="client-form-actions"><button type="button" className="select-button" onClick={onClose}>Cancel</button><button className="primary-button" disabled={busy || !form.actions.length}>{busy ? 'Saving…' : 'Save rule'}</button></div>
    </form>
  </div>;
}
