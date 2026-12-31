'use client';

import { useEffect, useMemo, useState, type CSSProperties } from 'react';

type Point = { month: string; projects: number; tasks: number };
type Mode = 'line' | 'bars' | 'bounce';

const LEFT = 42, RIGHT = 728, TOP = 10, BASE = 142;
const W = 740, H = 168;

const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
const bounceEase = (t: number) => (t < 1 ? 1 - Math.pow(2, -7 * t) * Math.cos(t * 16) : 1);

function sampleCurve(xs: number[], ys: number[], steps = 24): [number, number][] {
  const n = xs.length;
  if (!n) return [];
  if (n === 1) return [[xs[0], ys[0]]];
  const dx: number[] = [], slope: number[] = [], m: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const h = Math.max(0.001, xs[i + 1] - xs[i]);
    dx.push(h);
    slope.push((ys[i + 1] - ys[i]) / h);
  }
  for (let i = 0; i < n; i++) {
    if (i === 0) m.push(slope[0]);
    else if (i === n - 1) m.push(slope[n - 2]);
    else m.push(slope[i - 1] * slope[i] <= 0 ? 0 : (2 * slope[i - 1] * slope[i]) / (slope[i - 1] + slope[i]));
  }
  const out: [number, number][] = [[xs[0], ys[0]]];
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i];
    const lo = Math.min(ys[i], ys[i + 1], BASE), hi = Math.max(ys[i], ys[i + 1]);
    for (let k = 1; k <= steps; k++) {
      const s = k / steps, s2 = s * s, s3 = s2 * s;
      const x = xs[i] + h * s;
      const y = (2 * s3 - 3 * s2 + 1) * ys[i] + (s3 - 2 * s2 + s) * h * m[i] + (-2 * s3 + 3 * s2) * ys[i + 1] + (s3 - s2) * h * m[i + 1];
      out.push([x, Math.min(BASE, Math.max(lo - 0.5, Math.min(hi + 0.5, y)))]);
    }
  }
  return out;
}

function partialPath(pts: [number, number][], endX: number): string {
  if (!pts.length || endX < pts[0][0] - 0.01) return '';
  const seg: string[] = [];
  for (const [x, y] of pts) {
    if (x <= endX + 0.01) seg.push(`${x.toFixed(1)} ${y.toFixed(1)}`);
    else break;
  }
  for (let i = 1; i < pts.length; i++) {
    if (pts[i][0] >= endX) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
      if (x1 > x0) {
        const f = Math.max(0, Math.min(1, (endX - x0) / (x1 - x0)));
        seg.push(`${endX.toFixed(1)} ${(y0 + (y1 - y0) * f).toFixed(1)}`);
      }
      break;
    }
  }
  return seg.length ? 'M' + seg.join(' L') : '';
}

const fullPath = (pts: [number, number][]) => (pts.length ? 'M' + pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(' L') : '');

function headPoint(pts: [number, number][], endX: number): [number, number] | null {
  if (!pts.length || endX < pts[0][0] - 0.01) return null;
  let prev = pts[0];
  for (const p of pts) {
    if (p[0] >= endX) {
      const [x0, y0] = prev, [x1, y1] = p;
      if (x1 <= x0) return p;
      const f = Math.max(0, Math.min(1, (endX - x0) / (x1 - x0)));
      return [endX, y0 + (y1 - y0) * f];
    }
    prev = p;
  }
  return pts[pts.length - 1];
}

export default function ActivityChart({ data, connected = false, cumulative = false }: { data: Point[]; connected?: boolean; cumulative?: boolean }) {
  const [mode, setMode] = useState<Mode>('line');
  const [runId, setRunId] = useState(0);
  const [t, setT] = useState(0);

  useEffect(() => {
    if (!connected || !data.length || typeof window === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setT(1);
      return;
    }
    const n = data.length;
    const duration = mode === 'line' ? (n <= 16 ? 4500 : 4200) : 3000;
    let finished = false;
    let running = false;
    let elapsed = 0;
    let segmentStart = 0;
    let lastTick = 0;
    let raf = 0, guard = 0, fallback = 0, interval = 0;

    const clearTimers = () => {
      if (raf) cancelAnimationFrame(raf);
      if (guard) clearTimeout(guard);
      if (fallback) clearTimeout(fallback);
      if (interval) clearInterval(interval);
      raf = guard = fallback = interval = 0;
    };
    const onVisibility = () => {
      if (document.hidden) {
        if (running) {
          elapsed += Date.now() - segmentStart;
          running = false;
          clearTimers();
        }
      } else {
        start();
      }
    };
    const cleanup = () => {
      clearTimers();
      document.removeEventListener('visibilitychange', onVisibility);
    };
    const finish = () => {
      if (finished) return;
      finished = true;
      running = false;
      cleanup();
      setT(1);
    };
    const update = () => {
      lastTick = Date.now();
      const p = Math.min(1, (elapsed + lastTick - segmentStart) / duration);
      if (p >= 1) finish();
      else setT(p);
    };
    const start = () => {
      if (running || finished || document.hidden) return;
      running = true;
      segmentStart = Date.now();
      lastTick = segmentStart;
      setT(Math.min(1, elapsed / duration));
      const loop = () => {
        update();
        if (!finished) raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
      guard = window.setTimeout(finish, Math.max(50, duration - elapsed) + 500);
      fallback = window.setTimeout(() => {
        if (finished || interval) return;
        if (Date.now() - lastTick > 220) {
          interval = window.setInterval(() => {
            update();
            if (finished && interval) { clearInterval(interval); interval = 0; }
          }, 30);
        }
      }, 260);
    };

    document.addEventListener('visibilitychange', onVisibility);
    setT(0);
    if (!document.hidden) start();

    return () => {
      finished = true;
      running = false;
      clearTimers();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [mode, runId, data, connected]);

  const geom = useMemo(() => {
    const n = data.length;
    const maxVal = data.reduce((m, d) => Math.max(m, d.projects, d.tasks), 0);
    const step = Math.max(1, Math.ceil(maxVal / 4));
    const topVal = step * 4;
    const X = (i: number) => (n <= 1 ? LEFT : LEFT + (RIGHT - LEFT) * (i / (n - 1)));
    const Y = (v: number) => BASE - (v / topVal) * (BASE - TOP);
    const xs = data.map((_, i) => X(i));
    const py = data.map((d) => Y(d.projects));
    const ty = data.map((d) => Y(d.tasks));
    const steps = n > 40 ? 12 : 24;
    const SP = sampleCurve(xs, py, steps), ST = sampleCurve(xs, ty, steps);
    const totalP = cumulative ? (data[n - 1]?.projects ?? 0) : data.reduce((s, d) => s + d.projects, 0);
    const totalT = cumulative ? (data[n - 1]?.tasks ?? 0) : data.reduce((s, d) => s + d.tasks, 0);
    return { n, step, topVal, X, Y, SP, ST, totalP, totalT };
  }, [data, cumulative]);

  if (!connected) {
    return (
      <div className="chart-empty" role="status" style={{ width: '100%', minHeight: 140, display: 'grid', placeItems: 'center', color: '#9293a0', fontSize: 12, textAlign: 'center' }}>
        Sign in to load live project activity.
      </div>
    );
  }

  const { n, step, topVal, X, Y, SP, ST, totalP, totalT } = geom;
  const novFrac = n > 2 ? (n - 2) / (n - 1) : 0.5;
  const xFrac = n <= 1
    ? 1
    : n <= 16
      ? (t < 0.55 ? novFrac * (t / 0.55) : novFrac + (1 - novFrac) * easeInOutCubic((t - 0.55) / 0.45))
      : easeInOutCubic(t);
  const endX = X(0) + (X(n - 1) - X(0)) * xFrac;
  const bounceE = bounceEase(t);

  let projD = '', taskD = '', areaD = '';
  if (mode === 'line') {
    projD = partialPath(SP, endX);
    taskD = partialPath(ST, endX);
    areaD = taskD ? `${taskD} L${endX.toFixed(1)} ${BASE} L${X(0)} ${BASE}Z` : '';
  } else if (mode === 'bounce') {
    const sy = (y: number) => BASE - (BASE - y) * bounceE;
    const mapPts = (pts: [number, number][]) => pts.map(([x, y]) => [x, sy(y)] as [number, number]);
    const pPts = mapPts(SP), tPts = mapPts(ST);
    projD = fullPath(pPts);
    taskD = fullPath(tPts);
    areaD = tPts.length ? `${fullPath(tPts)} L${X(n - 1).toFixed(1)} ${BASE} L${X(0)} ${BASE}Z` : '';
  }

  const countE = mode === 'bars' ? easeOutCubic(t) : easeInOutCubic(t);
  const labelCount = Math.min(n, n <= 16 ? n : 8);
  const labelSet = new Set(Array.from({ length: labelCount }, (_, k) => Math.round((k * (n - 1)) / Math.max(1, labelCount - 1))));
  const headP = mode === 'line' && t < 1 ? headPoint(SP, endX) : null;
  const headT = mode === 'line' && t < 1 ? headPoint(ST, endX) : null;
  const barStagger = n > 16 ? 0.4 / Math.max(1, n - 1) : 0.05;
  const btnStyle = (active: boolean): CSSProperties => ({
    font: 'inherit', fontSize: 12, background: '#fff', color: active ? '#5b50e8' : '#1c2033',
    border: `1px solid ${active ? '#5b50e8' : '#e8eaf2'}`, borderRadius: 8, padding: '5px 11px', cursor: 'pointer',
    fontWeight: active ? 600 : 500,
  });

  return (
    <div style={{ width: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginTop: 12 }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" aria-pressed={mode === 'line'} style={btnStyle(mode === 'line')} onClick={() => { setMode('line'); setRunId((v) => v + 1); }}>Line</button>
          <button type="button" aria-pressed={mode === 'bars'} style={btnStyle(mode === 'bars')} onClick={() => { setMode('bars'); setRunId((v) => v + 1); }}>Bars</button>
          <button type="button" aria-pressed={mode === 'bounce'} style={btnStyle(mode === 'bounce')} onClick={() => { setMode('bounce'); setRunId((v) => v + 1); }}>Bounce</button>
        </div>
        <button type="button" style={btnStyle(false)} onClick={() => setRunId((v) => v + 1)}>Replay</button>
      </div>

      <div className="chart-legend" style={{ justifyContent: 'flex-start', gap: 22, margin: '10px 0 4px', fontSize: 12 }}>
        <span><i className="legend-dot indigo-dot" />Projects <b style={{ color: '#1c2033', marginLeft: 5, fontVariantNumeric: 'tabular-nums' }}>{Math.round(totalP * countE)}</b></span>
        <span><i className="legend-dot blue-dot" />Tasks completed <b style={{ color: '#1c2033', marginLeft: 5, fontVariantNumeric: 'tabular-nums' }}>{Math.round(totalT * countE)}</b></span>
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} style={{ display: 'block', width: '100%', height: 'auto', minHeight: 130 }} role="img" aria-label="Projects and tasks completed over time">
        <defs>
          <linearGradient id="paTasksFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#3b82f6" stopOpacity={0.16} />
            <stop offset="100%" stopColor="#3b82f6" stopOpacity={0.02} />
          </linearGradient>
          <radialGradient id="paHeadGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity={0.9} />
            <stop offset="45%" stopColor="#5b50e8" stopOpacity={0.35} />
            <stop offset="100%" stopColor="#5b50e8" stopOpacity={0} />
          </radialGradient>
          <radialGradient id="paHeadGlowBlue" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity={0.9} />
            <stop offset="45%" stopColor="#3b82f6" stopOpacity={0.35} />
            <stop offset="100%" stopColor="#3b82f6" stopOpacity={0} />
          </radialGradient>
        </defs>
        {Array.from({ length: 5 }, (_, k) => {
          const v = (step * k);
          const y = Y(v);
          return <g key={k}><line x1={38} x2={734} y1={y} y2={y} stroke="#eef0f5" /><text x={30} y={y + 4} textAnchor="end" fill="#8d93a5" fontSize={11}>{Math.round(v)}</text></g>;
        })}
        {data.map((d, i) => labelSet.has(i) ? (
          <text key={i} x={X(i)} y={162} textAnchor={i === n - 1 ? 'end' : i === 0 ? 'start' : 'middle'} fill="#8d93a5" fontSize={11}>{d.month}</text>
        ) : null)}

        {mode === 'bars' ? (
          <g>
            {data.map((d, i) => {
              const k = Math.max(0, Math.min(1, (t - i * barStagger) / 0.45));
              const grow = easeOutCubic(k);
              const baseP = (d.projects / topVal) * (BASE - TOP);
              const baseT = (d.tasks / topVal) * (BASE - TOP);
              const hp = grow > 0.002 && baseP > 0 ? Math.max(2, baseP * grow) : 0;
              const ht = grow > 0.002 && baseT > 0 ? Math.max(2, baseT * grow) : 0;
              const slot = n > 1 ? (X(n - 1) - X(0)) / (n - 1) : 30;
              const bw = Math.max(3, Math.min(13, slot * 0.34));
              return (
                <g key={i}>
                  {hp > 0 && <rect x={X(i) - bw - 1} y={BASE - hp} width={bw} height={hp} rx={2} fill="#5b50e8"><title>{`${d.month} — Projects: ${d.projects}`}</title></rect>}
                  {ht > 0 && <rect x={X(i) + 1} y={BASE - ht} width={bw} height={ht} rx={2} fill="#3b82f6"><title>{`${d.month} — Tasks completed: ${d.tasks}`}</title></rect>}
                </g>
              );
            })}
          </g>
        ) : (
          <g>
            <path d={areaD} fill="url(#paTasksFill)" />
            <path d={projD} fill="none" stroke="#5b50e8" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
            <path d={taskD} fill="none" stroke="#3b82f6" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
            {mode === 'line' && t < 1 && headP && headT && (
              <g pointerEvents="none">
                <circle cx={headT[0]} cy={headT[1]} r={11} fill="url(#paHeadGlowBlue)" />
                <circle cx={headP[0]} cy={headP[1]} r={11} fill="url(#paHeadGlow)" />
                <circle cx={headT[0]} cy={headT[1]} r={4.2} fill="#3b82f6" stroke="#fff" strokeWidth={1.5} />
                <circle cx={headP[0]} cy={headP[1]} r={4.2} fill="#5b50e8" stroke="#fff" strokeWidth={1.5} />
              </g>
            )}
            {data.map((d, i) => {
              const visible = mode === 'bounce' ? bounceE > 0.05 : X(i) <= endX + 0.5;
              const sy = (y: number) => (mode === 'bounce' ? BASE - (BASE - y) * bounceE : y);
              return (
                <g key={i}>
                  <circle cx={X(i)} cy={sy(Y(d.projects))} r={visible ? 3.6 : 0} fill="#ffffff" stroke="#5b50e8" strokeWidth={2} style={{ transition: 'r .35s cubic-bezier(.3,2,.5,1)' }}>
                    <title>{`${d.month} — Projects: ${d.projects}`}</title>
                  </circle>
                  <circle cx={X(i)} cy={sy(Y(d.tasks))} r={visible ? 3.6 : 0} fill="#ffffff" stroke="#3b82f6" strokeWidth={2} style={{ transition: 'r .35s cubic-bezier(.3,2,.5,1)' }}>
                    <title>{`${d.month} — Tasks completed: ${d.tasks}`}</title>
                  </circle>
                </g>
              );
            })}
          </g>
        )}
      </svg>
    </div>
  );
}
