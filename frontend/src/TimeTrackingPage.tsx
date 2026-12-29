import { useCallback, useEffect, useState } from 'react';
import { Check, Clock3, Play, Square, X } from 'lucide-react';

type Entry = { id: number; employeeId: number; employeeName: string; taskId: number | null; taskTitle: string | null; startedAt: string; endedAt: string | null; durationMinutes: number | null; description: string | null; billable: boolean; status: 'running' | 'stopped' | 'approved' | 'rejected' };
type Task = { id: number; title: string };

export default function TimeTrackingPage({ apiBase, signedIn, employeeMode = false, onSignIn }: { apiBase?: string; signedIn: boolean; employeeMode?: boolean; onSignIn: () => void }) {
  const [entries, setEntries] = useState<Entry[]>([]); const [tasks, setTasks] = useState<Task[]>([]); const [taskId, setTaskId] = useState(''); const [description, setDescription] = useState(''); const [billable, setBillable] = useState(false); const [busy, setBusy] = useState(false); const [loading, setLoading] = useState(signedIn); const [error, setError] = useState(''); const [now, setNow] = useState(() => Date.now());
  const load = useCallback(async () => {
    if (!apiBase || !signedIn) return;
    setLoading(true);
    const headers = { Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` };
    try { const response = await fetch(`${apiBase}/api/time-entries`, { headers }); const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not load time entries.'); setEntries(result.data); setError('');
      if (employeeMode) { const taskResponse = await fetch(`${apiBase}/api/tasks`, { headers }); if (taskResponse.ok) { const taskResult = await taskResponse.json(); setTasks((taskResult.data ?? []).map((task: { id: number; title: string }) => ({ id: task.id, title: task.title }))); } }
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not load time entries.'); } finally { setLoading(false); }
  }, [apiBase, signedIn, employeeMode]);
  useEffect(() => { void load(); }, [load]);
  async function request(path: string, method: string, body?: unknown) {
    if (!apiBase) return; setBusy(true); setError('');
    try { const response = await fetch(`${apiBase}/api/time-entries${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` }, ...(body ? { body: JSON.stringify(body) } : {}) }); const result = response.status === 204 ? null : await response.json(); if (!response.ok) throw new Error(result?.error ?? 'Time entry update failed.'); await load(); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Time entry update failed.'); } finally { setBusy(false); }
  }
  const running = entries.find((entry) => entry.status === 'running');
  const runningId = running?.id ?? null;
  useEffect(() => {
    if (runningId === null) return undefined;
    setNow(Date.now());
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    const sync = window.setInterval(() => { void load(); }, 30000);
    return () => { window.clearInterval(tick); window.clearInterval(sync); };
  }, [runningId, load]);
  const mins = (entry: Entry) => {
    if (entry.durationMinutes != null) return Number(entry.durationMinutes);
    const elapsed = now - new Date(entry.startedAt).getTime();
    return Number.isFinite(elapsed) ? Math.max(0, Math.floor(elapsed / 60000)) : 0;
  };
  const fmt = (value: number) => `${Math.floor(value / 60)}h ${value % 60}m`;
  return <section className="clients-page">
    {!signedIn && <div className="connect-banner"><span>Sign in to track and review time.</span><button onClick={onSignIn}>Sign in</button></div>}
    {employeeMode && <article className="panel employee-punch-panel"><div className="panel-heading"><div><h2>Time tracker</h2><p>Track work against one of your assigned tasks.</p></div><span className={`punch-status ${running ? 'punch-status-present' : ''}`}><i />{running ? 'Timer running' : 'Stopped'}</span></div><div className="client-form-row"><label>Task<select value={taskId} onChange={(event) => setTaskId(event.target.value)}><option value="">No task</option>{tasks.map((task) => <option key={task.id} value={task.id}>{task.title}</option>)}</select></label><label>Description<input value={description} onChange={(event) => setDescription(event.target.value)} maxLength={1000} placeholder="What are you working on?" /></label></div><label className="halfday-toggle"><input type="checkbox" checked={billable} onChange={(event) => setBillable(event.target.checked)} />Billable time</label><div className="client-form-actions">{running ? <button className="primary-button" disabled={busy} onClick={() => void request(`/${running.id}/stop`, 'POST')}><Square size={15} /> Stop timer</button> : <button className="primary-button" disabled={busy} onClick={() => void request('/start', 'POST', { taskId: taskId ? Number(taskId) : null, description, billable })}><Play size={15} /> Start timer</button>}</div></article>}
    {error && <div className="client-error">{error}<button onClick={() => setError('')} aria-label="Dismiss"><X size={14} /></button></div>}
    <article className="panel clients-panel"><div className="client-toolbar"><div><h2>{employeeMode ? 'My time entries' : 'Team time approvals'}</h2><p>{employeeMode ? 'Stopped entries are sent for manager approval.' : 'Review submitted work time.'}</p></div><span className="client-count">{entries.length} entries</span></div><div className="clients-table-wrap"><table className="clients-table"><thead><tr>{!employeeMode && <th>EMPLOYEE</th>}<th>TASK / DESCRIPTION</th><th>STARTED</th><th>DURATION</th><th>STATUS</th>{!employeeMode && <th>DECISION</th>}</tr></thead><tbody>{entries.map((entry) => <tr key={entry.id}>{!employeeMode && <td>{entry.employeeName}</td>}<td><strong>{entry.taskTitle ?? 'General work'}</strong><small className="client-phone">{entry.description || (entry.billable ? 'Billable' : 'Non-billable')}</small></td><td>{new Date(entry.startedAt).toLocaleString()}</td><td>{fmt(mins(entry))}</td><td><span className={`client-status leave-${entry.status === 'approved' ? 'approved' : entry.status === 'rejected' ? 'rejected' : 'pending'}`}>{entry.status}</span></td>{!employeeMode && <td>{entry.status === 'stopped' ? <div className="leave-actions"><button className="leave-approve" disabled={busy} onClick={() => void request(`/${entry.id}/decision`, 'PATCH', { status: 'approved' })}><Check size={13} />Approve</button><button className="leave-reject" disabled={busy} onClick={() => void request(`/${entry.id}/decision`, 'PATCH', { status: 'rejected' })}>Reject</button></div> : '—'}</td>}</tr>)}</tbody></table>{loading && !entries.length && <div className="client-loading">Loading time entries…</div>}{!loading && !entries.length && <div className="empty-state"><Clock3 size={18} /><strong>No time entries</strong><span>Tracked hours will appear here.</span></div>}</div></article>
  </section>;
}
