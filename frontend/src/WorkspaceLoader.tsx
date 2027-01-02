'use client';

export function WorkspaceLoader({ label = 'Opening your workspace', detail = 'Loading live workspace data…', compact = false }: { label?: string; detail?: string; compact?: boolean }) {
  return (
    <div className={`ws-loader ${compact ? 'ws-loader-compact' : ''}`} role="status" aria-live="polite" aria-label={label}>
      <div className="ws-loader-stage" aria-hidden="true">
        <span className="ws-loader-ring ws-loader-ring-a" />
        <span className="ws-loader-ring ws-loader-ring-b" />
        <span className="ws-loader-orb ws-loader-orb-a" />
        <span className="ws-loader-orb ws-loader-orb-b" />
        <span className="ws-loader-mark">W<span className="ws-loader-shine" /></span>
      </div>
      <strong className="ws-loader-title">
        {label}
        <span className="ws-loader-dots" aria-hidden="true"><i /><i /><i /></span>
      </strong>
      {!compact && <span className="ws-loader-detail">{detail}</span>}
      <span className="ws-loader-bar" aria-hidden="true"><i /></span>
    </div>
  );
}

export function WorkspaceBootScreen({ label = 'Opening WorkSphere', detail = 'Preparing your Liquid Glass workspace…' }: { label?: string; detail?: string }) {
  return <main className="clerk-auth-page"><WorkspaceLoader label={label} detail={detail} /></main>;
}

export default WorkspaceLoader;
