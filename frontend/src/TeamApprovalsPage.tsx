'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, ClipboardCheck, RotateCcw } from 'lucide-react';

type ApprovalTask = { id: number; taskId: number; title: string; projectId: number; projectName: string; status: string; submittedAt: string };

export default function TeamApprovalsPage({ apiBase }: { apiBase?: string }) {
  const [approvals, setApprovals] = useState<ApprovalTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const headers = () => ({ Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` });

  const load = useCallback(async () => {
    if (!apiBase) { setLoading(false); return; }
    setLoading(true); setError('');
    try {
      const response = await fetch(`${apiBase}/api/portals/me`, { headers: headers() });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Could not load team approvals.');
      setApprovals(result.data.approvals ?? []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load team approvals.');
    } finally { setLoading(false); }
  }, [apiBase]);

  useEffect(() => { void load(); }, [load]);

  async function decide(task: ApprovalTask, approved: boolean) {
    if (!apiBase) return;
    setBusyId(task.id); setError(''); setNotice('');
    try {
      const response = await fetch(`${apiBase}/api/tasks/${task.taskId}`, {
        method: 'PATCH',
        headers: { ...headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: approved ? 'completed' : 'in_progress' }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Could not update the task review.');
      setNotice(approved ? 'Task approved and completed.' : 'Changes requested; task returned to in progress.');
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not update the task review.');
    } finally { setBusyId(null); }
  }

  return <section className="panel team-approvals-panel">
    <div className="panel-heading"><div><h2>Task approvals</h2><p>Tasks submitted for review by your direct reports.</p></div></div>
    {error && <div className="client-error">{error}</div>}
    {notice && <div className="client-notice">{notice}</div>}
    {loading ? <div className="client-loading">Loading review queue…</div> : approvals.length ? <div className="portal-list">
      {approvals.map((task) => <article className="portal-row team-approval-row" key={task.id}>
        <div><strong>{task.title}</strong><small>{task.projectName} · Submitted {new Date(task.submittedAt).toLocaleString()}</small></div>
        <div className="team-approval-actions">
          <button className="leave-approve" disabled={busyId !== null} onClick={() => void decide(task, true)}><Check size={13} />Approve</button>
          <button className="leave-reject" disabled={busyId !== null} onClick={() => void decide(task, false)}><RotateCcw size={13} />Request changes</button>
        </div>
      </article>)}
    </div> : <div className="empty-state"><ClipboardCheck size={20} /><strong>No tasks awaiting review</strong><span>When a direct report submits a task for review, it will appear here.</span></div>}
  </section>;
}
