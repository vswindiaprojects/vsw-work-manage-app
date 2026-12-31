'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import FilesModule from './enterprise/FilesModule';
import FormsModule from './enterprise/FormsModule';
import IssuesModule from './enterprise/IssuesModule';
import RisksModule from './enterprise/RisksModule';
import { Alert, isManagerRole } from './enterprise/shared';
import type { ApiInit, EmployeeOption, EnterpriseContext, ProjectOption } from './enterprise/shared';

type ModuleKind = 'files' | 'forms' | 'risks' | 'issues';

function sectionKind(section: string): ModuleKind {
  const value = section.toLowerCase();
  if (value.includes('risk')) return 'risks';
  if (value.includes('issue')) return 'issues';
  if (value.includes('form')) return 'forms';
  return 'files';
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

function readToken() {
  if (typeof window === 'undefined') return '';
  return localStorage.getItem('worksphere_access_token') ?? '';
}

function readStoredUserId() {
  if (typeof window === 'undefined') return 0;
  try {
    const stored = JSON.parse(localStorage.getItem('worksphere_user') ?? 'null') as { id?: unknown } | null;
    const id = Number(stored?.id);
    return Number.isFinite(id) ? id : 0;
  } catch {
    return 0;
  }
}

function uniqueProjects(raw: unknown): ProjectOption[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  const projects: ProjectOption[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const id = Number(record.id);
    if (!Number.isFinite(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    projects.push({ id, name: String(record.name ?? `Project #${id}`), status: record.status ? String(record.status) : undefined });
  }
  return projects;
}

function parseFilename(disposition: string | null) {
  if (!disposition) return null;
  const utf8 = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(disposition);
  if (utf8?.[1]) {
    try {
      return decodeURIComponent(utf8[1].replace(/^"|"$/g, ''));
    } catch {
      return utf8[1].replace(/^"|"$/g, '');
    }
  }
  const plain = /filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;]+)/i.exec(disposition);
  const value = plain?.[1] ?? plain?.[2];
  return value ? value.trim() : null;
}

async function readError(response: Response) {
  const fallback = `Request failed (${response.status}${response.statusText ? ` ${response.statusText}` : ''}).`;
  try {
    const text = await response.text();
    if (!text) return fallback;
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return text.slice(0, 300) || fallback;
    }
    if (!body || typeof body !== 'object') return fallback;
    const data = body as Record<string, unknown>;
    const parts: string[] = [];
    if (typeof data.error === 'string' && data.error.trim()) parts.push(data.error.trim());
    if (Array.isArray(data.details)) {
      for (const detail of data.details) if (detail) parts.push(String(detail));
    }
    if (data.fields && typeof data.fields === 'object' && !Array.isArray(data.fields)) {
      for (const [field, message] of Object.entries(data.fields as Record<string, unknown>)) {
        parts.push(`${field}: ${Array.isArray(message) ? message.join(', ') : String(message)}`);
      }
    }
    if (parts.length === 0 && typeof data.message === 'string' && data.message.trim()) parts.push(data.message.trim());
    return parts.length ? parts.join(' • ') : fallback;
  } catch {
    return fallback;
  }
}

const NEEDS_SIGN_IN = 'Sign in to open this module. Workspace data is only available after you sign in.';

export default function EnterpriseModulesPage({ apiBase, section, onSignIn }: { apiBase?: string; section: string; onSignIn?: () => void }) {
  const base = (apiBase ?? process.env.NEXT_PUBLIC_API_URL ?? '').replace(/\/$/, '');
  const kind = sectionKind(section);

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [role, setRole] = useState('');
  const [userId, setUserId] = useState(0);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);

  useEffect(() => {
    const retry = () => setAttempt((value) => value + 1);
    window.addEventListener('worksphere:session-updated', retry);
    window.addEventListener('worksphere:session-expired', retry);
    return () => {
      window.removeEventListener('worksphere:session-updated', retry);
      window.removeEventListener('worksphere:session-expired', retry);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setStatus('loading');
      setLoadError(null);
      setNeedsSignIn(false);
      if (!base) {
        setLoadError('The API address is not configured. Set NEXT_PUBLIC_API_URL for this deployment.');
        setStatus('error');
        return;
      }
      const token = readToken();
      if (!token) {
        setNeedsSignIn(true);
        setLoadError(NEEDS_SIGN_IN);
        setStatus('error');
        return;
      }
      try {
        const response = await fetch(`${base}/api/portals/me`, {
          headers: { Authorization: `Bearer ${token}` },
          credentials: 'include',
        });
        if (response.status === 401) {
          if (!cancelled) {
            setNeedsSignIn(true);
            setLoadError(NEEDS_SIGN_IN);
            setStatus('error');
          }
          return;
        }
        if (!response.ok) throw new Error(await readError(response));
        const payload = await response.json() as { data?: Record<string, unknown> };
        if (cancelled) return;
        const data = payload.data ?? {};
        const nextRole = String(data.role ?? '');
        const parsedUserId = Number(data.userId);
        const nextUserId = Number.isFinite(parsedUserId) && parsedUserId > 0 ? parsedUserId : readStoredUserId();
        const nextProjects = uniqueProjects(data.projects);
        let nextEmployees: EmployeeOption[] = [];
        if (isManagerRole(nextRole)) {
          const empResponse = await fetch(`${base}/api/forms/eligible-employees`, {
            headers: { Authorization: `Bearer ${token}` },
            credentials: 'include',
          });
          if (empResponse.ok) {
            const empPayload = await empResponse.json() as { data?: unknown };
            if (Array.isArray(empPayload.data)) {
              nextEmployees = empPayload.data
                .map((item): EmployeeOption | null => {
                  const record = item as Record<string, unknown>;
                  const id = Number(record.id);
                  if (!Number.isFinite(id) || id <= 0) return null;
                  return {
                    id,
                    fullName: String(record.fullName ?? `Employee #${id}`),
                    employeeCode: record.employeeCode ? String(record.employeeCode) : undefined,
                    designation: record.designation ? String(record.designation) : undefined,
                  };
                })
                .filter((item): item is EmployeeOption => item !== null);
            }
          } else if (empResponse.status === 401) {
            if (!cancelled) {
              setNeedsSignIn(true);
              setLoadError(NEEDS_SIGN_IN);
              setStatus('error');
            }
            return;
          } else if (empResponse.status === 403) {
            throw new Error(await readError(empResponse));
          }
        }
        if (cancelled) return;
        setRole(nextRole);
        setUserId(nextUserId);
        setProjects(nextProjects);
        setEmployees(nextEmployees);
        setStatus('ready');
      } catch (error) {
        if (cancelled) return;
        setLoadError(errorMessage(error));
        setStatus('error');
      }
    })();
    return () => { cancelled = true; };
  }, [base, attempt, section]);

  const authHeaders = useCallback((): Record<string, string> => {
    const token = readToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  }, []);

  const api = useCallback(async <T = any>(url: string, init: ApiInit = {}): Promise<T> => {
    const { body, headers, ...rest } = init;
    const finalHeaders = new Headers(headers as HeadersInit | undefined);
    const token = readToken();
    if (token) finalHeaders.set('Authorization', `Bearer ${token}`);
    let finalBody: BodyInit | undefined;
    if (body !== undefined && body !== null) {
      if (typeof FormData !== 'undefined' && body instanceof FormData) {
        finalBody = body;
      } else if (typeof body === 'string' || body instanceof Blob || body instanceof URLSearchParams || body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
        finalBody = body as BodyInit;
      } else {
        finalHeaders.set('Content-Type', 'application/json');
        finalBody = JSON.stringify(body);
      }
    }
    const response = await fetch(`${base}${url}`, {
      ...rest,
      headers: finalHeaders,
      body: finalBody,
      credentials: 'include',
    });
    if (!response.ok) throw new Error(await readError(response));
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    if (!text) return undefined as T;
    const payload = JSON.parse(text) as Record<string, unknown>;
    return (payload && typeof payload === 'object' && 'data' in payload ? payload.data : payload) as T;
  }, [base]);

  const fetchBlob = useCallback(async (url: string) => {
    const response = await fetch(`${base}${url}`, { headers: authHeaders(), credentials: 'include' });
    if (!response.ok) throw new Error(await readError(response));
    const blob = await response.blob();
    const filename = parseFilename(response.headers.get('Content-Disposition'));
    return { blob, filename };
  }, [base, authHeaders]);

  const downloadUrl = useCallback(async (url: string, fallbackName?: string) => {
    const { blob, filename } = await fetchBlob(url);
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename ?? fallbackName ?? 'download';
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  }, [fetchBlob]);

  const ctx = useMemo<EnterpriseContext | null>(() => {
    if (status !== 'ready') return null;
    return { apiBase: base, role, userId, projects, employees, api, fetchBlob, downloadUrl };
  }, [status, base, role, userId, projects, employees, api, fetchBlob, downloadUrl]);

  if (!ctx) {
    return (
      <section className="enterprise-module">
        <div className="enterprise-module-head">
          <div>
            <p className="enterprise-eyebrow">Workspace module</p>
            <h2>{section}</h2>
          </div>
        </div>
        {status === 'loading' ? (
          <p className="enterprise-loading panel">Loading {section.toLowerCase()}…</p>
        ) : (
          <div className="enterprise-empty panel">
            <strong>{needsSignIn ? 'Sign in to open this module' : 'This module could not be opened'}</strong>
            <span>{loadError ?? 'Try reloading this module.'}</span>
            {loadError && <Alert tone="error">{loadError}</Alert>}
            <div className="enterprise-actions">
              {needsSignIn && onSignIn && (
                <button type="button" className="primary-button" onClick={onSignIn}>
                  Sign in
                </button>
              )}
              <button type="button" className={needsSignIn && onSignIn ? 'enterprise-button' : 'primary-button'} onClick={() => setAttempt((value) => value + 1)}>
                <RefreshCw size={14} /> Try again
              </button>
            </div>
          </div>
        )}
      </section>
    );
  }

  if (kind === 'risks' || kind === 'issues') return <RiskIssueSwitcher key={section} ctx={ctx} initial={kind} />;
  if (kind === 'forms') return <FormsModule ctx={ctx} />;
  return <FilesModule ctx={ctx} />;
}

function RiskIssueSwitcher({ ctx, initial }: { ctx: EnterpriseContext; initial: 'risks' | 'issues' }) {
  const [activeKind, setActiveKind] = useState<'risks' | 'issues'>(initial);
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" className={activeKind === 'risks' ? 'primary-button' : 'select-button'} onClick={() => setActiveKind('risks')}>Risks</button>
        <button type="button" className={activeKind === 'issues' ? 'primary-button' : 'select-button'} onClick={() => setActiveKind('issues')}>Issues</button>
      </div>
      {activeKind === 'risks' ? <RisksModule ctx={ctx} /> : <IssuesModule ctx={ctx} />}
    </div>
  );
}
