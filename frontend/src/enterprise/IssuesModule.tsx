'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Download, Plus, RefreshCw, Trash2, Upload } from 'lucide-react';
import {
  Alert,
  FilePreviewDialog,
  HistoryList,
  ISSUE_STATUSES,
  Modal,
  canPreviewMime,
  formatBytes,
  formatDateOnly,
  formatDateTime,
  isManagerRole,
  isOverdue,
  labelValue,
  toneClass,
} from './shared';
import type { EnterpriseContext, Row } from './shared';

const PRIORITIES = ['low', 'medium', 'high', 'urgent'];
const SEVERITIES = ['low', 'medium', 'high', 'critical'];
const ISSUE_CLOSED_STATUSES = ['resolved', 'closed', 'cancelled', 'completed'];

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

type IssueForm = {
  projectId: string;
  title: string;
  description: string;
  priority: string;
  severity: string;
  ownerId: string;
  dueDate: string;
  status: string;
  resolution: string;
};

function blankIssueForm(ctx: EnterpriseContext): IssueForm {
  return {
    projectId: ctx.projects[0] ? String(ctx.projects[0].id) : '',
    title: '',
    description: '',
    priority: 'medium',
    severity: 'medium',
    ownerId: '',
    dueDate: '',
    status: 'open',
    resolution: '',
  };
}

function issueFormFromRow(row: Row): IssueForm {
  return {
    projectId: String(row.projectId ?? ''),
    title: String(row.title ?? ''),
    description: String(row.description ?? ''),
    priority: String(row.priority ?? 'medium'),
    severity: String(row.severity ?? 'medium'),
    ownerId: row.ownerId ? String(row.ownerId) : '',
    dueDate: formatDateOnly(row.dueDate),
    status: String(row.status ?? 'open'),
    resolution: String(row.resolution ?? ''),
  };
}

type CollabState = { issue: Row; comments: Row[]; attachments: Row[]; loading: boolean; error: string | null };
type PreviewTarget = { fileId: number; name: string; mimeType: string };

export default function IssuesModule({ ctx }: { ctx: EnterpriseContext }) {
  const manager = isManagerRole(ctx.role) || ctx.role === 'super_admin';
  const [issues, setIssues] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const [form, setForm] = useState<IssueForm | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [statusTarget, setStatusTarget] = useState<Row | null>(null);
  const [statusForm, setStatusForm] = useState({ status: 'open', resolution: '' });
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusSaving, setStatusSaving] = useState(false);

  const [escalateTarget, setEscalateTarget] = useState<Row | null>(null);
  const [escalateLevel, setEscalateLevel] = useState('1');
  const [escalateNote, setEscalateNote] = useState('');
  const [escalateError, setEscalateError] = useState<string | null>(null);
  const [escalateSaving, setEscalateSaving] = useState(false);

  const [historyFor, setHistoryFor] = useState<Row | null>(null);
  const [history, setHistory] = useState<Row[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const historyRequest = useRef(0);

  const [collab, setCollab] = useState<CollabState | null>(null);
  const [collabError, setCollabError] = useState<string | null>(null);
  const [commentText, setCommentText] = useState('');
  const [commentBusy, setCommentBusy] = useState(false);
  const [commentActionId, setCommentActionId] = useState<number | null>(null);
  const [attachBusy, setAttachBusy] = useState(false);
  const [attachKey, setAttachKey] = useState(0);
  const [preview, setPreview] = useState<PreviewTarget | null>(null);
  const attachmentInput = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    setError(null);
    try {
      const rows = await ctx.api<Row[]>('/api/issues');
      setIssues(Array.isArray(rows) ? rows : []);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      if (showSpinner) setLoading(false);
    }
  }, [ctx]);

  useEffect(() => {
    void load();
  }, [load]);

  const canUpdateOwn = (row: Row) => !manager && (Number(row.ownerUserId) === ctx.userId || Number(row.reportedById) === ctx.userId);
  const canDeleteComment = (comment: Row) => isManagerRole(ctx.role) || Number(comment.userId) === ctx.userId;
  const canDeleteAttachment = (file: Row) => isManagerRole(ctx.role) || Number(file.uploadedById) === ctx.userId;

  function openCreate() {
    setEditing(null);
    setForm(blankIssueForm(ctx));
    setFormError(null);
    setFormOpen(true);
  }

  function openEdit(row: Row) {
    setEditing(row);
    setForm(issueFormFromRow(row));
    setFormError(null);
    setFormOpen(true);
  }

  function closeForm() {
    if (saving) return;
    setFormOpen(false);
    setEditing(null);
    setForm(null);
    setFormError(null);
  }

  async function submitIssue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form) return;
    const title = form.title.trim();
    const resolution = form.resolution.trim();
    if (title.length < 2) { setFormError('Issue title must be at least 2 characters.'); return; }
    if (!editing && !form.projectId) { setFormError('Choose a project for this issue.'); return; }
    if (editing && form.status === 'resolved' && !resolution) {
      setFormError('Resolution is required when marking an issue as resolved.');
      return;
    }
    const base = {
      title,
      description: form.description.trim() ? form.description.trim() : null,
      priority: form.priority,
      severity: form.severity,
      ownerId: form.ownerId ? Number(form.ownerId) : null,
      dueDate: form.dueDate || null,
    };
    setSaving(true);
    setFormError(null);
    setNotice(null);
    try {
      if (editing) {
        const updated = await ctx.api<Row>(`/api/issues/${editing.id}`, {
          method: 'PATCH',
          body: { ...base, status: form.status, resolution: resolution || null },
        });
        setIssues((items) => [updated, ...items.filter((item) => item.id !== updated.id)]);
        setNotice(`Issue "${updated.title}" updated.`);
      } else {
        const created = await ctx.api<Row>('/api/issues', { method: 'POST', body: { ...base, projectId: Number(form.projectId) } });
        setIssues((items) => [created, ...items]);
        setNotice(`Issue "${created.title}" reported.`);
      }
      setFormOpen(false);
      setEditing(null);
      setForm(null);
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  function openStatus(row: Row) {
    setStatusTarget(row);
    setStatusForm({ status: String(row.status ?? 'open'), resolution: String(row.resolution ?? '') });
    setStatusError(null);
  }

  function closeStatus() {
    if (statusSaving) return;
    setStatusTarget(null);
    setStatusError(null);
  }

  async function submitStatus(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!statusTarget) return;
    const resolution = statusForm.resolution.trim();
    if (statusForm.status === 'resolved' && !resolution) {
      setStatusError('Resolution is required when marking an issue as resolved.');
      return;
    }
    setStatusSaving(true);
    setStatusError(null);
    setNotice(null);
    try {
      const updated = await ctx.api<Row>(`/api/issues/${statusTarget.id}`, {
        method: 'PATCH',
        body: { status: statusForm.status, resolution: resolution || null },
      });
      setIssues((items) => [updated, ...items.filter((item) => item.id !== updated.id)]);
      setNotice(`Issue #${updated.id} is now ${labelValue(updated.status).toLowerCase()}.`);
      setStatusTarget(null);
    } catch (err) {
      setStatusError(errorMessage(err));
    } finally {
      setStatusSaving(false);
    }
  }

  function openEscalate(row: Row) {
    const current = Number(row.escalationLevel ?? 0);
    if (current >= 5) return;
    setEscalateTarget(row);
    setEscalateLevel(String(Math.min(5, current + 1)));
    setEscalateNote('');
    setEscalateError(null);
  }

  function closeEscalate() {
    if (escalateSaving) return;
    setEscalateTarget(null);
    setEscalateError(null);
  }

  async function submitEscalate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!escalateTarget) return;
    const level = Number(escalateLevel);
    if (!Number.isInteger(level) || level < 1 || level > 5) { setEscalateError('Choose an escalation level between 1 and 5.'); return; }
    setEscalateSaving(true);
    setEscalateError(null);
    setNotice(null);
    try {
      const updated = await ctx.api<Row>(`/api/issues/${escalateTarget.id}/escalate`, {
        method: 'POST',
        body: { level, note: escalateNote.trim() ? escalateNote.trim() : null },
      });
      setIssues((items) => [updated, ...items.filter((item) => item.id !== updated.id)]);
      setNotice(`Issue #${updated.id} escalated to level ${updated.escalationLevel}.`);
      setEscalateTarget(null);
    } catch (err) {
      setEscalateError(errorMessage(err));
    } finally {
      setEscalateSaving(false);
    }
  }

  async function handleDelete(row: Row) {
    if (!window.confirm(`Delete issue "${row.title}"? Its comments, history, and attachments will be removed.`)) return;
    setBusyId(row.id);
    setError(null);
    setNotice(null);
    try {
      await ctx.api(`/api/issues/${row.id}`, { method: 'DELETE' });
      setIssues((items) => items.filter((item) => item.id !== row.id));
      if (collab?.issue.id === row.id) setCollab(null);
      if (historyFor?.id === row.id) setHistoryFor(null);
      setNotice(`Issue "${row.title}" deleted.`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  async function openHistory(row: Row) {
    const requestId = historyRequest.current + 1;
    historyRequest.current = requestId;
    setHistoryFor(row);
    setHistory([]);
    setHistoryError(null);
    setHistoryLoading(true);
    try {
      const entries = await ctx.api<Row[]>(`/api/issues/${row.id}/history`);
      if (historyRequest.current !== requestId) return;
      setHistory(Array.isArray(entries) ? entries : []);
    } catch (err) {
      if (historyRequest.current !== requestId) return;
      setHistoryError(errorMessage(err));
    } finally {
      if (historyRequest.current === requestId) setHistoryLoading(false);
    }
  }

  function closeHistory() {
    historyRequest.current += 1;
    setHistoryFor(null);
  }

  async function handleDownload(url: string, name: string) {
    setCollabError(null);
    try {
      await ctx.downloadUrl(url, name);
    } catch (err) {
      setCollabError(errorMessage(err));
    }
  }

  async function openCollab(row: Row) {
    setCollab({ issue: row, comments: [], attachments: [], loading: true, error: null });
    setCollabError(null);
    setCommentText('');
    try {
      const [comments, attachments] = await Promise.all([
        ctx.api<Row[]>(`/api/issues/${row.id}/comments`),
        ctx.api<Row[]>(`/api/issues/${row.id}/attachments`),
      ]);
      setCollab((current) => (current && current.issue.id === row.id
        ? { ...current, comments: Array.isArray(comments) ? comments : [], attachments: Array.isArray(attachments) ? attachments : [], loading: false }
        : current));
    } catch (err) {
      setCollab((current) => (current && current.issue.id === row.id ? { ...current, loading: false, error: errorMessage(err) } : current));
    }
  }

  function closeCollab() {
    setCollab(null);
    setCollabError(null);
    setCommentText('');
    setPreview(null);
  }

  function adjustCount(issueId: number, key: 'commentCount' | 'attachmentCount', delta: number) {
    setIssues((items) => items.map((item) => (item.id === issueId ? { ...item, [key]: Math.max(0, Number(item[key] ?? 0) + delta) } : item)));
    setCollab((current) => (current && current.issue.id === issueId
      ? { ...current, issue: { ...current.issue, [key]: Math.max(0, Number(current.issue[key] ?? 0) + delta) } }
      : current));
  }

  async function addComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!collab) return;
    const issueId = collab.issue.id;
    const text = commentText.trim();
    if (!text) { setCollabError('Write a comment first.'); return; }
    setCommentBusy(true);
    setCollabError(null);
    try {
      const created = await ctx.api<Row>(`/api/issues/${issueId}/comments`, { method: 'POST', body: { body: text } });
      setCollab((current) => (current && current.issue.id === issueId ? { ...current, comments: [...current.comments, created] } : current));
      setCommentText('');
      adjustCount(issueId, 'commentCount', 1);
    } catch (err) {
      setCollabError(errorMessage(err));
    } finally {
      setCommentBusy(false);
    }
  }

  async function deleteComment(comment: Row) {
    if (!collab) return;
    const issueId = collab.issue.id;
    if (!window.confirm('Delete this comment?')) return;
    setCommentActionId(comment.id);
    setCollabError(null);
    try {
      await ctx.api(`/api/issues/${issueId}/comments/${comment.id}`, { method: 'DELETE' });
      setCollab((current) => (current && current.issue.id === issueId ? { ...current, comments: current.comments.filter((item) => item.id !== comment.id) } : current));
      adjustCount(issueId, 'commentCount', -1);
    } catch (err) {
      setCollabError(errorMessage(err));
    } finally {
      setCommentActionId(null);
    }
  }

  async function uploadAttachment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!collab) return;
    const issueId = collab.issue.id;
    const input = attachmentInput.current;
    const file = input?.files?.[0];
    if (!file) { setCollabError('Choose a file to attach.'); return; }
    setAttachBusy(true);
    setCollabError(null);
    try {
      const body = new FormData();
      body.append('file', file);
      body.append('issueId', String(issueId));
      const created = await ctx.api<Row>(`/api/files/projects/${collab.issue.projectId}`, { method: 'POST', body });
      setCollab((current) => (current && current.issue.id === issueId ? { ...current, attachments: [created, ...current.attachments] } : current));
      adjustCount(issueId, 'attachmentCount', 1);
      if (input) input.value = '';
      setAttachKey((value) => value + 1);
    } catch (err) {
      setCollabError(errorMessage(err));
    } finally {
      setAttachBusy(false);
    }
  }

  async function deleteAttachment(file: Row) {
    if (!collab) return;
    const issueId = collab.issue.id;
    if (!window.confirm(`Remove attachment "${file.name}"?`)) return;
    setCollabError(null);
    try {
      await ctx.api(`/api/files/${file.id}`, { method: 'DELETE' });
      setCollab((current) => (current && current.issue.id === issueId ? { ...current, attachments: current.attachments.filter((item) => item.id !== file.id) } : current));
      setPreview((current) => (current && current.fileId === Number(file.id) ? null : current));
      adjustCount(issueId, 'attachmentCount', -1);
    } catch (err) {
      setCollabError(errorMessage(err));
    }
  }

  const stats = useMemo(() => {
    let open = 0;
    let inProgress = 0;
    let overdue = 0;
    let escalated = 0;
    for (const row of issues) {
      if (row.status === 'open') open += 1;
      if (row.status === 'in_progress') inProgress += 1;
      if (isOverdue(row.dueDate, String(row.status ?? ''), ISSUE_CLOSED_STATUSES)) overdue += 1;
      if (Number(row.escalationLevel ?? 0) > 0) escalated += 1;
    }
    return { total: issues.length, open, inProgress, overdue, escalated };
  }, [issues]);

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    return issues.filter((row) => {
      if (projectFilter !== 'all' && String(row.projectId) !== projectFilter) return false;
      if (statusFilter !== 'all' && row.status !== statusFilter) return false;
      if (priorityFilter !== 'all' && row.priority !== priorityFilter) return false;
      if (!query) return true;
      return [row.title, row.description, row.projectName, row.ownerName, row.reportedByName, row.resolution, row.status, row.priority, row.severity]
        .some((value) => String(value ?? '').toLowerCase().includes(query));
    });
  }, [issues, projectFilter, statusFilter, priorityFilter, search]);

  const filtersActive = search.trim() !== '' || projectFilter !== 'all' || statusFilter !== 'all' || priorityFilter !== 'all';
  const escalateCurrent = Number(escalateTarget?.escalationLevel ?? 0);
  const escalateOptions = Array.from({ length: Math.max(0, 5 - escalateCurrent) }, (_, index) => escalateCurrent + 1 + index);

  return (
    <section className="enterprise-module">
      <div className="enterprise-module-head">
        <div>
          <p className="enterprise-eyebrow">Issue tracking</p>
          <h2>Issues</h2>
          <p>Report and assign issues, track priority, severity, due dates, comments, attachments, escalation, resolution, and full status history.</p>
        </div>
        <div className="enterprise-actions">
          <button type="button" className="enterprise-button" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={14} /> Refresh
          </button>
          <button type="button" className="primary-button" onClick={openCreate} disabled={!ctx.projects.length}>
            <Plus size={15} /> New issue
          </button>
        </div>
      </div>

      {error && <Alert tone="error" onDismiss={() => setError(null)}>{error}</Alert>}
      {notice && <Alert tone="success" onDismiss={() => setNotice(null)}>{notice}</Alert>}

      <div className="enterprise-stats">
        <article className="enterprise-stat"><span>Total issues</span><strong>{stats.total}</strong><small>In your scope</small></article>
        <article className="enterprise-stat"><span>Open</span><strong>{stats.open}</strong><small>New or triaged</small></article>
        <article className="enterprise-stat"><span>In progress</span><strong>{stats.inProgress}</strong><small>Being worked on</small></article>
        <article className="enterprise-stat"><span>Overdue</span><strong>{stats.overdue}</strong><small>Past due date</small></article>
        <article className="enterprise-stat"><span>Escalated</span><strong>{stats.escalated}</strong><small>Level 1 or higher</small></article>
      </div>

      <div className="enterprise-filter-bar panel">
        <label className="enterprise-field enterprise-grow">
          <span>Search</span>
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Title, description, project, assignee…" />
        </label>
        <label className="enterprise-field">
          <span>Project</span>
          <select value={projectFilter} onChange={(event) => setProjectFilter(event.target.value)}>
            <option value="all">All projects</option>
            {ctx.projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
        </label>
        <label className="enterprise-field">
          <span>Status</span>
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
            <option value="all">All statuses</option>
            {ISSUE_STATUSES.map((status) => <option key={status} value={status}>{labelValue(status)}</option>)}
          </select>
        </label>
        <label className="enterprise-field">
          <span>Priority</span>
          <select value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value)}>
            <option value="all">All priorities</option>
            {PRIORITIES.map((priority) => <option key={priority} value={priority}>{labelValue(priority)}</option>)}
          </select>
        </label>
        {filtersActive && (
          <button type="button" className="enterprise-button" onClick={() => { setSearch(''); setProjectFilter('all'); setStatusFilter('all'); setPriorityFilter('all'); }}>
            Clear
          </button>
        )}
      </div>

      {loading ? (
        <p className="enterprise-muted">Loading issues…</p>
      ) : error && issues.length === 0 ? null : issues.length === 0 ? (
        <div className="enterprise-empty">
          <strong>No issues reported yet</strong>
          <span>Use “New issue” to report the first issue on a project you can access.</span>
        </div>
      ) : visible.length === 0 ? (
        <div className="enterprise-empty">
          <strong>No issues match these filters</strong>
          <span>Adjust or clear the search and filters to see more issues.</span>
        </div>
      ) : (
        <div className="enterprise-records">
          {visible.map((row) => {
            const overdue = isOverdue(row.dueDate, String(row.status ?? ''), ISSUE_CLOSED_STATUSES);
            const level = Number(row.escalationLevel ?? 0);
            return (
              <article className="enterprise-record" key={row.id}>
                <div className="enterprise-record-main">
                  <div className="enterprise-record-title">
                    <span className={`enterprise-score ${toneClass(row.severity)}`} title="Severity">{labelValue(row.severity).slice(0, 1)}</span>
                    <div>
                      <h3>{row.title}</h3>
                      <div className="enterprise-badge-row">
                        <span className={`enterprise-badge ${toneClass(row.status)}`}>{labelValue(row.status)}</span>
                        <span className={`enterprise-badge ${toneClass(row.priority)}`}>{labelValue(row.priority)} priority</span>
                        <span className={`enterprise-badge ${toneClass(row.severity)}`}>{labelValue(row.severity)} severity</span>
                        {level > 0 && <span className={`enterprise-badge ${level >= 3 ? 'tone-urgent' : 'tone-high'}`}>Escalated · L{level}</span>}
                        {overdue && <span className="enterprise-badge tone-overdue">Overdue</span>}
                      </div>
                    </div>
                  </div>
                  {row.description && <p className="enterprise-description">{row.description}</p>}
                  <dl className="enterprise-meta-grid">
                    <div><dt>Project</dt><dd>{row.projectName ?? '—'}</dd></div>
                    <div><dt>Assignee</dt><dd>{row.ownerName || 'Unassigned'}</dd></div>
                    <div><dt>Reported by</dt><dd>{row.reportedByName || '—'}</dd></div>
                    <div><dt>Due date</dt><dd className={overdue ? 'overdue-text' : ''}>{row.dueDate ? formatDateOnly(row.dueDate) : 'No due date'}</dd></div>
                    <div><dt>Comments</dt><dd>{Number(row.commentCount ?? 0)}</dd></div>
                    <div><dt>Attachments</dt><dd>{Number(row.attachmentCount ?? 0)}</dd></div>
                    {row.resolvedAt && <div><dt>Resolved at</dt><dd>{formatDateTime(row.resolvedAt)}</dd></div>}
                  </dl>
                  {row.resolution && (
                    <div className="enterprise-callout">
                      <b>Resolution</b>
                      <p>{row.resolution}</p>
                    </div>
                  )}
                  <small>Updated {formatDateTime(row.updatedAt ?? row.createdAt)}</small>
                </div>
                <div className="enterprise-actions enterprise-actions-col">
                  {manager && <button type="button" className="enterprise-button" onClick={() => openEdit(row)}>Edit issue</button>}
                  {canUpdateOwn(row) && <button type="button" className="enterprise-button" onClick={() => openStatus(row)}>Update status</button>}
                  <button type="button" className="enterprise-button" onClick={() => void openCollab(row)}>
                    Comments &amp; files ({Number(row.commentCount ?? 0)}/{Number(row.attachmentCount ?? 0)})
                  </button>
                  <button type="button" className="enterprise-button" onClick={() => openEscalate(row)} disabled={level >= 5}>
                    {level >= 5 ? 'Max escalation' : 'Escalate'}
                  </button>
                  <button type="button" className="enterprise-button" onClick={() => void openHistory(row)}>History</button>
                  {manager && (
                    <button type="button" className="enterprise-button danger" disabled={busyId === row.id} onClick={() => void handleDelete(row)}>
                      <Trash2 size={14} /> Delete
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {formOpen && form && (
        <Modal title={editing ? `Edit issue · ${editing.title}` : 'Report a new issue'} onClose={closeForm} wide>
          <form className="enterprise-form-grid" onSubmit={submitIssue} noValidate>
            {formError && <div className="enterprise-form-wide"><Alert tone="error">{formError}</Alert></div>}
            {!editing && (
              <label className="enterprise-field">
                <span>Project *</span>
                <select value={form.projectId} onChange={(event) => setForm({ ...form, projectId: event.target.value })} disabled={saving}>
                  <option value="">Select project…</option>
                  {ctx.projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
                </select>
              </label>
            )}
            <label className={`enterprise-field ${editing ? '' : 'enterprise-span-2'}`}>
              <span>Title *</span>
              <input value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} maxLength={200} placeholder="Short summary of the issue" disabled={saving} />
            </label>
            <label className="enterprise-field">
              <span>Priority</span>
              <select value={form.priority} onChange={(event) => setForm({ ...form, priority: event.target.value })} disabled={saving}>
                {PRIORITIES.map((priority) => <option key={priority} value={priority}>{labelValue(priority)}</option>)}
              </select>
            </label>
            <label className="enterprise-field">
              <span>Severity</span>
              <select value={form.severity} onChange={(event) => setForm({ ...form, severity: event.target.value })} disabled={saving}>
                {SEVERITIES.map((severity) => <option key={severity} value={severity}>{labelValue(severity)}</option>)}
              </select>
            </label>
            {ctx.employees.length > 0 ? (
              <label className="enterprise-field">
                <span>Assignee</span>
                <select value={form.ownerId} onChange={(event) => setForm({ ...form, ownerId: event.target.value })} disabled={saving}>
                  <option value="">Unassigned</option>
                  {ctx.employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.fullName}{employee.designation ? ` · ${employee.designation}` : ''}</option>)}
                </select>
              </label>
            ) : (
              <p className="enterprise-muted enterprise-field">Unassigned. A project manager can assign an owner after the issue is reported.</p>
            )}
            <label className="enterprise-field">
              <span>Due date</span>
              <input type="date" value={form.dueDate} onChange={(event) => setForm({ ...form, dueDate: event.target.value })} disabled={saving} />
            </label>
            {editing && (
              <label className="enterprise-field">
                <span>Status</span>
                <select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })} disabled={saving}>
                  {ISSUE_STATUSES.map((status) => <option key={status} value={status}>{labelValue(status)}</option>)}
                </select>
              </label>
            )}
            <label className="enterprise-field enterprise-form-wide">
              <span>Description</span>
              <textarea value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} rows={3} maxLength={12000} placeholder="Steps to reproduce, expected vs actual behaviour, impact…" disabled={saving} />
            </label>
            {editing && (
              <label className="enterprise-field enterprise-form-wide">
                <span>Resolution {form.status === 'resolved' ? '*' : ''}</span>
                <textarea value={form.resolution} onChange={(event) => setForm({ ...form, resolution: event.target.value })} rows={3} maxLength={12000} placeholder="Required before an issue can be marked resolved." disabled={saving} />
              </label>
            )}
            <div className="enterprise-form-wide enterprise-modal-footer">
              <button type="button" className="enterprise-button" onClick={closeForm} disabled={saving}>Cancel</button>
              <button type="submit" className="primary-button" disabled={saving}>{saving ? 'Saving…' : editing ? 'Save changes' : 'Report issue'}</button>
            </div>
          </form>
        </Modal>
      )}

      {statusTarget && (
        <Modal title={`Update issue #${statusTarget.id} · ${statusTarget.title}`} onClose={closeStatus}>
          <form className="enterprise-form-stack" onSubmit={submitStatus} noValidate>
            {statusError && <Alert tone="error">{statusError}</Alert>}
            <label className="enterprise-field">
              <span>Status</span>
              <select value={statusForm.status} onChange={(event) => setStatusForm({ ...statusForm, status: event.target.value })} disabled={statusSaving}>
                {ISSUE_STATUSES.map((status) => <option key={status} value={status}>{labelValue(status)}</option>)}
              </select>
            </label>
            <label className="enterprise-field">
              <span>Resolution {statusForm.status === 'resolved' ? '*' : ''}</span>
              <textarea value={statusForm.resolution} onChange={(event) => setStatusForm({ ...statusForm, resolution: event.target.value })} rows={4} maxLength={12000} placeholder="Describe how the issue was resolved." disabled={statusSaving} />
            </label>
            <p className="enterprise-muted">As the reporter or assignee you can update the status and resolution. A project manager can edit the remaining fields.</p>
            <div className="enterprise-modal-footer">
              <button type="button" className="enterprise-button" onClick={closeStatus} disabled={statusSaving}>Cancel</button>
              <button type="submit" className="primary-button" disabled={statusSaving}>{statusSaving ? 'Saving…' : 'Update status'}</button>
            </div>
          </form>
        </Modal>
      )}

      {escalateTarget && (
        <Modal title={`Escalate issue #${escalateTarget.id} · ${escalateTarget.title}`} onClose={closeEscalate}>
          <form className="enterprise-form-stack" onSubmit={submitEscalate} noValidate>
            {escalateError && <Alert tone="error">{escalateError}</Alert>}
            <p className="enterprise-note">Current escalation level: <b>{escalateCurrent}</b> of 5. Escalation adds an entry to the issue history.</p>
            <label className="enterprise-field">
              <span>Escalate to level</span>
              <select value={escalateLevel} onChange={(event) => setEscalateLevel(event.target.value)} disabled={escalateSaving}>
                {escalateOptions.map((level) => <option key={level} value={level}>Level {level}</option>)}
              </select>
            </label>
            <label className="enterprise-field">
              <span>Note (optional)</span>
              <textarea value={escalateNote} onChange={(event) => setEscalateNote(event.target.value)} rows={3} maxLength={2000} placeholder="Why is this being escalated?" disabled={escalateSaving} />
            </label>
            <div className="enterprise-modal-footer">
              <button type="button" className="enterprise-button" onClick={closeEscalate} disabled={escalateSaving}>Cancel</button>
              <button type="submit" className="primary-button" disabled={escalateSaving}>{escalateSaving ? 'Escalating…' : `Escalate to level ${escalateLevel}`}</button>
            </div>
          </form>
        </Modal>
      )}

      {historyFor && (
        <Modal title={`Issue history · ${historyFor.title}`} onClose={closeHistory} wide>
          {historyLoading ? <p className="enterprise-muted">Loading history…</p> : historyError ? <Alert tone="error">{historyError}</Alert> : <HistoryList entries={history} />}
          <footer className="enterprise-modal-footer">
            <button type="button" className="primary-button" onClick={closeHistory}>Close</button>
          </footer>
        </Modal>
      )}

      {collab && (
        <Modal title={`Comments & files · ${collab.issue.title}`} onClose={closeCollab} wide>
          {collabError && <Alert tone="error" onDismiss={() => setCollabError(null)}>{collabError}</Alert>}
          {collab.loading ? (
            <p className="enterprise-muted">Loading comments and attachments…</p>
          ) : collab.error ? (
            <Alert tone="error">{collab.error}</Alert>
          ) : (
            <>
              <section className="enterprise-section">
                <h4>Comments ({collab.comments.length})</h4>
                {collab.comments.length === 0 ? (
                  <p className="enterprise-muted">No comments yet. Start the conversation below.</p>
                ) : (
                  <div className="enterprise-comment-list">
                    {collab.comments.map((comment) => (
                      <article className="enterprise-comment" key={comment.id}>
                        <header>
                          <div>
                            <b>{comment.authorName || 'Unknown'}</b>
                            <time>{formatDateTime(comment.createdAt)}</time>
                          </div>
                          {canDeleteComment(comment) && (
                            <button type="button" className="enterprise-button danger" disabled={commentActionId === comment.id} onClick={() => void deleteComment(comment)}>
                              {commentActionId === comment.id ? 'Removing…' : 'Delete'}
                            </button>
                          )}
                        </header>
                        <p>{comment.body}</p>
                      </article>
                    ))}
                  </div>
                )}
                <form className="enterprise-comment-form" onSubmit={addComment} noValidate>
                  <textarea value={commentText} onChange={(event) => setCommentText(event.target.value)} rows={2} maxLength={8000} placeholder="Add a comment for the project team…" disabled={commentBusy} aria-label="New comment" />
                  <button type="submit" className="primary-button" disabled={commentBusy}>{commentBusy ? 'Posting…' : 'Post comment'}</button>
                </form>
              </section>

              <section className="enterprise-section">
                <h4>Attachments ({collab.attachments.length})</h4>
                {collab.attachments.length === 0 ? (
                  <p className="enterprise-muted">No files attached to this issue yet.</p>
                ) : (
                  <div className="enterprise-attachment-list">
                    {collab.attachments.map((file) => {
                      const mimeType = String(file.mimeType ?? '');
                      return (
                        <article className="enterprise-attachment-row" key={file.id}>
                          <div>
                            <strong>{file.name}</strong>
                            <small>{formatBytes(file.byteSize)} · {mimeType} · {file.uploadedBy || 'Unknown'} · {formatDateTime(file.createdAt)}</small>
                          </div>
                          <div className="enterprise-actions">
                            {canPreviewMime(mimeType) && (
                              <button type="button" className="enterprise-button" onClick={() => setPreview({ fileId: Number(file.id), name: String(file.name), mimeType })}>Preview</button>
                            )}
                            <button type="button" className="enterprise-button" onClick={() => void handleDownload(`/api/files/${file.id}/download`, String(file.name))}>
                              <Download size={13} /> Download
                            </button>
                            {canDeleteAttachment(file) && (
                              <button type="button" className="enterprise-button danger" onClick={() => void deleteAttachment(file)}>Remove</button>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
                <form className="enterprise-attachment-form" onSubmit={uploadAttachment} noValidate>
                  <label className="enterprise-field enterprise-grow">
                    <span>Attach a file to this issue</span>
                    <input
                      key={attachKey}
                      ref={attachmentInput}
                      type="file"
                      accept=".png,.jpg,.jpeg,.gif,.webp,.pdf,.xlsx,.xls,.csv,.docx,.doc,.txt"
                      disabled={attachBusy}
                    />
                  </label>
                  <button type="submit" className="enterprise-button" disabled={attachBusy}>
                    <Upload size={14} /> {attachBusy ? 'Uploading…' : 'Attach file'}
                  </button>
                </form>
                <p className="enterprise-muted">Allowed: PNG, JPG, GIF, WEBP, PDF, XLSX, XLS, CSV, DOCX, DOC, TXT · up to 25 MB. Files are private to the project team.</p>
              </section>
            </>
          )}
          <footer className="enterprise-modal-footer">
            <button type="button" className="primary-button" onClick={closeCollab}>Close</button>
          </footer>
        </Modal>
      )}

      {preview && (
        <FilePreviewDialog
          ctx={ctx}
          fileId={preview.fileId}
          name={preview.name}
          mimeType={preview.mimeType}
          onClose={() => setPreview(null)}
        />
      )}
    </section>
  );
}
