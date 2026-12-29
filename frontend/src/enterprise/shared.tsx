'use client';

import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

export type Row = Record<string, any> & { id: number };
export type ProjectOption = { id: number; name: string; status?: string };
export type EmployeeOption = { id: number; fullName: string; employeeCode?: string; designation?: string };
export type FieldType = 'text' | 'number' | 'email' | 'date' | 'dropdown' | 'checkbox' | 'radio' | 'file';
export type FieldDef = { key: string; label: string; type: FieldType; required: boolean; options?: string[] };

export type ApiInit = Omit<RequestInit, 'body'> & { body?: BodyInit | Record<string, unknown> | unknown[] | null };

export type EnterpriseContext = {
  apiBase: string;
  role: string;
  userId: number;
  projects: ProjectOption[];
  employees: EmployeeOption[];
  api: <T = any>(url: string, init?: ApiInit) => Promise<T>;
  fetchBlob: (url: string) => Promise<{ blob: Blob; filename: string | null }>;
  downloadUrl: (url: string, fallbackName?: string) => Promise<void>;
};

export const MANAGER_ROLES = ['company_admin', 'project_manager'];
export const FIELD_TYPES: FieldType[] = ['text', 'number', 'email', 'date', 'dropdown', 'checkbox', 'radio', 'file'];
export const FIELD_TYPE_LABELS: Record<FieldType, string> = {
  text: 'Text',
  number: 'Number',
  email: 'Email',
  date: 'Date',
  dropdown: 'Dropdown',
  checkbox: 'Checkboxes',
  radio: 'Radio buttons',
  file: 'File upload',
};
export const CHOICE_TYPES = new Set<FieldType>(['dropdown', 'checkbox', 'radio']);
export const ISSUE_STATUSES = ['open', 'in_progress', 'blocked', 'resolved', 'closed'];
export const RISK_STATUSES = ['open', 'monitoring', 'mitigated', 'closed'];

export function isManagerRole(role: string) {
  return MANAGER_ROLES.includes(role);
}

export function formatBytes(bytes: unknown) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  if (value < 1024) return `${value} B`;
  if (value < 1048576) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1048576).toFixed(2)} MB`;
}

export function formatDateTime(value: unknown) {
  if (!value) return '—';
  const date = new Date(value as string | number | Date);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
}

export function formatDateOnly(value: unknown) {
  if (!value) return '';
  return String(value).slice(0, 10);
}

export function toneClass(value: unknown) {
  return `tone-${String(value ?? 'neutral').toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
}

export function labelValue(value: unknown) {
  const text = String(value ?? '').replace(/_/g, ' ');
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

export function canPreviewMime(mimeType: string) {
  return mimeType.startsWith('image/') || mimeType === 'application/pdf' || mimeType === 'text/plain' || mimeType === 'text/csv';
}

export function isOverdue(dueDate: unknown, status: string, closedStatuses: string[] = ['closed', 'completed', 'cancelled', 'mitigated']) {
  if (!dueDate || closedStatuses.includes(status)) return false;
  const date = formatDateOnly(dueDate);
  if (!date) return false;
  const today = new Date();
  const todayText = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  return date < todayText;
}

const openModals: symbol[] = [];

export function Modal({ title, onClose, wide = false, children }: { title: string; onClose: () => void; wide?: boolean; children: ReactNode }) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const modalId = Symbol('modal');
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    openModals.push(modalId);
    const card = cardRef.current;
    if (card) card.focus({ preventScroll: true });
    const focusableItems = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )).filter((element) => element.getClientRects().length > 0);
    const onKeyDown = (event: KeyboardEvent) => {
      if (openModals[openModals.length - 1] !== modalId) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const root = cardRef.current;
      if (!root) return;
      const items = focusableItems(root);
      if (items.length === 0) {
        event.preventDefault();
        root.focus({ preventScroll: true });
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const activeElement = document.activeElement;
      if (activeElement === root || !root.contains(activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      const index = openModals.lastIndexOf(modalId);
      if (index >= 0) openModals.splice(index, 1);
      if (previousFocus && document.contains(previousFocus)) previousFocus.focus({ preventScroll: true });
    };
  }, []);

  return (
    <div className="enterprise-modal" role="dialog" aria-modal="true" aria-label={title} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className={wide ? 'enterprise-modal-card wide' : 'enterprise-modal-card'} ref={cardRef} tabIndex={-1}>
        <header className="enterprise-modal-head">
          <h3>{title}</h3>
          <button type="button" className="enterprise-icon-button" onClick={onClose} aria-label="Close dialog">×</button>
        </header>
        <div className="enterprise-modal-body">{children}</div>
      </div>
    </div>
  );
}

export function Alert({ tone, children, onDismiss }: { tone: 'error' | 'success'; children: ReactNode; onDismiss?: () => void }) {
  return (
    <p className={`enterprise-alert ${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <span>{children}</span>
      {onDismiss && <button type="button" onClick={onDismiss} aria-label="Dismiss message">×</button>}
    </p>
  );
}

function asObject(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function displayHistoryValue(value: unknown) {
  if (value === undefined || value === null || value === '') return '—';
  if (Array.isArray(value)) return value.length ? value.map(String).join(', ') : '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function humanizeKey(key: string) {
  return key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').replace(/^./, (char) => char.toUpperCase());
}

export function HistoryList({ entries }: { entries: Row[] }) {
  if (!entries.length) return <p className="enterprise-muted">No history has been recorded yet.</p>;
  return (
    <div className="enterprise-history">
      {entries.map((entry) => {
        const action = String(entry.action ?? 'updated');
        const before = asObject(entry.before);
        const after = asObject(entry.after);
        const changes = action === 'created' || action === 'escalated'
          ? []
          : [...new Set([...Object.keys(before), ...Object.keys(after)])]
            .filter((key) => JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null))
            .map((key) => ({ key, label: humanizeKey(key), before: displayHistoryValue(before[key]), after: displayHistoryValue(after[key]) }));
        const created = action === 'created'
          ? Object.entries(after).filter(([, value]) => value !== null && value !== undefined && value !== '' && !(Array.isArray(value) && !value.length))
          : [];
        const escalationNote = action === 'escalated' && typeof after.note === 'string' && after.note ? after.note : null;
        return (
          <article className="enterprise-history-entry" key={entry.id}>
            <header>
              <span className={`enterprise-badge ${action === 'escalated' ? 'tone-urgent' : action === 'created' ? 'tone-active' : 'tone-neutral'}`}>{labelValue(action)}</span>
              <b>{entry.actorName ?? 'System'}</b>
              <time>{formatDateTime(entry.createdAt ?? entry.created_at)}</time>
            </header>
            {action === 'escalated' && (
              <p className="enterprise-history-text">
                Escalation level {String(before.escalationLevel ?? 0)} → <b>{String(after.escalationLevel ?? 0)}</b>
                {escalationNote ? <span className="enterprise-history-note">“{escalationNote}”</span> : null}
              </p>
            )}
            {action === 'created' && created.length > 0 && (
              <dl className="enterprise-diff created">
                {created.map(([key, value]) => (
                  <div key={key}><dt>{humanizeKey(key)}</dt><dd>{displayHistoryValue(value)}</dd></div>
                ))}
              </dl>
            )}
            {action !== 'created' && action !== 'escalated' && (
              changes.length > 0 ? (
                <dl className="enterprise-diff">
                  {changes.map((change) => (
                    <div key={change.key}>
                      <dt>{change.label}</dt>
                      <dd><span className="diff-before">{change.before}</span><span className="diff-arrow">→</span><span className="diff-after">{change.after}</span></dd>
                    </div>
                  ))}
                </dl>
              ) : <p className="enterprise-muted">No tracked field values changed in this update.</p>
            )}
          </article>
        );
      })}
    </div>
  );
}

type PreviewState = { kind: 'loading' } | { kind: 'image'; url: string } | { kind: 'pdf'; url: string } | { kind: 'text'; text: string } | { kind: 'error'; message: string };

export function FilePreviewDialog({ ctx, fileId, name, mimeType, version, onClose }: { ctx: EnterpriseContext; fileId: number; name: string; mimeType: string; version?: number; onClose: () => void }) {
  const [state, setState] = useState<PreviewState>({ kind: 'loading' });
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const downloadPath = `/api/files/${fileId}/download${version ? `?version=${version}` : ''}`;

  async function handleDownload() {
    if (downloading) return;
    setDownloading(true);
    setDownloadError(null);
    try {
      await ctx.downloadUrl(downloadPath, name);
    } catch (error) {
      setDownloadError(error instanceof Error ? error.message : 'Download failed.');
    } finally {
      setDownloading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    setDownloadError(null);
    setState({ kind: 'loading' });
    if (!canPreviewMime(mimeType)) {
      setState({ kind: 'error', message: 'Inline preview is not available for this file type. Download the file to open it.' });
      return undefined;
    }
    (async () => {
      try {
        const query = new URLSearchParams();
        if (version) query.set('version', String(version));
        query.set('preview', '1');
        const { blob } = await ctx.fetchBlob(`/api/files/${fileId}/download?${query.toString()}`);
        if (cancelled) return;
        if (mimeType.startsWith('image/')) {
          objectUrl = URL.createObjectURL(blob);
          setState({ kind: 'image', url: objectUrl });
        } else if (mimeType === 'application/pdf') {
          objectUrl = URL.createObjectURL(blob);
          setState({ kind: 'pdf', url: objectUrl });
        } else {
          const text = await blob.text();
          if (!cancelled) setState({ kind: 'text', text });
        }
      } catch (error) {
        if (!cancelled) setState({ kind: 'error', message: error instanceof Error ? error.message : 'Preview failed.' });
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [ctx, fileId, mimeType, version]);

  return (
    <Modal title={`${version ? `Version ${version} · ` : ''}${name}`} onClose={onClose} wide>
      {state.kind === 'loading' && <p className="enterprise-muted">Loading preview…</p>}
      {state.kind === 'error' && <p className="enterprise-alert error" role="alert">{state.message}</p>}
      {state.kind === 'image' && <img className="enterprise-preview-image" src={state.url} alt={name} />}
      {state.kind === 'pdf' && <iframe className="enterprise-preview-frame" src={state.url} title={name} />}
      {state.kind === 'text' && <pre className="enterprise-preview-text">{state.text}</pre>}
      {downloadError && <p className="enterprise-alert error" role="alert">{downloadError}</p>}
      <footer className="enterprise-modal-footer">
        <button type="button" className="enterprise-button" onClick={() => void handleDownload()} disabled={downloading}>{downloading ? 'Downloading…' : 'Download'}</button>
        <button type="button" className="primary-button" onClick={onClose}>Close</button>
      </footer>
    </Modal>
  );
}
