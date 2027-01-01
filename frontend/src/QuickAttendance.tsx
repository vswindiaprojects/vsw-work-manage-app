import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Clock3 } from 'lucide-react';

type GeoPosition = { latitude: number; longitude: number; accuracy: number };
type AdminRecord = { employeeId: number; fullName: string; checkIn: string | null; checkInLat: number | null; checkInLng: number | null; checkOut: string | null; checkOutLat: number | null; checkOutLng: number | null; status: string };
type TodayReport = { date: string; totalEmployees: number; presentToday: number; attendanceRate: number; records: AdminRecord[] };
type SelfAttendance = { date: string; settings: { timezone: string; scheduledStart: string; scheduledEnd: string; graceMinutes: number }; attendance: { checkIn: string | null; checkInLat: number | null; checkInLng: number | null; checkOut: string | null; checkOutLat: number | null; checkOutLng: number | null; workedMinutes: number; lateMinutes: number; status: string } | null };

const hasCoords = (lat: number | null | undefined, lng: number | null | undefined) => lat !== null && lat !== undefined && lng !== null && lng !== undefined;
const coordsText = (lat: number, lng: number) => `${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}`;
const mapLinkStyle = { display: 'inline-flex', width: 'fit-content', color: '#6258e8', fontSize: 9, fontWeight: 600, textDecoration: 'none' } as const;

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

function formatTime(value: string | null | undefined, timeZone?: string) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  try { return new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true, ...(timeZone ? { timeZone } : {}) }).format(date); }
  catch { return new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }).format(date); }
}

function LocationNote({ lat, lng, label }: { lat: number | null | undefined; lng: number | null | undefined; label: string }) {
  if (!hasCoords(lat, lng)) return null;
  return <a href={`https://www.google.com/maps?q=${lat},${lng}`} target="_blank" rel="noreferrer" style={mapLinkStyle} title="Open location in Google Maps">{label} · {coordsText(lat as number, lng as number)}</a>;
}

export default function QuickAttendance({ apiBase, signedIn, employeeMode = false, onCounts }: { apiBase?: string; signedIn: boolean; employeeMode?: boolean; onCounts?: (presentToday: number, attendanceRate: number) => void }) {
  const [report, setReport] = useState<TodayReport | null>(null);
  const [self, setSelf] = useState<SelfAttendance | null>(null);
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [selectedId, setSelectedId] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const onCountsRef = useRef(onCounts); onCountsRef.current = onCounts;

  const load = useCallback(async (silent = false) => {
    if (!apiBase || !signedIn) return;
    if (!silent) setLoading(true);
    const headers = { Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` };
    try {
      if (employeeMode) {
        const response = await fetch(`${apiBase}/api/attendance/me`, { headers });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? 'Could not load attendance.');
        setSelf(result.data);
      } else {
        const [reportResponse, settingsResponse] = await Promise.all([fetch(`${apiBase}/api/attendance/today`, { headers }), fetch(`${apiBase}/api/attendance/settings`, { headers })]);
        const [reportResult, settingsResult] = await Promise.all([reportResponse.json(), settingsResponse.json()]);
        if (!reportResponse.ok) throw new Error(reportResult.error ?? 'Could not load attendance.');
        const data = reportResult.data as TodayReport;
        setReport(data);
        if (settingsResponse.ok && settingsResult.data?.timezone) setTimezone(settingsResult.data.timezone);
        onCountsRef.current?.(data.presentToday ?? 0, data.attendanceRate ?? 0);
        setSelectedId((previous) => {
          const records = data.records ?? [];
          if (previous && records.some((record) => String(record.employeeId) === previous)) return previous;
          return String(records.find((record) => !record.checkIn)?.employeeId ?? records[0]?.employeeId ?? '');
        });
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load attendance.');
    } finally {
      setLoading(false);
    }
  }, [apiBase, signedIn, employeeMode]);

  useEffect(() => { void load(); }, [load]);

  const selected = report?.records.find((record) => String(record.employeeId) === selectedId) ?? null;
  const activeTimezone = employeeMode ? self?.settings.timezone : timezone;

  async function act(action: 'check-in' | 'check-out' | 'clear') {
    if (!apiBase) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const location: Partial<GeoPosition> = action === 'clear' ? {} : await currentPosition();
      const body = employeeMode ? location : { employeeId: Number(selectedId), ...location };
      const endpoint = employeeMode ? `/api/attendance/${action}` : `/api/attendance/admin/${action}`;
      const response = await fetch(`${apiBase}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` },
        body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result?.error ?? 'Attendance update failed.');
      if (action === 'clear') {
        setNotice('Attendance record cleared.');
      } else {
        const stamp = result?.data?.[action === 'check-in' ? 'checkIn' : 'checkOut'];
        const timeText = stamp ? formatTime(stamp, activeTimezone) : '';
        const coords = typeof location.latitude === 'number' && typeof location.longitude === 'number' ? ` · Location ${coordsText(location.latitude, location.longitude)} saved` : '';
        setNotice(`${action === 'check-in' ? 'Checked in' : 'Checked out'}${timeText ? ` at ${timeText}` : ''}${coords}`);
      }
      await load(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Attendance update failed.');
    } finally {
      setBusy(false);
    }
  }

  if (!signedIn || !apiBase) return null;

  return <div className="quick-attendance" style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid #f0f0f5', display: 'flex', flexDirection: 'column', gap: 8 }}>
    {employeeMode ? <>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          <strong style={{ fontSize: 11, color: '#38394b' }}>{self?.date ?? 'Today'} · {self?.attendance?.checkOut ? 'Checked out' : self?.attendance?.checkIn ? 'Checked in' : 'Not checked in'}</strong>
          <span style={{ fontSize: 9, color: '#777887' }}><strong>Time note:</strong> Check in {formatTime(self?.attendance?.checkIn, activeTimezone)} · Check out {formatTime(self?.attendance?.checkOut, activeTimezone)}</span>
          <LocationNote lat={self?.attendance?.checkInLat} lng={self?.attendance?.checkInLng} label="Check-in location" />
          <LocationNote lat={self?.attendance?.checkOutLat} lng={self?.attendance?.checkOutLng} label="Check-out location" />
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {loading && !self && <span style={{ fontSize: 9, color: '#858695' }}>Loading…</span>}
          {!self?.attendance?.checkIn && <button className="primary-button" disabled={busy || loading} onClick={() => void act('check-in')}><Check size={13} />{busy ? 'Saving…' : 'Check in'}</button>}
          {self?.attendance?.checkIn && !self?.attendance?.checkOut && <button className="primary-button" disabled={busy || loading} onClick={() => void act('check-out')}><Clock3 size={13} />{busy ? 'Saving…' : 'Check out'}</button>}
          {self?.attendance?.checkOut && <span style={{ fontSize: 9, color: '#368568', fontWeight: 600 }}>Done for today</span>}
        </div>
      </div>
    </> : <>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <select className="select-button" aria-label="Select employee for attendance" value={selectedId} onChange={(event) => setSelectedId(event.target.value)} style={{ flex: '1 1 150px', minWidth: 130, paddingRight: 8 }}>
          {(report?.records ?? []).map((record) => <option key={record.employeeId} value={record.employeeId}>{record.fullName} · {record.checkOut ? 'done' : record.checkIn ? 'checked in' : 'not checked in'}</option>)}
        </select>
        {selected && !selected.checkIn && <button className="primary-button" disabled={busy} onClick={() => void act('check-in')}><Check size={13} />{busy ? 'Saving…' : 'Check in'}</button>}
        {selected && selected.checkIn && !selected.checkOut && <button className="primary-button" disabled={busy} onClick={() => void act('check-out')}><Clock3 size={13} />{busy ? 'Saving…' : 'Check out'}</button>}
        {selected?.checkOut && <span style={{ fontSize: 9, color: '#368568', fontWeight: 600 }}>Checked out</span>}
        {(loading || !report) && <span style={{ fontSize: 9, color: '#858695' }}>Loading…</span>}
      </div>
      {selected && <div style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 9, color: '#777887' }}>
        <span><strong>Time note:</strong> Check in {formatTime(selected.checkIn, activeTimezone)} · Check out {formatTime(selected.checkOut, activeTimezone)}</span>
        <LocationNote lat={selected.checkInLat} lng={selected.checkInLng} label="Check-in location" />
        <LocationNote lat={selected.checkOutLat} lng={selected.checkOutLng} label="Check-out location" />
      </div>}
    </>}
    {error && <div className="client-error" style={{ margin: 0 }}>{error}</div>}
    {notice && <div className="client-notice" style={{ margin: 0 }}>{notice}</div>}
  </div>;
}
