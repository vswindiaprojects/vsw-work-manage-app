import { useCallback, useEffect, useState } from 'react';
import { BriefcaseBusiness, FolderKanban, Plus, Trash2, X } from 'lucide-react';

type PortfolioProject = { id: number; code: string; name: string; status: string; priority: string; deadline: string | null; budget: number | null; progress: number; taskCount: number; completedTasks: number };
type Portfolio = { id: number; name: string; description: string | null; status: string; ownerUserId: number | null; ownerName: string | null; projects: PortfolioProject[]; projectCount: number; activeProjects: number; totalBudget: number; progress: number };
type ProjectOption = { id: number; code: string; name: string; status: string };
type Employee = { id: number; fullName: string; email?: string };
const headers = () => ({ Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` });

export default function PortfoliosPage({ apiBase, signedIn, role, onSignIn }: { apiBase?: string; signedIn: boolean; role: string; onSignIn: () => void }) {
  const canWrite = ['company_admin', 'project_manager'].includes(role);
  const [portfolios, setPortfolios] = useState<Portfolio[]>([]);
  const [allProjects, setAllProjects] = useState<ProjectOption[]>([]);
  const [owners, setOwners] = useState<Employee[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [editing, setEditing] = useState<Portfolio | null>(null);
  const [creating, setCreating] = useState(false);
  const [linkProjectId, setLinkProjectId] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    if (!apiBase || !signedIn) return;
    setLoading(true); setError('');
    try {
      const portfolioResponse = await fetch(`${apiBase}/api/portfolios`, { headers: headers() });
      const result = await portfolioResponse.json();
      if (!portfolioResponse.ok) throw new Error(result.error ?? 'Could not load portfolios.');
      const next: Portfolio[] = Array.isArray(result.data) ? result.data : [];
      setPortfolios(next); setAllProjects(Array.isArray(result.allProjects) ? result.allProjects : []);
      setOwners(Array.isArray(result.owners) ? result.owners.map((item: Employee) => ({ id: item.id, fullName: item.fullName })) : []);
      setSelectedId((current) => current && next.some((item) => item.id === current) ? current : next[0]?.id ?? null);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not load portfolios.'); }
    finally { setLoading(false); }
  }, [apiBase, signedIn, canWrite]);
  useEffect(() => { void load(); }, [load]);

  const selected = portfolios.find((portfolio) => portfolio.id === selectedId) ?? null;
  const availableProjects = allProjects.filter((project) => !selected?.projects.some((linked) => linked.id === project.id));

  async function addProject(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!apiBase || !selected || !linkProjectId) return;
    setError(''); setNotice('');
    try {
      const response = await fetch(`${apiBase}/api/portfolios/${selected.id}/projects`, { method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify({ projectId: Number(linkProjectId) }) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not add project to portfolio.');
      setLinkProjectId(''); setNotice('Project added to portfolio.'); await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not add project to portfolio.'); }
  }
  async function removeProject(project: PortfolioProject) {
    if (!apiBase || !selected || !window.confirm(`Remove ${project.name} from ${selected.name}? The project itself will be kept.`)) return;
    try {
      const response = await fetch(`${apiBase}/api/portfolios/${selected.id}/projects/${project.id}`, { method: 'DELETE', headers: headers() });
      if (!response.ok) { const result = await response.json(); throw new Error(result.error ?? 'Could not remove project.'); }
      setNotice(`${project.name} removed from portfolio.`); await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not remove project.'); }
  }
  async function removePortfolio(portfolio: Portfolio) {
    if (!apiBase || !window.confirm(`Delete portfolio "${portfolio.name}"? Linked projects will not be deleted.`)) return;
    try {
      const response = await fetch(`${apiBase}/api/portfolios/${portfolio.id}`, { method: 'DELETE', headers: headers() });
      if (!response.ok) { const result = await response.json(); throw new Error(result.error ?? 'Could not delete portfolio.'); }
      setNotice('Portfolio deleted.'); await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not delete portfolio.'); }
  }

  return <section className="clients-page">
    <div className="client-summary">
      <article><span className="client-summary-icon lavender"><BriefcaseBusiness size={17} /></span><span><small>Portfolios</small><strong>{portfolios.length}</strong></span></article>
      <article><span className="client-summary-icon mint"><FolderKanban size={17} /></span><span><small>Linked projects</small><strong>{portfolios.reduce((total, portfolio) => total + portfolio.projectCount, 0)}</strong></span></article>
      <article><span className="client-summary-icon peach-tint"><FolderKanban size={17} /></span><span><small>Combined budget</small><strong>{portfolios.reduce((total, portfolio) => total + Number(portfolio.totalBudget ?? 0), 0).toLocaleString()}</strong></span></article>
    </div>
    {!signedIn && <div className="connect-banner"><span>Sign in to view and manage live portfolios.</span><button onClick={onSignIn}>Sign in</button></div>}
    <article className="panel clients-panel">
      <div className="client-toolbar">
        <div><h2>Portfolio management</h2><p>Group projects into portfolios to track combined progress, deadlines and budgets.</p></div>
        {canWrite && <button className="primary-button" onClick={() => { setError(''); setCreating(true); }}><Plus size={16} /> New portfolio</button>}
      </div>
      {error && <div className="client-error">{error}<button onClick={() => setError('')} aria-label="Dismiss"><X size={14} /></button></div>}
      {notice && <div className="client-notice">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss"><X size={14} /></button></div>}
      {loading && <div className="client-loading">Loading portfolios…</div>}
      {!loading && portfolios.length === 0 && <div className="empty-state"><BriefcaseBusiness size={19} /><strong>No portfolios yet</strong><span>{canWrite ? 'Create a portfolio and link projects to it.' : 'Portfolios created by administrators will appear here.'}</span></div>}
      {portfolios.length > 0 && <div style={{ display: 'grid', gridTemplateColumns: 'minmax(240px, 320px) 1fr', gap: 0, borderTop: '1px solid #eeedf5', minHeight: 280 }}>
        <div style={{ borderRight: '1px solid #eeedf5', padding: 16, display: 'grid', gap: 10, alignContent: 'start' }}>
          {portfolios.map((portfolio) => <button type="button" key={portfolio.id} onClick={() => setSelectedId(portfolio.id)} style={{ textAlign: 'left', border: portfolio.id === selectedId ? '1px solid #6c63e8' : '1px solid #ecebf4', background: portfolio.id === selectedId ? '#f6f5ff' : '#fff', borderRadius: 11, padding: 12, cursor: 'pointer' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}><strong style={{ fontSize: 13 }}>{portfolio.name}</strong><span className={`client-status ${portfolio.status === 'active' ? 'leave-approved' : portfolio.status === 'on_hold' ? 'leave-pending' : 'leave-rejected'}`}>{portfolio.status.replace('_', ' ')}</span></div>
            <small style={{ display: 'block', marginTop: 5, color: '#818293' }}>{portfolio.projectCount} projects · {portfolio.progress}% average progress</small>
            <div className="progress-track" style={{ marginTop: 8 }}><i style={{ width: `${portfolio.progress}%` }} /></div>
          </button>)}
        </div>
        <div style={{ padding: 18, display: 'grid', gap: 14, alignContent: 'start' }}>
          {selected ? <>
            <div className="client-toolbar" style={{ padding: 0, border: 0 }}>
              <div><h2>{selected.name}</h2><p>{selected.description || 'No description'} · Owner: {selected.ownerName || 'Unassigned'}</p></div>
              {canWrite && <div className="client-actions"><button onClick={() => setEditing(selected)}>Edit</button>{role === 'company_admin' && <button onClick={() => void removePortfolio(selected)} aria-label="Delete portfolio"><Trash2 size={15} /></button>}</div>}
            </div>
            <div className="project-summary" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
              <article><span><small>Projects</small><strong>{selected.projectCount}</strong></span></article>
              <article><span><small>Active projects</small><strong>{selected.activeProjects}</strong></span></article>
              <article><span><small>Progress</small><strong>{selected.progress}%</strong></span></article>
            </div>
            {canWrite && <form className="planning-add-row" onSubmit={(event) => void addProject(event)}>
              <select required value={linkProjectId} onChange={(event) => setLinkProjectId(event.target.value)}><option value="">Select a project to link</option>{availableProjects.map((project) => <option key={project.id} value={project.id}>{project.name} ({project.code})</option>)}</select>
              <button className="primary-button" disabled={!linkProjectId}><Plus size={14} /> Add project</button>
            </form>}
            <div className="clients-table-wrap" style={{ border: '1px solid #eeedf5', borderRadius: 11 }}>
              <table className="clients-table"><thead><tr><th>PROJECT</th><th>STATUS</th><th>DEADLINE</th><th>PROGRESS</th>{canWrite && <th />}</tr></thead>
                <tbody>{selected.projects.map((project) => <tr key={project.id}>
                  <td><div className="client-name"><span className="client-logo">{project.name.slice(0, 2).toUpperCase()}</span><span><strong>{project.name}</strong><small>{project.code}</small></span></div></td>
                  <td><span className={`client-status project-status-${project.status.replace('_', '-')}`}>{project.status.replace('_', ' ')}</span></td>
                  <td>{project.deadline?.slice(0, 10) ?? 'Not set'}</td>
                  <td><div className="project-progress"><div className="progress-track"><i style={{ width: `${project.progress}%` }} /></div><span>{project.progress}%</span></div></td>
                  {canWrite && <td><button className="row-more" onClick={() => void removeProject(project)} aria-label={`Remove ${project.name}`}><X size={14} /></button></td>}
                </tr>)}</tbody></table>
              {selected.projects.length === 0 && <div className="empty-state"><FolderKanban size={18} /><strong>No projects linked</strong><span>Select a project above to add it into this portfolio.</span></div>}
            </div>
          </> : <div className="empty-state"><BriefcaseBusiness size={18} /><strong>Select a portfolio</strong><span>Choose a portfolio from the list to view its projects.</span></div>}
        </div>
      </div>}
    </article>
    {(creating || editing) && <PortfolioDialog apiBase={apiBase} portfolio={editing} owners={owners} onClose={() => { setCreating(false); setEditing(null); }} onSaved={async (message) => { setCreating(false); setEditing(null); setNotice(message); await load(); }} />}
  </section>;
}

function PortfolioDialog({ apiBase, portfolio, owners, onClose, onSaved }: { apiBase?: string; portfolio: Portfolio | null; owners: Employee[]; onClose: () => void; onSaved: (message: string) => void }) {
  const [form, setForm] = useState({ name: portfolio?.name ?? '', description: portfolio?.description ?? '', ownerUserId: portfolio?.ownerUserId ? String(portfolio.ownerUserId) : '', status: portfolio?.status ?? 'active' });
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!apiBase) return; setBusy(true); setError('');
    try {
      const response = await fetch(`${apiBase}/api/portfolios${portfolio ? `/${portfolio.id}` : ''}`, {
        method: portfolio ? 'PATCH' : 'POST',
        headers: { ...headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: form.name, description: form.description || null, ownerUserId: form.ownerUserId ? Number(form.ownerUserId) : null, status: form.status }),
      });
      const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not save portfolio.');
      onSaved(portfolio ? 'Portfolio updated.' : 'Portfolio created.');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not save portfolio.'); }
    finally { setBusy(false); }
  }
  return <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <form className="login-dialog client-dialog" onSubmit={(event) => void submit(event)}>
      <div className="dialog-top"><div className="brand-mark"><BriefcaseBusiness size={17} /></div><button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
      <h2>{portfolio ? 'Edit portfolio' : 'New portfolio'}</h2>
      <label>Portfolio name<input required minLength={2} maxLength={180} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="e.g. Enterprise accounts" /></label>
      <label>Description<input maxLength={4000} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="What does this portfolio cover?" /></label>
      <div className="client-form-row">
        <label>Owner<select value={form.ownerUserId} onChange={(event) => setForm({ ...form, ownerUserId: event.target.value })}><option value="">Unassigned</option>{owners.map((owner) => <option key={owner.id} value={owner.id}>{owner.fullName}</option>)}</select></label>
        <label>Status<select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}><option value="active">Active</option><option value="on_hold">On hold</option><option value="archived">Archived</option></select></label>
      </div>
      {error && <div className="login-error">{error}</div>}
      <div className="client-form-actions"><button type="button" className="select-button" onClick={onClose}>Cancel</button><button className="primary-button login-submit" disabled={busy}>{busy ? 'Saving…' : portfolio ? 'Save changes' : 'Create portfolio'}</button></div>
    </form>
  </div>;
}
