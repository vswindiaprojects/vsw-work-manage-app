import { useEffect, useMemo, useState } from 'react';
import { BriefcaseBusiness, CircleAlert, MoreHorizontal, Plus, Search, UserRound, X } from 'lucide-react';

type Client = { id: number; name: string; contactName: string; email: string | null; phone: string | null; address: string | null; status: 'active' | 'inactive' | 'prospect'; projectCount: number };

export default function ClientsPage({ apiBase, signedIn, role = 'company_admin', readOnly = false, onSignIn, searchSeed }: { apiBase?: string; signedIn: boolean; role?: string; readOnly?: boolean; onSignIn: () => void; searchSeed?: { query: string; nonce: number } | null }) {
  const canManage = !readOnly && role === 'company_admin';
  const [clients, setClients] = useState<Client[]>([]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [editing, setEditing] = useState<Client | null>(null);
  const [portalClient, setPortalClient] = useState<Client | null>(null);
  const [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function loadClients() {
    if (!apiBase || !signedIn) return;
    setLoading(true); setError('');
    try {
      const response = await fetch(`${apiBase}/api/clients`, { headers: { Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` } });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Could not load clients.');
      setClients(result.data);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not load clients.'); }
    finally { setLoading(false); }
  }

  useEffect(() => { void loadClients(); }, [apiBase, signedIn]);
  useEffect(() => { if (searchSeed) { setStatus('all'); setSearch(searchSeed.query); } }, [searchSeed]);

  const visible = useMemo(() => (clients.filter((client) =>
    (status === 'all' || client.status === status) && `${client.name} ${client.contactName} ${client.email ?? ''}`.toLowerCase().includes(search.toLowerCase()))).slice().sort((a, b) => a.id - b.id), [clients, search, status]);

  async function archive(client: Client) {
    if (!signedIn || !apiBase) { setError('Sign in and connect the API to archive a client.'); return; }
    if (!window.confirm(`Archive ${client.name}? Its project history will be kept.`)) return;
    try {
      const response = await fetch(`${apiBase}/api/clients/${client.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` } });
      if (!response.ok) { const result = await response.json(); throw new Error(result.error ?? 'Could not archive client.'); }
      setNotice(`${client.name} archived.`); await loadClients();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not archive client.'); }
  }

  function saved(message: string) { setCreating(false); setEditing(null); setNotice(message); void loadClients(); }

  return <section className="clients-page">
    <div className="client-summary"><article><span className="client-summary-icon lavender"><BriefcaseBusiness size={17} /></span><span><small>Total clients</small><strong>{clients.length}</strong></span></article><article><span className="client-summary-icon mint"><UserRound size={17} /></span><span><small>Active clients</small><strong>{clients.filter((client) => client.status === 'active').length}</strong></span></article><article><span className="client-summary-icon peach-tint"><CircleAlert size={17} /></span><span><small>Prospects</small><strong>{clients.filter((client) => client.status === 'prospect').length}</strong></span></article></div>
    {!signedIn && <div className="connect-banner"><span>Sign in to load company client records.</span><button onClick={onSignIn}>Sign in</button></div>}
    <article className="panel clients-panel"><div className="client-toolbar"><div><h2>All clients</h2><p>{canManage ? 'Client contacts and their active projects' : 'Client contacts available to your account in read-only mode'}</p></div>{canManage && <button className="primary-button" onClick={() => { setError(''); setCreating(true); }}><Plus size={16} /> Add client</button>}</div><div className="client-filters"><label className="client-search"><Search size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search clients or contacts" /></label><select className="select-button" value={status} onChange={(event) => setStatus(event.target.value)}><option value="all">All statuses</option><option value="active">Active</option><option value="prospect">Prospect</option><option value="inactive">Archived</option></select><span className="client-count">{visible.length} {visible.length === 1 ? 'client' : 'clients'}</span></div>
      {error && <div className="client-error">{error}<button onClick={() => setError('')} aria-label="Dismiss"><X size={14} /></button></div>}{notice && <div className="client-notice">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss"><X size={14} /></button></div>}
      <div className="clients-table-wrap"><table className="clients-table"><thead><tr><th>CLIENT</th><th>PRIMARY CONTACT</th><th>PROJECTS</th><th>STATUS</th><th /></tr></thead><tbody>{visible.map((client, index) => <tr key={client.id}><td><div className="client-name"><span className={`client-logo client-logo-${index % 3}`}>{client.name.slice(0, 1)}</span><span><strong>{client.name}</strong><small>{client.email || 'No email added'}</small></span></div></td><td><span className="client-contact">{client.contactName || 'No contact added'}</span><small className="client-phone">{client.phone || '—'}</small></td><td>{client.projectCount}</td><td><span className={`client-status client-status-${client.status}`}>{client.status}</span></td><td>{canManage ? <div className="client-actions">{client.status==='active'&&<button onClick={()=>{setError('');setPortalClient(client);}}>Portal login</button>}<button onClick={() => { setError(''); setEditing(client); }} aria-label={`Edit ${client.name}`}>Edit</button>{client.status !== 'inactive' && <button onClick={() => void archive(client)} aria-label={`Archive ${client.name}`}><MoreHorizontal size={17} /></button>}</div> : <span className="client-status">View only</span>}</td></tr>)}</tbody></table>{loading && <div className="client-loading">Loading company records…</div>}{!loading && visible.length === 0 && <div className="empty-state"><Search size={18} /><strong>No clients match</strong><span>{canManage ? 'Clear search or add a client.' : 'Clear search or adjust the status filter.'}</span></div>}</div>
    </article>
    {canManage && (creating || editing) && <ClientDialog apiBase={apiBase} client={editing} onClose={() => { setCreating(false); setEditing(null); }} onSaved={saved} />}
    {canManage && portalClient&&<PortalUserDialog apiBase={apiBase} client={portalClient} onClose={()=>setPortalClient(null)} onSaved={(message)=>{setPortalClient(null);setNotice(message);}}/>}
  </section>;
}

function PortalUserDialog({apiBase,client,onClose,onSaved}:{apiBase?:string;client:Client;onClose:()=>void;onSaved:(message:string)=>void}){const[form,setForm]=useState({fullName:client.contactName,email:client.email??'',password:''});const[error,setError]=useState('');const[busy,setBusy]=useState(false);async function submit(event:React.FormEvent<HTMLFormElement>){event.preventDefault();if(!apiBase)return;setBusy(true);setError('');try{const response=await fetch(`${apiBase}/api/clients/${client.id}/portal-users`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${localStorage.getItem('worksphere_access_token')??''}`},body:JSON.stringify(form)});const result=await response.json();if(!response.ok)throw new Error(result.error??'Could not create client login.');onSaved(`Portal login created for ${result.data.email}. Share the password securely with the client.`);}catch(caught){setError(caught instanceof Error?caught.message:'Could not create client login.');}finally{setBusy(false);}}return <div className="dialog-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget)onClose();}}><form className="login-dialog client-dialog" onSubmit={event=>void submit(event)}><div className="dialog-top"><div className="brand-mark"><UserRound size={17}/></div><button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={18}/></button></div><h2>Create client portal login</h2><p>Creates a client-only account linked to {client.name}.</p><label>Client user name<input required minLength={2} maxLength={160} value={form.fullName} onChange={event=>setForm({...form,fullName:event.target.value})}/></label><label>Email<input required type="email" value={form.email} onChange={event=>setForm({...form,email:event.target.value})}/></label><label>Temporary password<input required type="password" minLength={12} maxLength={200} value={form.password} onChange={event=>setForm({...form,password:event.target.value})}/></label>{error&&<div className="login-error">{error}</div>}<div className="client-form-actions"><button type="button" className="select-button" onClick={onClose}>Cancel</button><button className="primary-button" disabled={busy}>{busy?'Creating…':'Create login'}</button></div></form></div>;}

function ClientDialog({ apiBase, client, onClose, onSaved }: { apiBase?: string; client: Client | null; onClose: () => void; onSaved: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ name: client?.name ?? '', contactName: client?.contactName ?? '', email: client?.email ?? '', phone: client?.phone ?? '', address: client?.address ?? '', status: client?.status ?? 'active' });
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('');
    if (!apiBase) { setBusy(false); setError('Configure the API to save client records.'); return; }
    try {
      const response = await fetch(`${apiBase}/api/clients${client ? `/${client.id}` : ''}`, { method: client ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` }, body: JSON.stringify(form) });
      const result = response.status === 204 ? null : await response.json();
      if (!response.ok) throw new Error(result?.error ?? 'Could not save client.');
      onSaved(client ? 'Client updated.' : 'Client added.');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not save client.'); }
    finally { setBusy(false); }
  }
  const update = (field: keyof typeof form, value: string) => setForm((current) => ({ ...current, [field]: value }));
  return <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><form className="login-dialog client-dialog" onSubmit={submit}><div className="dialog-top"><div className="brand-mark"><BriefcaseBusiness size={17} /></div><button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></div><h2>{client ? 'Edit client' : 'Add a client'}</h2><p>Keep company and contact details together for your team.</p><label>Client name<input autoFocus required minLength={2} maxLength={180} value={form.name} onChange={(event) => update('name', event.target.value)} placeholder="Company name" /></label><div className="client-form-row"><label>Contact person<input maxLength={160} value={form.contactName} onChange={(event) => update('contactName', event.target.value)} placeholder="Full name" /></label><label>Email<input type="email" maxLength={254} value={form.email} onChange={(event) => update('email', event.target.value)} placeholder="name@company.com" /></label></div><div className="client-form-row"><label>Phone<input maxLength={32} value={form.phone} onChange={(event) => update('phone', event.target.value)} placeholder="Phone number" /></label><label>Status<select value={form.status} onChange={(event) => update('status', event.target.value)}><option value="active">Active</option><option value="prospect">Prospect</option><option value="inactive">Archived</option></select></label></div><label>Address<input maxLength={4000} value={form.address} onChange={(event) => update('address', event.target.value)} placeholder="City, country" /></label>{error && <div className="login-error">{error}</div>}<div className="client-form-actions"><button type="button" className="select-button" onClick={onClose}>Cancel</button><button className="primary-button login-submit" disabled={busy}>{busy ? 'Saving…' : client ? 'Save changes' : 'Add client'}</button></div></form></div>;
}
