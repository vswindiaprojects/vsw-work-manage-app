'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Download, FileText, RefreshCw, Trash2, Upload } from 'lucide-react';
import { Alert, FilePreviewDialog, Modal, canPreviewMime, formatBytes, formatDateTime, isManagerRole } from './shared';
import type { EnterpriseContext, Row } from './shared';

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

type PreviewTarget = { fileId: number; name: string; mimeType: string; version?: number };

export default function FilesModule({ ctx }: { ctx: EnterpriseContext }) {
  const [projectId, setProjectId] = useState<number | ''>('');
  const [files, setFiles] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadedProject, setLoadedProject] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [uploadKey, setUploadKey] = useState(0);
  const [preview, setPreview] = useState<PreviewTarget | null>(null);
  const [versionsFor, setVersionsFor] = useState<Row | null>(null);
  const [versions, setVersions] = useState<Row[]>([]);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [versionsError, setVersionsError] = useState<string | null>(null);
  const versionsRequest = useRef(0);

  useEffect(() => {
    if (!ctx.projects.length) {
      setProjectId('');
      return;
    }
    setProjectId((current) => (current !== '' && ctx.projects.some((project) => project.id === current) ? current : ctx.projects[0].id));
  }, [ctx.projects]);

  const refresh = useCallback(async (pid: number, showSpinner = true) => {
    if (showSpinner) setLoading(true);
    try {
      const rows = await ctx.api<Row[]>(`/api/files/projects/${pid}`);
      setFiles(Array.isArray(rows) ? rows : []);
      setLoadedProject(pid);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      if (showSpinner) setLoading(false);
    }
  }, [ctx]);

  useEffect(() => {
    setError(null);
    setNotice(null);
    if (projectId === '') {
      setFiles([]);
      setLoadedProject(null);
      return undefined;
    }
    let cancelled = false;
    setFiles([]);
    setLoadedProject(null);
    setLoading(true);
    (async () => {
      try {
        const rows = await ctx.api<Row[]>(`/api/files/projects/${projectId}`);
        if (cancelled) return;
        setFiles(Array.isArray(rows) ? rows : []);
        setLoadedProject(projectId);
        setError(null);
      } catch (err) {
        if (!cancelled) setError(errorMessage(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [ctx, projectId]);

  async function handleUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const input = formElement.elements.namedItem('file') as HTMLInputElement | null;
    const file = input?.files?.[0];
    if (projectId === '') { setError('Choose a project first.'); return; }
    if (!file) { setError('Choose a file to upload.'); return; }
    setBusy('upload'); setError(null); setNotice(null);
    try {
      const body = new FormData();
      body.append('file', file);
      const created = await ctx.api<Row>(`/api/files/projects/${projectId}`, { method: 'POST', body });
      setNotice(`${created.name} uploaded securely.`);
      formElement.reset();
      setUploadKey((value) => value + 1);
      await refresh(projectId, false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleReplace(row: Row, file: File) {
    setBusy(`replace-${row.id}`); setError(null); setNotice(null);
    try {
      const body = new FormData();
      body.append('file', file);
      const result = await ctx.api<{ version: number }>(`/api/files/${row.id}/versions`, { method: 'POST', body });
      setNotice(`${row.name} replaced with version ${result.version}. Previous versions are kept.`);
      await refresh(Number(row.projectId ?? projectId), false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleDelete(row: Row) {
    if (!window.confirm(`Delete "${row.name}" and all of its stored versions? This cannot be undone.`)) return;
    setBusy(`delete-${row.id}`); setError(null); setNotice(null);
    try {
      await ctx.api(`/api/files/${row.id}`, { method: 'DELETE' });
      setNotice(`${row.name} deleted.`);
      setVersionsFor((current) => (current && current.id === row.id ? null : current));
      await refresh(Number(row.projectId ?? projectId), false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleDownload(url: string, name: string) {
    setError(null);
    try {
      await ctx.downloadUrl(url, name);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function loadVersions(row: Row) {
    const requestId = versionsRequest.current + 1;
    versionsRequest.current = requestId;
    setVersionsFor(row);
    setVersions([]);
    setVersionsError(null);
    setVersionsLoading(true);
    try {
      const data = await ctx.api<Row[]>(`/api/files/${row.id}/versions`);
      if (versionsRequest.current !== requestId) return;
      setVersions(Array.isArray(data) ? data : []);
    } catch (err) {
      if (versionsRequest.current !== requestId) return;
      setVersionsError(errorMessage(err));
    } finally {
      if (versionsRequest.current === requestId) setVersionsLoading(false);
    }
  }

  function closeVersions() {
    versionsRequest.current += 1;
    setVersionsFor(null);
  }

  const project = ctx.projects.find((item) => item.id === projectId);
  const readOnly = ctx.role === 'client';
  const canManageAll = isManagerRole(ctx.role) || ctx.role === 'super_admin';
  const loaded = loadedProject === projectId;

  return (
    <section className="enterprise-module">
      <div className="enterprise-module-head">
        <div>
          <p className="enterprise-eyebrow">Secure document vault</p>
          <h2>Project files</h2>
          <p>Upload, preview, version, and download project documents with strict file-type checks and authenticated access.</p>
        </div>
        <div className="enterprise-actions">
          <button type="button" className="enterprise-button" onClick={() => { if (projectId !== '') void refresh(projectId); }} disabled={projectId === '' || loading}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      {error && <Alert tone="error" onDismiss={() => setError(null)}>{error}</Alert>}
      {notice && <Alert tone="success" onDismiss={() => setNotice(null)}>{notice}</Alert>}

      {!ctx.projects.length ? (
        <div className="enterprise-empty">
          <FileText size={22} />
          <strong>No accessible projects</strong>
          <span>Files are organised by project. Once you have access to a project, its documents appear here.</span>
        </div>
      ) : (
        <>
          <div className="enterprise-toolbar panel">
            <label className="enterprise-field">
              <span>Project</span>
              <select value={projectId} onChange={(event) => setProjectId(Number(event.target.value))}>
                {ctx.projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            {!readOnly ? (
              <form className="enterprise-upload-form" onSubmit={handleUpload} noValidate>
                <label className="enterprise-field enterprise-grow">
                  <span>Upload a file</span>
                  <input
                    key={uploadKey}
                    type="file"
                    name="file"
                    accept=".png,.jpg,.jpeg,.gif,.webp,.pdf,.xlsx,.xls,.csv,.docx,.doc,.txt"
                  />
                </label>
                <button type="submit" className="primary-button" disabled={busy !== null}>
                  <Upload size={15} /> {busy === 'upload' ? 'Uploading…' : 'Upload'}
                </button>
              </form>
            ) : (
              <p className="enterprise-note">Read-only access: you can preview and download files shared with your projects.</p>
            )}
          </div>

          <div className="enterprise-hint-row">
            <span className="enterprise-chip">Allowed: PNG, JPG, GIF, WEBP, PDF, XLSX, XLS, CSV, DOCX, DOC, TXT</span>
            <span className="enterprise-chip">Maximum size: 25 MB</span>
            <span className="enterprise-chip">Extension, MIME type, and file signature are verified</span>
          </div>

          {loading || (!loaded && !error) ? (
            <p className="enterprise-muted">Loading files…</p>
          ) : !loaded ? null : files.length === 0 ? (
            <div className="enterprise-empty">
              <FileText size={22} />
              <strong>No files in {project?.name ?? 'this project'} yet</strong>
              <span>{readOnly ? 'Files uploaded by the project team will appear here.' : 'Upload the first document using the form above.'}</span>
            </div>
          ) : (
            <div className="enterprise-records">
              {files.map((row) => {
                const editable = !readOnly && (canManageAll || Number(row.uploadedById) === ctx.userId);
                const name = String(row.name ?? '');
                const mimeType = String(row.mimeType ?? '');
                const extension = name.includes('.') ? name.split('.').pop()!.toUpperCase() : 'FILE';
                return (
                  <article className="enterprise-record" key={row.id}>
                    <div className="enterprise-record-main">
                      <div className="enterprise-record-title">
                        <span className="enterprise-file-badge">{extension}</span>
                        <div>
                          <h3>{name}</h3>
                          <small>{formatBytes(row.byteSize)} · Version {row.currentVersion} · Uploaded by {row.uploadedBy || 'Unknown'} · {formatDateTime(row.updatedAt ?? row.createdAt)}</small>
                        </div>
                      </div>
                      <dl className="enterprise-meta-grid">
                        <div><dt>Type</dt><dd>{mimeType}</dd></div>
                        <div><dt>Project</dt><dd>{project?.name ?? row.projectName ?? '—'}</dd></div>
                        <div><dt>Versions</dt><dd>{row.currentVersion}</dd></div>
                      </dl>
                    </div>
                    <div className="enterprise-actions enterprise-actions-col">
                      {canPreviewMime(mimeType) && (
                        <button type="button" className="enterprise-button" onClick={() => setPreview({ fileId: Number(row.id), name: String(row.name), mimeType })}>Preview</button>
                      )}
                      <button type="button" className="enterprise-button" onClick={() => void handleDownload(`/api/files/${row.id}/download`, String(row.name))}>
                        <Download size={14} /> Download
                      </button>
                      <button type="button" className="enterprise-button" onClick={() => void loadVersions(row)}>Versions ({row.currentVersion})</button>
                      {editable && (
                        <>
                          <label className={`enterprise-button inline-file-button ${busy !== null ? 'is-disabled' : ''}`}>
                            {busy === `replace-${row.id}` ? 'Replacing…' : 'Replace'}
                            <input
                              type="file"
                              accept=".png,.jpg,.jpeg,.gif,.webp,.pdf,.xlsx,.xls,.csv,.docx,.doc,.txt"
                              disabled={busy !== null}
                              onChange={(event) => {
                                const file = event.target.files?.[0];
                                event.target.value = '';
                                if (file) void handleReplace(row, file);
                              }}
                            />
                          </label>
                          <button type="button" className="enterprise-button danger" disabled={busy !== null} onClick={() => void handleDelete(row)}>
                            <Trash2 size={14} /> {busy === `delete-${row.id}` ? 'Deleting…' : 'Delete'}
                          </button>
                        </>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {versionsFor && (
        <Modal title={`Version history · ${versionsFor.name}`} onClose={closeVersions} wide>
          {versionsLoading ? (
            <p className="enterprise-muted">Loading versions…</p>
          ) : versionsError ? (
            <Alert tone="error">{versionsError}</Alert>
          ) : versions.length === 0 ? (
            <p className="enterprise-muted">No versions recorded.</p>
          ) : (
            <div className="enterprise-version-list">
              {versions.map((version) => {
                const current = Number(version.versionNumber) === Number(versionsFor.currentVersion);
                const versionMime = String(version.mimeType ?? '');
                return (
                  <article className="enterprise-version-row" key={version.id}>
                    <div>
                      <div className="enterprise-badge-row">
                        <span className="enterprise-badge tone-active">v{version.versionNumber}</span>
                        {current && <span className="enterprise-badge tone-neutral">Current</span>}
                      </div>
                      <strong>{version.name}</strong>
                      <small>{formatBytes(version.byteSize)} · {version.uploadedBy || 'Unknown'} · {formatDateTime(version.createdAt)}</small>
                    </div>
                    <div className="enterprise-actions">
                      {canPreviewMime(versionMime) && (
                        <button
                          type="button"
                          className="enterprise-button"
                          onClick={() => setPreview({ fileId: Number(versionsFor.id), name: String(version.name), mimeType: versionMime, version: Number(version.versionNumber) })}
                        >
                          Preview
                        </button>
                      )}
                      <button type="button" className="enterprise-button" onClick={() => void handleDownload(`/api/files/${versionsFor.id}/download?version=${version.versionNumber}`, String(version.name))}>Download</button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
          <footer className="enterprise-modal-footer">
            <button type="button" className="primary-button" onClick={closeVersions}>Close</button>
          </footer>
        </Modal>
      )}

      {preview && (
        <FilePreviewDialog
          ctx={ctx}
          fileId={preview.fileId}
          name={preview.name}
          mimeType={preview.mimeType}
          version={preview.version}
          onClose={() => setPreview(null)}
        />
      )}
    </section>
  );
}
