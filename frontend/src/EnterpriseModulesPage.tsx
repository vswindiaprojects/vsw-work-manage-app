'use client';

import { useEffect, useState } from 'react';
import { Download, FileText, Plus, RefreshCw, Trash2, Upload } from 'lucide-react';

type Row = Record<string, any> & { id: number };
type Field = { key: string; label: string; type: 'text' | 'number' | 'email' | 'date' | 'dropdown' | 'checkbox' | 'radio' | 'file'; required: boolean; options?: string[] };
type Submission = Row & { values: Record<string, unknown> };
type HistoryEntry = Row & { action: string; actorName: string; created_at: string };

const fieldTypes: Field['type'][] = ['text', 'number', 'email', 'date', 'dropdown', 'checkbox', 'radio', 'file'];
const headers = () => ({ Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` });
const managerRoles = ['company_admin', 'project_manager'];

export default function EnterpriseModulesPage({ apiBase, section }: { apiBase?: string; section: string }) {
  const kind = section.toLowerCase().includes('risk') ? 'risks' : section.toLowerCase().includes('issue') ? 'issues' : section.toLowerCase().includes('form') ? 'forms' : 'files';
  const [rows, setRows] = useState<Row[]>([]);
  const [projects, setProjects] = useState<Row[]>([]);
  const [employees, setEmployees] = useState<Row[]>([]);
  const [projectId, setProjectId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [category, setCategory] = useState('general');
  const [probability, setProbability] = useState('medium');
  const [impact, setImpact] = useState('medium');
  const [mitigation, setMitigation] = useState('');
  const [priority, setPriority] = useState('medium');
  const [severity, setSeverity] = useState('medium');
  const [file, setFile] = useState<File | null>(null);
  const [role, setRole] = useState('');
  const [assignProject, setAssignProject] = useState('');
  const [assignEmployee, setAssignEmployee] = useState('');
  const [assignDueDate, setAssignDueDate] = useState('');
  const [assignmentForm, setAssignmentForm] = useState<number | null>(null);
  const [assignments, setAssignments] = useState<Row[]>([]);
  const [versions, setVersions] = useState<Row[]>([]);
  const [fileDetail, setFileDetail] = useState<Row | null>(null);
  const [dialog, setDialog] = useState<Record<string, any> | null>(null);
  const [fields, setFields] = useState<Field[]>([]);
  const [fieldValue, setFieldValue] = useState<Record<string, unknown>>({});
  const [uploadProject, setUploadProject] = useState('');
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [submissionForm, setSubmissionForm] = useState<number | null>(null);
  const [comments, setComments] = useState<Row[]>([]);
  const [comment, setComment] = useState('');
  const [detailIssue, setDetailIssue] = useState<Row | null>(null);
  const [attachments, setAttachments] = useState<Row[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [historyDetail, setHistoryDetail] = useState<Row | null>(null);
  const [editRecord, setEditRecord] = useState<Row | null>(null);

  async function api(url: string, init?: RequestInit): Promise<any> {
    const response = await fetch(`${apiBase}${url}`, { ...init, headers: { ...headers(), ...(init?.headers ?? {}) } });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.error ?? 'Request failed.');
    }
    return response.status === 204 ? null : response.json();
  }

  async function load() {
    if (!apiBase) return;
    setLoading(true);
    try {
      setError('');
      const portal = await api('/api/portals/me');
      setRole(portal.data.role);
      setProjects(portal.data.projects ?? []);
      if (kind === 'forms') {
        const result = await api('/api/forms');
        setRows(result.data);
        if (managerRoles.includes(portal.data.role)) {
          const people = await api('/api/forms/eligible-employees');
          setEmployees(people.data);
        }
      } else if (kind === 'files') {
        if (projectId) {
          const result = await api(`/api/files/projects/${projectId}`);
          setRows(result.data);
        } else setRows([]);
      } else {
        const result = await api(`/api/${kind}`);
        setRows(result.data);
        if (['company_admin', 'project_manager'].includes(portal.data.role)) {
          try {
            const people = await api('/api/forms/eligible-employees');
            setEmployees(people.data);
          } catch {
            setEmployees([]);
          }
        }
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to load records.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, [apiBase, kind, projectId]);

  async function createRecord(event: React.FormEvent) {
    event.preventDefault();
    try {
      const body = kind === 'risks'
        ? { projectId: Number(projectId), title, description, category, probability, impact, ownerId: ownerId ? Number(ownerId) : null, mitigation, dueDate: dueDate || null }
        : { projectId: Number(projectId), title, description, priority, severity, ownerId: ownerId ? Number(ownerId) : null, dueDate: dueDate || null };
      await api(`/api/${kind}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      setTitle(''); setDescription(''); setDueDate(''); setOwnerId(''); setMitigation('');
      setNotice('Record created.');
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not create record.');
    }
  }

  async function change(row: Row, patch: Partial<Row>) {
    try {
      await api(`/api/${kind}/${row.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Update failed.');
    }
  }

  async function saveRecord(event: React.FormEvent) {
    event.preventDefault();
    if (!editRecord) return;
    const body = kind === 'risks'
      ? { title: editRecord.title, description: editRecord.description, category: editRecord.category, probability: editRecord.probability, impact: editRecord.impact, ownerId: editRecord.ownerId ? Number(editRecord.ownerId) : null, mitigation: editRecord.mitigation, dueDate: editRecord.dueDate || null, status: editRecord.status }
      : { title: editRecord.title, description: editRecord.description, resolution: editRecord.resolution, priority: editRecord.priority, severity: editRecord.severity, ownerId: editRecord.ownerId ? Number(editRecord.ownerId) : null, dueDate: editRecord.dueDate || null };
    try {
      await api(`/api/${kind}/${editRecord.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      setEditRecord(null);
      setNotice('Record updated.');
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Update failed.');
    }
  }

  async function remove(row: Row) {
    if (!confirm(`Delete ${row.title ?? row.name}?`)) return;
    try {
      await api(kind === 'files' ? `/api/files/${row.id}` : `/api/${kind}/${row.id}`, { method: 'DELETE' });
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Delete failed.');
    }
  }

  async function removeFile(row: Row) {
    if (!confirm(`Delete ${row.name}?`)) return;
    try {
      await api(`/api/files/${row.id}`, { method: 'DELETE' });
      setAttachments((current) => current.filter((attachment) => attachment.id !== row.id));
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not delete file.');
    }
  }

  async function upload(event: React.FormEvent) {
    event.preventDefault();
    if (!file || !projectId) return;
    const data = new FormData();
    data.append('file', file);
    try {
      await api(`/api/files/projects/${projectId}`, { method: 'POST', body: data });
      setNotice('File uploaded.');
      setFile(null);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Upload failed.');
    }
  }

  async function fileAction(row: Row, preview = false, version?: number) {
    try {
      const query = new URLSearchParams();
      if (preview) query.set('preview', '1');
      if (version) query.set('version', String(version));
      const response = await fetch(`${apiBase}/api/files/${row.id}/download?${query}`, { headers: headers() });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? 'File download failed.');
      const objectUrl = URL.createObjectURL(await response.blob());
      if (preview) window.open(objectUrl, '_blank', 'noopener');
      else {
        const link = document.createElement('a');
        link.href = objectUrl;
        link.download = row.name;
        link.click();
      }
      setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'File download failed.');
    }
  }

  async function replaceFile(row: Row, replacement: File) {
    const data = new FormData();
    data.append('file', replacement);
    try {
      await api(`/api/files/${row.id}/versions`, { method: 'POST', body: data });
      setNotice('New file version uploaded.');
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not replace file.');
    }
  }

  async function saveForm(event: React.FormEvent) {
    event.preventDefault();
    try {
      const body = { name: title, description, fields };
      await api(dialog?.id ? `/api/forms/${dialog.id}` : '/api/forms', { method: dialog?.id ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      setDialog(null);
      setNotice('Form saved.');
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Form save failed.');
    }
  }

  async function submitForm(event: React.FormEvent) {
    event.preventDefault();
    if (!dialog) return;
    try {
      await api(`/api/forms/${dialog.id}/submissions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ values: fieldValue }) });
      setDialog(null);
      setFieldValue({});
      setNotice('Form submitted.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Submission failed.');
    }
  }

  async function uploadFormField(fieldKey: string, selectedFile: File) {
    if (!uploadProject) {
      setError('Choose a project before uploading a form attachment.');
      return;
    }
    const data = new FormData();
    data.append('file', selectedFile);
    try {
      const result = await api(`/api/files/projects/${uploadProject}`, { method: 'POST', body: data });
      setFieldValue((current) => ({ ...current, [fieldKey]: result.data.id }));
      setNotice(`${selectedFile.name} uploaded.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not upload attachment.');
    }
  }

  async function downloadExport(id: number) {
    try {
      const response = await fetch(`${apiBase}/api/forms/${id}/submissions/export`, { headers: headers() });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? 'Export failed.');
      const objectUrl = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = `form-${id}-submissions.csv`;
      link.click();
      URL.revokeObjectURL(objectUrl);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Export failed.');
    }
  }

  async function assign(formId: number) {
    if (!assignProject && !assignEmployee) {
      setError('Choose a project or employee to assign this form.');
      return;
    }
    try {
      await api(`/api/forms/${formId}/assignments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: assignProject ? Number(assignProject) : null, employeeIds: assignEmployee ? [Number(assignEmployee)] : [], dueDate: assignDueDate || null }),
      });
      setNotice('Form assigned.');
      setAssignmentForm(formId);
      const result = await api(`/api/forms/${formId}/assignments`);
      setAssignments(result.data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Assignment failed.');
    }
  }

  async function showAssignments(formId: number) {
    try {
      const result = await api(`/api/forms/${formId}/assignments`);
      setAssignmentForm(formId);
      setAssignments(result.data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load assignments.');
    }
  }

  async function removeAssignment(formId: number, assignmentId: number) {
    try {
      await api(`/api/forms/${formId}/assignments/${assignmentId}`, { method: 'DELETE' });
      setAssignments((current) => current.filter((assignment) => assignment.id !== assignmentId));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not remove assignment.');
    }
  }

  async function showSubmissions(formId: number) {
    try {
      const result = await api(`/api/forms/${formId}/submissions`);
      setSubmissionForm(formId);
      setSubmissions(result.data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load submission history.');
    }
  }

  async function changeSubmission(formId: number, submission: Submission, status: string) {
    try {
      await api(`/api/forms/${formId}/submissions/${submission.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) });
      setSubmissions((items) => items.map((item) => item.id === submission.id ? { ...item, status } : item));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not review submission.');
    }
  }

  async function deleteSubmission(formId: number, submissionId: number) {
    if (!confirm('Delete this form submission?')) return;
    try {
      await api(`/api/forms/${formId}/submissions/${submissionId}`, { method: 'DELETE' });
      setSubmissions((items) => items.filter((item) => item.id !== submissionId));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not delete submission.');
    }
  }

  async function showIssueDetails(row: Row) {
    try {
      const [commentResult, attachmentResult] = await Promise.all([
        api(`/api/issues/${row.id}/comments`),
        api(`/api/issues/${row.id}/attachments`),
      ]);
      setDetailIssue(row);
      setComments(commentResult.data);
      setAttachments(attachmentResult.data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load issue details.');
    }
  }

  async function addComment(event: React.FormEvent) {
    event.preventDefault();
    if (!detailIssue || !comment.trim()) return;
    try {
      await api(`/api/issues/${detailIssue.id}/comments`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body: comment }) });
      setComment('');
      const result = await api(`/api/issues/${detailIssue.id}/comments`);
      setComments(result.data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not add comment.');
    }
  }

  async function attachIssueFile(issue: Row, selectedFile: File) {
    const data = new FormData();
    data.append('file', selectedFile);
    data.append('issueId', String(issue.id));
    try {
      await api(`/api/files/projects/${issue.projectId}`, { method: 'POST', body: data });
      const result = await api(`/api/issues/${issue.id}/attachments`);
      setAttachments(result.data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not attach file.');
    }
  }

  async function showHistory(row: Row) {
    const path = kind === 'risks' ? 'risks' : 'issues';
    try {
      const result = await api(`/api/${path}/${row.id}/history`);
      setHistory(result.data);
      setHistoryDetail(row);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load status history.');
    }
  }

  const heading = kind === 'risks' ? 'Risk register' : kind === 'issues' ? 'Issue management' : kind === 'forms' ? 'Forms' : 'Project files';
  const canManage = managerRoles.includes(role);
  const updateField = (index: number, patch: Partial<Field>) => setFields((current) => current.map((field, i) => i === index ? { ...field, ...patch } : field));

  return <section className="enterprise-module panel">
    <header className="panel-heading">
      <div><h2>{heading}</h2><p>Live records available to your account</p></div>
      <button onClick={() => void load()} aria-label="Refresh"><RefreshCw size={16} /></button>
    </header>
    {error && <p className="client-error">{error}<button onClick={() => setError('')} aria-label="Dismiss error">×</button></p>}
    {notice && <p className="enterprise-success">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss notice">×</button></p>}

    {(kind === 'risks' || kind === 'issues') && <>
      <form className="enterprise-form" onSubmit={createRecord}>
        <label>Project<select required value={projectId} onChange={(event) => setProjectId(event.target.value)}><option value="">Choose</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label>
        <label>Title<input required minLength={2} maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
        <label>Description<textarea value={description} onChange={(event) => setDescription(event.target.value)} /></label>
        <label>Responsible person<select value={ownerId} onChange={(event) => setOwnerId(event.target.value)}><option value="">Unassigned</option>{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.fullName}</option>)}</select></label>
        <label>Due date<input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} /></label>
        {kind === 'risks' ? <>
          <label>Category<input required maxLength={80} value={category} onChange={(event) => setCategory(event.target.value)} /></label>
          <label>Probability<select value={probability} onChange={(event) => setProbability(event.target.value)}>{['low', 'medium', 'high'].map((value) => <option key={value}>{value}</option>)}</select></label>
          <label>Impact<select value={impact} onChange={(event) => setImpact(event.target.value)}>{['low', 'medium', 'high', 'critical'].map((value) => <option key={value}>{value}</option>)}</select></label>
          <label>Mitigation plan<textarea value={mitigation} onChange={(event) => setMitigation(event.target.value)} /></label>
        </> : <>
          <label>Priority<select value={priority} onChange={(event) => setPriority(event.target.value)}>{['low', 'medium', 'high', 'urgent'].map((value) => <option key={value}>{value}</option>)}</select></label>
          <label>Severity<select value={severity} onChange={(event) => setSeverity(event.target.value)}>{['low', 'medium', 'high', 'critical'].map((value) => <option key={value}>{value}</option>)}</select></label>
        </>}
        <button className="primary-button"><Plus size={15} />Create</button>
      </form>
      <div className="enterprise-records">
        {rows.map((row) => <article className="enterprise-record" key={row.id}>
          <div>
            <b>{row.title}</b>
            <small>{row.projectName} · {kind === 'risks' ? `${row.category} · ${row.probability} probability · ${row.impact} impact · score ${row.riskScore} (${row.severity})` : `${row.priority} priority · ${row.severity} severity`}</small>
            <small>{row.ownerName ? `Responsible: ${row.ownerName}` : 'Unassigned'}{row.dueDate ? ` · Due ${String(row.dueDate).slice(0, 10)}` : ''}</small>
            <p>{row.description || 'No description'}</p>
            {kind === 'issues' && row.resolution && <small>Resolution: {row.resolution}</small>}
            {row.mitigation && <small>Mitigation: {row.mitigation}</small>}
          </div>
          <div className="enterprise-actions">
            <select aria-label="Status" value={row.status} onChange={(event) => void change(row, { status: event.target.value })}>{(kind === 'risks' ? ['open', 'monitoring', 'mitigated', 'closed'] : ['open', 'in_progress', 'blocked', 'resolved', 'closed']).map((status) => <option key={status}>{status}</option>)}</select>
            {kind === 'issues' && <label>Escalation<select aria-label="Escalation level" value={row.escalation_level ?? 0} onChange={(event) => void change(row, { escalationLevel: Number(event.target.value) })}>{[0, 1, 2, 3, 4, 5].map((level) => <option key={level} value={level}>{level}</option>)}</select></label>}
            <button onClick={() => setEditRecord({ ...row })}>Edit</button>
            {kind === 'issues' && <button onClick={() => void showIssueDetails(row)}>Comments / attachments</button>}
            <button onClick={() => void showHistory(row)}>History</button>
            <button onClick={() => void remove(row)}><Trash2 size={14} />Delete</button>
          </div>
        </article>)}
        {!rows.length && !loading && <div className="empty-state"><FileText size={18} /><strong>No records</strong><span>Records added to authorized projects appear here.</span></div>}
      </div>
    </>}

    {kind === 'files' && <>
      <label className="project-select">Project<select value={projectId} onChange={(event) => setProjectId(event.target.value)}><option value="">Choose</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label>
      {projectId && <form className="enterprise-upload" onSubmit={upload}>
        <input type="file" required accept="image/*,.pdf,.xlsx,.xls,.doc,.docx,.txt" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
        <button className="primary-button" disabled={!file}><Upload size={15} />Upload (25 MB max)</button>
      </form>}
      <div className="enterprise-records">{rows.map((row) => <article className="enterprise-record" key={row.id}>
        <div><b>{row.name}</b><small>{row.mimeType} · {(Number(row.byteSize) / 1048576).toFixed(2)} MB · version {row.currentVersion}</small><small>Uploaded by {row.uploadedBy}</small></div>
        <div className="enterprise-actions">
          <button onClick={() => void fileAction(row, true)}>Preview</button>
          <button onClick={() => void fileAction(row)}><Download size={14} />Download</button>
          <label className="inline-file-button">Replace<input type="file" accept="image/*,.pdf,.xlsx,.xls,.doc,.docx,.txt" onChange={(event) => { const replacement = event.target.files?.[0]; if (replacement) void replaceFile(row, replacement); event.target.value = ''; }} /></label>
          <button onClick={async () => { try { const result = await api(`/api/files/${row.id}/versions`); setVersions(result.data); setFileDetail(row); } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not load versions.'); } }}>Versions</button>
          <button onClick={() => void remove(row)}>Delete</button>
        </div>
      </article>)}</div>
      {fileDetail && <article className="enterprise-record"><div><b>{fileDetail.name} version history</b>{versions.map((version) => <p key={version.versionNumber}>v{version.versionNumber} · {version.name} · {new Date(version.createdAt).toLocaleString()} <button onClick={() => void fileAction(fileDetail, false, version.versionNumber)}>Download version</button></p>)}</div><button onClick={() => setFileDetail(null)}>Close</button></article>}
    </>}

    {kind === 'forms' && <>
      <div className="enterprise-actions">
        {canManage && <button className="primary-button" onClick={() => { setDialog({ edit: true }); setTitle(''); setDescription(''); setFields([{ key: 'field1', label: 'Question', type: 'text', required: false }]); }}><Plus size={15} />New form</button>}
        {canManage && <>
          <select value={assignProject} onChange={(event) => setAssignProject(event.target.value)}><option value="">Assign project…</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select>
          <select value={assignEmployee} onChange={(event) => setAssignEmployee(event.target.value)}><option value="">Assign employee…</option>{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.fullName}</option>)}</select>
          <input aria-label="Assignment due date" type="date" value={assignDueDate} onChange={(event) => setAssignDueDate(event.target.value)} />
        </>}
      </div>
      {rows.map((row) => <article className="enterprise-record" key={row.id}>
        <div><b>{row.name}</b><small>{row.description} · {row.fields?.length ?? 0} fields · {row.isActive === false ? 'Inactive' : 'Active'}</small></div>
        <div className="enterprise-actions">
          {canManage && <><button onClick={() => { setDialog({ edit: true, id: row.id }); setTitle(row.name); setDescription(row.description ?? ''); setFields(row.fields ?? []); }}>Edit</button><button onClick={() => void assign(row.id)}>Assign</button><button onClick={() => void showAssignments(row.id)}>Assignments</button><button onClick={() => void showSubmissions(row.id)}>Submissions</button><button onClick={() => void downloadExport(row.id)}>Excel CSV</button><button onClick={() => window.print()}>PDF / Print</button><button onClick={() => void change(row, { isActive: !row.isActive })}>{row.isActive === false ? 'Activate' : 'Deactivate'}</button><button onClick={() => void remove(row)}>Delete</button></>}
          <button onClick={() => { setDialog(row); setFields(row.fields ?? []); setFieldValue({}); setUploadProject(''); }}>Fill form</button>
        </div>
        {assignmentForm === row.id && <div className="enterprise-detail"><b>Assignments</b>{assignments.map((assignment) => <p key={assignment.id}>{assignment.projectName ?? assignment.employeeName ?? 'Assignment'}{assignment.dueDate ? ` · due ${String(assignment.dueDate).slice(0, 10)}` : ''} <button onClick={() => void removeAssignment(row.id, assignment.id)}>Remove</button></p>)}</div>}
        {submissionForm === row.id && <div className="enterprise-detail"><b>Submission history</b>{submissions.map((submission) => <div className="submission-row" key={submission.id}><span>{submission.submittedByName ?? 'Employee'} · {new Date(submission.createdAt).toLocaleString()}</span><select value={submission.status} onChange={(event) => void changeSubmission(row.id, submission, event.target.value)}>{submission.status === 'submitted' && <option value="submitted" disabled>submitted</option>}{['reviewing', 'accepted', 'rejected'].map((status) => <option key={status}>{status}</option>)}</select><button onClick={() => void deleteSubmission(row.id, submission.id)}>Delete</button><pre>{JSON.stringify(submission.values, null, 2)}</pre></div>)}</div>}
      </article>)}
      {!rows.length && !loading && <div className="empty-state"><FileText size={18} /><strong>No forms</strong><span>Create a form or wait for one to be assigned to you.</span></div>}
    </>}

    {dialog?.edit && kind === 'forms' && <div className="enterprise-modal"><form onSubmit={saveForm}>
      <h3>{dialog.id ? 'Edit form' : 'Create form'}</h3>
      <label>Name<input required minLength={2} maxLength={180} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
      <label>Description<textarea value={description} onChange={(event) => setDescription(event.target.value)} /></label>
      {fields.map((field, index) => <div className="field-builder" key={field.key}>
        <input required aria-label="Field label" value={field.label} onChange={(event) => updateField(index, { label: event.target.value })} />
        <select value={field.type} onChange={(event) => updateField(index, { type: event.target.value as Field['type'] })}>{fieldTypes.map((type) => <option key={type}>{type}</option>)}</select>
        {['dropdown', 'checkbox', 'radio'].includes(field.type) && <input required placeholder="Options, separated by commas" value={(field.options ?? []).join(', ')} onChange={(event) => updateField(index, { options: event.target.value.split(',').map((value) => value.trim()).filter(Boolean) })} />}
        <label><input type="checkbox" checked={field.required} onChange={(event) => updateField(index, { required: event.target.checked })} />Required</label>
        <button type="button" onClick={() => setFields((current) => current.filter((_, i) => i !== index))}>Remove</button>
      </div>)}
      <button type="button" onClick={() => setFields((current) => [...current, { key: `field${Date.now()}`, label: 'Question', type: 'text', required: false }])}>Add question</button>
      <button className="primary-button">Save form</button><button type="button" onClick={() => setDialog(null)}>Cancel</button>
    </form></div>}

    {dialog && !dialog.edit && kind === 'forms' && <div className="enterprise-modal"><form onSubmit={submitForm}>
      <h3>{dialog.name}</h3>
      {fields.some((field) => field.type === 'file') && <label>Attachment project<select value={uploadProject} onChange={(event) => setUploadProject(event.target.value)}><option value="">Choose project</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label>}
      {fields.map((field) => <div className="form-field" key={field.key}><span>{field.label}</span>{field.type === 'dropdown' ? <select required={field.required} value={String(fieldValue[field.key] ?? '')} onChange={(event) => setFieldValue((current) => ({ ...current, [field.key]: event.target.value }))}><option value="">Choose</option>{field.options?.map((option) => <option key={option}>{option}</option>)}</select> : field.type === 'radio' ? <span className="choice-options">{field.options?.map((option) => <label key={option}><input type="radio" name={field.key} required={field.required} value={option} onChange={() => setFieldValue((current) => ({ ...current, [field.key]: option }))} />{option}</label>)}</span> : field.type === 'checkbox' ? <span className="choice-options">{field.options?.map((option) => { const selected = Array.isArray(fieldValue[field.key]) ? fieldValue[field.key] as string[] : []; return <label key={option}><input type="checkbox" checked={selected.includes(option)} onChange={(event) => setFieldValue((current) => ({ ...current, [field.key]: event.target.checked ? [...selected, option] : selected.filter((value) => value !== option) }))} />{option}</label>; })}</span> : field.type === 'file' ? <><input type="file" required={field.required && !fieldValue[field.key]} accept="image/*,.pdf,.xlsx,.xls,.doc,.docx,.txt" onChange={(event) => { const selected = event.target.files?.[0]; if (selected) void uploadFormField(field.key, selected); }} /><small>{fieldValue[field.key] ? `Uploaded file #${fieldValue[field.key]}` : 'Upload the file to an assigned project.'}</small></> : <input type={field.type} required={field.required} value={String(fieldValue[field.key] ?? '')} onChange={(event) => setFieldValue((current) => ({ ...current, [field.key]: field.type === 'number' && event.target.value !== '' ? Number(event.target.value) : event.target.value }))} />}</div>)}
      <button className="primary-button">Submit response</button><button type="button" onClick={() => setDialog(null)}>Cancel</button>
    </form></div>}

    {editRecord && <div className="enterprise-modal"><form onSubmit={saveRecord}>
      <h3>Edit {kind === 'risks' ? 'risk' : 'issue'}</h3>
      <label>Title<input required minLength={2} maxLength={200} value={editRecord.title ?? ''} onChange={(event) => setEditRecord({ ...editRecord, title: event.target.value })} /></label>
      <label>Description<textarea value={editRecord.description ?? ''} onChange={(event) => setEditRecord({ ...editRecord, description: event.target.value })} /></label>
      <label>Responsible person<select value={editRecord.ownerId ?? ''} onChange={(event) => setEditRecord({ ...editRecord, ownerId: event.target.value })}><option value="">Unassigned</option>{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.fullName}</option>)}</select></label>
      <label>Due date<input type="date" value={String(editRecord.dueDate ?? '').slice(0, 10)} onChange={(event) => setEditRecord({ ...editRecord, dueDate: event.target.value || null })} /></label>
      {kind === 'risks' ? <>
        <label>Category<input required value={editRecord.category ?? 'general'} onChange={(event) => setEditRecord({ ...editRecord, category: event.target.value })} /></label>
        <label>Probability<select value={editRecord.probability} onChange={(event) => setEditRecord({ ...editRecord, probability: event.target.value })}>{['low', 'medium', 'high'].map((value) => <option key={value}>{value}</option>)}</select></label>
        <label>Impact<select value={editRecord.impact} onChange={(event) => setEditRecord({ ...editRecord, impact: event.target.value })}>{['low', 'medium', 'high', 'critical'].map((value) => <option key={value}>{value}</option>)}</select></label>
        <label>Mitigation plan<textarea value={editRecord.mitigation ?? ''} onChange={(event) => setEditRecord({ ...editRecord, mitigation: event.target.value })} /></label>
        <label>Status<select value={editRecord.status} onChange={(event) => setEditRecord({ ...editRecord, status: event.target.value })}>{['open', 'monitoring', 'mitigated', 'closed'].map((value) => <option key={value}>{value}</option>)}</select></label>
      </> : <>
        <label>Priority<select value={editRecord.priority} onChange={(event) => setEditRecord({ ...editRecord, priority: event.target.value })}>{['low', 'medium', 'high', 'urgent'].map((value) => <option key={value}>{value}</option>)}</select></label>
        <label>Severity<select value={editRecord.severity} onChange={(event) => setEditRecord({ ...editRecord, severity: event.target.value })}>{['low', 'medium', 'high', 'critical'].map((value) => <option key={value}>{value}</option>)}</select></label>
        <label>Resolution<textarea value={editRecord.resolution ?? ''} onChange={(event) => setEditRecord({ ...editRecord, resolution: event.target.value })} /></label>
      </>}
      <button className="primary-button">Save changes</button><button type="button" onClick={() => setEditRecord(null)}>Cancel</button>
    </form></div>}

    {detailIssue && <div className="enterprise-modal"><section>
      <h3>Issue details · {detailIssue.title}</h3>
      <div><b>Comments</b>{comments.map((item) => <p key={item.id}><b>{item.authorName}</b> {item.body}</p>)}</div>
      <form onSubmit={addComment}><input value={comment} required maxLength={8000} onChange={(event) => setComment(event.target.value)} placeholder="Add a comment" /><button className="primary-button">Send</button></form>
      <div><b>Attachments</b>{attachments.map((attachment) => <p key={attachment.id}>{attachment.name} · {(Number(attachment.byteSize) / 1048576).toFixed(2)} MB <button onClick={() => void fileAction(attachment)}>Download</button><button onClick={() => void removeFile(attachment)}>Delete</button></p>)}
        <label className="inline-file-button">Attach file<input type="file" accept="image/*,.pdf,.xlsx,.xls,.doc,.docx,.txt" onChange={(event) => { const selected = event.target.files?.[0]; if (selected) void attachIssueFile(detailIssue, selected); event.target.value = ''; }} /></label>
      </div>
      <button onClick={() => setDetailIssue(null)}>Close</button>
    </section></div>}

    {historyDetail && <div className="enterprise-modal"><section>
      <h3>History · {historyDetail.title}</h3>
      {history.map((entry) => <article className="history-entry" key={entry.id}><b>{entry.action}</b><small>{entry.actorName} · {new Date(entry.created_at).toLocaleString()}</small><pre>{JSON.stringify({ before: entry.before_json, after: entry.after_json }, null, 2)}</pre></article>)}
      {!history.length && <p>No history recorded.</p>}
      <button onClick={() => setHistoryDetail(null)}>Close</button>
    </section></div>}
  </section>;
}
