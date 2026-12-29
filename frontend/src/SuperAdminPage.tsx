'use client';

import { useCallback, useEffect, useState } from 'react';
import { Save, ShieldCheck } from 'lucide-react';

type UserRow = { id: number; name: string; email: string; role: string; status: string; companyName: string | null; lastLoginAt: string | null };
type ProjectRow = { id: number; companyName: string; code: string; name: string; status: string; priority: string; deadline: string | null; budget: number | string | null; openTasks: number };
type Permission = { id: number; key: string; description: string };
type Role = { id: number; companyName: string; name: string; description: string; permissionIds: number[]; permissionKeys: string[] };
type Setting = { key: string; value: unknown; updatedAt: string };
type Audit = { id: number; companyName: string; entityType: string; entityId: number; action: string; createdAt: string; actor: string | null; afterData: unknown };
type Overview = Record<string, number>;

const roleOptions = ['company_admin', 'project_manager', 'team_leader', 'employee', 'client'];
const projectStatuses = ['planning', 'active', 'on_hold', 'completed', 'cancelled'];

export default function SuperAdminPage({ apiBase, section, userId }: { apiBase?: string; section: string; userId: number }) {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [settings, setSettings] = useState<Setting[]>([]);
  const [audit, setAudit] = useState<Audit[]>([]);
  const [notifications, setNotifications] = useState<Record<string, unknown>[]>([]);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [search, setSearch] = useState('');
  const [settingsDraft, setSettingsDraft] = useState<Record<string, string>>({});
  const [newSettingKey, setNewSettingKey] = useState('');
  const [newSettingValue, setNewSettingValue] = useState('null');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const request = useCallback(async <T,>(path: string, init?: RequestInit): Promise<T> => {
    if (!apiBase) throw new Error('The API is not configured.');
    const response = await fetch(`${apiBase}/api/super-admin${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}`,
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...init?.headers,
      },
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? 'The request could not be completed.');
    return result.data as T;
  }, [apiBase]);

  const load = useCallback(async () => {
    setError('');
    setLoading(true);
    try {
      if (section === 'Users' || section === 'Admins') {
        const role = section === 'Admins' ? '?role=company_admin' : '';
        setUsers(await request<UserRow[]>(`/users${role}`));
      } else if (section === 'Projects') setProjects(await request<ProjectRow[]>('/projects'));
      else if (section === 'Roles & permissions') {
        const [roleRows, permissionRows] = await Promise.all([
          request<Role[]>('/roles'),
          request<Permission[]>('/permissions'),
        ]);
        setRoles(roleRows);
        setPermissions(permissionRows);
      } else if (section === 'System settings') {
        const rows = await request<Setting[]>('/settings');
        setSettings(rows);
        setSettingsDraft(Object.fromEntries(rows.map((item) => [item.key, JSON.stringify(item.value, null, 2)])));
      } else if (section === 'Audit logs') setAudit(await request<Audit[]>('/audit-logs'));
      else if (section === 'Notifications') setNotifications(await request<Record<string, unknown>[]>('/notifications'));
      else if (section === 'Global reports' || section === 'Global dashboard') setOverview(await request<Overview>('/overview'));
      else setOverview(await request<Overview>('/overview'));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load global records.');
    } finally {
      setLoading(false);
    }
  }, [request, section]);

  useEffect(() => { void load(); }, [load]);

  async function updateUser(id: number, patch: { role?: string; status?: string }) {
    setBusy(true); setError(''); setNotice('');
    try {
      const path = patch.role ? `/users/${id}/role` : `/users/${id}/status`;
      await request(path, { method: 'PATCH', body: JSON.stringify(patch) });
      setNotice('Account updated.');
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not update account.'); }
    finally { setBusy(false); }
  }

  async function updateProject(id: number, patch: Partial<Pick<ProjectRow, 'status' | 'deadline' | 'budget'>>) {
    setBusy(true); setError(''); setNotice('');
    try {
      await request(`/projects/${id}`, { method: 'PATCH', body: JSON.stringify(patch) });
      setNotice('Project updated.');
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not update project.'); }
    finally { setBusy(false); }
  }

  async function saveRole(role: Role) {
    setBusy(true); setError(''); setNotice('');
    try {
      await request(`/roles/${role.id}/permissions`, { method: 'PUT', body: JSON.stringify({ permissionIds: role.permissionIds }) });
      setNotice(`Permissions saved for ${role.name}.`);
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not save role permissions.'); }
    finally { setBusy(false); }
  }

  async function saveSetting(key: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      const value = JSON.parse(settingsDraft[key]);
      await request(`/settings/${encodeURIComponent(key)}`, { method: 'PUT', body: JSON.stringify({ value }) });
      setNotice(`Setting "${key}" saved.`);
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Setting must contain valid JSON.'); }
    finally { setBusy(false); }
  }

  async function createSetting() {
    setBusy(true); setError(''); setNotice('');
    try {
      const value = JSON.parse(newSettingValue);
      await request(`/settings/${encodeURIComponent(newSettingKey)}`, { method: 'PUT', body: JSON.stringify({ value }) });
      setNewSettingKey(''); setNewSettingValue('null');
      setNotice('System setting saved.');
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Check the setting key and JSON value.'); }
    finally { setBusy(false); }
  }

  const visibleUsers = users.filter((user) => `${user.name} ${user.email} ${user.companyName ?? ''}`.toLowerCase().includes(search.toLowerCase()));
  const updatePermission = (roleId: number, permissionId: number, checked: boolean) => setRoles((current) => current.map((role) => role.id !== roleId ? role : {
    ...role,
    permissionIds: checked ? [...new Set([...role.permissionIds, permissionId])] : role.permissionIds.filter((id) => id !== permissionId),
  }));
  const overviewItems = overview ? Object.entries(overview).map(([label, value]) => ({ label: label.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`), value })) : [];

  return <section className="super-admin-page">
    {error && <div className="client-error">{error}</div>}
    {notice && <div className="client-notice">{notice}</div>}
    {loading && <div className="client-loading">Loading global records…</div>}
    {(section === 'Global reports' || section === 'Global dashboard') && <div className="super-admin-stats">{overviewItems.map((item) => <article className="panel" key={item.label}><small>{item.label}</small><strong>{Number(item.value).toLocaleString()}</strong></article>)}</div>}

    {(section === 'Users' || section === 'Admins') && <article className="panel super-admin-panel">
      <div className="client-toolbar"><div><h2>{section === 'Admins' ? 'Company administrators' : 'User accounts'}</h2><p>Real account records across all workspaces.</p></div><input className="super-admin-search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, email or company" /></div>
      <div className="clients-table-wrap"><table className="clients-table"><thead><tr><th>Account</th><th>Workspace</th><th>Role</th><th>Status</th><th>Last login</th></tr></thead><tbody>
        {visibleUsers.map((user) => <tr key={user.id}><td><span className="super-admin-account"><strong>{user.name}</strong><small>{user.email}</small></span></td><td>{user.companyName ?? 'Global'}</td><td><select disabled={busy || user.role === 'super_admin'} value={user.role} onChange={(event) => void updateUser(user.id, { role: event.target.value })}>{user.role === 'super_admin' && <option value="super_admin">super_admin</option>}{roleOptions.map((role) => <option value={role} key={role}>{role}</option>)}</select></td><td><select disabled={busy || (user.role === 'super_admin' && user.id === userId)} value={user.status} onChange={(event) => void updateUser(user.id, { status: event.target.value })}><option value="active">active</option><option value="invited">invited</option><option value="disabled">disabled</option></select></td><td>{user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString() : 'Never'}</td></tr>)}
      </tbody></table>{!loading && !visibleUsers.length && <div className="empty-state"><ShieldCheck size={19} /><strong>No matching users</strong><span>Adjust your search or filter.</span></div>}</div>
    </article>}

    {section === 'Projects' && <article className="panel super-admin-panel"><div className="panel-heading"><div><h2>Global projects</h2><p>Update status, deadline and budget across workspaces.</p></div></div><div className="clients-table-wrap"><table className="clients-table"><thead><tr><th>Project</th><th>Workspace</th><th>Status</th><th>Deadline</th><th>Budget</th><th>Open tasks</th></tr></thead><tbody>
      {projects.map((project) => <tr key={project.id}><td><strong>{project.name}</strong><small className="super-admin-subline">{project.code} · {project.priority}</small></td><td>{project.companyName}</td><td><select disabled={busy} value={project.status} onChange={(event) => void updateProject(project.id, { status: event.target.value })}>{projectStatuses.map((status) => <option key={status} value={status}>{status}</option>)}</select></td><td><input type="date" defaultValue={project.deadline?.slice(0, 10) ?? ''} onBlur={(event) => { const value = event.target.value || null; if (value !== (project.deadline?.slice(0, 10) ?? null)) void updateProject(project.id, { deadline: value }); }} /></td><td><input type="number" min="0" step="0.01" defaultValue={project.budget ?? ''} onBlur={(event) => { const value = event.target.value ? Number(event.target.value) : null; if (value !== (project.budget === null ? null : Number(project.budget))) void updateProject(project.id, { budget: value }); }} /></td><td>{project.openTasks}</td></tr>)}
    </tbody></table>{!loading && !projects.length && <div className="empty-state"><strong>No projects found</strong><span>Project records will appear here when present in the database.</span></div>}</div></article>}

    {section === 'Roles & permissions' && (!loading && !roles.length ? <div className="empty-state"><strong>No roles found</strong><span>Roles appear here after a workspace is created.</span></div> : <div className="super-admin-role-list">{roles.map((role) => <article className="panel super-admin-panel" key={role.id}><div className="panel-heading"><div><h2>{role.name} · {role.companyName}</h2><p>{role.description} Permission changes are enforced by project planning and team assignment APIs.</p></div><button className="primary-button" disabled={busy} onClick={() => void saveRole(role)}><Save size={14} />Save</button></div><div className="permission-grid">{permissions.map((permission) => <label key={permission.id}><input type="checkbox" checked={role.permissionIds.includes(permission.id)} onChange={(event) => updatePermission(role.id, permission.id, event.target.checked)} /><span><strong>{permission.key}</strong><small>{permission.description}</small></span></label>)}</div></article>)}</div>)}

    {section === 'System settings' && <article className="panel super-admin-panel"><div className="panel-heading"><div><h2>System settings</h2><p>Persisted JSON settings. No defaults are fabricated.</p></div></div>{settings.map((setting) => <div className="setting-row" key={setting.key}><label>{setting.key}<textarea value={settingsDraft[setting.key] ?? ''} onChange={(event) => setSettingsDraft((current) => ({ ...current, [setting.key]: event.target.value }))} /></label><button className="primary-button" disabled={busy} onClick={() => void saveSetting(setting.key)}><Save size={14} />Save</button></div>)}<div className="setting-row setting-create"><label>New setting key<input value={newSettingKey} onChange={(event) => setNewSettingKey(event.target.value)} maxLength={100} /></label><label>JSON value<textarea value={newSettingValue} onChange={(event) => setNewSettingValue(event.target.value)} /></label><button className="primary-button" disabled={busy || !newSettingKey} onClick={() => void createSetting()}><Save size={14} />Create</button></div>{!loading && !settings.length && <div className="empty-state"><strong>No system settings configured</strong><span>Add a setting only when the application requires it.</span></div>}</article>}

    {section === 'Audit logs' && <article className="panel super-admin-panel"><div className="panel-heading"><div><h2>Global audit log</h2><p>Latest real database activity across workspaces.</p></div></div><div className="portal-list">{audit.map((item) => <article className="portal-row" key={item.id}><div><strong>{item.action.replaceAll('_', ' ')} · {item.entityType} #{item.entityId}</strong><small>{item.companyName} · {item.actor ?? 'System'} · {new Date(item.createdAt).toLocaleString()}</small></div></article>)}{!loading && !audit.length && <div className="empty-state"><strong>No audit events recorded</strong><span>New activity will appear here when written to the audit log.</span></div>}</div></article>}

    {section === 'Notifications' && <article className="panel super-admin-panel"><div className="panel-heading"><div><h2>Global notifications</h2><p>Latest notifications stored for workspace users.</p></div></div><div className="portal-list">{notifications.map((item) => <article className="portal-row" key={String(item.id)}><div><strong>{String(item.title)}</strong><small>{String(item.companyName)} · {String(item.userName)} · {new Date(String(item.createdAt)).toLocaleString()}</small><small>{String(item.body ?? '')}</small></div><span className="status">{item.readAt ? 'read' : 'unread'}</span></article>)}{!loading && !notifications.length && <div className="empty-state"><strong>No notifications recorded</strong><span>Notifications will appear here when present in the database.</span></div>}</div></article>}
  </section>;
}
