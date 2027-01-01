import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarCheck, Check, Clock3, RefreshCw, Search, Settings2, Users, X } from 'lucide-react';

type RecordRow = { employeeId: number; employeeCode: string; fullName: string; department: string | null; checkIn: string | null; checkInLat: number | null; checkInLng: number | null; checkInAccuracy: number | null; checkOut: string | null; checkOutLat: number | null; checkOutLng: number | null; checkOutAccuracy: number | null; workedMinutes: number; lateMinutes: number; earlyDepartureMinutes: number; overtimeMinutes: number; status: 'present' | 'half_day' | 'absent' | 'leave' | 'holiday' | 'weekly_off' };
type GeoPosition = { latitude: number; longitude: number; accuracy: number };
type Report = { date: string; totalEmployees: number; presentToday: number; absentToday: number; lateEmployees: number; employeesOnLeave: number; halfDayEmployees: number; attendanceRate: number; records: RecordRow[] };
type Settings = { timezone: string; scheduledStart: string; scheduledEnd: string; breakMinutes: number; graceMinutes: number; overtimeEnabled: boolean };
type SelfAttendance = { date: string; settings: Pick<Settings, 'timezone' | 'scheduledStart' | 'scheduledEnd' | 'graceMinutes'>; attendance: { checkIn: string | null; checkInLat: number | null; checkInLng: number | null; checkInAccuracy: number | null; checkOut: string | null; checkOutLat: number | null; checkOutLng: number | null; checkOutAccuracy: number | null; workedMinutes: number; lateMinutes: number; earlyDepartureMinutes: number; overtimeMinutes: number; status: string } | null };
type Monthly = { month: string; summary: { employeeCount: number; workingDays: number; presentDays: number; absentDays: number; leaveDays: number; attendanceRate: number; totalWorkedMinutes: number; totalOvertimeMinutes: number }; employees: { employeeId: number; employeeCode: string; fullName: string; department: string | null }[]; attendance: { employeeId: number; workDate: string; status: string; checkInLat: number | null; checkInLng: number | null; checkOutLat: number | null; checkOutLng: number | null; workedMinutes: number; overtimeMinutes: number; lateMinutes: number }[]; approvedLeaves: { employeeId: number; startDate: string; endDate: string; leaveType: string; halfDay: boolean }[]; holidays: { name: string; holidayDate: string }[] };
const defaultSettings: Settings = { timezone: 'Asia/Kolkata', scheduledStart: '09:00', scheduledEnd: '18:00', breakMinutes: 60, graceMinutes: 10, overtimeEnabled: false };
const time = (value: string | null, timeZone?: string) => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true, ...(timeZone ? { timeZone } : {}) }).format(date);
  } catch {
    return new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }).format(date);
  }
};
const currentMonth = () => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`; };
const duration = (minutes: number) => `${Math.floor(Number(minutes) / 60)}h ${Number(minutes) % 60}m`;
const hasLocation = (lat: number | null | undefined, lng: number | null | undefined) => lat !== null && lat !== undefined && lng !== null && lng !== undefined;
const coordinateText = (lat: number | null | undefined, lng: number | null | undefined) => hasLocation(lat, lng) ? `${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}` : '';
const mapUrl = (lat: number | null | undefined, lng: number | null | undefined) => hasLocation(lat, lng) ? `https://www.google.com/maps?q=${lat},${lng}` : undefined;
const locationLinkStyle = { display: 'inline-flex', width: 'fit-content', marginTop: 2, color: '#6258e8', fontSize: 9, fontWeight: 600, textDecoration: 'none' } as const;
function currentPosition(): Promise<GeoPosition> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) { reject(new Error('Current location is not supported on this device.')); return; }
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({ latitude: Number(position.coords.latitude.toFixed(6)), longitude: Number(position.coords.longitude.toFixed(6)), accuracy: Math.round(position.coords.accuracy) }),
      (geoError) => reject(new Error(geoError.code === 1 ? 'Allow location access to mark attendance with your current location.' : geoError.code === 3 ? 'Location request timed out. Please try again.' : 'Could not read your current location. Please try again.')),
      { enableHighAccuracy: false, timeout: 5000, maximumAge: 300000 },
    );
  });
}
function LocationLink({ lat, lng, label }: { lat: number | null | undefined; lng: number | null | undefined; label: string }) {
  if (!hasLocation(lat, lng)) return null;
  return <a href={mapUrl(lat, lng)} target="_blank" rel="noreferrer" style={locationLinkStyle} title="Open current location in Google Maps">{label} · {coordinateText(lat, lng)}</a>;
}

export default function AttendancePage({ apiBase, signedIn, employeeMode = false, onSignIn }: { apiBase?: string; signedIn: boolean; employeeMode?: boolean; onSignIn: () => void }) {
  const [report, setReport] = useState<Report | null>(null); const [settings, setSettings] = useState(defaultSettings); const [search, setSearch] = useState(''); const [loading, setLoading] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [saving, setSaving] = useState(false); const [rowBusy, setRowBusy] = useState<string | null>(null);
  const [self, setSelf] = useState<SelfAttendance | null>(null);
  const [month, setMonth] = useState(currentMonth); const [monthly, setMonthly] = useState<Monthly | null>(null);
  const load = useCallback(async () => {
    if (!apiBase || !signedIn) return; setLoading(true); setError('');
    const headers = { Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` };
    try {
      if (employeeMode) {
        const [monthResponse, meResponse] = await Promise.all([fetch(`${apiBase}/api/attendance/monthly?month=${month}`, { headers }), fetch(`${apiBase}/api/attendance/me`, { headers })]);
        const [monthResult, meResult] = await Promise.all([monthResponse.json(), meResponse.json()]);
        if (!monthResponse.ok) throw new Error(monthResult.error ?? 'Could not load monthly attendance.');
        if (!meResponse.ok) throw new Error(meResult.error ?? 'Could not load attendance.');
        setMonthly(monthResult.data); setSelf(meResult.data);
      } else {
        const [monthResponse, reportResponse, settingsResponse] = await Promise.all([fetch(`${apiBase}/api/attendance/monthly?month=${month}`, { headers }), fetch(`${apiBase}/api/attendance/today`, { headers }), fetch(`${apiBase}/api/attendance/settings`, { headers })]);
        const [monthResult, reportResult, settingsResult] = await Promise.all([monthResponse.json(), reportResponse.json(), settingsResponse.json()]);
        if (!monthResponse.ok) throw new Error(monthResult.error ?? 'Could not load monthly attendance.');
        if (!reportResponse.ok) throw new Error(reportResult.error ?? 'Could not load attendance.');
        setMonthly(monthResult.data); setReport(reportResult.data); if (settingsResponse.ok) setSettings(settingsResult.data);
      }
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not load attendance.'); } finally { setLoading(false); }
  }, [apiBase, signedIn, employeeMode, month]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!apiBase || !signedIn) return undefined;
    const interval = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 30000);
    const refreshWhenVisible = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [apiBase, signedIn, load]);
  const rows = useMemo(() => report?.records.filter((row) => `${row.fullName} ${row.employeeCode} ${row.department ?? ''}`.toLowerCase().includes(search.toLowerCase())) ?? [], [report, search]);
  async function saveSettings(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!apiBase) return; setSaving(true); setError('');
    try { const response = await fetch(`${apiBase}/api/attendance/settings`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` }, body: JSON.stringify(settings) }); const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not save attendance rules.'); setNotice('Attendance rules saved.'); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not save attendance rules.'); } finally { setSaving(false); }
  }
  async function punch(action: 'check-in' | 'check-out') {
    if (!apiBase) return; setSaving(true); setError(''); setNotice('');
    try {
      const location = await currentPosition();
      const response = await fetch(`${apiBase}/api/attendance/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` }, body: JSON.stringify(location) });
      const result = response.status === 204 ? null : await response.json();
      if (!response.ok) throw new Error(result?.error ?? 'Attendance update failed.');
      const stamp = result?.data?.[action === 'check-in' ? 'checkIn' : 'checkOut'];
      const timeText = stamp ? new Date(stamp).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true, ...(self?.settings.timezone ? { timeZone: self.settings.timezone } : {}) }) : '';
      setNotice(`${action === 'check-in' ? 'Checked in' : 'Checked out'}${timeText ? ` at ${timeText}` : ''} · Location ${coordinateText(location.latitude, location.longitude)} saved`);
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Attendance update failed.'); } finally { setSaving(false); }
  }
  async function adminAction(employeeId: number, action: 'check-in' | 'check-out' | 'clear') {
    if (!apiBase) return;
    setRowBusy(`${employeeId}-${action}`);
    setError('');
    setNotice('');
    try {
      const location: Partial<GeoPosition> = action === 'clear' ? {} : await currentPosition();
      const response = await fetch(`${apiBase}/api/attendance/admin/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` },
        body: JSON.stringify({ employeeId, ...location }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result?.error ?? 'Attendance update failed.');
      if (action === 'clear') {
        setNotice('Attendance record cleared.');
      } else {
        const stamp = result?.data?.[action === 'check-in' ? 'checkIn' : 'checkOut'];
        const timeText = stamp ? new Date(stamp).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: settings.timezone }) : '';
        const coords = typeof location.latitude === 'number' && typeof location.longitude === 'number' ? coordinateText(location.latitude, location.longitude) : '';
        setNotice(`${action === 'check-in' ? 'Checked in' : 'Checked out'}${timeText ? ` at ${timeText}` : ''}${coords ? ` · Location ${coords} saved` : ''}`);
      }
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Attendance update failed.');
    } finally {
      setRowBusy(null);
    }
  }
  function downloadCsv() {
    if (!monthly) return;
    const header = ['Employee ID', 'Employee', 'Department', 'Date', 'Status', 'Worked minutes', 'Late minutes', 'Overtime minutes', 'Check-in location', 'Check-out location'];
    const employeeNames = new Map(monthly.employees.map((employee) => [employee.employeeId, employee]));
    const rows = monthly.attendance.map((entry) => { const employee = employeeNames.get(entry.employeeId); return [employee?.employeeCode ?? '', employee?.fullName ?? '', employee?.department ?? '', entry.workDate?.slice(0, 10) ?? '', entry.status, entry.workedMinutes, entry.lateMinutes, entry.overtimeMinutes, coordinateText(entry.checkInLat, entry.checkInLng), coordinateText(entry.checkOutLat, entry.checkOutLng)]; });
    const csv = [header, ...rows].map((row) => row.map((value) => `"${String(value).replaceAll('"', '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' })); const link = document.createElement('a'); link.href = url; link.download = `worksphere-attendance-${month}.csv`; link.click(); URL.revokeObjectURL(url);
  }
  const update = (field: keyof Settings, value: string | number | boolean) => setSettings((current) => ({ ...current, [field]: value }));

  if (employeeMode) return <section className="attendance-page"><article className="panel employee-punch-panel"><div className="panel-heading"><div><h2>Today’s attendance</h2><p>{self?.date ?? 'Check in to start your day.'}</p></div><div className={`punch-status ${self?.attendance?.checkIn ? 'punch-status-present' : ''}`}><i />{self?.attendance?.checkOut ? 'Checked out' : self?.attendance?.checkIn ? 'Checked in' : 'Not checked in'}</div></div><div className="punch-grid"><div><small>Scheduled shift</small><strong>{(self?.settings.scheduledStart ?? '09:00').slice(0, 5)} – {(self?.settings.scheduledEnd ?? '18:00').slice(0, 5)}</strong><span>{self?.settings.graceMinutes ?? 10} minute grace period</span></div><div><small>Check in</small><strong>{time(self?.attendance?.checkIn ?? null, self?.settings.timezone)}</strong>{(self?.attendance?.lateMinutes ?? 0) > 0 && <span className="due-today">{self?.attendance?.lateMinutes} minutes late</span>}<LocationLink lat={self?.attendance?.checkInLat} lng={self?.attendance?.checkInLng} label="Location" /></div><div><small>Check out</small><strong>{time(self?.attendance?.checkOut ?? null, self?.settings.timezone)}</strong><span>Worked {duration(self?.attendance?.workedMinutes ?? 0)}</span><LocationLink lat={self?.attendance?.checkOutLat} lng={self?.attendance?.checkOutLng} label="Location" /></div></div><div className="punch-actions"><button className="primary-button" disabled={saving || Boolean(self?.attendance?.checkIn)} onClick={() => void punch('check-in')}><Check size={15} />{saving ? 'Saving…' : 'Check in'}</button><button className="select-button" disabled={saving || !self?.attendance?.checkIn || Boolean(self?.attendance?.checkOut)} onClick={() => void punch('check-out')}><Clock3 size={15} />Check out</button></div>{error && <div className="client-error">{error}</div>}{notice && <div className="client-notice">{notice}</div>}</article><article className="panel monthly-panel"><div className="panel-heading"><div><h2>Monthly history</h2><p>{monthly?.month} · {monthly?.summary.attendanceRate ?? 0}% attendance</p></div><input type="month" value={month} onChange={(event) => setMonth(event.target.value)} /></div><div className="monthly-stats"><span><small>Present</small><strong>{monthly?.summary.presentDays ?? 0}</strong></span><span><small>Leave</small><strong>{monthly?.summary.leaveDays ?? 0}</strong></span><span><small>Hours</small><strong>{duration(monthly?.summary.totalWorkedMinutes ?? 0)}</strong></span><span><small>Overtime</small><strong>{duration(monthly?.summary.totalOvertimeMinutes ?? 0)}</strong></span></div><button className="select-button" onClick={downloadCsv}>Download Excel CSV</button></article>{loading && <div className="client-loading">Refreshing attendance…</div>}</section>;

  return <section className="attendance-page">
    {!signedIn && <div className="connect-banner"><span>Sign in to view live attendance and update company rules.</span><button onClick={onSignIn}>Sign in</button></div>}
    <div className="client-summary attendance-summary"><article><span className="client-summary-icon lavender"><Users size={17} /></span><span><small>Total employees</small><strong>{report?.totalEmployees ?? '—'}</strong></span></article><article><span className="client-summary-icon mint"><Check size={17} /></span><span><small>Present today</small><strong>{report?.presentToday ?? '—'}</strong></span></article><article><span className="client-summary-icon peach-tint"><Clock3 size={17} /></span><span><small>Late arrivals</small><strong>{report?.lateEmployees ?? '—'}</strong></span></article><article><span className="client-summary-icon blue-tint"><CalendarCheck size={17} /></span><span><small>Attendance rate</small><strong>{report ? `${report.attendanceRate}%` : '—'}</strong></span></article></div>
    {error && <div className="client-error">{error}<button onClick={() => setError('')} aria-label="Dismiss"><X size={14} /></button></div>}{notice && <div className="client-notice">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss"><X size={14} /></button></div>}
    <article className="panel clients-panel"><div className="client-toolbar"><div><h2>Today’s attendance</h2><p>{report?.date ?? 'Daily check-in overview'} · Leave and holidays are excluded from absences.</p></div><div className="monthly-actions"><label className="client-search"><Search size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search employees" /></label><button className="select-button" disabled={loading} onClick={() => void load()}><RefreshCw size={14} />Refresh</button></div></div><div className="clients-table-wrap"><table className="clients-table attendance-table"><thead><tr><th>EMPLOYEE</th><th>DEPARTMENT</th><th>CHECK IN</th><th>CHECK OUT</th><th>WORKED</th><th>STATUS</th><th>ACTIONS</th></tr></thead><tbody>{rows.map((row) => <tr key={row.employeeId}><td><div className="client-name"><span className="client-logo">{row.fullName.split(/\s+/).map((part) => part[0]).slice(0, 2).join('')}</span><span><strong>{row.fullName}</strong><small>{row.employeeCode}</small></span></div></td><td>{row.department ?? '—'}</td><td className={row.lateMinutes > 0 ? 'due-today' : ''}><span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>{time(row.checkIn, settings.timezone)}{row.lateMinutes > 0 && <small className="client-phone">{row.lateMinutes}m late</small>}<LocationLink lat={row.checkInLat} lng={row.checkInLng} label="Location" /></span></td><td><span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>{time(row.checkOut, settings.timezone)}<LocationLink lat={row.checkOutLat} lng={row.checkOutLng} label="Location" /></span></td><td>{duration(row.workedMinutes)}</td><td><span className={`client-status attendance-status-${row.status.replace('_', '-')}`}>{row.status.replace('_', ' ')}</span></td><td><div className="leave-actions">{!row.checkIn ? <button className="leave-approve" disabled={rowBusy !== null} onClick={() => void adminAction(row.employeeId, 'check-in')}><Check size={12} />Check in</button> : !row.checkOut ? <button className="leave-approve" disabled={rowBusy !== null} onClick={() => void adminAction(row.employeeId, 'check-out')}><Clock3 size={12} />Check out</button> : null}{row.checkIn && <button className="leave-reject" disabled={rowBusy !== null} onClick={() => void adminAction(row.employeeId, 'clear')}>Clear</button>}</div></td></tr>)}</tbody></table>{loading && <div className="client-loading">Loading attendance…</div>}{!loading && rows.length === 0 && <div className="empty-state"><Users size={18} /><strong>No employee records</strong><span>Add employees to start tracking attendance.</span></div>}</div></article>
    <article className="panel monthly-panel"><div className="panel-heading"><div><h2>Monthly attendance report</h2><p>{monthly?.month} · day counts exclude weekends, holidays and approved leave.</p></div><div className="monthly-actions"><input type="month" value={month} onChange={(event) => setMonth(event.target.value)} /><button className="select-button" onClick={downloadCsv}>Download Excel CSV</button><button className="select-button" onClick={() => window.print()}>Print / Save PDF</button></div></div>{monthly && <div className="monthly-stats"><span><small>Present-equivalent days</small><strong>{monthly.summary.presentDays}</strong></span><span><small>Absent days</small><strong>{monthly.summary.absentDays}</strong></span><span><small>Leave days</small><strong>{monthly.summary.leaveDays}</strong></span><span><small>Attendance rate</small><strong>{monthly.summary.attendanceRate}%</strong></span><span><small>Total hours</small><strong>{duration(monthly.summary.totalWorkedMinutes)}</strong></span><span><small>Overtime</small><strong>{duration(monthly.summary.totalOvertimeMinutes)}</strong></span></div>}</article>
    <article className="panel attendance-settings-panel"><div className="panel-heading"><div><h2>Attendance rules</h2><p>Schedule and grace period used for daily calculations.</p></div><Settings2 size={17} color="#858695" /></div><form className="attendance-settings-form" onSubmit={saveSettings}><label>Time zone<select value={settings.timezone} onChange={(event) => update('timezone', event.target.value)}><option value="Asia/Kolkata">India · Asia/Kolkata</option><option value="UTC">UTC</option><option value="Asia/Dubai">Dubai · Asia/Dubai</option><option value="Europe/London">London · Europe/London</option><option value="America/New_York">New York · America/New_York</option></select></label><label>Shift starts<input type="time" value={settings.scheduledStart} onChange={(event) => update('scheduledStart', event.target.value)} /></label><label>Shift ends<input type="time" value={settings.scheduledEnd} onChange={(event) => update('scheduledEnd', event.target.value)} /></label><label>Break minutes<input type="number" min="0" max="300" value={settings.breakMinutes} onChange={(event) => update('breakMinutes', Number(event.target.value))} /></label><label>Grace minutes<input type="number" min="0" max="120" value={settings.graceMinutes} onChange={(event) => update('graceMinutes', Number(event.target.value))} /></label><label className="overtime-toggle"><input type="checkbox" checked={settings.overtimeEnabled} onChange={(event) => update('overtimeEnabled', event.target.checked)} />Count overtime</label><button className="primary-button" disabled={saving}>{saving ? 'Saving…' : 'Save rules'}</button></form></article>
  </section>;
}

