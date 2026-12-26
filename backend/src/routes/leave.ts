import { Router } from 'express';
import type { Request, Response } from 'express';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();
router.use(authenticate);
const leaveTypes = ['paid', 'unpaid', 'sick', 'personal', 'other'] as const;
const entitlement: Record<typeof leaveTypes[number], number> = { paid: 12, unpaid: 0, sick: 10, personal: 5, other: 0 };
const createSchema = z.object({ leaveType: z.enum(leaveTypes), startDate: z.iso.date(), endDate: z.iso.date(), halfDay: z.boolean().default(false), reason: z.string().trim().min(3).max(1000) });

function companyId(req: Request, res: Response, adminOnly = false) {
  const allowed = req.user?.role === 'company_admin' || (!adminOnly && req.user?.role === 'employee');
  if (!allowed || !req.user?.companyId) { res.status(403).json({ error: 'This leave action is not available to your account.' }); return null; }
  return req.user.companyId;
}

function leaveDays(start: string, end: string, holidays: Set<string>, halfDay: boolean) {
  if (halfDay) return start === end && !holidays.has(start) ? 0.5 : 0;
  let count = 0;
  for (let day = new Date(`${start}T00:00:00Z`), last = new Date(`${end}T00:00:00Z`); day <= last; day.setUTCDate(day.getUTCDate() + 1)) {
    const weekday = day.getUTCDay(); const key = day.toISOString().slice(0, 10);
    if (weekday !== 0 && weekday !== 6 && !holidays.has(key)) count += 1;
  }
  return count;
}

async function holidaysFor(connection: PoolConnection, company: number, start: string, end: string) {
  const [rows] = await connection.execute<RowDataPacket[]>('SELECT holiday_date FROM holidays WHERE company_id=? AND holiday_date BETWEEN ? AND ?', [company, start, end]);
  return new Set(rows.map((row) => row.holiday_date instanceof Date ? row.holiday_date.toISOString().slice(0, 10) : String(row.holiday_date).slice(0, 10)));
}

async function ensureBalance(connection: PoolConnection, company: number, employee: number, type: typeof leaveTypes[number], year: number) {
  const days = entitlement[type];
  await connection.execute('INSERT INTO leave_balances (company_id, employee_id, leave_type, balance_year, entitled_days) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id)', [company, employee, type, year, days]);
  const [rows] = await connection.execute<RowDataPacket[]>('SELECT id, entitled_days AS entitledDays, used_days AS usedDays FROM leave_balances WHERE company_id=? AND employee_id=? AND leave_type=? AND balance_year=? FOR UPDATE', [company, employee, type, year]);
  return rows[0];
}

router.get('/', async (req, res, next) => {
  const company = companyId(req, res); if (!company) return;
  try {
    const isEmployee = req.user?.role === 'employee';
    const filters = ['lr.company_id=?']; const values: any[] = [company];
    if (isEmployee) { filters.push('e.user_id=?'); values.push(req.user!.id); }
    if (req.query.status && ['pending', 'approved', 'rejected', 'cancelled'].includes(String(req.query.status))) { filters.push('lr.status=?'); values.push(req.query.status); }
    const [rows] = await pool.execute<RowDataPacket[]>(`SELECT lr.id, lr.employee_id AS employeeId, u.full_name AS employeeName, e.employee_code AS employeeCode, lr.leave_type AS leaveType, lr.start_date AS startDate, lr.end_date AS endDate, lr.half_day AS halfDay, lr.reason, lr.status, lr.review_note AS reviewNote, lr.reviewed_at AS reviewedAt, lr.created_at AS createdAt FROM leave_requests lr JOIN employees e ON e.id=lr.employee_id AND e.company_id=lr.company_id JOIN users u ON u.id=e.user_id WHERE ${filters.join(' AND ')} ORDER BY FIELD(lr.status,'pending','approved','rejected','cancelled'), lr.created_at DESC LIMIT 500`, values);
    return res.json({ data: rows });
  } catch (error) { return next(error); }
});

router.get('/balances', async (req, res, next) => {
  const company = companyId(req, res); if (!company) return;
  try {
    const isEmployee = req.user?.role === 'employee';
    let employeeId = Number(req.query.employeeId) || null;
    if (isEmployee) {
      const [rows] = await pool.execute<RowDataPacket[]>('SELECT id FROM employees WHERE company_id=? AND user_id=?', [company, req.user!.id]);
      if (!rows[0]) return res.status(404).json({ error: 'Employee profile not found.' });
      employeeId = Number(rows[0].id);
    }
    const year = Number(req.query.year) || new Date().getFullYear();
    const where = employeeId ? 'AND lb.employee_id=?' : '';
    const [rows] = await pool.execute<RowDataPacket[]>(`SELECT lb.employee_id AS employeeId, u.full_name AS employeeName, lb.leave_type AS leaveType, lb.balance_year AS year, lb.entitled_days AS entitledDays, lb.used_days AS usedDays, (lb.entitled_days-lb.used_days) AS remainingDays FROM leave_balances lb JOIN employees e ON e.id=lb.employee_id AND e.company_id=lb.company_id JOIN users u ON u.id=e.user_id WHERE lb.company_id=? AND lb.balance_year=? ${where} ORDER BY u.full_name, lb.leave_type`, employeeId ? [company, year, employeeId] : [company, year]);
    return res.json({ data: rows });
  } catch (error) { return next(error); }
});

router.post('/', async (req, res, next) => {
  const company = companyId(req, res); if (!company) return;
  if (req.user?.role !== 'employee') return res.status(403).json({ error: 'Employees submit leave requests from their account.' });
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Check the leave type, date range and reason.' });
  const data = parsed.data;
  if (data.endDate < data.startDate || (data.halfDay && data.startDate !== data.endDate) || data.startDate.slice(0, 4) !== data.endDate.slice(0, 4)) return res.status(400).json({ error: 'Check the leave date range. A half day must be a single date and requests must stay within one year.' });
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [employees] = await connection.execute<RowDataPacket[]>('SELECT id FROM employees WHERE company_id=? AND user_id=? AND employment_status=\'active\' FOR UPDATE', [company, req.user!.id]);
    if (!employees[0]) { await connection.rollback(); return res.status(403).json({ error: 'Active employee profile required.' }); }
    const employee = Number(employees[0].id);
    const [overlap] = await connection.execute<RowDataPacket[]>("SELECT id FROM leave_requests WHERE company_id=? AND employee_id=? AND status IN ('pending','approved') AND start_date<=? AND end_date>=? LIMIT 1", [company, employee, data.endDate, data.startDate]);
    if (overlap.length) { await connection.rollback(); return res.status(409).json({ error: 'These dates overlap another pending or approved leave request.' }); }
    const holidays = await holidaysFor(connection, company, data.startDate, data.endDate);
    const days = leaveDays(data.startDate, data.endDate, holidays, data.halfDay);
    if (!days) { await connection.rollback(); return res.status(400).json({ error: 'The selected dates contain no eligible working days.' }); }
    const year = Number(data.startDate.slice(0, 4));
    if (data.leaveType !== 'unpaid') {
      const balance = await ensureBalance(connection, company, employee, data.leaveType, year);
      if (Number(balance.entitledDays) - Number(balance.usedDays) < days) { await connection.rollback(); return res.status(400).json({ error: 'Not enough leave balance for the selected dates.' }); }
    }
    const [result] = await connection.execute<any>('INSERT INTO leave_requests (company_id, employee_id, leave_type, start_date, end_date, half_day, reason) VALUES (?, ?, ?, ?, ?, ?, ?)', [company, employee, data.leaveType, data.startDate, data.endDate, data.halfDay, data.reason]);
    const [approval] = await connection.execute<any>("INSERT INTO approvals (company_id, requested_by, entity_type, entity_id, title) VALUES (?, ?, 'leave', ?, ?)", [company, req.user!.id, result.insertId, `${data.leaveType} leave · ${data.startDate}`]);
    await connection.execute("INSERT INTO approval_steps (approval_id, step_number, approver_role) VALUES (?, 1, 'company_admin')", [approval.insertId]);
    const [admins] = await connection.execute<RowDataPacket[]>("SELECT id FROM users WHERE company_id=? AND role='company_admin' AND status='active'", [company]);
    for (const admin of admins) await connection.execute('INSERT INTO notifications (company_id, user_id, kind, title, body, entity_type, entity_id) VALUES (?, ?, ?, ?, ?, ?, ?)', [company, admin.id, 'leave_request', 'Leave request submitted', `A ${data.leaveType} leave request needs review.`, 'leave', result.insertId]);
    await connection.execute('INSERT INTO activity_logs (company_id, actor_user_id, entity_type, entity_id, action, after_json) VALUES (?, ?, ?, ?, ?, ?)', [company, req.user!.id, 'leave', result.insertId, 'requested', JSON.stringify({ ...data, days })]);
    await connection.commit();
    return res.status(201).json({ data: { id: result.insertId, employeeId: employee, ...data, status: 'pending', requestedDays: days } });
  } catch (error) { await connection.rollback(); return next(error); }
  finally { connection.release(); }
});

router.patch('/:id', async (req, res, next) => {
  const company = companyId(req, res, true); if (!company) return;
  const id = Number(req.params.id);
  const parsed = z.object({ status: z.enum(['approved', 'rejected']), reviewNote: z.string().trim().max(1000).optional() }).safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success) return res.status(400).json({ error: 'Provide a valid leave decision.' });
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute<RowDataPacket[]>('SELECT id, employee_id AS employeeId, leave_type AS leaveType, start_date AS startDate, end_date AS endDate, half_day AS halfDay, status FROM leave_requests WHERE company_id=? AND id=? FOR UPDATE', [company, id]);
    const leave = rows[0];
    if (!leave) { await connection.rollback(); return res.status(404).json({ error: 'Leave request not found.' }); }
    if (leave.status !== 'pending') { await connection.rollback(); return res.status(409).json({ error: 'This leave request has already been decided.' }); }
    if (parsed.data.status === 'approved' && leave.leaveType !== 'unpaid') {
      const startDate = leave.startDate instanceof Date ? leave.startDate.toISOString().slice(0, 10) : String(leave.startDate).slice(0, 10);
      const endDate = leave.endDate instanceof Date ? leave.endDate.toISOString().slice(0, 10) : String(leave.endDate).slice(0, 10);
      const holidays = await holidaysFor(connection, company, startDate, endDate); const days = leaveDays(startDate, endDate, holidays, Boolean(leave.halfDay)); const year = Number(startDate.slice(0, 4));
      const balance = await ensureBalance(connection, company, Number(leave.employeeId), leave.leaveType, year);
      if (Number(balance.entitledDays) - Number(balance.usedDays) < days) { await connection.rollback(); return res.status(409).json({ error: 'Leave balance changed; this request can no longer be approved.' }); }
      await connection.execute('UPDATE leave_balances SET used_days=used_days+? WHERE id=?', [days, balance.id]);
    }
    await connection.execute('UPDATE leave_requests SET status=?, reviewed_by=?, reviewed_at=NOW(), review_note=? WHERE id=? AND company_id=?', [parsed.data.status, req.user!.id, parsed.data.reviewNote ?? null, id, company]);
    await connection.execute("UPDATE approvals SET status=?, current_step=2, decided_by=?, decided_at=NOW(), decision_note=? WHERE company_id=? AND entity_type='leave' AND entity_id=? AND status='pending'", [parsed.data.status, req.user!.id, parsed.data.reviewNote ?? null, company, id]);
    await connection.execute("UPDATE approval_steps s JOIN approvals a ON a.id=s.approval_id SET s.status=?, s.approver_user_id=?, s.decision_note=?, s.decided_at=NOW() WHERE a.company_id=? AND a.entity_type='leave' AND a.entity_id=? AND s.status='pending'", [parsed.data.status, req.user!.id, parsed.data.reviewNote ?? null, company, id]);
    const [employee] = await connection.execute<RowDataPacket[]>('SELECT user_id AS userId FROM employees WHERE id=? AND company_id=?', [leave.employeeId, company]);
    if (employee[0]) await connection.execute('INSERT INTO notifications (company_id, user_id, kind, title, body, entity_type, entity_id) VALUES (?, ?, ?, ?, ?, ?, ?)', [company, employee[0].userId, `leave_${parsed.data.status}`, `Leave request ${parsed.data.status}`, parsed.data.reviewNote ?? '', 'leave', id]);
    await connection.execute('INSERT INTO activity_logs (company_id, actor_user_id, entity_type, entity_id, action, after_json) VALUES (?, ?, ?, ?, ?, ?)', [company, req.user!.id, 'leave', id, parsed.data.status, JSON.stringify(parsed.data)]);
    await connection.commit();
    return res.json({ data: { id, status: parsed.data.status, reviewNote: parsed.data.reviewNote ?? null } });
  } catch (error) { await connection.rollback(); return next(error); }
  finally { connection.release(); }
});

export default router;
