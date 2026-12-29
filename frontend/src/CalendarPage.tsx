import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Clock3, Plus, Trash2, X } from 'lucide-react';

type Event = { id: number; title: string; type: 'task'|'project'|'milestone'|'meeting'|'schedule'|'holiday'; date: string; startsAt?: string; endsAt?: string; location?: string | null; projectId?: number | null; projectName?: string | null; status?: string; priority?: string; createdBy?: number };
const dayKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const startOfWeek = (date: Date) => { const copy = new Date(date); copy.setDate(copy.getDate() - ((copy.getDay() + 6) % 7)); copy.setHours(0, 0, 0, 0); return copy; };

export default function CalendarPage({ apiBase, signedIn, role = '', userId, canSchedule = false, onSignIn }: { apiBase?: string; signedIn: boolean; role?: string; userId?: number; canSchedule?: boolean; onSignIn: () => void }) {
  const [cursor, setCursor] = useState(() => new Date());
  const [view, setView] = useState<'month' | 'week' | 'day'>('month');
  const [events, setEvents] = useState<Event[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const [creating, setCreating] = useState(false);
  const storedUserId = useMemo(() => {
    if (typeof window === 'undefined') return 0;
    try { return Number(JSON.parse(localStorage.getItem('worksphere_user') ?? 'null')?.id ?? 0); } catch { return 0; }
  }, []);
  const effectiveUserId = userId ?? storedUserId;
  const canDeleteEvent = (event: Event) => ['meeting', 'schedule'].includes(event.type) && (role === 'company_admin' || (effectiveUserId > 0 && Number(event.createdBy) === effectiveUserId));

  const range = useMemo(() => {
    if (view === 'month') {
      const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
      const start = startOfWeek(first);
      const last = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0);
      const end = startOfWeek(last); end.setDate(end.getDate() + 6);
      return [dayKey(start), dayKey(end)] as const;
    }
    if (view === 'week') {
      const start = startOfWeek(cursor);
      const end = new Date(start); end.setDate(end.getDate() + 6);
      return [dayKey(start), dayKey(end)] as const;
    }
    const key = dayKey(cursor);
    return [key, key] as const;
  }, [cursor, view]);

  const load = useCallback(async () => {
    if (!apiBase || !signedIn) return;
    setBusy(true); setError('');
    try {
      const response = await fetch(`${apiBase}/api/calendar?from=${range[0]}&to=${range[1]}`, { headers: { Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` } });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Could not load calendar.');
      setEvents(Array.isArray(result.data) ? result.data : []);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not load calendar.'); }
    finally { setBusy(false); }
  }, [apiBase, signedIn, range]);
  useEffect(() => { void load(); }, [load]);

  const visible = events.filter((event) => filter === 'all' || event.type === filter);
  const dates = useMemo(() => {
    if (view === 'day') return [new Date(cursor)];
    const first = view === 'month' ? startOfWeek(new Date(cursor.getFullYear(), cursor.getMonth(), 1)) : startOfWeek(cursor);
    const end = new Date(first);
    if (view === 'week') end.setDate(end.getDate() + 6);
    else {
      const last = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0);
      end.setTime(startOfWeek(last).getTime()); end.setDate(end.getDate() + 6);
    }
    const length = Math.floor((end.getTime() - first.getTime()) / 86400000) + 1;
    return Array.from({ length }, (_, index) => { const date = new Date(first); date.setDate(first.getDate() + index); return date; });
  }, [cursor, view]);
  const shift = (amount: number) => setCursor((current) => {
    const next = new Date(current);
    if (view === 'month') next.setMonth(next.getMonth() + amount);
    else next.setDate(next.getDate() + amount * (view === 'week' ? 7 : 1));
    return next;
  });

  async function moveTask(event: Event, date: Date) {
    if (!apiBase || !canSchedule || event.type !== 'task') return;
    try {
      const response = await fetch(`${apiBase}/api/tasks/${event.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` }, body: JSON.stringify({ dueDate: dayKey(date) }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Could not reschedule task.');
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not reschedule task.'); }
  }
  async function removeEvent(event: Event) {
    if (!apiBase || !canDeleteEvent(event) || !window.confirm(`Delete “${event.title}”?`)) return;
    try {
      const response = await fetch(`${apiBase}/api/calendar/${event.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` } });
      const result = response.status === 204 ? null : await response.json();
      if (!response.ok) throw new Error(result?.error ?? 'Could not delete event.');
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not delete event.'); }
  }
  const heading = view === 'month'
    ? cursor.toLocaleDateString('en', { month: 'long', year: 'numeric' })
    : view === 'week'
      ? `${dates[0].toLocaleDateString('en', { month: 'short', day: 'numeric' })} – ${dates[6].toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' })}`
      : cursor.toLocaleDateString('en', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const color = (type: string) => ({ task: 'calendar-task', project: 'calendar-project', milestone: 'calendar-milestone', meeting: 'calendar-meeting', schedule: 'calendar-meeting', holiday: 'calendar-holiday' }[type] ?? 'calendar-task');

  return <section className="calendar-page">
    <div className="panel calendar-panel">
      <div className="calendar-toolbar">
        <div className="calendar-range">
          <button className="select-button" onClick={() => setCursor(new Date())}>Today</button>
          <button className="icon-button" onClick={() => shift(-1)} aria-label="Previous period"><ChevronLeft size={17} /></button>
          <button className="icon-button" onClick={() => shift(1)} aria-label="Next period"><ChevronRight size={17} /></button>
          <h2>{heading}</h2>
        </div>
        <div className="calendar-tools">
          <select className="select-button" value={filter} onChange={(event) => setFilter(event.target.value)}>
            <option value="all">All events</option><option value="task">Tasks</option><option value="project">Projects</option><option value="milestone">Milestones</option><option value="meeting">Meetings</option><option value="schedule">Schedules</option><option value="holiday">Holidays</option>
          </select>
          <div className="calendar-views">{(['month', 'week', 'day'] as const).map((option) => <button key={option} className={view === option ? 'selected' : ''} onClick={() => setView(option)}>{option[0].toUpperCase() + option.slice(1)}</button>)}</div>
          {canSchedule && <button className="primary-button" onClick={() => setCreating(true)}><Plus size={15} /> Schedule</button>}
        </div>
      </div>
      {!signedIn && <div className="connect-banner"><span>Sign in to view your company calendar.</span><button onClick={onSignIn}>Sign in</button></div>}
      {error && <div className="client-error">{error}<button onClick={() => setError('')} aria-label="Dismiss"><X size={14} /></button></div>}
      {view === 'month' && <div className="calendar-weekdays">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => <span key={day}>{day}</span>)}</div>}
      <div className={`calendar-grid calendar-grid-${view}`}>{dates.map((date) => {
        const key = dayKey(date);
        const dayEvents = visible.filter((event) => String(event.date ?? event.startsAt).slice(0, 10) === key);
        return <div className={`calendar-day ${view === 'month' && date.getMonth() !== cursor.getMonth() ? 'calendar-day-muted' : ''} ${key === dayKey(new Date()) ? 'calendar-day-today' : ''}`} key={key} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const id = Number(event.dataTransfer.getData('text/calendar-task')); const task = events.find((item) => item.id === id && item.type === 'task'); if (task) void moveTask(task, date); }}>
          <div className="calendar-day-head">
            <span>{view === 'month' ? date.getDate() : date.toLocaleDateString('en', { weekday: 'short', day: 'numeric' })}</span>
            {canSchedule && <button className="calendar-add-day" onClick={() => { setCursor(date); setCreating(true); }} aria-label={`Schedule on ${key}`}><Plus size={13} /></button>}
          </div>
          <div className="calendar-day-events">{dayEvents.slice(0, view === 'month' ? 4 : 20).map((event) => <div className={`calendar-event ${color(event.type)}`} key={`${event.type}-${event.id}-${event.title}`} draggable={canSchedule && event.type === 'task'} onDragStart={(e) => e.dataTransfer.setData('text/calendar-task', String(event.id))} title={`${event.title}${event.projectName ? ` · ${event.projectName}` : ''}`}>
            <span>{(event.type === 'meeting' || event.type === 'schedule') && event.startsAt ? new Date(event.startsAt).toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' }) : null} {event.title}</span>
            {canDeleteEvent(event) && <button onClick={() => void removeEvent(event)} aria-label={`Delete ${event.title}`}><Trash2 size={11} /></button>}
          </div>)}</div>
          {dayEvents.length > 4 && view === 'month' && <small className="calendar-more">+{dayEvents.length - 4} more</small>}
        </div>;
      })}</div>
      {busy && <div className="client-loading">Loading calendar…</div>}
      <div className="calendar-legend">{[['task', 'Task deadline'], ['project', 'Project deadline'], ['milestone', 'Milestone'], ['meeting', 'Meeting'], ['schedule', 'Schedule'], ['holiday', 'Holiday']].map(([type, label]) => <span key={type}><i className={color(type)} />{label}</span>)}</div>
      {canSchedule && <p className="calendar-hint">Drag a task to another date to update its deadline.</p>}
    </div>
    {creating && canSchedule && <MeetingDialog apiBase={apiBase} date={cursor} onClose={() => setCreating(false)} onSaved={() => { setCreating(false); void load(); }} />}
  </section>;
}

function MeetingDialog({ apiBase, date, onClose, onSaved }: { apiBase?: string; date: Date; onClose: () => void; onSaved: () => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ title: '', description: '', date: dayKey(date), start: '10:00', end: '10:30', location: '' });
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!apiBase) return;
    const startsAt = new Date(`${form.date}T${form.start}:00`);
    const endsAt = new Date(`${form.date}T${form.end}:00`);
    if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) { setError('End time must be after the start time.'); return; }
    setBusy(true); setError('');
    try {
      const response = await fetch(`${apiBase}/api/calendar`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` }, body: JSON.stringify({ title: form.title, description: form.description || null, location: form.location || null, eventType: 'meeting', startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Could not schedule meeting.');
      onSaved();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not schedule meeting.'); }
    finally { setBusy(false); }
  }
  return <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><form className="login-dialog client-dialog" onSubmit={(event) => void submit(event)}>
    <div className="dialog-top"><div className="brand-mark"><CalendarDays size={17} /></div><button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
    <h2>Schedule a meeting</h2><p>Add a shared event to your company calendar.</p>
    <label>Title<input required minLength={2} maxLength={180} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} /></label>
    <label>Date<input type="date" required value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} /></label>
    <div className="client-form-row"><label>Starts<input type="time" required value={form.start} onChange={(event) => setForm({ ...form, start: event.target.value })} /></label><label>Ends<input type="time" required value={form.end} onChange={(event) => setForm({ ...form, end: event.target.value })} /></label></div>
    <label>Location<input maxLength={255} value={form.location} onChange={(event) => setForm({ ...form, location: event.target.value })} /></label>
    <label>Description<textarea rows={3} maxLength={4000} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></label>
    {error && <div className="login-error">{error}</div>}
    <div className="client-form-actions"><button type="button" className="select-button" onClick={onClose}>Cancel</button><button className="primary-button" disabled={busy}><Clock3 size={14} />{busy ? 'Saving…' : 'Schedule'}</button></div>
  </form></div>;
}
