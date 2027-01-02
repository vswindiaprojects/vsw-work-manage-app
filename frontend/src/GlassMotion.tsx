'use client';

import { useCallback, useEffect, useRef, useState, type ComponentType, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type WheelEvent as ReactWheelEvent } from 'react';
import { Check, ChevronDown, Inbox, Search } from 'lucide-react';

type IconType = ComponentType<{ size?: number; strokeWidth?: number; className?: string }>;

/* --------------------------------------------------------------------------
   Shared motion helpers
   -------------------------------------------------------------------------- */

export function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);
  return reduced;
}

/**
 * Global Liquid Glass interaction layer:
 * - Specular Tracking: cursor/touch position updates --spec-x / --spec-y on glass surfaces.
 * - Hold to Confirm: every destructive "Delete …" button requires a press-and-hold with a
 *   circular progress ring; releasing early cancels immediately, keyboard activation stays instant.
 */
export function useLiquidMotion() {
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const cleanups: Array<() => void> = [];

    /* ----------------------------- Specular tracking ----------------------------- */
    // Only run cursor-driven specular painting on fine-pointer desktops; touch devices skip it for 60fps scrolling.
    const finePointer = window.matchMedia?.('(hover: hover) and (pointer: fine)').matches ?? true;
    if (!reduced && finePointer && window.innerWidth > 850) {
      const specSelector = [
        '.panel', '.stat-card', '.client-summary article', '.project-summary article',
        '.goal-card', '.billing-plan-card', '.leave-balance-card', '.login-dialog',
        '.notification-popover', '.global-search-results', '.island-morph', '.glass-dock',
        '.dock-pill', '.workspace-switch', '.profile', '.punch-panel', '.employee-punch-panel',
      ].join(',');
      let raf = 0;
      let pending: { el: HTMLElement; x: number; y: number } | null = null;
      const apply = () => {
        raf = 0;
        if (!pending) return;
        const { el, x, y } = pending;
        const rect = el.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        el.style.setProperty('--spec-x', `${(((x - rect.left) / rect.width) * 100).toFixed(1)}%`);
        el.style.setProperty('--spec-y', `${(((y - rect.top) / rect.height) * 100).toFixed(1)}%`);
      };
      const onMove = (event: PointerEvent) => {
        const target = event.target instanceof Element ? event.target.closest<HTMLElement>(specSelector) : null;
        if (!target) { pending = null; return; }
        pending = { el: target, x: event.clientX, y: event.clientY };
        if (!raf) raf = requestAnimationFrame(apply);
      };
      window.addEventListener('pointermove', onMove, { passive: true });
      cleanups.push(() => {
        window.removeEventListener('pointermove', onMove);
        if (raf) cancelAnimationFrame(raf);
      });
    }

    /* ----------------------------- Hold to confirm ----------------------------- */
    const dangerSelector = [
      'button[aria-label^="Delete" i]',
      'button[aria-label*=" delete" i]',
      'button[aria-label^="Remove" i]',
      'button[data-hold-confirm="true"]',
    ].join(',');
    const HOLD_MS = 720;
    type ActiveHold = { btn: HTMLElement; cancel: () => void; complete: () => void };
    let active: ActiveHold | null = null;
    const armedUntil = new WeakMap<HTMLElement, number>();

    const cleanupHold = (hold: ActiveHold | null) => {
      if (!hold) return;
      hold.cancel();
      const ring = hold.btn.querySelector('.hold-confirm-ring');
      ring?.remove();
      hold.btn.classList.remove('hold-confirm-active');
      hold.btn.removeAttribute('data-holding');
      if (active === hold) active = null;
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 && event.pointerType === 'mouse') return;
      const btn = event.target instanceof Element ? event.target.closest<HTMLElement>(dangerSelector) : null;
      if (!btn || (btn as HTMLButtonElement).disabled) return;
      if (active) cleanupHold(active);

      const ring = document.createElement('span');
      ring.className = 'hold-confirm-ring';
      ring.setAttribute('aria-hidden', 'true');
      ring.style.setProperty('--hold', '0');
      btn.appendChild(ring);
      btn.classList.add('hold-confirm-active');
      btn.setAttribute('data-holding', 'true');

      const start = performance.now();
      let raf = 0;
      let finished = false;
      const tick = () => {
        if (finished) return;
        const progress = Math.min(1, (performance.now() - start) / HOLD_MS);
        ring.style.setProperty('--hold', progress.toFixed(3));
        if (progress < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);

      const timer = window.setTimeout(() => {
        if (finished) return;
        finished = true;
        cleanupHold(hold);
        armedUntil.set(btn, Date.now() + 600);
        btn.click();
      }, HOLD_MS);

      const cancelHold = () => {
        finished = true;
        window.clearTimeout(timer);
        if (raf) cancelAnimationFrame(raf);
      };
      const completeHold = () => {
        if (finished) return;
        finished = true;
        window.clearTimeout(timer);
        if (raf) cancelAnimationFrame(raf);
      };

      const removeListeners = () => {
        window.removeEventListener('pointerup', onPointerUp, true);
        window.removeEventListener('pointercancel', onPointerCancel, true);
        window.removeEventListener('pointermove', onPointerMove, true);
        window.removeEventListener('blur', onPointerCancel);
      };
      const finishCancel = () => {
        cancelHold();
        removeListeners();
        cleanupHold(hold);
      };
      const onPointerUp = () => finishCancel();
      const onPointerCancel = () => finishCancel();
      const onPointerMove = (move: PointerEvent) => {
        const rect = btn.getBoundingClientRect();
        if (move.clientX < rect.left - 14 || move.clientX > rect.right + 14 || move.clientY < rect.top - 14 || move.clientY > rect.bottom + 14) finishCancel();
      };

      const hold: ActiveHold = {
        btn,
        cancel: () => { cancelHold(); removeListeners(); },
        complete: () => { completeHold(); removeListeners(); cleanupHold(hold); },
      };
      active = hold;
      window.addEventListener('pointerup', onPointerUp, true);
      window.addEventListener('pointercancel', onPointerCancel, true);
      window.addEventListener('pointermove', onPointerMove, true);
      window.addEventListener('blur', onPointerCancel);
    };

    const onClickCapture = (event: MouseEvent) => {
      const btn = event.target instanceof Element ? event.target.closest<HTMLElement>(dangerSelector) : null;
      if (!btn) return;
      if (event.detail === 0) { active = null; return; }
      const until = armedUntil.get(btn) ?? 0;
      if (Date.now() <= until) { armedUntil.delete(btn); return; }
      event.preventDefault();
      event.stopPropagation();
      btn.classList.remove('hold-nudge');
      void btn.offsetWidth;
      btn.classList.add('hold-nudge');
      window.setTimeout(() => btn.classList.remove('hold-nudge'), 380);
    };

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('click', onClickCapture, true);
    cleanups.push(() => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('click', onClickCapture, true);
      if (active) cleanupHold(active);
    });

    return () => cleanups.forEach((cleanup) => cleanup());
  }, []);
}

/** Progressive Blur: layered, masked backdrop filters beneath the floating topbar. */
export function ProgressiveBlurVeil() {
  return (
    <div className="progressive-veil" aria-hidden="true">
      <span className="veil-soft" />
      <span className="veil-mid" />
      <span className="veil-strong" />
    </div>
  );
}

/* --------------------------------------------------------------------------
   Island Morph — Dynamic Island inspired status capsule
   compact -> expanded -> notification states
   -------------------------------------------------------------------------- */

export function IslandMorph({
  connected,
  role,
  notice,
  unreadCount,
  onSearch,
  onNotifications,
  onInbox,
  inboxAvailable,
}: {
  connected: boolean;
  role?: string;
  notice?: string;
  unreadCount: number;
  onSearch: () => void;
  onNotifications: () => void;
  onInbox?: () => void;
  inboxAvailable?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const roleLabel = role ? role.replaceAll('_', ' ') : 'workspace';

  useEffect(() => {
    if (!expanded) return;
    const close = (event: PointerEvent) => {
      if (rootRef.current && event.target instanceof Node && !rootRef.current.contains(event.target)) setExpanded(false);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setExpanded(false); };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [expanded]);

  const notification = Boolean(notice);
  const state = notification ? 'notification' : expanded ? 'expanded' : 'compact';

  return (
    <div ref={rootRef} className={`island-morph is-${state}`} data-state={state} role="status" aria-live="polite">
      <button
        type="button"
        className="island-main"
        aria-expanded={expanded}
        aria-label={`Workspace status: ${notification ? notice : connected ? 'live' : 'offline'}`}
        onClick={() => setExpanded((value) => !value)}
      >
        <span className={`island-orb ${connected ? 'is-live' : ''}`} aria-hidden="true">
          {notification ? <Check size={13} strokeWidth={2.6} /> : <i />}
        </span>
        <span className="island-copy">
          <strong>{notification ? 'Workspace update' : connected ? 'Live workspace' : 'Not connected'}</strong>
          <small>{notification ? notice : `${roleLabel}${unreadCount > 0 ? ` · ${unreadCount} new` : ''}`}</small>
        </span>
        <ChevronDown size={14} className="island-chevron" aria-hidden="true" />
      </button>
      <div className="island-actions" aria-hidden={!expanded}>
        <button type="button" tabIndex={expanded ? 0 : -1} onClick={() => { onSearch(); setExpanded(false); }}>
          <Search size={14} /> Search <kbd>⌘K</kbd>
        </button>
        <button type="button" tabIndex={expanded ? 0 : -1} onClick={() => { onNotifications(); setExpanded(false); }}>
          <span className="island-action-dot" /> Alerts {unreadCount > 0 ? `(${unreadCount})` : ''}
        </button>
        {inboxAvailable && onInbox && (
          <button type="button" tabIndex={expanded ? 0 : -1} onClick={() => { onInbox(); setExpanded(false); }}>
            <Inbox size={14} /> Inbox
          </button>
        )}
      </div>
    </div>
  );
}

/* --------------------------------------------------------------------------
   Momentum Dock — Liquid Glass pill navigation with drag momentum + rubber band
   -------------------------------------------------------------------------- */

type DockItem = { label: string; icon?: IconType };

export function MomentumDock({
  items,
  active,
  onSelect,
}: {
  items: DockItem[];
  active: string;
  onSelect: (label: string) => void;
}) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const state = useRef({
    x: 0, targetX: 0, max: 0, dragging: false, pointerId: -1,
    startX: 0, startOffset: 0, lastX: 0, lastT: 0, velocity: 0,
    moved: false, raf: 0, animating: false,
  });
  const reduced = usePrefersReducedMotion();

  const applyX = useCallback((value: number) => {
    state.current.x = value;
    if (trackRef.current) trackRef.current.style.transform = `translate3d(${value}px, 0, 0)`;
  }, []);

  const measure = useCallback(() => {
    const viewport = viewportRef.current;
    const track = trackRef.current;
    if (!viewport || !track) return;
    state.current.max = Math.max(0, track.scrollWidth - viewport.clientWidth);
    const clamped = Math.max(-state.current.max, Math.min(0, state.current.x));
    applyX(clamped);
  }, [applyX]);

  useEffect(() => {
    measure();
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('resize', measure);
      if (state.current.raf) cancelAnimationFrame(state.current.raf);
    };
  }, [measure, items.length]);

  const rubber = (raw: number) => {
    const { max } = state.current;
    const dim = Math.max(220, viewportRef.current?.clientWidth ?? 320);
    if (raw > 0) {
      const overshoot = raw;
      return (1 - 1 / ((overshoot * 0.55) / dim + 1)) * dim;
    }
    if (raw < -max) {
      const overshoot = -raw - max;
      return -max - (1 - 1 / ((overshoot * 0.55) / dim + 1)) * dim;
    }
    return raw;
  };

  const stopAnimation = () => {
    if (state.current.raf) cancelAnimationFrame(state.current.raf);
    state.current.raf = 0;
    state.current.animating = false;
  };

  const startMomentum = (velocity: number) => {
    const s = state.current;
    stopAnimation();
    if (reduced) {
      applyX(Math.max(-s.max, Math.min(0, s.x)));
      return;
    }
    const min = -s.max;
    let position = s.x;
    let currentVelocity = velocity;
    // Never project further out of bounds: release outside the edges springs back.
    if (position > 0) currentVelocity = Math.min(currentVelocity, 0);
    if (position < min) currentVelocity = Math.max(currentVelocity, 0);
    const step = () => {
      if (position > 0 || position < min) {
        const target = position > 0 ? 0 : min;
        currentVelocity += (target - position) * 0.14;
        currentVelocity *= 0.78;
        position += currentVelocity;
        if (Math.abs(target - position) < 0.4 && Math.abs(currentVelocity) < 0.04) {
          applyX(target);
          stopAnimation();
          return;
        }
        applyX(rubber(position));
        s.raf = requestAnimationFrame(step);
        return;
      }
      position += currentVelocity * 16;
      currentVelocity *= 0.94;
      if (position > 0 || position < min) {
        applyX(rubber(position));
      } else {
        applyX(position);
        if (Math.abs(currentVelocity) < 0.02) {
          applyX(position);
          stopAnimation();
          return;
        }
      }
      s.raf = requestAnimationFrame(step);
    };
    s.animating = true;
    s.raf = requestAnimationFrame(step);
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest('button') && state.current.moved) return;
    const s = state.current;
    stopAnimation();
    s.dragging = true;
    s.moved = false;
    s.pointerId = event.pointerId;
    s.startX = event.clientX;
    s.startOffset = s.x;
    s.lastX = event.clientX;
    s.lastT = performance.now();
    s.velocity = 0;
    viewportRef.current?.classList.add('is-dragging');
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const s = state.current;
    if (!s.dragging || event.pointerId !== s.pointerId) return;
    const dx = event.clientX - s.startX;
    if (!s.moved && Math.abs(dx) > 5) {
      s.moved = true;
      try { viewportRef.current?.setPointerCapture(event.pointerId); } catch { /* ignore */ }
    }
    if (!s.moved) return;
    const now = performance.now();
    const dt = Math.max(1, now - s.lastT);
    s.velocity = (event.clientX - s.lastX) / dt;
    s.lastX = event.clientX;
    s.lastT = now;
    const raw = s.startOffset + dx;
    const next = reduced ? Math.max(-s.max, Math.min(0, raw)) : rubber(raw);
    applyX(next);
  };

  const release = (event: ReactPointerEvent<HTMLDivElement>) => {
    const s = state.current;
    if (!s.dragging || event.pointerId !== s.pointerId) return;
    s.dragging = false;
    viewportRef.current?.classList.remove('is-dragging');
    try { viewportRef.current?.releasePointerCapture(event.pointerId); } catch { /* ignore */ }
    if (!s.moved) return;
    const now = performance.now();
    if (now - s.lastT > 90) s.velocity = 0;
    startMomentum(s.velocity * 16);
    window.setTimeout(() => { s.moved = false; }, 60);
  };

  const onClickCapture = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (state.current.moved) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  const onWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
    if (state.current.max <= 0) return;
    event.preventDefault();
    stopAnimation();
    applyX(Math.max(-state.current.max, Math.min(0, state.current.x - event.deltaY)));
  };

  if (!items.length) return null;

  return (
    <div className="glass-dock" aria-label="Quick navigation">
      <div
        className="dock-viewport"
        ref={viewportRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={release}
        onPointerCancel={release}
        onClickCapture={onClickCapture}
        onWheel={onWheel}
      >
        <div className="dock-track" ref={trackRef}>
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.label}
                type="button"
                className={`dock-pill ${active === item.label ? 'is-active' : ''}`}
                onClick={() => onSelect(item.label)}
                aria-current={active === item.label ? 'page' : undefined}
              >
                {Icon ? <Icon size={15} strokeWidth={1.9} /> : null}
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>
      <span className="dock-grip" aria-hidden="true" />
    </div>
  );
}

/** Small reusable glass icon badge used by the upgraded dashboard header. */
export function GlassBadge({ children }: { children: ReactNode }) {
  return <span className="glass-badge">{children}</span>;
}
