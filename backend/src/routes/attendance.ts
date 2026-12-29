import { Router } from 'express';
import type { Request, Response } from 'express';
import type { RowDataPacket } from 'mysql2';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();
router.use(authenticate);
type Settings = { timezone: string; scheduled_start: string; scheduled_end: string; break_minutes: number; grace_minutes: number; overtime_enabled: number };
const settingsDefaults: Settings = { timezone: 'Asia/Kolkata', scheduled_start: '09:00:00', scheduled_end: '18:00:00', break_minutes: 60, grace_minutes: 10, overtime_enabled: 0 };

function requireRole(req: Request, res: Response, role: 'company_admin' | 'employee') {
  if (req.user?.role !== role || !req.user.companyId) {
    res.status(403).json({ error: `This attendance action is for ${role.replace('_', ' ')} accounts.` }); return null;
  }
  return req.user.companyId;
}

function localClock(now: Date, timezone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now).map((part) => [part.type, part.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute) };
}

function timeMinute(value: string) { const [hour, minute] = value.split(':').map(Number); return hour * 60 + minute; }
function sqlDate(value: unknown) { return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10); }
function workMinutes(start: Date, end: Date, breakMinutes: number) { return Math.max(0, Math.floor((end.getTime() - start.getTime()) / 60000) - breakMinutes); }

async function getSettings(companyId: number): Promise<Settings> {
  const [rows] = await pool.execute<RowDataPacket[]>('SELECT timezone, scheduled_start, scheduled_end, break_minutes, grace_minutes, overtime_enabled FROM attendance_settings WHERE company_id=?', [companyId]);
  return (rows[0] as Settings | undefined) ?? settingsDefaults;
}

router.get('/today', async (req, res, next) => {
  const company = requireRole(req, res, 'company_admin'); if (!company) return;
  try {
    const settings = await getSettings(company); const today = localClock(new Date(), settings.timezone).date;
    const [rows] = await pool.execute<RowDataPacket[]>(`SELECT e.id AS employeeId, e.employee_code AS employeeCode, u.full_name AS fullName, d.name AS department, a.check_in AS checkIn, a.check_out AS checkOut, COALESCE(a.worked_minutes,0) AS workedMinutes, COALESCE(a.late_minutes,0) AS lateMinutes, COALESCE(a.early_departure_minutes,0) AS earlyDepartureMinutes, COALESCE(a.overtime_minutes,0) AS overtimeMinutes, CASE WHEN a.id IS NOT NULL THEN a.status WHEN lr.id IS NOT NULL THEN 'leave' WHEN h.id IS NOT NULL THEN 'holiday' ELSE 'absent' END AS status FROM employees e JOIN users u ON u.id=e.user_id LEFT JOIN departments d ON d.id=e.department_id AND d.company_id=e.company_id LEFT JOIN attendance a ON a.employee_id=e.id AND a.company_id=e.company_id AND a.work_date=? LEFT JOIN leave_requests lr ON lr.employee_id=e.id AND lr.company_id=e.company_id AND lr.status='approved' AND lr.start_date<=? AND lr.end_date>=? LEFT JOIN holidays h ON h.company_id=e.company_id AND h.holiday_date=? WHERE e.company_id=? AND e.employment_status='active' ORDER BY u.full_name`, [today, today, today, today, company]);
    const records = rows as RowDataPacket[]; const present = records.filter((row) => row.status === 'present').length; const halfDay = records.filter((row) => row.status === 'half_day').length; const onLeave = records.filter((row) => row.status === 'leave').length; const holidays = records.filter((row) => row.status === 'holiday').length; const eligible = Math.max(0, records.length - onLeave - holidays);
    return res.json({ data: { date: today, totalEmployees: records.length, presentToday: present, absentToday: records.filter((row) => row.status === 'absent').length, lateEmployees: records.filter((row) => Number(row.lateMinutes) > 0).length, employeesOnLeave: onLeave, halfDayEmployees: halfDay, attendanceRate: eligible ? Math.round(((present + halfDay * 0.5) / eligible) * 100) : 0, records } });
  } catch (error) { return next(error); }
});

router.get('/monthly', async (req, res, next) => {
  const isEmployee = req.user?.role === 'employee';
  const company = requireRole(req, res, isEmployee ? 'employee' : 'company_admin'); if (!company) return;
  const month = typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month) ? req.query.month : new Date().toISOString().slice(0, 7);
  const start = `${month}-01`; const startDate = new Date(`${start}T00:00:00Z`);
  if (Number.isNaN(startDate.getTime())) return res.status(400).json({ error: 'Choose a valid month.' });
  startDate.setUTCMonth(startDate.getUTCMonth() + 1); startDate.setUTCDate(0);
  const end = startDate.toISOString().slice(0, 10);
  try {
    let employeeFilter = ''; const employeeValues: any[] = [company];
    if (isEmployee) {
      const [employees] = await pool.execute<RowDataPacket[]>('SELECT id FROM employees WHERE company_id=? AND user_id=? AND employment_status <> \'inactive\'', [company, req.user!.id]);
      if (!employees[0]) return res.status(404).json({ error: 'Employee profile not found.' });
      employeeFilter = ' AND e.id=?'; employeeValues.push(employees[0].id);
    }
    const [employeeRows] = await pool.execute<RowDataPacket[]>(`SELECT e.id AS employeeId, e.employee_code AS employeeCode, u.full_name AS fullName, d.name AS department FROM employees e JOIN users u ON u.id=e.user_id LEFT JOIN departments d ON d.id=e.department_id AND d.company_id=e.company_id WHERE e.company_id=? AND e.employment_status='active'${employeeFilter} ORDER BY u.full_name`, employeeValues);
    const [attendanceRows] = await pool.execute<RowDataPacket[]>(`SELECT a.employee_id AS employeeId, a.work_date AS workDate, a.status, a.check_in AS checkIn, a.check_out AS checkOut, a.worked_minutes AS workedMinutes, a.late_minutes AS lateMinutes, a.early_departure_minutes AS earlyDepartureMinutes, a.overtime_minutes AS overtimeMinutes FROM attendance a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.company_id=? AND a.work_date BETWEEN ? AND ?${isEmployee ? ' AND e.id=?' : ''} ORDER BY a.work_date`, isEmployee ? [company, start, end, employeeRows[0].employeeId] : [company, start, end]);
    const [leaveRows] = await pool.execute<RowDataPacket[]>(`SELECT lr.employee_id AS employeeId, lr.start_date AS startDate, lr.end_date AS endDate, lr.leave_type AS leaveType, lr.half_day AS halfDay FROM leave_requests lr WHERE lr.company_id=? AND lr.status='approved' AND lr.start_date<=? AND lr.end_date>=?${isEmployee ? ' AND lr.employee_id=?' : ''}`, isEmployee ? [company, end, start, employeeRows[0].employeeId] : [company, end, start]);
    const [holidayRows] = await pool.execute<RowDataPacket[]>('SELECT name, holiday_date AS holidayDate FROM holidays WHERE company_id=? AND holiday_date BETWEEN ? AND ? ORDER BY holiday_date', [company, start, end]);
    let workingDays = 0; for (let day = new Date(`${start}T00:00:00Z`); day <= startDate; day.setUTCDate(day.getUTCDate() + 1)) if (day.getUTCDay() !== 0 && day.getUTCDay() !== 6) workingDays++;
    const holidayDates = new Set(holidayRows.map((row) => sqlDate(row.holidayDate)));
    const workdayHolidayCount = [...holidayDates].filter((date) => { const weekday = new Date(`${date}T00:00:00Z`).getUTCDay(); return weekday !== 0 && weekday !== 6; }).length;
    const baseWorkdays = Math.max(0, workingDays - workdayHolidayCount);
    let leaveDaysTotal = 0;
    for (const leave of leaveRows) {
      const from = new Date(`${sqlDate(leave.startDate)}T00:00:00Z`); const to = new Date(`${sqlDate(leave.endDate)}T00:00:00Z`);
      for (let day = from; day <= to; day.setUTCDate(day.getUTCDate() + 1)) { const dateKey = day.toISOString().slice(0, 10); if (dateKey >= start && dateKey <= end && day.getUTCDay() !== 0 && day.getUTCDay() !== 6 && !holidayDates.has(dateKey)) leaveDaysTotal += leave.halfDay ? 0.5 : 1; }
    }
    const eligibleDays = Math.max(0, employeeRows.length * baseWorkdays - leaveDaysTotal);
    const presentEquivalent = attendanceRows.reduce((total, row) => total + (row.status === 'present' ? 1 : row.status === 'half_day' ? 0.5 : 0), 0);
    const summary = { employeeCount: employeeRows.length, workingDays: baseWorkdays, presentDays: presentEquivalent, absentDays: Math.max(0, eligibleDays - presentEquivalent), leaveDays: leaveDaysTotal, attendanceRate: eligibleDays ? Math.round((presentEquivalent / eligibleDays) * 100) : 0, totalWorkedMinutes: attendanceRows.reduce((total, row) => total + Number(row.workedMinutes ?? 0), 0), totalOvertimeMinutes: attendanceRows.reduce((total, row) => total + Number(row.overtimeMinutes ?? 0), 0) };
    return res.json({ data: { month, summary, employees: employeeRows, attendance: attendanceRows, approvedLeaves: leaveRows, holidays: holidayRows } });
  } catch (error) { return next(error); }
});

router.get('/me', async (req, res, next) => {
  const company = requireRole(req, res, 'employee'); if (!company) return;
  try {
    const [employeeRows] = await pool.execute<RowDataPacket[]>('SELECT id FROM employees WHERE user_id=? AND company_id=? AND employment_status <> \'inactive\'', [req.user!.id, company]);
    if (!employeeRows[0]) return res.status(404).json({ error: 'Employee profile not found.' });
    const settings = await getSettings(company); const today = localClock(new Date(), settings.timezone).date;
    const [rows] = await pool.execute<RowDataPacket[]>('SELECT id, work_date AS workDate, check_in AS checkIn, check_out AS checkOut, worked_minutes AS workedMinutes, late_minutes AS lateMinutes, early_departure_minutes AS earlyDepartureMinutes, overtime_minutes AS overtimeMinutes, status FROM attendance WHERE employee_id=? AND company_id=? AND work_date=? LIMIT 1', [employeeRows[0].id, company, today]);
    return res.json({ data: { date: today, settings: { timezone: settings.timezone, scheduledStart: settings.scheduled_start.slice(0, 5), scheduledEnd: settings.scheduled_end.slice(0, 5), graceMinutes: Number(settings.grace_minutes) }, attendance: rows[0] ?? null } });
  } catch (error) { return next(error); }
});

router.post('/check-in', async (req, res, next) => {
  const company = requireRole(req, res, 'employee'); if (!company) return;
  try {
    const [employees] = await pool.execute<RowDataPacket[]>(`SELECT id FROM employees WHERE user_id=? AND company_id=? AND employment_status='active' LIMIT 1`, [req.user!.id, company]);
    if (!employees[0]) return res.status(403).json({ error: 'Only active employees can check in.' });
    const settings = await getSettings(company); const now = new Date(); const local = localClock(now, settings.timezone); const delta = Math.max(0, local.minute - timeMinute(settings.scheduled_start)); const lateMinutes = delta > settings.grace_minutes ? delta : 0;
    const [result] = await pool.execute<any>('INSERT INTO attendance (company_id, employee_id, work_date, check_in, break_minutes, late_minutes, status) VALUES (?, ?, ?, ?, ?, ?, \'present\')', [company, employees[0].id, local.date, now, settings.break_minutes, lateMinutes]);
    return res.status(201).json({ data: { id: result.insertId, workDate: local.date, checkIn: now, status: 'present', lateMinutes } });
  } catch (error: any) {
    if (error?.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'You have already checked in today.' });
    return next(error);
  }
});

router.post('/check-out', async (req, res, next) => {
  const company = requireRole(req, res, 'employee'); if (!company) return;
  const connection = await pool.getConnection();
  try {
    const [employees] = await connection.execute<RowDataPacket[]>('SELECT id FROM employees WHERE user_id=? AND company_id=? AND employment_status=\'active\' LIMIT 1', [req.user!.id, company]);
    if (!employees[0]) return res.status(403).json({ error: 'Only active employees can check out.' });
    const settings = await getSettings(company); const now = new Date(); const local = localClock(now, settings.timezone);
    await connection.beginTransaction();
    const [rows] = await connection.execute<RowDataPacket[]>('SELECT id, check_in AS checkIn, check_out AS checkOut, break_minutes AS breakMinutes FROM attendance WHERE company_id=? AND employee_id=? AND work_date=? FOR UPDATE', [company, employees[0].id, local.date]);
    if (!rows[0]) { await connection.rollback(); return res.status(409).json({ error: 'Check in before checking out.' }); }
    if (rows[0].checkIn === null) { await connection.rollback(); return res.status(409).json({ error: 'Check in before checking out.' }); }
    if (rows[0].checkOut !== null) { await connection.rollback(); return res.status(409).json({ error: 'You have already checked out today.' }); }
    const checkIn = rows[0].checkIn instanceof Date ? rows[0].checkIn : new Date(`${rows[0].checkIn}Z`);
    const breakMinutes = Number(rows[0].breakMinutes); const workedMinutes = workMinutes(checkIn, now, breakMinutes);
    let scheduledMinutes = timeMinute(settings.scheduled_end) - timeMinute(settings.scheduled_start); if (scheduledMinutes < 0) scheduledMinutes += 1440; scheduledMinutes = Math.max(0, scheduledMinutes - breakMinutes);
    const overtimeMinutes = settings.overtime_enabled && workedMinutes > scheduledMinutes ? workedMinutes - scheduledMinutes : 0;
    const earlyDepartureMinutes = Math.max(0, timeMinute(settings.scheduled_end) - local.minute);
    await connection.execute('UPDATE attendance SET check_out=?, worked_minutes=?, early_departure_minutes=?, overtime_minutes=? WHERE id=? AND company_id=?', [now, workedMinutes, earlyDepartureMinutes, overtimeMinutes, rows[0].id, company]);
    await connection.commit();
    return res.json({ data: { checkOut: now, workedMinutes, earlyDepartureMinutes, overtimeMinutes } });
  } catch (error) { await connection.rollback(); return next(error); }
  finally { connection.release(); }
});

router.get('/settings', async (req, res, next) => {
  const company = requireRole(req, res, 'company_admin'); if (!company) return;
  try {
    const settings = await getSettings(company);
    return res.json({ data: { timezone: settings.timezone, scheduledStart: settings.scheduled_start.slice(0, 5), scheduledEnd: settings.scheduled_end.slice(0, 5), breakMinutes: Number(settings.break_minutes), graceMinutes: Number(settings.grace_minutes), overtimeEnabled: Boolean(settings.overtime_enabled) } });
  } catch (error) { return next(error); }
});

router.patch('/settings', async (req, res, next) => {
  const company = requireRole(req, res, 'company_admin'); if (!company) return;
  const parsed = z.object({ timezone: z.string().trim().min(1).max(64), scheduledStart: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/), scheduledEnd: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/), breakMinutes: z.number().int().min(0).max(300), graceMinutes: z.number().int().min(0).max(120), overtimeEnabled: z.boolean() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Check the attendance schedule settings.' });
  if (parsed.data.scheduledStart === parsed.data.scheduledEnd) return res.status(400).json({ error: 'Scheduled end time must be different from the start time.' });
  try {
    new Intl.DateTimeFormat('en', { timeZone: parsed.data.timezone });
  } catch {
    return res.status(400).json({ error: 'Choose a valid IANA timezone.' });
  }
  try {
    await pool.execute('INSERT INTO attendance_settings (company_id, timezone, scheduled_start, scheduled_end, break_minutes, grace_minutes, overtime_enabled) VALUES (?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE timezone=VALUES(timezone), scheduled_start=VALUES(scheduled_start), scheduled_end=VALUES(scheduled_end), break_minutes=VALUES(break_minutes), grace_minutes=VALUES(grace_minutes), overtime_enabled=VALUES(overtime_enabled)', [company, parsed.data.timezone, `${parsed.data.scheduledStart}:00`, `${parsed.data.scheduledEnd}:00`, parsed.data.breakMinutes, parsed.data.graceMinutes, parsed.data.overtimeEnabled]);
    return res.json({ data: parsed.data });
  } catch (error) { return next(error); }
});

export default router;
