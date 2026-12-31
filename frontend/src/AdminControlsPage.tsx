'use client';

import { useCallback, useEffect, useState } from 'react';
import { Building2, CheckCircle2, KeyRound, RefreshCw, ShieldCheck, Users } from 'lucide-react';

type UserRow = { id: number; fullName: string; email: string; role: string; status: string; lastLoginAt: string | null };
type RoleRow = { id: number; name: string; description: string | null; isSystem: number | boolean; permissionIds: number[] };
type PermRow = { id: number; permissionKey: string; description: string | null };
type LogRow = { id: number; entityType: string; entityId: number | null; action: string; actorUserId: number | null; createdAt: string };
type Overview = {
  company: { id: number; name: string; slug: string; timezone: string; currency: string; status: string } | null;
  users: UserRow[];
  roles: RoleRow[];
  permissions: PermRow[];
  logs: LogRow[];
  summary: { users: number; activeUsers: number; roles: number; permissions: number };
};

const roleOptions = ['company_admin', 'project_manager', 'team_leader', 'employee', 'client'];
const statusOptions = ['active', 'invited', 'disabled'];

export default function AdminControlsPage({ apiBase, onNavigate }: { apiBase?: string; onNavigate?: (target: string) => void }) {
  const [tab, setTab] = useState<'workspace' | 'users' | 'permissions' | 'audit'>('workspace');
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [companyForm, setCompanyForm] = useState({ name: '', timezone: 'Asia/Kolkata', currency: 'INR' });
  const [permDraft, setPermDraft] = useState<Record<number, number[]>>({});

  const headers = useCallback(() => ({ Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}`, 'Content-Type': 'application/json' }), []);

  const load = useCallback(async () => {
    if (!apiBase) return;
    setLoading(true); setError('');
    try {
      const r = await fetch(`${apiBase}/api/admin-controls/overview`, { headers: headers() });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? 'Could not load admin controls.');
      const d = j.data as Overview;
      setData(d);
      if (d.company) setCompanyForm({ name: d.company.name, timezone: d.company.timezone, currency: d.company.currency });
      const draft: Record<number, number[]> = {};
      for (const role of d.roles) draft[role.id] = [...role.permissionIds];
      setPermDraft(draft);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load admin controls.'); }
    finally { setLoading(false); }
  }, [apiBase, headers]);

  useEffect(() => { void load(); }, [load]);

  async function saveCompany(e: React.FormEvent) {
    e.preventDefault();
    setBusy('company'); setError(''); setNotice('');
    try {
      const r = await fetch(`${apiBase}/api/admin-controls/company`, { method: 'PATCH', headers: headers(), body: JSON.stringify(companyForm) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? 'Could not update workspace settings.');
      setNotice('Workspace profile updated.'); await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Update failed.'); }
    finally { setBusy(''); }
  }

  async function updateUser(id: number, patch: { role?: string; status?: string }) {
    setBusy(`user-${id}`); setError(''); setNotice('');
    try {
      const r = await fetch(`${apiBase}/api/admin-controls/users/${id}`, { method: 'PATCH', headers: headers(), body: JSON.stringify(patch) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? 'Could not update user.');
      setNotice('User access updated.'); await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Update failed.'); }
    finally { setBusy(''); }
  }

  async function savePermissions(role: RoleRow) {
    setBusy(`role-${role.id}`); setError(''); setNotice('');
    try {
      const r = await fetch(`${apiBase}/api/admin-controls/roles/${role.id}/permissions`, { method: 'PUT', headers: headers(), body: JSON.stringify({ permissionIds: permDraft[role.id] ?? [] }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? 'Could not save permissions.');
      setNotice(`Permissions saved for ${role.name}.`); await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Save failed.'); }
    finally { setBusy(''); }
  }

  function togglePerm(roleId: number, permId: number) {
    setPermDraft((cur) => {
      const list = cur[roleId] ?? [];
      return { ...cur, [roleId]: list.includes(permId) ? list.filter((x) => x !== permId) : [...list, permId] };
    });
  }

  return <section className="clients-page">
    {error && <div className="client-error">{error}<button onClick={() => setError('')}>×</button></div>}
    {notice && <div className="client-status leave-approved" style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 14px', marginBottom: 12, borderRadius: 10 }}><span>{notice}</span><button type="button" onClick={() => setNotice('')} style={{ background: 'none', border: 0, cursor: 'pointer' }}>×</button></div>}

    <div className="client-summary">
      <article><span className="client-summary-icon lavender"><Users size={17} /></span><span><small>Total users</small><strong>{data?.summary.users ?? 0}</strong></span></article>
      <article><span className="client-summary-icon mint"><CheckCircle2 size={17} /></span><span><small>Active accounts</small><strong>{data?.summary.activeUsers ?? 0}</strong></span></article>
      <article><span className="client-summary-icon peach-tint"><KeyRound size={17} /></span><span><small>Roles / Permissions</small><strong>{data ? `${data.summary.roles} / ${data.summary.permissions}` : '—'}</strong></span></article>
    </div>

    <article className="panel clients-panel">
      <div className="client-toolbar" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div><h2>Enterprise admin controls</h2><p>Manage workspace profile, user access, role permissions and security audit trail.</p></div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {(['workspace', 'users', 'permissions', 'audit'] as const).map((t) => <button key={t} type="button" className={tab === t ? 'primary-button' : 'select-button'} onClick={() => setTab(t)}>{t === 'workspace' ? 'Workspace' : t === 'users' ? 'Users & roles' : t === 'permissions' ? 'Permissions' : 'Audit logs'}</button>)}
          <button type="button" className="select-button" onClick={() => void load()}><RefreshCw size={14} /> Refresh</button>
        </div>
      </div>

      {loading && <div className="client-loading">Loading administration data…</div>}

      {!loading && tab === 'workspace' && <div style={{ padding: '0 24px 24px', display: 'grid', gap: 18 }}>
        <form onSubmit={saveCompany} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, alignItems: 'end', border: '1px solid #e9e8f2', borderRadius: 12, padding: 16 }}>
          <label style={{ display: 'grid', gap: 6, fontSize: 12 }}>Company name<input className="select-button" style={{ border: '1px solid #e3e2ee', borderRadius: 8, padding: '9px 10px' }} value={companyForm.name} onChange={(e) => setCompanyForm({ ...companyForm, name: e.target.value })} required minLength={2} /></label>
          <label style={{ display: 'grid', gap: 6, fontSize: 12 }}>Timezone<input style={{ border: '1px solid #e3e2ee', borderRadius: 8, padding: '9px 10px' }} value={companyForm.timezone} onChange={(e) => setCompanyForm({ ...companyForm, timezone: e.target.value })} required /></label>
          <label style={{ display: 'grid', gap: 6, fontSize: 12 }}>Currency (ISO)<input style={{ border: '1px solid #e3e2ee', borderRadius: 8, padding: '9px 10px' }} maxLength={3} value={companyForm.currency} onChange={(e) => setCompanyForm({ ...companyForm, currency: e.target.value.toUpperCase() })} required /></label>
          <button className="primary-button" disabled={busy === 'company'}><Building2 size={15} />{busy === 'company' ? 'Saving…' : 'Save workspace settings'}</button>
        </form>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {onNavigate && <>
            <button type="button" className="select-button" onClick={() => onNavigate('People')}><Users size={15} /> Manage employee directory</button>
            <button type="button" className="select-button" onClick={() => onNavigate('Attendance')}><ShieldCheck size={15} /> Attendance policy settings</button>
            <button type="button" className="select-button" onClick={() => onNavigate('Approvals')}>Approval workflows</button>
            <button type="button" className="select-button" onClick={() => onNavigate('Automation')}>Automation governance</button>
          </>}
        </div>
      </div>}

      {!loading && tab === 'users' && <div className="task-table-wrap" style={{ padding: '0 24px 24px' }}>
        <table className="task-table"><thead><tr><th>USER</th><th>EMAIL</th><th>ROLE</th><th>STATUS</th><th>LAST LOGIN</th></tr></thead>
          <tbody>{data?.users.map((u) => <tr key={u.id}>
            <td><strong>{u.fullName}</strong></td>
            <td>{u.email}</td>
            <td><select className="select-button" disabled={busy === `user-${u.id}`} value={u.role} onChange={(e) => void updateUser(u.id, { role: e.target.value })}>{roleOptions.map((r) => <option key={r} value={r}>{r.replace('_', ' ')}</option>)}</select></td>
            <td><select className="select-button" disabled={busy === `user-${u.id}`} value={u.status} onChange={(e) => void updateUser(u.id, { status: e.target.value })}>{statusOptions.map((s) => <option key={s} value={s}>{s}</option>)}</select></td>
            <td>{u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : 'Never'}</td>
          </tr>)}</tbody>
        </table>
        {!data?.users.length && <div className="empty-state"><Users size={18} /><strong>No workspace users found</strong></div>}
      </div>}

      {!loading && tab === 'permissions' && <div style={{ padding: '0 24px 24px', display: 'grid', gap: 14 }}>
        {data?.roles.map((role) => <div key={role.id} style={{ border: '1px solid #e9e8f2', borderRadius: 12, padding: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 10, flexWrap: 'wrap' }}>
            <div><strong>{role.name}</strong><small style={{ display: 'block', color: '#77788a' }}>{role.description || 'Workspace role permissions'}</small></div>
            <button type="button" className="primary-button" disabled={busy === `role-${role.id}`} onClick={() => void savePermissions(role)}>{busy === `role-${role.id}` ? 'Saving…' : 'Save permissions'}</button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 8 }}>
            {data.permissions.map((p) => <label key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, cursor: 'pointer' }}>
              <input type="checkbox" checked={(permDraft[role.id] ?? []).includes(p.id)} onChange={() => togglePerm(role.id, p.id)} />
              <span>{p.permissionKey}</span>
            </label>)}
          </div>
        </div>)}
      </div>}

      {!loading && tab === 'audit' && <div className="task-table-wrap" style={{ padding: '0 24px 24px' }}>
        <table className="task-table"><thead><tr><th>WHEN</th><th>ACTION</th><th>ENTITY</th><th>ACTOR USER</th></tr></thead>
          <tbody>{data?.logs.map((l) => <tr key={l.id}><td>{new Date(l.createdAt).toLocaleString()}</td><td>{l.action}</td><td>{l.entityType} #{l.entityId ?? '—'}</td><td>{l.actorUserId ?? '—'}</td></tr>)}</tbody>
        </table>
        {!data?.logs.length && <div className="empty-state"><ShieldCheck size={18} /><strong>No admin audit events recorded yet</strong><span>Changes to users, roles and workspace settings appear here automatically.</span></div>}
      </div>}
    </article>
  </section>;
}
