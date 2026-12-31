import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, FolderKanban, Plus, Trash2, X } from 'lucide-react';

type TemplateTask = { title: string; description?: string | null; priority: 'low' | 'medium' | 'high' | 'urgent'; status: string; dueOffsetDays?: number | null };
type TemplateMilestone = { name: string; dueOffsetDays?: number | null };
type Template = { id: number; name: string; description: string | null; isDefault: boolean; projectStatus: string; projectPriority: string; projectDescription: string | null; tasks: TemplateTask[]; milestones: TemplateMilestone[] };
type ClientOption = { id: number; name: string };
const headers = () => ({ Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` });

export default function TemplatesPage({ apiBase, signedIn, onSignIn }: { apiBase?: string; signedIn: boolean; onSignIn: () => void }) {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [editing, setEditing] = useState<Template | null>(null);
  const [creating, setCreating] = useState(false);
  const [applying, setApplying] = useState<Template | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    if (!apiBase || !signedIn) return;
    setLoading(true); setError('');
    try {
      const [templateResponse, clientResponse] = await Promise.all([
        fetch(`${apiBase}/api/templates`, { headers: headers() }),
        fetch(`${apiBase}/api/clients`, { headers: headers() }).catch(() => null),
      ]);
      const result = await templateResponse.json();
      if (!templateResponse.ok) throw new Error(result.error ?? 'Could not load project templates.');
      setTemplates(Array.isArray(result.data) ? result.data : []);
      if (clientResponse?.ok) {
        const clientResult = await clientResponse.json();
        setClients(Array.isArray(clientResult.data) ? clientResult.data.map((client: ClientOption) => ({ id: client.id, name: client.name })) : []);
      }
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not load project templates.'); }
    finally { setLoading(false); }
  }, [apiBase, signedIn]);
  useEffect(() => { void load(); }, [load]);

  async function remove(template: Template) {
    if (!apiBase || !window.confirm(`Delete template "${template.name}"?`)) return;
    try {
      const response = await fetch(`${apiBase}/api/templates/${template.id}`, { method: 'DELETE', headers: headers() });
      if (!response.ok) { const result = await response.json(); throw new Error(result.error ?? 'Could not delete template.'); }
      setNotice('Template deleted.'); await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not delete template.'); }
  }

  return <section className="clients-page">
    <div className="client-summary">
      <article><span className="client-summary-icon lavender"><FolderKanban size={17} /></span><span><small>Project templates</small><strong>{templates.length}</strong></span></article>
      <article><span className="client-summary-icon mint"><CheckCircle2 size={17} /></span><span><small>Template tasks</small><strong>{templates.reduce((total, template) => total + template.tasks.length, 0)}</strong></span></article>
      <article><span className="client-summary-icon peach-tint"><CheckCircle2 size={17} /></span><span><small>Template milestones</small><strong>{templates.reduce((total, template) => total + template.milestones.length, 0)}</strong></span></article>
    </div>
    {!signedIn && <div className="connect-banner"><span>Sign in as an administrator or project manager to manage project templates.</span><button onClick={onSignIn}>Sign in</button></div>}
    <article className="panel clients-panel">
      <div className="client-toolbar">
        <div><h2>Custom project templates</h2><p>Define reusable project blueprints with default settings, tasks and milestones. Create real projects from any template in one step.</p></div>
        <button className="primary-button" onClick={() => { setError(''); setCreating(true); }}><Plus size={16} /> New template</button>
      </div>
      {error && <div className="client-error">{error}<button onClick={() => setError('')} aria-label="Dismiss"><X size={14} /></button></div>}
      {notice && <div className="client-notice">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss"><X size={14} /></button></div>}
      {loading && <div className="client-loading">Loading project templates…</div>}
      {!loading && templates.length === 0 && <div className="empty-state"><FolderKanban size={19} /><strong>No project templates yet</strong><span>Create a template with standard tasks and milestones for repeatable delivery.</span></div>}
      <div className="goal-list" style={{ padding: '0 24px 24px' }}>
        {templates.map((template) => <article className="panel goal-card" key={template.id}>
          <div className="client-toolbar" style={{ padding: 0, border: 0 }}>
            <div className="goal-title"><FolderKanban size={18} /><span><h3>{template.name}{template.isDefault ? ' · Default' : ''}</h3><small>{template.description || 'No description'}</small></span></div>
            <div className="leave-actions">
              <span className="client-status leave-pending">{template.projectStatus.replace('_', ' ')} · {template.projectPriority}</span>
              <button className="leave-approve" onClick={() => setApplying(template)}>Use template</button>
              <button className="text-action" onClick={() => setEditing(template)}>Edit</button>
              <button className="row-more" onClick={() => void remove(template)} aria-label={`Delete ${template.name}`}><Trash2 size={15} /></button>
            </div>
          </div>
          <div style={{ display: 'grid', gap: 8, marginTop: 14 }}>
            <small style={{ color: '#818293' }}>{template.tasks.length} tasks · {template.milestones.length} milestones</small>
            {template.tasks.slice(0, 4).map((task, index) => <div key={index} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 12, color: '#4e5064' }}><span>{task.title}</span><span>{task.priority} · {task.dueOffsetDays !== null && task.dueOffsetDays !== undefined ? `day ${task.dueOffsetDays}` : 'no offset'}</span></div>)}
            {template.tasks.length > 4 && <small style={{ color: '#818293' }}>+{template.tasks.length - 4} more tasks</small>}
          </div>
        </article>)}
      </div>
    </article>
    {(creating || editing) && <TemplateDialog apiBase={apiBase} template={editing} onClose={() => { setCreating(false); setEditing(null); }} onSaved={async (message) => { setCreating(false); setEditing(null); setNotice(message); await load(); }} />}
    {applying && <ApplyTemplateDialog apiBase={apiBase} template={applying} clients={clients} onClose={() => setApplying(null)} onSaved={async (message) => { setApplying(null); setNotice(message); await load(); }} />}
  </section>;
}

function TemplateDialog({ apiBase, template, onClose, onSaved }: { apiBase?: string; template: Template | null; onClose: () => void; onSaved: (message: string) => void }) {
  const [form, setForm] = useState({
    name: template?.name ?? '', description: template?.description ?? '', isDefault: template?.isDefault ?? false,
    projectStatus: template?.projectStatus ?? 'planning', projectPriority: template?.projectPriority ?? 'medium', projectDescription: template?.projectDescription ?? '',
    tasks: (template?.tasks ?? []).map((task) => ({ title: task.title, description: task.description ?? '', priority: task.priority, status: task.status ?? 'todo', dueOffsetDays: task.dueOffsetDays === null || task.dueOffsetDays === undefined ? '' : String(task.dueOffsetDays) })),
    milestones: (template?.milestones ?? []).map((milestone) => ({ name: milestone.name, dueOffsetDays: milestone.dueOffsetDays === null || milestone.dueOffsetDays === undefined ? '' : String(milestone.dueOffsetDays) })),
  });
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  function addTask() { setForm((current) => ({ ...current, tasks: [...current.tasks, { title: '', description: '', priority: 'medium' as TemplateTask['priority'], status: 'todo', dueOffsetDays: '' }] })); }
  function updateTask(index: number, patch: Partial<(typeof form.tasks)[number]>) { setForm((current) => ({ ...current, tasks: current.tasks.map((task, taskIndex) => taskIndex === index ? { ...task, ...patch } : task) })); }
  function removeTask(index: number) { setForm((current) => ({ ...current, tasks: current.tasks.filter((_, taskIndex) => taskIndex !== index) })); }
  function addMilestone() { setForm((current) => ({ ...current, milestones: [...current.milestones, { name: '', dueOffsetDays: '' }] })); }
  function updateMilestone(index: number, patch: Partial<(typeof form.milestones)[number]>) { setForm((current) => ({ ...current, milestones: current.milestones.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item) })); }
  function removeMilestone(index: number) { setForm((current) => ({ ...current, milestones: current.milestones.filter((_, itemIndex) => itemIndex !== index) })); }
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!apiBase) return; setBusy(true); setError('');
    try {
      const response = await fetch(`${apiBase}/api/templates${template ? `/${template.id}` : ''}`, {
        method: template ? 'PATCH' : 'POST', headers: { ...headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name, description: form.description || null, isDefault: form.isDefault,
          projectStatus: form.projectStatus, projectPriority: form.projectPriority, projectDescription: form.projectDescription || null,
          tasks: form.tasks.map((task) => ({ title: task.title, description: task.description || null, priority: task.priority, status: task.status, dueOffsetDays: task.dueOffsetDays === '' ? null : Number(task.dueOffsetDays) })),
          milestones: form.milestones.map((milestone) => ({ name: milestone.name, dueOffsetDays: milestone.dueOffsetDays === '' ? null : Number(milestone.dueOffsetDays) })),
        }),
      });
      const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not save project template.');
      onSaved(template ? 'Project template updated.' : 'Project template created.');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not save project template.'); }
    finally { setBusy(false); }
  }
  return <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <form className="login-dialog client-dialog" style={{ width: 'min(100%, 680px)', maxHeight: '90vh', overflowY: 'auto' }} onSubmit={(event) => void submit(event)}>
      <div className="dialog-top"><div className="brand-mark"><FolderKanban size={17} /></div><button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
      <h2>{template ? 'Edit project template' : 'New project template'}</h2>
      <label>Template name<input required minLength={2} maxLength={180} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="e.g. Website redesign delivery" /></label>
      <label>Description<input maxLength={4000} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="When should this template be used?" /></label>
      <div className="client-form-row">
        <label>Default project status<select value={form.projectStatus} onChange={(event) => setForm({ ...form, projectStatus: event.target.value })}><option value="planning">Planning</option><option value="active">Active</option><option value="on_hold">On hold</option><option value="completed">Completed</option></select></label>
        <label>Default priority<select value={form.projectPriority} onChange={(event) => setForm({ ...form, projectPriority: event.target.value })}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="urgent">Urgent</option></select></label>
      </div>
      <label>Default project description<textarea rows={2} maxLength={12000} value={form.projectDescription} onChange={(event) => setForm({ ...form, projectDescription: event.target.value })} placeholder="Description copied to every project created from this template" /></label>
      <label className="halfday-toggle"><input type="checkbox" checked={form.isDefault} onChange={(event) => setForm({ ...form, isDefault: event.target.checked })} />Mark as default template</label>
      <div style={{ marginTop: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}><strong style={{ fontSize: 13 }}>Template tasks</strong><button type="button" className="text-action" onClick={addTask}><Plus size={14} /> Add task</button></div>
        {form.tasks.map((task, index) => <div key={index} style={{ border: '1px solid #ecebf4', borderRadius: 10, padding: 10, marginBottom: 8, display: 'grid', gap: 8 }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <input required minLength={2} maxLength={240} style={{ flex: 1 }} placeholder="Task title" value={task.title} onChange={(event) => updateTask(index, { title: event.target.value })} />
            <button type="button" className="row-more" onClick={() => removeTask(index)} aria-label="Remove task"><X size={14} /></button>
          </div>
          <div className="client-form-row">
            <label>Priority<select value={task.priority} onChange={(event) => updateTask(index, { priority: event.target.value as TemplateTask['priority'] })}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="urgent">Urgent</option></select></label>
            <label>Status<select value={task.status} onChange={(event) => updateTask(index, { status: event.target.value })}><option value="backlog">Backlog</option><option value="todo">Todo</option><option value="in_progress">In progress</option><option value="under_review">Under review</option></select></label>
            <label>Due offset (days)<input type="number" min="0" max="3650" value={task.dueOffsetDays} onChange={(event) => updateTask(index, { dueOffsetDays: event.target.value })} placeholder="Optional" /></label>
          </div>
        </div>)}
        {form.tasks.length === 0 && <small style={{ color: '#818293' }}>No template tasks yet. Add standard tasks to automate project setup.</small>}
      </div>
      <div style={{ marginTop: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}><strong style={{ fontSize: 13 }}>Template milestones</strong><button type="button" className="text-action" onClick={addMilestone}><Plus size={14} /> Add milestone</button></div>
        {form.milestones.map((milestone, index) => <div key={index} style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
          <input required minLength={2} maxLength={180} style={{ flex: 1 }} placeholder="Milestone name" value={milestone.name} onChange={(event) => updateMilestone(index, { name: event.target.value })} />
          <input type="number" min="0" max="3650" style={{ width: 130 }} placeholder="Day offset" value={milestone.dueOffsetDays} onChange={(event) => updateMilestone(index, { dueOffsetDays: event.target.value })} />
          <button type="button" className="row-more" onClick={() => removeMilestone(index)} aria-label="Remove milestone"><X size={14} /></button>
        </div>)}
      </div>
      {error && <div className="login-error">{error}</div>}
      <div className="client-form-actions"><button type="button" className="select-button" onClick={onClose}>Cancel</button><button className="primary-button login-submit" disabled={busy}>{busy ? 'Saving…' : template ? 'Save changes' : 'Create template'}</button></div>
    </form>
  </div>;
}

function ApplyTemplateDialog({ apiBase, template, clients, onClose, onSaved }: { apiBase?: string; template: Template; clients: ClientOption[]; onClose: () => void; onSaved: (message: string) => void }) {
  const [form, setForm] = useState({ name: '', clientId: '', startDate: new Date().toISOString().slice(0, 10), deadline: '' });
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!apiBase) return; setBusy(true); setError('');
    try {
      const response = await fetch(`${apiBase}/api/templates/${template.id}/apply`, {
        method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: form.name, clientId: form.clientId ? Number(form.clientId) : null, startDate: form.startDate || null, deadline: form.deadline || null }),
      });
      const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not create project from template.');
      onSaved(`Project ${result.data.name} created with ${result.data.taskCount} tasks and ${result.data.milestoneCount} milestones.`);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not create project from template.'); }
    finally { setBusy(false); }
  }
  return <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <form className="login-dialog client-dialog" onSubmit={(event) => void submit(event)}>
      <div className="dialog-top"><div className="brand-mark"><FolderKanban size={17} /></div><button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
      <h2>Create project from template</h2>
      <p>Using <strong>{template.name}</strong> · {template.tasks.length} tasks · {template.milestones.length} milestones</p>
      <label>New project name<input required minLength={2} maxLength={180} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Project name" /></label>
      <label>Client<select value={form.clientId} onChange={(event) => setForm({ ...form, clientId: event.target.value })}><option value="">No client</option>{clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}</select></label>
      <div className="client-form-row">
        <label>Start date<input type="date" value={form.startDate} onChange={(event) => setForm({ ...form, startDate: event.target.value })} /></label>
        <label>Deadline<input type="date" min={form.startDate || undefined} value={form.deadline} onChange={(event) => setForm({ ...form, deadline: event.target.value })} /></label>
      </div>
      {error && <div className="login-error">{error}</div>}
      <div className="client-form-actions"><button type="button" className="select-button" onClick={onClose}>Cancel</button><button className="primary-button login-submit" disabled={busy}>{busy ? 'Creating project…' : 'Create project'}</button></div>
    </form>
  </div>;
}
