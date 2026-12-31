import { useCallback, useEffect, useState } from 'react';
import { Check, CheckCircle2, ClipboardCheck, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import LeavePage from './LeavePage';
import TeamApprovalsPage from './TeamApprovalsPage';

type Step = { role: string; label?: string };
type Workflow = { id: number; name: string; entityType: string; steps: Step[]; isActive: boolean; createdByName?: string | null };
type ApprovalStep = { id: number; stepNumber: number; approverRole: string; status: string; approverName: string | null; decisionNote: string | null; decidedAt: string | null };
type ApprovalRequest = { id: number; entityType: string; entityId: number; title: string; status: string; currentStep: number; requestedBy: number; requestedByName: string; decidedByName: string | null; decisionNote: string | null; createdAt: string; steps: ApprovalStep[]; currentStepRole: string | null; canDecide: boolean; canCancel: boolean };
type Option = { id: number; title?: string; name?: string };
const headers = () => ({ Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` });
const roleLabel = (value: string) => value.replaceAll('_', ' ');
const entityLabel = (value: string) => value.replaceAll('_', ' ');
const statusClass = (status: string) => status === 'approved' ? 'leave-approved' : status === 'rejected' || status === 'cancelled' ? 'leave-rejected' : status === 'pending' ? 'leave-pending' : '';

export default function ApprovalsPage({ apiBase, signedIn, role, onSignIn }: { apiBase?: string; signedIn: boolean; role: string; onSignIn: () => void }) {
  const isAdmin = role === 'company_admin';
  const [tab, setTab] = useState<'requests' | 'workflows' | 'leave' | 'task-reviews'>(role === 'team_leader' ? 'task-reviews' : 'requests');
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [requests, setRequests] = useState<ApprovalRequest[]>([]);
  const [tasks, setTasks] = useState<Option[]>([]);
  const [projects, setProjects] = useState<Option[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editingWorkflow, setEditingWorkflow] = useState<Workflow | null>(null);
  const [creatingWorkflow, setCreatingWorkflow] = useState(false);
  const [creatingRequest, setCreatingRequest] = useState(false);

  const load = useCallback(async () => {
    if (!apiBase || !signedIn) return;
    setLoading(true); setError('');
    try {
      const [workflowResponse, requestResponse] = await Promise.all([
        fetch(`${apiBase}/api/approvals/workflows`, { headers: headers() }),
        fetch(`${apiBase}/api/approvals/requests`, { headers: headers() }),
      ]);
      const [workflowResult, requestResult] = await Promise.all([workflowResponse.json(), requestResponse.json()]);
      if (!workflowResponse.ok) throw new Error(workflowResult.error ?? 'Could not load approval workflows.');
      if (!requestResponse.ok) throw new Error(requestResult.error ?? 'Could not load approval requests.');
      setWorkflows(Array.isArray(workflowResult.data) ? workflowResult.data : []);
      setRequests(Array.isArray(requestResult.data) ? requestResult.data : []);
      const [taskResponse, projectResponse] = await Promise.all([
        fetch(`${apiBase}/api/tasks`, { headers: headers() }).catch(() => null),
        fetch(`${apiBase}/api/projects`, { headers: headers() }).catch(() => null),
      ]);
      if (taskResponse?.ok) { const result = await taskResponse.json(); setTasks(Array.isArray(result.data) ? result.data : []); }
      if (projectResponse?.ok) { const result = await projectResponse.json(); setProjects(Array.isArray(result.data) ? result.data : []); }
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not load approvals.'); }
    finally { setLoading(false); }
  }, [apiBase, signedIn]);
  useEffect(() => { void load(); }, [load]);

  async function decide(request: ApprovalRequest, decision: 'approved' | 'rejected') {
    if (!apiBase) return;
    const note = window.prompt(`${decision === 'approved' ? 'Approval' : 'Rejection'} note (optional):`);
    if (note === null) return;
    setBusyId(request.id); setError(''); setNotice('');
    try {
      const response = await fetch(`${apiBase}/api/approvals/requests/${request.id}/decision`, { method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify({ decision, note }) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not save the approval decision.');
      setNotice(decision === 'approved' ? 'Approval step approved.' : 'Approval request rejected.'); await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not save the approval decision.'); }
    finally { setBusyId(null); }
  }
  async function cancelRequest(request: ApprovalRequest) {
    if (!apiBase || !window.confirm(`Cancel approval request "${request.title}"?`)) return;
    setBusyId(request.id); setError('');
    try {
      const response = await fetch(`${apiBase}/api/approvals/requests/${request.id}/cancel`, { method: 'POST', headers: headers() });
      const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not cancel request.');
      setNotice('Approval request cancelled.'); await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not cancel request.'); }
    finally { setBusyId(null); }
  }
  async function removeWorkflow(workflow: Workflow) {
    if (!apiBase || !window.confirm(`Delete workflow "${workflow.name}"? Existing requests will be kept.`)) return;
    try {
      const response = await fetch(`${apiBase}/api/approvals/workflows/${workflow.id}`, { method: 'DELETE', headers: headers() });
      if (!response.ok) { const result = await response.json(); throw new Error(result.error ?? 'Could not delete workflow.'); }
      setNotice('Approval workflow deleted.'); await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not delete workflow.'); }
  }
  async function toggleWorkflow(workflow: Workflow) {
    if (!apiBase) return;
    try {
      const response = await fetch(`${apiBase}/api/approvals/workflows/${workflow.id}`, { method: 'PATCH', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify({ isActive: !workflow.isActive }) });
      if (!response.ok) { const result = await response.json(); throw new Error(result.error ?? 'Could not update workflow.'); }
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not update workflow.'); }
  }

  const pendingRequests = requests.filter((request) => request.status === 'pending').length;
  const tabs: { key: typeof tab; label: string }[] = [
    { key: 'requests', label: `Approval requests (${requests.length})` },
    { key: 'workflows', label: 'Workflows' },
    ...(isAdmin ? [{ key: 'leave' as const, label: 'Leave approvals' }] : []),
    ...(role === 'team_leader' ? [{ key: 'task-reviews' as const, label: 'Task reviews' }] : []),
  ];

  return <section className="clients-page">
    {!signedIn && <div className="connect-banner"><span>Sign in to manage approval workflows and requests.</span><button onClick={onSignIn}>Sign in</button></div>}
    <div className="client-summary">
      <article><span className="client-summary-icon lavender"><ClipboardCheck size={17} /></span><span><small>Approval requests</small><strong>{requests.length}</strong></span></article>
      <article><span className="client-summary-icon peach-tint"><CheckCircle2 size={17} /></span><span><small>Pending decisions</small><strong>{pendingRequests}</strong></span></article>
      <article><span className="client-summary-icon mint"><Check size={17} /></span><span><small>Active workflows</small><strong>{workflows.filter((workflow) => workflow.isActive).length}</strong></span></article>
    </div>
    <article className="panel clients-panel">
      <div className="client-toolbar">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {tabs.map((item) => <button type="button" key={item.key} className={tab === item.key ? 'primary-button' : 'select-button'} onClick={() => setTab(item.key)}>{item.label}</button>)}
        </div>
        <div className="client-actions">
          {tab === 'requests' && <button className="primary-button" onClick={() => { setError(''); setCreatingRequest(true); }}><Plus size={15} /> New request</button>}
          {tab === 'workflows' && isAdmin && <button className="primary-button" onClick={() => { setError(''); setCreatingWorkflow(true); }}><Plus size={15} /> New workflow</button>}
        </div>
      </div>
      {error && <div className="client-error">{error}<button onClick={() => setError('')} aria-label="Dismiss"><X size={14} /></button></div>}
      {notice && <div className="client-notice">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss"><X size={14} /></button></div>}

      {tab === 'requests' && <>
        {loading && <div className="client-loading">Loading approval requests…</div>}
        {!loading && requests.length === 0 && <div className="empty-state"><ClipboardCheck size={19} /><strong>No approval requests yet</strong><span>Choose an active workflow and submit a request linked to a task, project or time entry.</span></div>}
        <div className="goal-list" style={{ padding: '0 24px 24px' }}>
          {requests.map((request) => <article className="panel goal-card" key={request.id}>
            <div className="client-toolbar" style={{ padding: 0, border: 0 }}>
              <div className="goal-title"><ClipboardCheck size={18} /><span><h3>{request.title}</h3><small>{entityLabel(request.entityType)} #{request.entityId} · Requested by {request.requestedByName} · {new Date(request.createdAt).toLocaleString()}</small></span></div>
              <div className="leave-actions">
                <span className={`client-status ${statusClass(request.status)}`}>{request.status}</span>
                {request.status === 'pending' && request.currentStepRole && <span className="client-status leave-pending">Step {request.currentStep}: {roleLabel(request.currentStepRole)}</span>}
              </div>
            </div>
            <div style={{ display: 'grid', gap: 8, marginTop: 12 }}>
              {request.steps.map((step) => <div key={step.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, border: '1px solid #ecebf4', borderRadius: 9, padding: '8px 10px', background: step.status === 'pending' && step.stepNumber === request.currentStep ? '#f7f6ff' : '#fff' }}>
                <div><strong style={{ fontSize: 12 }}>Step {step.stepNumber}: {roleLabel(step.approverRole)}</strong><small style={{ display: 'block', color: '#818293' }}>{step.approverName ? `Decided by ${step.approverName}` : step.status === 'pending' ? 'Awaiting decision' : 'No approver'}{step.decisionNote ? ` · ${step.decisionNote}` : ''}</small></div>
                <span className={`client-status ${statusClass(step.status)}`}>{step.status}</span>
              </div>)}
            </div>
            {(request.canDecide || request.canCancel) && <div className="leave-actions" style={{ marginTop: 12 }}>
              {request.canDecide && <button className="leave-approve" disabled={busyId !== null} onClick={() => void decide(request, 'approved')}><Check size={13} />Approve step</button>}
              {request.canDecide && <button className="leave-reject" disabled={busyId !== null} onClick={() => void decide(request, 'rejected')}><RotateCcw size={13} />Reject</button>}
              {request.canCancel && <button className="select-button" disabled={busyId !== null} onClick={() => void cancelRequest(request)}>Cancel request</button>}
            </div>}
          </article>)}
        </div>
      </>}

      {tab === 'workflows' && <>
        {loading && <div className="client-loading">Loading approval workflows…</div>}
        {!loading && workflows.length === 0 && <div className="empty-state"><CheckCircle2 size={19} /><strong>No approval workflows yet</strong><span>{isAdmin ? 'Build a multi-step approval workflow with role-based approvers.' : 'Workflows created by workspace administrators will appear here.'}</span></div>}
        <div className="goal-list" style={{ padding: '0 24px 24px' }}>
          {workflows.map((workflow) => <article className="panel goal-card" key={workflow.id}>
            <div className="client-toolbar" style={{ padding: 0, border: 0 }}>
              <div className="goal-title"><CheckCircle2 size={18} /><span><h3>{workflow.name}</h3><small>{entityLabel(workflow.entityType)} approval · {workflow.steps.length} step{workflow.steps.length === 1 ? '' : 's'}</small></span></div>
              <div className="leave-actions">
                <span className={`client-status ${workflow.isActive ? 'leave-approved' : 'leave-rejected'}`}>{workflow.isActive ? 'Active' : 'Paused'}</span>
                {isAdmin && <>
                  <button className="text-action" onClick={() => void toggleWorkflow(workflow)}>{workflow.isActive ? 'Pause' : 'Activate'}</button>
                  <button className="text-action" onClick={() => setEditingWorkflow(workflow)}>Edit</button>
                  <button className="row-more" onClick={() => void removeWorkflow(workflow)} aria-label={`Delete ${workflow.name}`}><Trash2 size={15} /></button>
                </>}
              </div>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
              {workflow.steps.map((step, index) => <span key={index} style={{ border: '1px solid #e7e6f2', borderRadius: 999, padding: '5px 10px', fontSize: 12, background: '#fafaff' }}><strong>Step {index + 1}:</strong> {step.label ? `${step.label} — ` : ''}{roleLabel(step.role)}</span>)}
            </div>
          </article>)}
        </div>
      </>}

      {tab === 'leave' && isAdmin && <div style={{ padding: '0 0 8px' }}><LeavePage apiBase={apiBase} signedIn={signedIn} employeeMode={false} onSignIn={onSignIn} /></div>}
      {tab === 'task-reviews' && role === 'team_leader' && <div style={{ padding: '0 0 8px' }}><TeamApprovalsPage apiBase={apiBase} /></div>}
    </article>

    {creatingRequest && <RequestDialog apiBase={apiBase} workflows={workflows} tasks={tasks} projects={projects} onClose={() => setCreatingRequest(false)} onSaved={async () => { setCreatingRequest(false); setNotice('Approval request submitted.'); await load(); }} />}
    {(creatingWorkflow || editingWorkflow) && <WorkflowDialog apiBase={apiBase} workflow={editingWorkflow} onClose={() => { setCreatingWorkflow(false); setEditingWorkflow(null); }} onSaved={async (message) => { setCreatingWorkflow(false); setEditingWorkflow(null); setNotice(message); await load(); }} />}
  </section>;
}

function RequestDialog({ apiBase, workflows, tasks, projects, onClose, onSaved }: { apiBase?: string; workflows: Workflow[]; tasks: Option[]; projects: Option[]; onClose: () => void; onSaved: () => void }) {
  const active = workflows.filter((workflow) => workflow.isActive);
  const [workflowId, setWorkflowId] = useState(active[0] ? String(active[0].id) : '');
  const workflow = active.find((item) => String(item.id) === workflowId) ?? null;
  const [title, setTitle] = useState('');
  const [entityId, setEntityId] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const options = workflow?.entityType === 'task' ? tasks : workflow?.entityType === 'project' ? projects : [];
  useEffect(() => { setEntityId(''); }, [workflowId]);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!apiBase || !workflowId) return; setBusy(true); setError('');
    try {
      const response = await fetch(`${apiBase}/api/approvals/requests`, { method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify({ workflowId: Number(workflowId), title, entityId: Number(entityId) }) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not submit approval request.');
      onSaved();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not submit approval request.'); }
    finally { setBusy(false); }
  }
  return <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <form className="login-dialog client-dialog" onSubmit={(event) => void submit(event)}>
      <div className="dialog-top"><div className="brand-mark"><ClipboardCheck size={17} /></div><button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
      <h2>New approval request</h2>
      {active.length === 0 ? <p>No active approval workflows are configured yet. An administrator needs to create and activate a workflow first.</p> : <>
        <label>Approval workflow<select required value={workflowId} onChange={(event) => setWorkflowId(event.target.value)}>{active.map((item) => <option key={item.id} value={item.id}>{item.name} — {entityLabel(item.entityType)} ({item.steps.length} steps)</option>)}</select></label>
        <label>Request title<input required minLength={2} maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} placeholder={`e.g. Approve ${workflow ? entityLabel(workflow.entityType) : 'request'}`} /></label>
        {options.length > 0 ? <label>Linked {workflow ? entityLabel(workflow.entityType) : 'record'}<select required value={entityId} onChange={(event) => setEntityId(event.target.value)}><option value="">Select a record</option>{options.map((option) => <option key={option.id} value={option.id}>{option.title || option.name || `Record #${option.id}`} (#{option.id})</option>)}</select></label>
          : <label>Linked record ID<input required type="number" min="1" value={entityId} onChange={(event) => setEntityId(event.target.value)} placeholder="Enter the existing record ID" /></label>}
        {workflow && <div style={{ marginTop: 10, display: 'flex', flexWrap: 'wrap', gap: 8 }}>{workflow.steps.map((step, index) => <span key={index} className="client-status leave-pending">Step {index + 1}: {roleLabel(step.role)}</span>)}</div>}
      </>}
      {error && <div className="login-error">{error}</div>}
      <div className="client-form-actions"><button type="button" className="select-button" onClick={onClose}>Cancel</button><button className="primary-button login-submit" disabled={busy || active.length === 0}>{busy ? 'Submitting…' : 'Submit request'}</button></div>
    </form>
  </div>;
}

function WorkflowDialog({ apiBase, workflow, onClose, onSaved }: { apiBase?: string; workflow: Workflow | null; onClose: () => void; onSaved: (message: string) => void }) {
  const [form, setForm] = useState({ name: workflow?.name ?? '', entityType: workflow?.entityType ?? 'task', isActive: workflow?.isActive ?? true, steps: (workflow?.steps?.length ? workflow.steps : [{ role: 'company_admin', label: '' }]).map((step) => ({ role: step.role, label: step.label ?? '' })) });
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  function updateStep(index: number, patch: Partial<{ role: string; label: string }>) { setForm((current) => ({ ...current, steps: current.steps.map((step, stepIndex) => stepIndex === index ? { ...step, ...patch } : step) })); }
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!apiBase) return; setBusy(true); setError('');
    try {
      const response = await fetch(`${apiBase}/api/approvals/workflows${workflow ? `/${workflow.id}` : ''}`, {
        method: workflow ? 'PATCH' : 'POST', headers: { ...headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: form.name, entityType: form.entityType, isActive: form.isActive, steps: form.steps.map((step) => ({ role: step.role, label: step.label })) }),
      });
      const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not save approval workflow.');
      onSaved(workflow ? 'Approval workflow updated.' : 'Approval workflow created.');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not save approval workflow.'); }
    finally { setBusy(false); }
  }
  return <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <form className="login-dialog client-dialog" style={{ width: 'min(100%, 600px)', maxHeight: '90vh', overflowY: 'auto' }} onSubmit={(event) => void submit(event)}>
      <div className="dialog-top"><div className="brand-mark"><CheckCircle2 size={17} /></div><button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
      <h2>{workflow ? 'Edit approval workflow' : 'New approval workflow'}</h2>
      <p>Requests move through each step in order. A rejection at any step stops the request.</p>
      <label>Workflow name<input required minLength={2} maxLength={180} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="e.g. Project launch approval" /></label>
      <div className="client-form-row">
        <label>Applies to<select value={form.entityType} onChange={(event) => setForm({ ...form, entityType: event.target.value })}><option value="task">Task</option><option value="project">Project</option><option value="time_entry">Time entry</option><option value="deliverable">Deliverable</option></select></label>
        <label>Status<select value={form.isActive ? 'active' : 'paused'} onChange={(event) => setForm({ ...form, isActive: event.target.value === 'active' })}><option value="active">Active</option><option value="paused">Paused</option></select></label>
      </div>
      <div style={{ marginTop: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}><strong style={{ fontSize: 13 }}>Approval steps</strong><button type="button" className="text-action" disabled={form.steps.length >= 6} onClick={() => setForm((current) => ({ ...current, steps: [...current.steps, { role: 'company_admin', label: '' }] }))}><Plus size={14} /> Add step</button></div>
        {form.steps.map((step, index) => <div key={index} style={{ border: '1px solid #ecebf4', borderRadius: 10, padding: 10, marginBottom: 8, display: 'grid', gap: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><strong style={{ fontSize: 12 }}>Step {index + 1}</strong>{form.steps.length > 1 && <button type="button" className="row-more" onClick={() => setForm((current) => ({ ...current, steps: current.steps.filter((_, stepIndex) => stepIndex !== index) }))} aria-label="Remove step"><X size={14} /></button>}</div>
          <div className="client-form-row">
            <label>Approver role<select value={step.role} onChange={(event) => updateStep(index, { role: event.target.value })}><option value="company_admin">Company Admin</option><option value="project_manager">Project Manager</option><option value="team_leader">Team Leader</option></select></label>
            <label>Step label<input maxLength={120} value={step.label} onChange={(event) => updateStep(index, { label: event.target.value })} placeholder="Optional, e.g. Finance review" /></label>
          </div>
        </div>)}
      </div>
      {error && <div className="login-error">{error}</div>}
      <div className="client-form-actions"><button type="button" className="select-button" onClick={onClose}>Cancel</button><button className="primary-button login-submit" disabled={busy}>{busy ? 'Saving…' : workflow ? 'Save changes' : 'Create workflow'}</button></div>
    </form>
  </div>;
}
