'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Plus, RefreshCw, Trash2 } from 'lucide-react';
import { Alert, HistoryList, Modal, RISK_STATUSES, formatDateOnly, isManagerRole, isOverdue, labelValue, toneClass } from './shared';
import type { EnterpriseContext, Row } from './shared';

const PROBABILITIES = ['low', 'medium', 'high'];
const IMPACTS = ['low', 'medium', 'high', 'critical'];
const SEVERITIES = ['low', 'medium', 'high', 'critical'];
const PROBABILITY_WEIGHT: Record<string, number> = { low: 1, medium: 2, high: 3 };
const IMPACT_WEIGHT: Record<string, number> = { low: 1, medium: 2, high: 3, critical: 4 };

function scoreOf(probability: string, impact: string) {
  const score = (PROBABILITY_WEIGHT[probability] ?? 2) * (IMPACT_WEIGHT[impact] ?? 2);
  const severity = score >= 9 ? 'critical' : score >= 6 ? 'high' : score >= 3 ? 'medium' : 'low';
  return { score, severity };
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

type RiskForm = {
  projectId: string;
  title: string;
  category: string;
  description: string;
  probability: string;
  impact: string;
  ownerId: string;
  dueDate: string;
  status: string;
  mitigation: string;
};

function blankForm(ctx: EnterpriseContext): RiskForm {
  return {
    projectId: ctx.projects[0] ? String(ctx.projects[0].id) : '',
    title: '',
    category: 'general',
    description: '',
    probability: 'medium',
    impact: 'medium',
    ownerId: '',
    dueDate: '',
    status: 'open',
    mitigation: '',
  };
}

function formFromRow(row: Row): RiskForm {
  return {
    projectId: String(row.projectId ?? ''),
    title: String(row.title ?? ''),
    category: String(row.category ?? 'general'),
    description: String(row.description ?? ''),
    probability: String(row.probability ?? 'medium'),
    impact: String(row.impact ?? 'medium'),
    ownerId: row.ownerId ? String(row.ownerId) : '',
    dueDate: formatDateOnly(row.dueDate),
    status: String(row.status ?? 'open'),
    mitigation: String(row.mitigation ?? ''),
  };
}

export default function RisksModule({ ctx }: { ctx: EnterpriseContext }) {
  const manager = isManagerRole(ctx.role) || ctx.role === 'super_admin';
  const [risks, setRisks] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [severityFilter, setSeverityFilter] = useState('all');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const [form, setForm] = useState<RiskForm | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [historyFor, setHistoryFor] = useState<Row | null>(null);
  const [history, setHistory] = useState<Row[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const historyRequest = useRef(0);

  const load = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    setError(null);
    try {
      const rows = await ctx.api<Row[]>('/api/risks');
      setRisks(Array.isArray(rows) ? rows : []);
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

  const score = form ? scoreOf(form.probability, form.impact) : null;

  function openCreate() {
    setEditing(null);
    setForm(blankForm(ctx));
    setFormError(null);
    setFormOpen(true);
  }

  function openEdit(row: Row) {
    setEditing(row);
    setForm(formFromRow(row));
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

  async function submitRisk(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form) return;
    const title = form.title.trim();
    const category = form.category.trim();
    if (title.length < 2) { setFormError('Risk title must be at least 2 characters.'); return; }
    if (!category) { setFormError('Category is required.'); return; }
    if (!editing && !form.projectId) { setFormError('Choose a project for this risk.'); return; }
    const payload = {
      title,
      description: form.description.trim() ? form.description.trim() : null,
      category,
      probability: form.probability,
      impact: form.impact,
      ownerId: form.ownerId ? Number(form.ownerId) : null,
      mitigation: form.mitigation.trim() ? form.mitigation.trim() : null,
      dueDate: form.dueDate || null,
      status: form.status,
    };
    setSaving(true);
    setFormError(null);
    setNotice(null);
    try {
      if (editing) {
        const updated = await ctx.api<Row>(`/api/risks/${editing.id}`, { method: 'PATCH', body: payload });
        setRisks((items) => [updated, ...items.filter((item) => item.id !== updated.id)]);
        setNotice(`Risk "${updated.title}" updated.`);
      } else {
        const created = await ctx.api<Row>('/api/risks', { method: 'POST', body: { ...payload, projectId: Number(form.projectId) } });
        setRisks((items) => [created, ...items]);
        setNotice(`Risk "${created.title}" registered.`);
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

  async function changeStatus(row: Row, status: string) {
    setBusyId(row.id);
    setError(null);
    setNotice(null);
    try {
      const updated = await ctx.api<Row>(`/api/risks/${row.id}`, { method: 'PATCH', body: { status } });
      setRisks((items) => [updated, ...items.filter((item) => item.id !== updated.id)]);
      setNotice(`Risk status changed to ${labelValue(status)}.`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(row: Row) {
    if (!window.confirm(`Delete risk "${row.title}"? Its history will also be removed.`)) return;
    setBusyId(row.id);
    setError(null);
    setNotice(null);
    try {
      await ctx.api(`/api/risks/${row.id}`, { method: 'DELETE' });
      setRisks((items) => items.filter((item) => item.id !== row.id));
      setNotice(`Risk "${row.title}" deleted.`);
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
      const entries = await ctx.api<Row[]>(`/api/risks/${row.id}/history`);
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

  const stats = useMemo(() => {
    let open = 0;
    let severe = 0;
    let overdue = 0;
    for (const row of risks) {
      if (row.status === 'open') open += 1;
      if (row.severity === 'high' || row.severity === 'critical') severe += 1;
      if (isOverdue(row.dueDate, String(row.status ?? ''))) overdue += 1;
    }
    return { total: risks.length, open, severe, overdue };
  }, [risks]);

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    return risks.filter((row) => {
      if (projectFilter !== 'all' && String(row.projectId) !== projectFilter) return false;
      if (statusFilter !== 'all' && row.status !== statusFilter) return false;
      if (severityFilter !== 'all' && row.severity !== severityFilter) return false;
      if (!query) return true;
      return [row.title, row.category, row.description, row.ownerName, row.projectName, row.mitigation, row.status]
        .some((value) => String(value ?? '').toLowerCase().includes(query));
    });
  }, [risks, projectFilter, statusFilter, severityFilter, search]);

  const filtersActive = search.trim() !== '' || projectFilter !== 'all' || statusFilter !== 'all' || severityFilter !== 'all';

  return (
    <section className="enterprise-module">
      <div className="enterprise-module-head">
        <div>
          <p className="enterprise-eyebrow">Risk register</p>
          <h2>Risks</h2>
          <p>Register project risks, score them by probability and impact, assign a responsible person, and track mitigation through to closure.</p>
        </div>
        <div className="enterprise-actions">
          <button type="button" className="enterprise-button" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={14} /> Refresh
          </button>
          {manager && (
            <button type="button" className="primary-button" onClick={openCreate} disabled={!ctx.projects.length}>
              <Plus size={15} /> New risk
            </button>
          )}
        </div>
      </div>

      {error && <Alert tone="error" onDismiss={() => setError(null)}>{error}</Alert>}
      {notice && <Alert tone="success" onDismiss={() => setNotice(null)}>{notice}</Alert>}
      {!manager && <p className="enterprise-note">You have view-only access to risks for projects you can access. Workspace administrators and project managers maintain the register.</p>}

      <div className="enterprise-stats">
        <article className="enterprise-stat"><span>Total risks</span><strong>{stats.total}</strong><small>In your scope</small></article>
        <article className="enterprise-stat"><span>Open</span><strong>{stats.open}</strong><small>Awaiting mitigation</small></article>
        <article className="enterprise-stat"><span>High &amp; critical</span><strong>{stats.severe}</strong><small>Score 6 or higher</small></article>
        <article className="enterprise-stat"><span>Overdue</span><strong>{stats.overdue}</strong><small>Past due date</small></article>
      </div>

      <div className="enterprise-filter-bar panel">
        <label className="enterprise-field enterprise-grow">
          <span>Search</span>
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Title, category, owner, project…" />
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
            {RISK_STATUSES.map((status) => <option key={status} value={status}>{labelValue(status)}</option>)}
          </select>
        </label>
        <label className="enterprise-field">
          <span>Severity</span>
          <select value={severityFilter} onChange={(event) => setSeverityFilter(event.target.value)}>
            <option value="all">All severities</option>
            {SEVERITIES.map((severity) => <option key={severity} value={severity}>{labelValue(severity)}</option>)}
          </select>
        </label>
        {filtersActive && (
          <button type="button" className="enterprise-button" onClick={() => { setSearch(''); setProjectFilter('all'); setStatusFilter('all'); setSeverityFilter('all'); }}>
            Clear
          </button>
        )}
      </div>

      {loading ? (
        <p className="enterprise-muted">Loading risks…</p>
      ) : error && risks.length === 0 ? null : risks.length === 0 ? (
        <div className="enterprise-empty">
          <strong>No risks registered yet</strong>
          <span>{manager ? 'Use “New risk” to register the first risk for one of your projects.' : 'Risks added by project managers will appear here.'}</span>
        </div>
      ) : visible.length === 0 ? (
        <div className="enterprise-empty">
          <strong>No risks match these filters</strong>
          <span>Adjust or clear the search and filters to see more risks.</span>
        </div>
      ) : (
        <div className="enterprise-records">
          {visible.map((row) => {
            const overdue = isOverdue(row.dueDate, String(row.status ?? ''));
            return (
              <article className="enterprise-record" key={row.id}>
                <div className="enterprise-record-main">
                  <div className="enterprise-record-title">
                    <span className={`enterprise-score ${toneClass(row.severity)}`} title="Risk score">{row.riskScore}</span>
                    <div>
                      <h3>{row.title}</h3>
                      <div className="enterprise-badge-row">
                        <span className={`enterprise-badge ${toneClass(row.severity)}`}>{labelValue(row.severity)} severity</span>
                        <span className={`enterprise-badge ${toneClass(row.status)}`}>{labelValue(row.status)}</span>
                        <span className="enterprise-badge tone-neutral">{row.category}</span>
                        {overdue && <span className="enterprise-badge tone-overdue">Overdue</span>}
                      </div>
                    </div>
                  </div>
                  {row.description && <p className="enterprise-description">{row.description}</p>}
                  <dl className="enterprise-meta-grid">
                    <div><dt>Project</dt><dd>{row.projectName ?? '—'}</dd></div>
                    <div><dt>Probability × impact</dt><dd>{labelValue(row.probability)} × {labelValue(row.impact)}</dd></div>
                    <div><dt>Responsible person</dt><dd>{row.ownerName || 'Unassigned'}</dd></div>
                    <div><dt>Due date</dt><dd className={overdue ? 'overdue-text' : ''}>{row.dueDate ? formatDateOnly(row.dueDate) : 'No due date'}</dd></div>
                  </dl>
                  {row.mitigation && (
                    <div className="enterprise-callout">
                      <b>Mitigation plan</b>
                      <p>{row.mitigation}</p>
                    </div>
                  )}
                </div>
                <div className="enterprise-actions enterprise-actions-col">
                  {manager && (
                    <label className="enterprise-inline-select">
                      <span>Status</span>
                      <select value={row.status} disabled={busyId === row.id} onChange={(event) => void changeStatus(row, event.target.value)}>
                        {RISK_STATUSES.map((status) => <option key={status} value={status}>{labelValue(status)}</option>)}
                      </select>
                    </label>
                  )}
                  {manager && <button type="button" className="enterprise-button" onClick={() => openEdit(row)}>Edit</button>}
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
        <Modal title={editing ? `Edit risk · ${editing.title}` : 'Register a risk'} onClose={closeForm} wide>
          <form className="enterprise-form-grid" onSubmit={submitRisk} noValidate>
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
              <input value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} maxLength={200} placeholder="Describe the risk in a short phrase" disabled={saving} />
            </label>
            <label className="enterprise-field">
              <span>Category *</span>
              <input value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} maxLength={80} list="risk-category-options" disabled={saving} />
            </label>
            <label className="enterprise-field">
              <span>Status</span>
              <select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })} disabled={saving}>
                {RISK_STATUSES.map((status) => <option key={status} value={status}>{labelValue(status)}</option>)}
              </select>
            </label>
            <label className="enterprise-field">
              <span>Probability</span>
              <select value={form.probability} onChange={(event) => setForm({ ...form, probability: event.target.value })} disabled={saving}>
                {PROBABILITIES.map((value) => <option key={value} value={value}>{labelValue(value)}</option>)}
              </select>
            </label>
            <label className="enterprise-field">
              <span>Impact</span>
              <select value={form.impact} onChange={(event) => setForm({ ...form, impact: event.target.value })} disabled={saving}>
                {IMPACTS.map((value) => <option key={value} value={value}>{labelValue(value)}</option>)}
              </select>
            </label>
            <label className="enterprise-field">
              <span>Responsible person</span>
              <select value={form.ownerId} onChange={(event) => setForm({ ...form, ownerId: event.target.value })} disabled={saving}>
                <option value="">Unassigned</option>
                {ctx.employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.fullName}{employee.designation ? ` · ${employee.designation}` : ''}</option>)}
              </select>
            </label>
            <label className="enterprise-field">
              <span>Due date</span>
              <input type="date" value={form.dueDate} onChange={(event) => setForm({ ...form, dueDate: event.target.value })} disabled={saving} />
            </label>
            {score && (
              <div className="enterprise-form-wide enterprise-score-preview">
                <div>
                  <span>Calculated risk score</span>
                  <small>Score = probability (1–3) × impact (1–4). Severity is derived automatically.</small>
                </div>
                <strong className={toneClass(score.severity)}>{score.score} · {labelValue(score.severity)}</strong>
              </div>
            )}
            <label className="enterprise-field enterprise-form-wide">
              <span>Description</span>
              <textarea value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} rows={3} maxLength={12000} placeholder="What could happen, and where?" disabled={saving} />
            </label>
            <label className="enterprise-field enterprise-form-wide">
              <span>Mitigation plan</span>
              <textarea value={form.mitigation} onChange={(event) => setForm({ ...form, mitigation: event.target.value })} rows={3} maxLength={12000} placeholder="Actions, owner, and contingency plan" disabled={saving} />
            </label>
            <datalist id="risk-category-options">
              {['general', 'schedule', 'budget', 'scope', 'resource', 'technical', 'compliance', 'vendor', 'quality'].map((category) => <option key={category} value={category} />)}
            </datalist>
            <div className="enterprise-form-wide enterprise-modal-footer">
              <button type="button" className="enterprise-button" onClick={closeForm} disabled={saving}>Cancel</button>
              <button type="submit" className="primary-button" disabled={saving}>{saving ? 'Saving…' : editing ? 'Save changes' : 'Register risk'}</button>
            </div>
          </form>
        </Modal>
      )}

      {historyFor && (
        <Modal title={`Risk history · ${historyFor.title}`} onClose={closeHistory} wide>
          {historyLoading ? <p className="enterprise-muted">Loading history…</p> : historyError ? <Alert tone="error">{historyError}</Alert> : <HistoryList entries={history} />}
          <footer className="enterprise-modal-footer">
            <button type="button" className="primary-button" onClick={closeHistory}>Close</button>
          </footer>
        </Modal>
      )}
    </section>
  );
}
