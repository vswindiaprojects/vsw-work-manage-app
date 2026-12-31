import { useCallback, useEffect, useState } from 'react';
import { Archive, Plus, Send, Trash2, Users, X } from 'lucide-react';

type SpaceSummary = { id: number; title: string; description: string | null; status: string; dueDate: string | null; createdByName: string; memberCount: number; messageCount: number };
type Member = { employeeId: number; name: string; designation: string; department: string | null };
type Message = { id: number; body: string; authorName: string; authorDesignation: string | null; createdAt: string };
type SpaceDetail = { id: number; title: string; description: string | null; status: string; dueDate: string | null; createdByName: string; canManage?: boolean; members: Member[]; messages: Message[] };
type Employee = { id: number; fullName: string; designation: string; department: string | null };
const headers = () => ({ Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` });

export default function CrossTeamPage({ apiBase, signedIn, role, onSignIn }: { apiBase?: string; signedIn: boolean; role: string; onSignIn: () => void }) {
  const [spaces, setSpaces] = useState<SpaceSummary[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<SpaceDetail | null>(null);
  const [creating, setCreating] = useState(false);
  const [addMemberIds, setAddMemberIds] = useState<number[]>([]);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    if (!apiBase || !signedIn) return;
    setLoading(true); setError('');
    try {
      const [spaceResponse, employeeResponse] = await Promise.all([
        fetch(`${apiBase}/api/collaboration`, { headers: headers() }),
        fetch(`${apiBase}/api/collaboration/employees`, { headers: headers() }),
      ]);
      const spaceResult = await spaceResponse.json();
      if (!spaceResponse.ok) throw new Error(spaceResult.error ?? 'Could not load collaboration spaces.');
      const employeeResult = await employeeResponse.json();
      const nextSpaces: SpaceSummary[] = Array.isArray(spaceResult.data) ? spaceResult.data : [];
      setSpaces(nextSpaces);
      setEmployees(employeeResponse.ok && Array.isArray(employeeResult.data) ? employeeResult.data : []);
      setSelectedId((current) => current && nextSpaces.some((space) => space.id === current) ? current : nextSpaces[0]?.id ?? null);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not load collaboration spaces.'); }
    finally { setLoading(false); }
  }, [apiBase, signedIn]);
  useEffect(() => { void load(); }, [load]);

  const loadDetail = useCallback(async (spaceId: number) => {
    if (!apiBase || !signedIn) return;
    try {
      const response = await fetch(`${apiBase}/api/collaboration/${spaceId}`, { headers: headers() });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Could not load collaboration space.');
      setDetail(result.data);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not load collaboration space.'); }
  }, [apiBase, signedIn]);
  useEffect(() => { if (selectedId) void loadDetail(selectedId); else setDetail(null); }, [selectedId, loadDetail]);

  async function refreshAll() { await load(); if (selectedId) await loadDetail(selectedId); }
  async function sendMessage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!apiBase || !selectedId || !message.trim()) return; setBusy(true); setError('');
    try {
      const response = await fetch(`${apiBase}/api/collaboration/${selectedId}/messages`, { method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify({ body: message.trim() }) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not send message.');
      setMessage(''); await refreshAll();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not send message.'); }
    finally { setBusy(false); }
  }
  async function addMembers(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!apiBase || !selectedId || !addMemberIds.length) return; setBusy(true); setError('');
    try {
      const response = await fetch(`${apiBase}/api/collaboration/${selectedId}/members`, { method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify({ employeeIds: addMemberIds }) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not add members.');
      setAddMemberIds([]); setNotice('Members added to the collaboration space.'); await refreshAll();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not add members.'); }
    finally { setBusy(false); }
  }
  async function removeMember(employeeId: number) {
    if (!apiBase || !selectedId) return;
    try {
      const response = await fetch(`${apiBase}/api/collaboration/${selectedId}/members/${employeeId}`, { method: 'DELETE', headers: headers() });
      if (!response.ok) { const result = await response.json(); throw new Error(result.error ?? 'Could not remove member.'); }
      await refreshAll();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not remove member.'); }
  }
  async function archiveSpace() {
    if (!apiBase || !detail || !window.confirm(`${detail.status === 'active' ? 'Archive' : 'Restore'} "${detail.title}"?`)) return;
    try {
      const response = await fetch(`${apiBase}/api/collaboration/${detail.id}`, { method: 'PATCH', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify({ status: detail.status === 'active' ? 'archived' : 'active' }) });
      if (!response.ok) { const result = await response.json(); throw new Error(result.error ?? 'Could not update space.'); }
      setNotice(detail.status === 'active' ? 'Space archived.' : 'Space restored.'); await refreshAll();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not update space.'); }
  }
  async function deleteSpace() {
    if (!apiBase || !detail || !window.confirm(`Delete "${detail.title}" and its messages?`)) return;
    try {
      const response = await fetch(`${apiBase}/api/collaboration/${detail.id}`, { method: 'DELETE', headers: headers() });
      if (!response.ok) { const result = await response.json(); throw new Error(result.error ?? 'Could not delete space.'); }
      setSelectedId(null); setDetail(null); setNotice('Collaboration space deleted.'); await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not delete space.'); }
  }
  const availableMembers = employees.filter((employee) => !detail?.members.some((member) => member.employeeId === employee.id));
  const canManage = detail?.canManage ?? role === 'company_admin';

  return <section className="clients-page">
    {!signedIn && <div className="connect-banner"><span>Sign in to collaborate across teams and departments.</span><button onClick={onSignIn}>Sign in</button></div>}
    <article className="panel clients-panel">
      <div className="client-toolbar">
        <div><h2>Cross-team collaboration</h2><p>Create shared spaces, bring together members from different departments and keep decisions in context.</p></div>
        <button className="primary-button" onClick={() => { setError(''); setCreating(true); }}><Plus size={16} /> New space</button>
      </div>
      {error && <div className="client-error">{error}<button onClick={() => setError('')} aria-label="Dismiss"><X size={14} /></button></div>}
      {notice && <div className="client-notice">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss"><X size={14} /></button></div>}
      {loading && <div className="client-loading">Loading collaboration spaces…</div>}
      {!loading && spaces.length === 0 && <div className="empty-state"><Users size={19} /><strong>No cross-team spaces yet</strong><span>Create a space for a shared initiative, launch or handoff.</span></div>}
      {spaces.length > 0 && <div style={{ display: 'grid', gridTemplateColumns: 'minmax(230px, 300px) 1fr', borderTop: '1px solid #eeedf5', minHeight: 320 }}>
        <div style={{ borderRight: '1px solid #eeedf5', padding: 16, display: 'grid', gap: 10, alignContent: 'start' }}>
          {spaces.map((space) => <button type="button" key={space.id} onClick={() => setSelectedId(space.id)} style={{ textAlign: 'left', border: space.id === selectedId ? '1px solid #6c63e8' : '1px solid #ecebf4', background: space.id === selectedId ? '#f6f5ff' : '#fff', borderRadius: 11, padding: 12, cursor: 'pointer' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}><strong style={{ fontSize: 13 }}>{space.title}</strong><span className={`client-status ${space.status === 'active' ? 'leave-approved' : 'leave-rejected'}`}>{space.status}</span></div>
            <small style={{ display: 'block', marginTop: 5, color: '#818293' }}>{space.memberCount} members · {space.messageCount} messages{space.dueDate ? ` · due ${space.dueDate.slice(0, 10)}` : ''}</small>
          </button>)}
        </div>
        <div style={{ padding: 18, display: 'grid', gap: 14, alignContent: 'start' }}>
          {detail ? <>
            <div className="client-toolbar" style={{ padding: 0, border: 0 }}>
              <div><h2>{detail.title}</h2><p>{detail.description || 'No description'} · Created by {detail.createdByName}{detail.dueDate ? ` · Due ${detail.dueDate.slice(0, 10)}` : ''}</p></div>
              <div className="client-actions">
                {canManage && <button onClick={() => void archiveSpace()} aria-label={detail.status === 'active' ? 'Archive space' : 'Restore space'}><Archive size={15} /></button>}
                {canManage && <button onClick={() => void deleteSpace()} aria-label="Delete space"><Trash2 size={15} /></button>}
              </div>
            </div>
            <div>
              <strong style={{ fontSize: 13 }}>Members ({detail.members.length})</strong>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
                {detail.members.map((member) => <span key={member.employeeId} style={{ display: 'inline-flex', alignItems: 'center', gap: 8, border: '1px solid #e7e6f2', borderRadius: 999, padding: '5px 10px', fontSize: 12, background: '#fafaff' }}>
                  <span><strong>{member.name}</strong> · {member.department || 'No department'}{member.designation ? ` · ${member.designation}` : ''}</span>
                  {canManage && <button type="button" className="row-more" onClick={() => void removeMember(member.employeeId)} aria-label={`Remove ${member.name}`}><X size={12} /></button>}
                </span>)}
                {detail.members.length === 0 && <small style={{ color: '#818293' }}>No members yet. Add team members to start collaborating.</small>}
              </div>
            </div>
            {canManage && availableMembers.length > 0 && <form className="planning-add-row" onSubmit={(event) => void addMembers(event)}>
              <select multiple value={addMemberIds.map(String)} onChange={(event) => setAddMemberIds([...event.target.selectedOptions].map((option) => Number(option.value)))} style={{ minHeight: 80 }}>
                {availableMembers.map((employee) => <option key={employee.id} value={employee.id}>{employee.fullName} — {employee.department || 'No department'}{employee.designation ? ` (${employee.designation})` : ''}</option>)}
              </select>
              <button className="primary-button" disabled={busy || !addMemberIds.length}>Add members</button>
            </form>}
            <div style={{ border: '1px solid #eeedf5', borderRadius: 12, padding: 14, display: 'grid', gap: 12, maxHeight: 360, overflowY: 'auto', background: '#fbfbfe' }}>
              {detail.messages.length === 0 && <div className="empty-state"><Send size={18} /><strong>No messages yet</strong><span>Share an update or decision with the space members.</span></div>}
              {detail.messages.map((item) => <div key={item.id} style={{ background: '#fff', border: '1px solid #ecebf4', borderRadius: 10, padding: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}><strong style={{ fontSize: 12 }}>{item.authorName}{item.authorDesignation ? ` · ${item.authorDesignation}` : ''}</strong><small style={{ color: '#8a8b9b' }}>{new Date(item.createdAt).toLocaleString()}</small></div>
                <p style={{ margin: '6px 0 0', fontSize: 13, lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{item.body}</p>
              </div>)}
            </div>
            <form className="planning-add-row" onSubmit={(event) => void sendMessage(event)}>
              <input required maxLength={2000} value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Write a message to the space…" />
              <button className="primary-button" disabled={busy || !message.trim()}><Send size={14} /> Send</button>
            </form>
          </> : <div className="empty-state"><Users size={18} /><strong>Select a collaboration space</strong><span>Choose a space on the left to view members and messages.</span></div>}
        </div>
      </div>}
    </article>
    {creating && <SpaceDialog apiBase={apiBase} employees={employees} onClose={() => setCreating(false)} onSaved={async (id) => { setCreating(false); setSelectedId(id); setNotice('Collaboration space created.'); await load(); }} />}
  </section>;
}

function SpaceDialog({ apiBase, employees, onClose, onSaved }: { apiBase?: string; employees: Employee[]; onClose: () => void; onSaved: (id: number) => void }) {
  const [form, setForm] = useState({ title: '', description: '', dueDate: '', memberIds: [] as number[] });
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!apiBase) return; setBusy(true); setError('');
    try {
      const response = await fetch(`${apiBase}/api/collaboration`, { method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify({ title: form.title, description: form.description || null, dueDate: form.dueDate || null, memberIds: form.memberIds }) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not create collaboration space.');
      onSaved(Number(result.data.id));
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not create collaboration space.'); }
    finally { setBusy(false); }
  }
  return <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <form className="login-dialog client-dialog" onSubmit={(event) => void submit(event)}>
      <div className="dialog-top"><div className="brand-mark"><Users size={17} /></div><button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
      <h2>New cross-team space</h2>
      <p>Create a shared workspace and add members from any department.</p>
      <label>Space title<input required minLength={2} maxLength={180} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder="e.g. Q1 product launch" /></label>
      <label>Description<input maxLength={4000} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="Purpose and expected outcome" /></label>
      <label>Due date<input type="date" value={form.dueDate} onChange={(event) => setForm({ ...form, dueDate: event.target.value })} /></label>
      <label>Members<select multiple value={form.memberIds.map(String)} onChange={(event) => setForm({ ...form, memberIds: [...event.target.selectedOptions].map((option) => Number(option.value)) })} style={{ minHeight: 110 }}>
        {employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.fullName} — {employee.department || 'No department'}{employee.designation ? ` (${employee.designation})` : ''}</option>)}
      </select></label>
      {error && <div className="login-error">{error}</div>}
      <div className="client-form-actions"><button type="button" className="select-button" onClick={onClose}>Cancel</button><button className="primary-button login-submit" disabled={busy}>{busy ? 'Creating…' : 'Create space'}</button></div>
    </form>
  </div>;
}
