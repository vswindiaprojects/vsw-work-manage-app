'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Plus, RefreshCw, Trash2, Upload } from 'lucide-react';
import {
  Alert,
  CHOICE_TYPES,
  FIELD_TYPES,
  FIELD_TYPE_LABELS,
  Modal,
  formatDateOnly,
  formatDateTime,
  isManagerRole,
  isOverdue,
  labelValue,
  toneClass,
} from './shared';
import type { EnterpriseContext, FieldDef, FieldType, Row } from './shared';

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

function parseOptions(text: string) {
  const seen = new Set<string>();
  const options: string[] = [];
  for (const part of text.split(/[\n,]+/)) {
    const value = part.trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    options.push(value);
  }
  return options;
}

function formatAnswer(field: FieldDef, value: unknown, fileNames: Record<string, string>) {
  if (value === undefined || value === null || value === '') return '—';
  if (field.type === 'checkbox' && Array.isArray(value)) return value.length ? value.map(String).join(', ') : '—';
  if (field.type === 'file') return fileNames[String(value)] ?? `File #${String(value)}`;
  return String(value);
}

type BuilderField = { uid: string; key: string; label: string; type: FieldType; required: boolean; optionsText: string };
type HistoryState = { open: boolean; loading: boolean; error: string | null; entries: Row[] };

const ACCEPT_ATTR = '.png,.jpg,.jpeg,.gif,.webp,.pdf,.xlsx,.xls,.csv,.docx,.doc,.txt';
const REVIEW_STATUSES = ['reviewing', 'accepted', 'rejected'];

export default function FormsModule({ ctx }: { ctx: EnterpriseContext }) {
  const manager = isManagerRole(ctx.role);
  const [forms, setForms] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [search, setSearch] = useState('');

  // Builder
  const [builderOpen, setBuilderOpen] = useState(false);
  const [builderMode, setBuilderMode] = useState<'create' | 'edit'>('create');
  const [editingForm, setEditingForm] = useState<Row | null>(null);
  const [builderName, setBuilderName] = useState('');
  const [builderDescription, setBuilderDescription] = useState('');
  const [builderFields, setBuilderFields] = useState<BuilderField[]>([]);
  const [builderError, setBuilderError] = useState<string | null>(null);
  const [savingForm, setSavingForm] = useState(false);
  const fieldCounter = useRef(1);
  const uidCounter = useRef(0);

  // Assignments
  const [assignForm, setAssignForm] = useState<Row | null>(null);
  const [assignments, setAssignments] = useState<Row[]>([]);
  const [assignLoading, setAssignLoading] = useState(false);
  const [assignError, setAssignError] = useState<string | null>(null);
  const [assignNotice, setAssignNotice] = useState<string | null>(null);
  const [assignProjectId, setAssignProjectId] = useState('');
  const [assignEmployeeIds, setAssignEmployeeIds] = useState<number[]>([]);
  const [assignDueDate, setAssignDueDate] = useState('');
  const [assignBusy, setAssignBusy] = useState(false);

  // Submissions
  const [submissionsForm, setSubmissionsForm] = useState<Row | null>(null);
  const [submissions, setSubmissions] = useState<Row[]>([]);
  const [submissionsLoading, setSubmissionsLoading] = useState(false);
  const [submissionsError, setSubmissionsError] = useState<string | null>(null);
  const [submissionsNotice, setSubmissionsNotice] = useState<string | null>(null);
  const [reviewBusy, setReviewBusy] = useState<number | null>(null);
  const [historyMap, setHistoryMap] = useState<Record<number, HistoryState>>({});
  const submissionsRequest = useRef(0);

  // Fill form
  const [fillForm, setFillForm] = useState<Row | null>(null);
  const [fillValues, setFillValues] = useState<Record<string, any>>({});
  const [fillFileNames, setFillFileNames] = useState<Record<string, string>>({});
  const [fillProjectId, setFillProjectId] = useState('');
  const [fillUploading, setFillUploading] = useState<string | null>(null);
  const fillUploadingRef = useRef(false);
  const [fillSubmitting, setFillSubmitting] = useState(false);
  const [fillError, setFillError] = useState<string | null>(null);

  const load = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    setError(null);
    try {
      const rows = await ctx.api<Row[]>('/api/forms');
      setForms(Array.isArray(rows) ? rows : []);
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

  /* ------------------------------ Builder ------------------------------ */

  function nextUid() {
    uidCounter.current += 1;
    return `bf-${uidCounter.current}`;
  }

  function openCreateForm() {
    fieldCounter.current = 1;
    uidCounter.current = 0;
    const uid = nextUid();
    const key = `field_${fieldCounter.current++}`;
    setBuilderMode('create');
    setEditingForm(null);
    setBuilderName('');
    setBuilderDescription('');
    setBuilderFields([{ uid, key, label: '', type: 'text', required: false, optionsText: '' }]);
    setBuilderError(null);
    setBuilderOpen(true);
  }

  function openEditForm(row: Row) {
    const fields: FieldDef[] = Array.isArray(row.fields) ? row.fields : [];
    let maxNumber = 0;
    for (const field of fields) {
      const match = /^field_(\d+)$/.exec(String(field.key));
      if (match) maxNumber = Math.max(maxNumber, Number(match[1]));
    }
    fieldCounter.current = maxNumber + 1;
    uidCounter.current = 0;
    setBuilderMode('edit');
    setEditingForm(row);
    setBuilderName(String(row.name ?? ''));
    setBuilderDescription(String(row.description ?? ''));
    setBuilderFields(fields.map((field) => ({
      uid: nextUid(),
      key: String(field.key),
      label: String(field.label ?? ''),
      type: (FIELD_TYPES.includes(field.type) ? field.type : 'text') as FieldType,
      required: Boolean(field.required),
      optionsText: Array.isArray(field.options) ? field.options.join(', ') : '',
    })));
    setBuilderError(null);
    setBuilderOpen(true);
  }

  function closeBuilder() {
    if (savingForm) return;
    setBuilderOpen(false);
    setEditingForm(null);
    setBuilderError(null);
  }

  function addField() {
    setBuilderFields((items) => {
      if (items.length >= 100) return items;
      const uid = nextUid();
      const key = `field_${fieldCounter.current++}`;
      return [...items, { uid, key, label: '', type: 'text', required: false, optionsText: '' }];
    });
  }

  function updateField(uid: string, patch: Partial<BuilderField>) {
    setBuilderFields((items) => items.map((item) => (item.uid === uid ? { ...item, ...patch } : item)));
  }

  function removeField(uid: string) {
    setBuilderFields((items) => items.filter((item) => item.uid !== uid));
  }

  function moveField(index: number, direction: number) {
    setBuilderFields((items) => {
      const target = index + direction;
      if (target < 0 || target >= items.length) return items;
      const next = [...items];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  async function submitBuilder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = builderName.trim();
    if (name.length < 2) { setBuilderError('Form name must be at least 2 characters.'); return; }
    if (builderFields.length === 0) { setBuilderError('Add at least one field to the form.'); return; }
    if (builderFields.length > 100) { setBuilderError('A form can have at most 100 fields.'); return; }
    if (name.length > 180) { setBuilderError('Form name must be 180 characters or fewer.'); return; }
    if (builderDescription.trim().length > 12000) { setBuilderError('Description must be 12,000 characters or fewer.'); return; }
    const fields: FieldDef[] = [];
    for (let index = 0; index < builderFields.length; index += 1) {
      const item = builderFields[index];
      const label = item.label.trim();
      if (!label) { setBuilderError(`Field ${index + 1} needs a label.`); return; }
      if (label.length > 160) { setBuilderError(`Field ${index + 1} label must be 160 characters or fewer.`); return; }
      if (CHOICE_TYPES.has(item.type)) {
        const options = parseOptions(item.optionsText);
        if (options.length === 0) { setBuilderError(`"${label}" needs at least one option (separate options with commas).`); return; }
        if (options.length > 100) { setBuilderError(`"${label}" can have at most 100 options.`); return; }
        if (options.some((option) => option.length > 120)) { setBuilderError(`Each option for "${label}" must be 120 characters or fewer.`); return; }
        fields.push({ key: item.key, label, type: item.type, required: item.required, options });
      } else {
        fields.push({ key: item.key, label, type: item.type, required: item.required });
      }
    }
    if (new Set(fields.map((field) => field.key)).size !== fields.length) { setBuilderError('Field keys must be unique.'); return; }
    setSavingForm(true);
    setBuilderError(null);
    setNotice(null);
    try {
      const payload = { name, description: builderDescription.trim() ? builderDescription.trim() : null, fields };
      if (builderMode === 'edit' && editingForm) {
        const updated = await ctx.api<Row>(`/api/forms/${editingForm.id}`, { method: 'PATCH', body: payload });
        setForms((items) => [updated, ...items.filter((item) => item.id !== updated.id)]);
        setNotice(`Form "${updated.name}" updated.`);
      } else {
        const created = await ctx.api<Row>('/api/forms', { method: 'POST', body: payload });
        setForms((items) => [created, ...items]);
        setNotice(`Form "${created.name}" created.`);
      }
      setBuilderOpen(false);
      setEditingForm(null);
    } catch (err) {
      setBuilderError(errorMessage(err));
    } finally {
      setSavingForm(false);
    }
  }

  async function toggleActive(row: Row) {
    setBusyId(row.id);
    setError(null);
    setNotice(null);
    try {
      const updated = await ctx.api<Row>(`/api/forms/${row.id}`, { method: 'PATCH', body: { isActive: !row.isActive } });
      setForms((items) => [updated, ...items.filter((item) => item.id !== updated.id)]);
      setNotice(`Form "${updated.name}" ${updated.isActive ? 'activated' : 'deactivated'}.`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteForm(row: Row) {
    if (!window.confirm(`Delete form "${row.name}"? Its assignments and submissions will also be removed.`)) return;
    setBusyId(row.id);
    setError(null);
    setNotice(null);
    try {
      await ctx.api(`/api/forms/${row.id}`, { method: 'DELETE' });
      setForms((items) => items.filter((item) => item.id !== row.id));
      setNotice(`Form "${row.name}" deleted.`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  /* ----------------------------- Assignments ----------------------------- */

  async function reloadAssignments(formId: number) {
    try {
      const rows = await ctx.api<Row[]>(`/api/forms/${formId}/assignments`);
      const list = Array.isArray(rows) ? rows : [];
      setAssignments(list);
      setForms((items) => items.map((item) => (item.id === formId ? { ...item, assignmentCount: list.length } : item)));
      return list;
    } catch (err) {
      setAssignError(errorMessage(err));
      return null;
    }
  }

  async function openAssignments(row: Row) {
    setAssignForm(row);
    setAssignments([]);
    setAssignError(null);
    setAssignNotice(null);
    setAssignProjectId('');
    setAssignEmployeeIds([]);
    setAssignDueDate('');
    setAssignLoading(true);
    await reloadAssignments(row.id);
    setAssignLoading(false);
  }

  function toggleEmployee(employeeId: number) {
    setAssignEmployeeIds((ids) => (ids.includes(employeeId) ? ids.filter((id) => id !== employeeId) : [...ids, employeeId]));
  }

  async function addAssignment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!assignForm) return;
    const formId = assignForm.id;
    if (!assignProjectId && assignEmployeeIds.length === 0) {
      setAssignError('Choose a project or at least one employee.');
      return;
    }
    setAssignBusy(true);
    setAssignError(null);
    setAssignNotice(null);
    try {
      const result = await ctx.api<{ created: number; updated: number; skipped: number }>(`/api/forms/${formId}/assignments`, {
        method: 'POST',
        body: { projectId: assignProjectId ? Number(assignProjectId) : null, employeeIds: assignEmployeeIds, dueDate: assignDueDate || null },
      });
      setAssignNotice(`Assignments saved: ${result.created} added, ${result.updated} updated, ${result.skipped} already existed.`);
      setAssignEmployeeIds([]);
      await reloadAssignments(formId);
    } catch (err) {
      setAssignError(errorMessage(err));
    } finally {
      setAssignBusy(false);
    }
  }

  async function removeAssignment(assignment: Row) {
    if (!assignForm) return;
    const formId = assignForm.id;
    if (!window.confirm('Remove this form assignment?')) return;
    setAssignBusy(true);
    setAssignError(null);
    setAssignNotice(null);
    try {
      await ctx.api(`/api/forms/${formId}/assignments/${assignment.id}`, { method: 'DELETE' });
      await reloadAssignments(formId);
      setAssignNotice('Assignment removed.');
    } catch (err) {
      setAssignError(errorMessage(err));
    } finally {
      setAssignBusy(false);
    }
  }

  /* ----------------------------- Submissions ----------------------------- */

  function changeSubmissionCount(formId: number, delta: number) {
    setForms((items) => items.map((item) => (item.id === formId ? { ...item, submissionCount: Math.max(0, Number(item.submissionCount ?? 0) + delta) } : item)));
    setSubmissionsForm((current) => (current && current.id === formId ? { ...current, submissionCount: Math.max(0, Number(current.submissionCount ?? 0) + delta) } : current));
  }

  function closeSubmissions() {
    submissionsRequest.current += 1;
    setSubmissionsForm(null);
    setSubmissionsLoading(false);
  }

  async function openSubmissions(row: Row) {
    const requestId = submissionsRequest.current + 1;
    submissionsRequest.current = requestId;
    setSubmissionsForm(row);
    setSubmissions([]);
    setSubmissionsError(null);
    setSubmissionsNotice(null);
    setHistoryMap({});
    setSubmissionsLoading(true);
    try {
      const rows = await ctx.api<Row[]>(`/api/forms/${row.id}/submissions`);
      if (requestId !== submissionsRequest.current) return;
      setSubmissions(Array.isArray(rows) ? rows : []);
    } catch (err) {
      if (requestId !== submissionsRequest.current) return;
      setSubmissionsError(errorMessage(err));
    } finally {
      if (requestId === submissionsRequest.current) setSubmissionsLoading(false);
    }
  }

  async function fetchSubmissionHistory(formId: number, submissionId: number) {
    setHistoryMap((map) => ({
      ...map,
      [submissionId]: { open: true, loading: true, error: null, entries: map[submissionId]?.entries ?? [] },
    }));
    try {
      const entries = await ctx.api<Row[]>(`/api/forms/${formId}/submissions/${submissionId}/history`);
      setHistoryMap((map) => ({
        ...map,
        [submissionId]: { open: true, loading: false, error: null, entries: Array.isArray(entries) ? entries : [] },
      }));
    } catch (err) {
      setHistoryMap((map) => ({
        ...map,
        [submissionId]: { open: true, loading: false, error: errorMessage(err), entries: [] },
      }));
    }
  }

  function toggleSubmissionHistory(submissionId: number) {
    if (!submissionsForm) return;
    if (historyMap[submissionId]?.open) {
      setHistoryMap((map) => ({ ...map, [submissionId]: { ...map[submissionId], open: false } }));
      return;
    }
    void fetchSubmissionHistory(submissionsForm.id, submissionId);
  }

  async function reviewSubmission(submission: Row, status: string) {
    if (!submissionsForm) return;
    const formId = submissionsForm.id;
    setReviewBusy(submission.id);
    setSubmissionsError(null);
    setSubmissionsNotice(null);
    try {
      const updated = await ctx.api<Row>(`/api/forms/${formId}/submissions/${submission.id}`, { method: 'PATCH', body: { status } });
      setSubmissions((items) => items.map((item) => (item.id === updated.id ? updated : item)));
      setSubmissionsNotice(`Submission #${updated.id} marked as ${labelValue(updated.status).toLowerCase()}.`);
      if (historyMap[submission.id]?.open) void fetchSubmissionHistory(formId, submission.id);
    } catch (err) {
      setSubmissionsError(errorMessage(err));
    } finally {
      setReviewBusy(null);
    }
  }

  async function deleteSubmission(submission: Row) {
    if (!submissionsForm) return;
    const formId = submissionsForm.id;
    if (!window.confirm(`Delete submission #${submission.id} from ${submission.submittedByName}? This cannot be undone.`)) return;
    setReviewBusy(submission.id);
    setSubmissionsError(null);
    setSubmissionsNotice(null);
    try {
      await ctx.api(`/api/forms/${formId}/submissions/${submission.id}`, { method: 'DELETE' });
      setSubmissions((items) => items.filter((item) => item.id !== submission.id));
      setHistoryMap((map) => {
        const next = { ...map };
        delete next[submission.id];
        return next;
      });
      changeSubmissionCount(formId, -1);
      setSubmissionsNotice(`Submission #${submission.id} deleted.`);
    } catch (err) {
      setSubmissionsError(errorMessage(err));
    } finally {
      setReviewBusy(null);
    }
  }

  async function exportSubmissions(row: Row, format: 'xlsx' | 'pdf' | 'csv') {
    const inSubmissions = submissionsForm?.id === row.id;
    if (inSubmissions) setSubmissionsError(null);
    else setError(null);
    try {
      await ctx.downloadUrl(`/api/forms/${row.id}/submissions/export?format=${format}`, `form-${row.id}-submissions.${format}`);
    } catch (err) {
      if (inSubmissions) setSubmissionsError(errorMessage(err));
      else setError(errorMessage(err));
    }
  }

  /* ------------------------------ Fill form ------------------------------ */

  function openFill(row: Row) {
    setFillForm(row);
    setFillValues({});
    setFillFileNames({});
    setFillError(null);
    setFillProjectId(ctx.projects[0] ? String(ctx.projects[0].id) : '');
  }

  function closeFill() {
    if (fillSubmitting || fillUploading !== null) return;
    setFillForm(null);
    setFillError(null);
  }

  function clearFillValue(key: string) {
    setFillValues((values) => {
      const next = { ...values };
      delete next[key];
      return next;
    });
  }

  async function uploadFillFile(field: FieldDef, file: File) {
    if (fillUploadingRef.current) return;
    if (!fillProjectId) {
      setFillError('Choose a project for uploaded files first.');
      return;
    }
    fillUploadingRef.current = true;
    setFillUploading(field.key);
    setFillError(null);
    try {
      const body = new FormData();
      body.append('file', file);
      const created = await ctx.api<Row>(`/api/files/projects/${fillProjectId}`, { method: 'POST', body });
      setFillValues((values) => ({ ...values, [field.key]: created.id }));
      setFillFileNames((names) => ({ ...names, [field.key]: String(created.name) }));
    } catch (err) {
      setFillError(errorMessage(err));
    } finally {
      fillUploadingRef.current = false;
      setFillUploading(null);
    }
  }

  async function submitFill(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!fillForm) return;
    const fields: FieldDef[] = Array.isArray(fillForm.fields) ? fillForm.fields : [];
    if (fillUploading) { setFillError('Wait for the file upload to finish.'); return; }
    const values: Record<string, unknown> = {};
    const problems: string[] = [];
    for (const field of fields) {
      const raw = fillValues[field.key];
      const blank = raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '') || (Array.isArray(raw) && raw.length === 0);
      if (blank) {
        if (field.required) problems.push(`${field.label} is required.`);
        continue;
      }
      if (field.type === 'number') {
        const parsed = Number(typeof raw === 'string' ? raw.trim() : raw);
        if (!Number.isFinite(parsed)) { problems.push(`${field.label} must be a number.`); continue; }
        values[field.key] = parsed;
      } else if (field.type === 'email') {
        const text = String(raw).trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) { problems.push(`${field.label} must be a valid email address.`); continue; }
        values[field.key] = text;
      } else if (field.type === 'date') {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(raw))) { problems.push(`${field.label} must be a valid date.`); continue; }
        values[field.key] = String(raw);
      } else if (field.type === 'checkbox') {
        values[field.key] = Array.isArray(raw) ? raw.map(String) : [];
      } else if (field.type === 'file') {
        const fileId = Number(raw);
        if (!Number.isSafeInteger(fileId) || fileId < 1) { problems.push(`${field.label} must reference an uploaded file.`); continue; }
        values[field.key] = fileId;
      } else {
        values[field.key] = String(raw).trim();
      }
    }
    if (problems.length) {
      setFillError(problems.join(' '));
      return;
    }
    setFillSubmitting(true);
    setFillError(null);
    setNotice(null);
    try {
      const created = await ctx.api<Row>(`/api/forms/${fillForm.id}/submissions`, { method: 'POST', body: { values } });
      setNotice(`Submission #${created.id} saved.`);
      if (manager) changeSubmissionCount(fillForm.id, 1);
      setFillForm(null);
    } catch (err) {
      setFillError(errorMessage(err));
    } finally {
      setFillSubmitting(false);
    }
  }

  function renderFillField(field: FieldDef) {
    const value = fillValues[field.key];
    const label = <span>{field.label}{field.required ? ' *' : ''}</span>;

    if (field.type === 'dropdown') {
      return (
        <label className="enterprise-field">
          {label}
          <select value={typeof value === 'string' ? value : ''} onChange={(event) => setFillValues((values) => ({ ...values, [field.key]: event.target.value }))} disabled={fillSubmitting}>
            <option value="">Select an option…</option>
            {(field.options ?? []).map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
        </label>
      );
    }

    if (field.type === 'radio') {
      return (
        <fieldset className="enterprise-field enterprise-fieldset">
          <legend>{field.label}{field.required ? ' *' : ''}</legend>
          <div className="choice-options">
            {(field.options ?? []).map((option) => (
              <label key={option}>
                <input
                  type="radio"
                  name={`fill-${fillForm?.id ?? 'form'}-${field.key}`}
                  checked={value === option}
                  onChange={() => setFillValues((values) => ({ ...values, [field.key]: option }))}
                  disabled={fillSubmitting}
                />
                {option}
              </label>
            ))}
            {!field.required && value !== undefined && value !== '' && (
              <button type="button" className="enterprise-button" onClick={() => clearFillValue(field.key)} disabled={fillSubmitting}>Clear</button>
            )}
          </div>
        </fieldset>
      );
    }

    if (field.type === 'checkbox') {
      const selected: string[] = Array.isArray(value) ? value : [];
      return (
        <fieldset className="enterprise-field enterprise-fieldset">
          <legend>{field.label}{field.required ? ' *' : ''}</legend>
          <div className="choice-options">
            {(field.options ?? []).map((option) => {
              const checked = selected.includes(option);
              return (
                <label key={option}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => setFillValues((values) => {
                      const current: string[] = Array.isArray(values[field.key]) ? values[field.key] : [];
                      return { ...values, [field.key]: checked ? current.filter((item) => item !== option) : [...current, option] };
                    })}
                    disabled={fillSubmitting}
                  />
                  {option}
                </label>
              );
            })}
          </div>
        </fieldset>
      );
    }

    if (field.type === 'file') {
      const fileId = value === undefined || value === null || value === '' ? 0 : Number(value);
      const fileName = fillFileNames[field.key];
      const uploading = fillUploading === field.key;
      return (
        <div className="enterprise-field">
          {label}
          {fileId > 0 && (
            <div className="enterprise-upload-done">
              <span>Uploaded: <b>{fileName || `File #${fileId}`}</b></span>
              <button
                type="button"
                className="enterprise-button danger"
                onClick={() => { clearFillValue(field.key); setFillFileNames((names) => { const next = { ...names }; delete next[field.key]; return next; }); }}
                disabled={fillSubmitting || uploading}
              >
                Remove
              </button>
            </div>
          )}
          <label className={`enterprise-button inline-file-button ${fillUploading !== null || fillSubmitting || !fillProjectId ? 'is-disabled' : ''}`}>
            {uploading ? 'Uploading…' : fileId > 0 ? 'Replace file' : 'Choose file'}
            <input
              type="file"
              accept={ACCEPT_ATTR}
              disabled={fillSubmitting || fillUploading !== null || !fillProjectId}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void uploadFillFile(field, file);
              }}
            />
          </label>
          <small className="enterprise-muted">Allowed: PNG, JPG, GIF, WEBP, PDF, XLSX, XLS, CSV, DOCX, DOC, TXT · up to 25 MB.</small>
          {!fillProjectId && <small className="enterprise-error-text">No project is available for uploads.</small>}
        </div>
      );
    }

    return (
      <label className="enterprise-field">
        {label}
        <input
          type={field.type === 'number' ? 'number' : field.type === 'email' ? 'email' : field.type === 'date' ? 'date' : 'text'}
          step={field.type === 'number' ? 'any' : undefined}
          value={typeof value === 'string' || typeof value === 'number' ? String(value) : ''}
          onChange={(event) => setFillValues((values) => ({ ...values, [field.key]: event.target.value }))}
          maxLength={field.type === 'text' ? 20000 : undefined}
          disabled={fillSubmitting}
        />
      </label>
    );
  }

  const query = search.trim().toLowerCase();
  const visibleForms = forms.filter((row) => !query || [row.name, row.description, row.createdByName]
    .some((value) => String(value ?? '').toLowerCase().includes(query)));

  const builderFieldsDefs: FieldDef[] = submissionsForm && Array.isArray(submissionsForm.fields) ? submissionsForm.fields : [];
  const fillFields: FieldDef[] = fillForm && Array.isArray(fillForm.fields) ? fillForm.fields : [];
  const hasFileField = fillFields.some((field) => field.type === 'file');

  return (
    <section className="enterprise-module">
      <div className="enterprise-module-head">
        <div>
          <p className="enterprise-eyebrow">{manager ? 'Form builder' : 'Assigned forms'}</p>
          <h2>{manager ? 'Forms' : 'Forms assigned to me'}</h2>
          <p>{manager
            ? 'Build dynamic forms from text, number, email, date, choice, and file fields, assign them to projects and employees, review submissions, and export real Excel, PDF, or CSV files.'
            : 'Fill in the forms assigned to you or your projects, attach files where needed, and follow the status of your submissions.'}</p>
        </div>
        <div className="enterprise-actions">
          <button type="button" className="enterprise-button" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={14} /> Refresh
          </button>
          {manager && (
            <button type="button" className="primary-button" onClick={openCreateForm}>
              <Plus size={15} /> New form
            </button>
          )}
        </div>
      </div>

      {error && <Alert tone="error" onDismiss={() => setError(null)}>{error}</Alert>}
      {notice && <Alert tone="success" onDismiss={() => setNotice(null)}>{notice}</Alert>}

      <div className="enterprise-filter-bar panel">
        <label className="enterprise-field enterprise-grow">
          <span>Search forms</span>
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Form name or description…" />
        </label>
      </div>

      {loading ? (
        <p className="enterprise-muted">Loading forms…</p>
      ) : error && forms.length === 0 ? null : forms.length === 0 ? (
        <div className="enterprise-empty">
          <strong>{manager ? 'No forms yet' : 'No forms assigned to you'}</strong>
          <span>{manager ? 'Use “New form” to open the builder and create your first form.' : 'When a project manager assigns an active form to you or your project, it will appear here.'}</span>
        </div>
      ) : visibleForms.length === 0 ? (
        <div className="enterprise-empty">
          <strong>No forms match your search</strong>
          <span>Try a different search term.</span>
        </div>
      ) : (
        <div className="enterprise-records">
          {visibleForms.map((row) => {
            const fields: FieldDef[] = Array.isArray(row.fields) ? row.fields : [];
            const active = Boolean(row.isActive);
            if (!manager) {
              const overdue = isOverdue(row.dueDate, 'open', []);
              return (
                <article className="enterprise-record" key={row.id}>
                  <div className="enterprise-record-main">
                    <div className="enterprise-record-title">
                      <span className="enterprise-file-badge">FORM</span>
                      <div>
                        <h3>{row.name}</h3>
                        <div className="enterprise-badge-row">
                          {overdue
                            ? <span className="enterprise-badge tone-overdue">Overdue · due {formatDateOnly(row.dueDate)}</span>
                            : row.dueDate
                              ? <span className="enterprise-badge tone-info">Due {formatDateOnly(row.dueDate)}</span>
                              : <span className="enterprise-badge tone-neutral">No due date</span>}
                          <span className="enterprise-badge tone-neutral">{fields.length} field{fields.length === 1 ? '' : 's'}</span>
                        </div>
                      </div>
                    </div>
                    {row.description && <p className="enterprise-description">{row.description}</p>}
                    <div className="enterprise-field-chips">
                      {fields.map((field) => (
                        <span className="enterprise-chip" key={field.key}>{field.label} · {FIELD_TYPE_LABELS[field.type] ?? field.type}{field.required ? ' *' : ''}</span>
                      ))}
                    </div>
                  </div>
                  <div className="enterprise-actions enterprise-actions-col">
                    <button type="button" className="primary-button" onClick={() => openFill(row)}>Fill form</button>
                    <button type="button" className="enterprise-button" onClick={() => void openSubmissions(row)}>My submissions</button>
                  </div>
                </article>
              );
            }
            return (
              <article className="enterprise-record" key={row.id}>
                <div className="enterprise-record-main">
                  <div className="enterprise-record-title">
                    <span className="enterprise-file-badge">FORM</span>
                    <div>
                      <h3>{row.name}</h3>
                      <div className="enterprise-badge-row">
                        <span className={`enterprise-badge ${active ? 'tone-active' : 'tone-neutral'}`}>{active ? 'Active' : 'Inactive'}</span>
                        <span className="enterprise-badge tone-neutral">{fields.length} field{fields.length === 1 ? '' : 's'}</span>
                        <span className="enterprise-badge tone-neutral">{Number(row.assignmentCount ?? 0)} assigned</span>
                        <span className={`enterprise-badge ${toneClass('info')}`}>{Number(row.submissionCount ?? 0)} submission{Number(row.submissionCount ?? 0) === 1 ? '' : 's'}</span>
                      </div>
                    </div>
                  </div>
                  {row.description && <p className="enterprise-description">{row.description}</p>}
                  <div className="enterprise-field-chips">
                    {fields.map((field) => (
                      <span className="enterprise-chip" key={field.key}>{field.label} · {FIELD_TYPE_LABELS[field.type] ?? field.type}{field.required ? ' *' : ''}</span>
                    ))}
                  </div>
                  <small>Created by {row.createdByName || 'Unknown'} · Updated {formatDateTime(row.updatedAt ?? row.createdAt)}</small>
                </div>
                <div className="enterprise-actions enterprise-actions-col">
                  {active && <button type="button" className="primary-button" onClick={() => openFill(row)}>Fill form</button>}
                  <button type="button" className="enterprise-button" onClick={() => openEditForm(row)}>Edit form</button>
                  <button type="button" className="enterprise-button" onClick={() => void openAssignments(row)}>Assign</button>
                  <button type="button" className="enterprise-button" onClick={() => void openSubmissions(row)}>Submissions ({Number(row.submissionCount ?? 0)})</button>
                  <div className="enterprise-export-row">
                    <button type="button" className="enterprise-button" onClick={() => void exportSubmissions(row, 'xlsx')}>Excel</button>
                    <button type="button" className="enterprise-button" onClick={() => void exportSubmissions(row, 'pdf')}>PDF</button>
                    <button type="button" className="enterprise-button" onClick={() => void exportSubmissions(row, 'csv')}>CSV</button>
                  </div>
                  <button type="button" className="enterprise-button" disabled={busyId === row.id} onClick={() => void toggleActive(row)}>{active ? 'Deactivate' : 'Activate'}</button>
                  <button type="button" className="enterprise-button danger" disabled={busyId === row.id} onClick={() => void handleDeleteForm(row)}>
                    <Trash2 size={14} /> Delete
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {builderOpen && (
        <Modal title={builderMode === 'edit' ? `Edit form · ${editingForm?.name ?? ''}` : 'Create a form'} onClose={closeBuilder} wide>
          <form className="enterprise-form-stack" onSubmit={submitBuilder} noValidate>
            {builderError && <Alert tone="error">{builderError}</Alert>}
            <div className="enterprise-form-grid">
              <label className="enterprise-field enterprise-span-2">
                <span>Form name *</span>
                <input value={builderName} onChange={(event) => setBuilderName(event.target.value)} maxLength={180} placeholder="e.g. Weekly site safety checklist" disabled={savingForm} />
              </label>
              <label className="enterprise-field enterprise-span-2">
                <span>Description</span>
                <textarea value={builderDescription} onChange={(event) => setBuilderDescription(event.target.value)} rows={2} maxLength={12000} placeholder="Instructions shown to people filling in this form." disabled={savingForm} />
              </label>
            </div>
            <div className="enterprise-builder">
              <div className="enterprise-builder-head">
                <div>
                  <h4>Fields ({builderFields.length})</h4>
                  <small>Each field has a label, an input type, and an optional required flag.</small>
                </div>
                <button type="button" className="enterprise-button" onClick={addField} disabled={savingForm || builderFields.length >= 100}><Plus size={14} /> Add field</button>
              </div>
              {builderFields.length === 0 && <p className="enterprise-muted">No fields yet. Add at least one field.</p>}
              {builderFields.map((item, index) => (
                <div className="enterprise-builder-row" key={item.uid}>
                  <div className="enterprise-builder-row-head">
                    <span className="enterprise-badge tone-neutral">Field {index + 1}</span>
                    <div className="enterprise-actions">
                      <button type="button" className="enterprise-button" onClick={() => moveField(index, -1)} disabled={index === 0 || savingForm} aria-label="Move field up">↑</button>
                      <button type="button" className="enterprise-button" onClick={() => moveField(index, 1)} disabled={index === builderFields.length - 1 || savingForm} aria-label="Move field down">↓</button>
                      <button type="button" className="enterprise-button danger" onClick={() => removeField(item.uid)} disabled={savingForm}><Trash2 size={13} /> Remove</button>
                    </div>
                  </div>
                  <div className="enterprise-builder-grid">
                    <label className="enterprise-field">
                      <span>Label *</span>
                      <input value={item.label} onChange={(event) => updateField(item.uid, { label: event.target.value })} maxLength={160} placeholder="Question or field label" disabled={savingForm} />
                    </label>
                    <label className="enterprise-field">
                      <span>Type</span>
                      <select value={item.type} onChange={(event) => updateField(item.uid, { type: event.target.value as FieldType })} disabled={savingForm}>
                        {FIELD_TYPES.map((type) => <option key={type} value={type}>{FIELD_TYPE_LABELS[type]}</option>)}
                      </select>
                    </label>
                    <label className="enterprise-check">
                      <input type="checkbox" checked={item.required} onChange={(event) => updateField(item.uid, { required: event.target.checked })} disabled={savingForm} />
                      <span>Required</span>
                    </label>
                  </div>
                  {CHOICE_TYPES.has(item.type) && (
                    <label className="enterprise-field">
                      <span>Options * <small>(comma-separated)</small></span>
                      <input value={item.optionsText} onChange={(event) => updateField(item.uid, { optionsText: event.target.value })} placeholder="Option one, Option two, Option three" disabled={savingForm} />
                    </label>
                  )}
                </div>
              ))}
            </div>
            {builderMode === 'edit' && <p className="enterprise-muted">Renaming or removing fields does not delete existing submissions. New answers are validated against the updated fields.</p>}
            <div className="enterprise-modal-footer">
              <button type="button" className="enterprise-button" onClick={closeBuilder} disabled={savingForm}>Cancel</button>
              <button type="submit" className="primary-button" disabled={savingForm}>{savingForm ? 'Saving…' : builderMode === 'edit' ? 'Save form' : 'Create form'}</button>
            </div>
          </form>
        </Modal>
      )}

      {assignForm && (
        <Modal title={`Assignments · ${assignForm.name}`} onClose={() => { if (!assignBusy) setAssignForm(null); }} wide>
          <form className="enterprise-form-grid" onSubmit={addAssignment} noValidate>
            {assignError && <div className="enterprise-form-wide"><Alert tone="error">{assignError}</Alert></div>}
            {assignNotice && <div className="enterprise-form-wide"><Alert tone="success" onDismiss={() => setAssignNotice(null)}>{assignNotice}</Alert></div>}
            <label className="enterprise-field">
              <span>Project (optional)</span>
              <select value={assignProjectId} onChange={(event) => setAssignProjectId(event.target.value)} disabled={assignBusy}>
                <option value="">No project</option>
                {ctx.projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
              </select>
            </label>
            <label className="enterprise-field">
              <span>Due date (optional)</span>
              <input type="date" value={assignDueDate} onChange={(event) => setAssignDueDate(event.target.value)} disabled={assignBusy} />
            </label>
            <div className="enterprise-field enterprise-form-wide">
              <span>Employees ({assignEmployeeIds.length} selected)</span>
              {ctx.employees.length === 0 ? (
                <p className="enterprise-muted">No active employees are available in this workspace.</p>
              ) : (
                <div className="enterprise-checklist">
                  {ctx.employees.map((employee) => (
                    <label key={employee.id} className="enterprise-check">
                      <input type="checkbox" checked={assignEmployeeIds.includes(employee.id)} onChange={() => toggleEmployee(employee.id)} disabled={assignBusy} />
                      <span>{employee.fullName}{employee.designation ? ` · ${employee.designation}` : ''}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
            <div className="enterprise-form-wide enterprise-assign-hint">
              <p className="enterprise-muted">Assign to the project so every project member can fill the form in, and/or tick specific employees. Selecting both assigns the employees within that project.</p>
              <button type="submit" className="primary-button" disabled={assignBusy}>{assignBusy ? 'Saving…' : 'Add assignment'}</button>
            </div>
          </form>

          <section className="enterprise-section">
            <h4>Current assignments ({assignments.length})</h4>
            {assignLoading ? (
              <p className="enterprise-muted">Loading assignments…</p>
            ) : assignError && assignments.length === 0 ? null : assignments.length === 0 ? (
              <p className="enterprise-muted">This form is not assigned to any project or employee yet.</p>
            ) : (
              <div className="enterprise-assignment-list">
                {assignments.map((assignment) => {
                  const target = assignment.employeeName
                    ? `${assignment.employeeName}${assignment.projectName ? ` · ${assignment.projectName}` : ''}`
                    : assignment.projectName ? `Project: ${assignment.projectName}` : `Assignment #${assignment.id}`;
                  return (
                    <article className="enterprise-assignment-row" key={assignment.id}>
                      <div>
                        <span className="enterprise-badge tone-neutral">{assignment.employeeId ? 'Employee' : 'Project'}</span>
                        <strong>{target}</strong>
                        <small>{assignment.dueDate ? `Due ${formatDateOnly(assignment.dueDate)}` : 'No due date'} · Assigned by {assignment.assignedByName || 'Unknown'}</small>
                      </div>
                      <button type="button" className="enterprise-button danger" disabled={assignBusy} onClick={() => void removeAssignment(assignment)}>Remove</button>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
          <footer className="enterprise-modal-footer">
            <button type="button" className="primary-button" onClick={() => setAssignForm(null)} disabled={assignBusy}>Close</button>
          </footer>
        </Modal>
      )}

      {submissionsForm && (
        <Modal title={`${manager ? 'Submissions' : 'My submissions'} · ${submissionsForm.name}`} onClose={closeSubmissions} wide>
          {manager && (
            <div className="enterprise-actions">
              <button type="button" className="enterprise-button" onClick={() => void exportSubmissions(submissionsForm, 'xlsx')}>Export Excel</button>
              <button type="button" className="enterprise-button" onClick={() => void exportSubmissions(submissionsForm, 'pdf')}>Export PDF</button>
              <button type="button" className="enterprise-button" onClick={() => void exportSubmissions(submissionsForm, 'csv')}>Export CSV</button>
            </div>
          )}
          {submissionsError && <Alert tone="error" onDismiss={() => setSubmissionsError(null)}>{submissionsError}</Alert>}
          {submissionsNotice && <Alert tone="success" onDismiss={() => setSubmissionsNotice(null)}>{submissionsNotice}</Alert>}
          {submissionsLoading ? (
            <p className="enterprise-muted">Loading submissions…</p>
          ) : submissionsError && submissions.length === 0 ? null : submissions.length === 0 ? (
            <div className="enterprise-empty">
              <strong>No submissions yet</strong>
              <span>{manager ? 'Submissions will appear here once assigned people fill in this form.' : 'Fill in the form to create your first submission.'}</span>
            </div>
          ) : (
            <div className="enterprise-submissions">
              {submissions.map((submission) => {
                const history = historyMap[submission.id];
                return (
                  <article className="enterprise-submission" key={submission.id}>
                    <header>
                      <div>
                        <strong>Submission #{submission.id}</strong>
                        <small>{submission.submittedByName} · {formatDateTime(submission.createdAt)}</small>
                      </div>
                      <span className={`enterprise-badge ${toneClass(submission.status)}`}>{labelValue(submission.status)}</span>
                    </header>
                    <dl className="enterprise-answer-grid">
                      {builderFieldsDefs.map((field) => (
                        <div key={field.key}>
                          <dt>{field.label}</dt>
                          <dd>{formatAnswer(field, submission.values?.[field.key], submission.fileNames ?? {})}</dd>
                        </div>
                      ))}
                    </dl>
                    {submission.reviewedByName && <small className="enterprise-muted">Reviewed by {submission.reviewedByName}</small>}
                    <div className="enterprise-actions">
                      {manager && (
                        <label className="enterprise-inline-select">
                          <span>Review status</span>
                          <select value={submission.status} disabled={reviewBusy === submission.id} onChange={(event) => void reviewSubmission(submission, event.target.value)}>
                            {!REVIEW_STATUSES.includes(submission.status) && <option value={submission.status} disabled>{labelValue(submission.status)}</option>}
                            {REVIEW_STATUSES.map((status) => <option key={status} value={status}>{labelValue(status)}</option>)}
                          </select>
                        </label>
                      )}
                      <button type="button" className="enterprise-button" onClick={() => toggleSubmissionHistory(submission.id)}>{history?.open ? 'Hide history' : 'History'}</button>
                      {manager && (
                        <button type="button" className="enterprise-button danger" disabled={reviewBusy === submission.id} onClick={() => void deleteSubmission(submission)}>
                          <Trash2 size={14} /> Delete
                        </button>
                      )}
                    </div>
                    {history?.open && (
                      <div className="enterprise-history">
                        {history.loading ? (
                          <p className="enterprise-muted">Loading history…</p>
                        ) : history.error ? (
                          <Alert tone="error">{history.error}</Alert>
                        ) : history.entries.length === 0 ? (
                          <p className="enterprise-muted">No history recorded.</p>
                        ) : (
                          history.entries.map((entry) => (
                            <div className="enterprise-history-entry" key={entry.id}>
                              <header>
                                <span className={`enterprise-badge ${entry.action === 'submitted' ? 'tone-info' : 'tone-active'}`}>{labelValue(entry.action)}</span>
                                <b>{entry.fromStatus ? `${labelValue(entry.fromStatus)} → ${labelValue(entry.toStatus)}` : labelValue(entry.toStatus)}</b>
                                <time>{entry.actorName ?? 'System'} · {formatDateTime(entry.createdAt)}</time>
                              </header>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
          <footer className="enterprise-modal-footer">
            <button type="button" className="primary-button" onClick={closeSubmissions}>Close</button>
          </footer>
        </Modal>
      )}

      {fillForm && (
        <Modal title={`Fill form · ${fillForm.name}`} onClose={closeFill} wide>
          <form className="enterprise-form-stack" onSubmit={submitFill} noValidate>
            {fillForm.description && <p className="enterprise-note">{fillForm.description}</p>}
            {fillError && <Alert tone="error">{fillError}</Alert>}
            {hasFileField && (
              <label className="enterprise-field">
                <span>Project for uploaded files</span>
                <select value={fillProjectId} onChange={(event) => setFillProjectId(event.target.value)} disabled={fillSubmitting || fillUploading !== null}>
                  {ctx.projects.length === 0 && <option value="">No accessible project</option>}
                  {ctx.projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
                </select>
              </label>
            )}
            {fillFields.length === 0 && <p className="enterprise-muted">This form has no fields.</p>}
            {fillFields.map((field) => <div className="enterprise-fill-field" key={field.key}>{renderFillField(field)}</div>)}
            <div className="enterprise-modal-footer">
              <button type="button" className="enterprise-button" onClick={closeFill} disabled={fillSubmitting || fillUploading !== null}>Cancel</button>
              <button type="submit" className="primary-button" disabled={fillSubmitting || fillUploading !== null}>
                <Upload size={14} /> {fillSubmitting ? 'Submitting…' : 'Submit form'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  );
}
