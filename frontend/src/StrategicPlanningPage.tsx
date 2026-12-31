import { useCallback, useEffect, useState } from 'react';
import { Flag, Plus, Target, Trash2, X } from 'lucide-react';

type Initiative = { id: number; title: string; description: string | null; goalId: number | null; goalTitle: string | null; portfolioId: number | null; portfolioName: string | null; ownerUserId: number | null; ownerName: string | null; status: string; priority: string; progress: number; startDate: string | null; targetDate: string | null };
type Option = { id: number; title?: string; name?: string; fullName?: string };
const headers = () => ({ Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` });

export default function StrategicPlanningPage({ apiBase, signedIn, role, onSignIn }: { apiBase?: string; signedIn: boolean; role: string; onSignIn: () => void }) {
  const [initiatives, setInitiatives] = useState<Initiative[]>([]);
  const [goals, setGoals] = useState<Option[]>([]);
  const [portfolios, setPortfolios] = useState<Option[]>([]);
  const [owners, setOwners] = useState<Option[]>([]);
  const [editing, setEditing] = useState<Initiative | null>(null);
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState('all');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    if (!apiBase || !signedIn) return;
    setLoading(true); setError('');
    try {
      const response = await fetch(`${apiBase}/api/strategic-planning`, { headers: headers() });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Could not load strategic initiatives.');
      setInitiatives(Array.isArray(result.data) ? result.data : []);
      setGoals(Array.isArray(result.goals) ? result.goals : []);
      setPortfolios(Array.isArray(result.portfolios) ? result.portfolios : []);
      setOwners(Array.isArray(result.owners) ? result.owners : []);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not load strategic initiatives.'); }
    finally { setLoading(false); }
  }, [apiBase, signedIn]);
  useEffect(() => { void load(); }, [load]);

  async function remove(item: Initiative) {
    if (!apiBase || !window.confirm(`Delete initiative "${item.title}"?`)) return;
    try {
      const response = await fetch(`${apiBase}/api/strategic-planning/${item.id}`, { method: 'DELETE', headers: headers() });
      if (!response.ok) { const result = await response.json(); throw new Error(result.error ?? 'Could not delete initiative.'); }
      setNotice('Initiative deleted.'); await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not delete initiative.'); }
  }
  const visible = initiatives.filter((item) => filter === 'all' || item.status === filter);
  const avgProgress = initiatives.length ? Math.round(initiatives.reduce((total, item) => total + Number(item.progress), 0) / initiatives.length) : 0;

  return <section className="clients-page">
    <div className="client-summary">
      <article><span className="client-summary-icon lavender"><Flag size={17} /></span><span><small>Strategic initiatives</small><strong>{initiatives.length}</strong></span></article>
      <article><span className="client-summary-icon mint"><Target size={17} /></span><span><small>Active initiatives</small><strong>{initiatives.filter((item) => item.status === 'active').length}</strong></span></article>
      <article><span className="client-summary-icon peach-tint"><Flag size={17} /></span><span><small>Average progress</small><strong>{avgProgress}%</strong></span></article>
    </div>
    {!signedIn && <div className="connect-banner"><span>Sign in as an administrator or project manager to manage strategic planning.</span><button onClick={onSignIn}>Sign in</button></div>}
    <article className="panel clients-panel">
      <div className="client-toolbar">
        <div><h2>Strategic planning</h2><p>Convert company goals and portfolios into owned initiatives with timelines and measurable progress.</p></div>
        <button className="primary-button" onClick={() => { setError(''); setCreating(true); }}><Plus size={16} /> New initiative</button>
      </div>
      <div className="client-filters">
        <select className="select-button" value={filter} onChange={(event) => setFilter(event.target.value)}><option value="all">All statuses</option><option value="planning">Planning</option><option value="active">Active</option><option value="on_hold">On hold</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option></select>
        <span className="client-count">{visible.length} initiatives</span>
      </div>
      {error && <div className="client-error">{error}<button onClick={() => setError('')} aria-label="Dismiss"><X size={14} /></button></div>}
      {notice && <div className="client-notice">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss"><X size={14} /></button></div>}
      {loading && <div className="client-loading">Loading strategic initiatives…</div>}
      {!loading && visible.length === 0 && <div className="empty-state"><Flag size={19} /><strong>No initiatives yet</strong><span>Create an initiative and link it to a goal or portfolio.</span></div>}
      <div className="goal-list" style={{ padding: '0 24px 24px' }}>
        {visible.map((item) => <article className="panel goal-card" key={item.id}>
          <div className="client-toolbar" style={{ padding: 0, border: 0 }}>
            <div className="goal-title"><Flag size={18} /><span><h3>{item.title}</h3><small>{item.description || 'No description'}</small></span></div>
            <div className="leave-actions">
              <span className={`client-status ${item.status === 'completed' ? 'leave-approved' : item.status === 'cancelled' ? 'leave-rejected' : 'leave-pending'}`}>{item.status.replace('_', ' ')}</span>
              <button className="text-action" onClick={() => setEditing(item)}>Edit</button>
              {role === 'company_admin' && <button className="row-more" onClick={() => void remove(item)} aria-label={`Delete ${item.title}`}><Trash2 size={15} /></button>}
            </div>
          </div>
          <p className="client-phone" style={{ margin: '8px 0 0' }}>
            {item.goalTitle ? `Goal: ${item.goalTitle}` : 'No linked goal'} · {item.portfolioName ? `Portfolio: ${item.portfolioName}` : 'No linked portfolio'} · Owner: {item.ownerName || 'Unassigned'}
            {item.targetDate ? ` · Target ${item.targetDate.slice(0, 10)}` : ''} · Priority {item.priority}
          </p>
          <div className="goal-results" style={{ marginTop: 12 }}>
            <div className="goal-result"><div><strong>Initiative progress</strong><span>{item.progress}%</span></div><div className="progress-track"><i style={{ width: `${item.progress}%` }} /></div></div>
          </div>
        </article>)}
      </div>
    </article>
    {(creating || editing) && <InitiativeDialog apiBase={apiBase} initiative={editing} goals={goals} portfolios={portfolios} owners={owners} onClose={() => { setCreating(false); setEditing(null); }} onSaved={async (message) => { setCreating(false); setEditing(null); setNotice(message); await load(); }} />}
  </section>;
}

function InitiativeDialog({ apiBase, initiative, goals, portfolios, owners, onClose, onSaved }: { apiBase?: string; initiative: Initiative | null; goals: Option[]; portfolios: Option[]; owners: Option[]; onClose: () => void; onSaved: (message: string) => void }) {
  const [form, setForm] = useState({
    title: initiative?.title ?? '', description: initiative?.description ?? '', goalId: initiative?.goalId ? String(initiative.goalId) : '',
    portfolioId: initiative?.portfolioId ? String(initiative.portfolioId) : '', ownerUserId: initiative?.ownerUserId ? String(initiative.ownerUserId) : '',
    status: initiative?.status ?? 'planning', priority: initiative?.priority ?? 'medium', startDate: initiative?.startDate?.slice(0, 10) ?? '',
    targetDate: initiative?.targetDate?.slice(0, 10) ?? '', progress: String(initiative?.progress ?? 0),
  });
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!apiBase) return; setBusy(true); setError('');
    try {
      const response = await fetch(`${apiBase}/api/strategic-planning${initiative ? `/${initiative.id}` : ''}`, {
        method: initiative ? 'PATCH' : 'POST', headers: { ...headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: form.title, description: form.description || null,
          goalId: form.goalId ? Number(form.goalId) : null, portfolioId: form.portfolioId ? Number(form.portfolioId) : null, ownerUserId: form.ownerUserId ? Number(form.ownerUserId) : null,
          status: form.status, priority: form.priority, startDate: form.startDate || null, targetDate: form.targetDate || null, progress: Number(form.progress),
        }),
      });
      const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not save initiative.');
      onSaved(initiative ? 'Initiative updated.' : 'Initiative created.');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not save initiative.'); }
    finally { setBusy(false); }
  }
  return <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <form className="login-dialog client-dialog" onSubmit={(event) => void submit(event)}>
      <div className="dialog-top"><div className="brand-mark"><Flag size={17} /></div><button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
      <h2>{initiative ? 'Edit initiative' : 'New strategic initiative'}</h2>
      <label>Initiative title<input required minLength={2} maxLength={200} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder="e.g. Expand into enterprise segment" /></label>
      <label>Description<input maxLength={4000} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="Outcome and approach" /></label>
      <div className="client-form-row">
        <label>Linked goal<select value={form.goalId} onChange={(event) => setForm({ ...form, goalId: event.target.value })}><option value="">No goal</option>{goals.map((goal) => <option key={goal.id} value={goal.id}>{goal.title}</option>)}</select></label>
        <label>Linked portfolio<select value={form.portfolioId} onChange={(event) => setForm({ ...form, portfolioId: event.target.value })}><option value="">No portfolio</option>{portfolios.map((portfolio) => <option key={portfolio.id} value={portfolio.id}>{portfolio.name}</option>)}</select></label>
      </div>
      <div className="client-form-row">
        <label>Owner<select value={form.ownerUserId} onChange={(event) => setForm({ ...form, ownerUserId: event.target.value })}><option value="">Unassigned</option>{owners.map((owner) => <option key={owner.id} value={owner.id}>{owner.fullName}</option>)}</select></label>
        <label>Priority<select value={form.priority} onChange={(event) => setForm({ ...form, priority: event.target.value })}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="urgent">Urgent</option></select></label>
      </div>
      <div className="client-form-row">
        <label>Start date<input type="date" value={form.startDate} onChange={(event) => setForm({ ...form, startDate: event.target.value })} /></label>
        <label>Target date<input type="date" min={form.startDate || undefined} value={form.targetDate} onChange={(event) => setForm({ ...form, targetDate: event.target.value })} /></label>
      </div>
      <div className="client-form-row">
        <label>Status<select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}><option value="planning">Planning</option><option value="active">Active</option><option value="on_hold">On hold</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option></select></label>
        <label>Progress %<input type="number" min="0" max="100" value={form.progress} onChange={(event) => setForm({ ...form, progress: event.target.value })} /></label>
      </div>
      {error && <div className="login-error">{error}</div>}
      <div className="client-form-actions"><button type="button" className="select-button" onClick={onClose}>Cancel</button><button className="primary-button login-submit" disabled={busy}>{busy ? 'Saving…' : initiative ? 'Save changes' : 'Create initiative'}</button></div>
    </form>
  </div>;
}
