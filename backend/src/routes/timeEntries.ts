import { Router } from 'express';
import type { Request, Response } from 'express';
import type { RowDataPacket } from 'mysql2';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { authenticate } from '../middleware/auth.js';

const router = Router(); router.use(authenticate);
function currentCompany(req: Request, res: Response) {
  if (!req.user?.companyId || !['company_admin', 'employee'].includes(req.user.role)) { res.status(403).json({ error: 'This time tracking action is not available to your account.' }); return null; }
  return req.user.companyId;
}
async function employeeForUser(company: number, userId: number) {
  const [rows] = await pool.execute<RowDataPacket[]>('SELECT id FROM employees WHERE company_id=? AND user_id=? AND employment_status=\'active\' LIMIT 1', [company, userId]);
  return rows[0] ? Number(rows[0].id) : null;
}

router.get('/', async (req, res, next) => {
  const company = currentCompany(req, res); if (!company) return;
  try {
    const values: any[] = [company]; let filters = 'te.company_id=?';
    if (req.user?.role === 'employee') {
      const employeeId = await employeeForUser(company, req.user.id); if (!employeeId) return res.status(403).json({ error: 'Active employee profile required.' });
      filters += ' AND te.employee_id=?'; values.push(employeeId);
    } else if (req.query.employeeId && Number.isSafeInteger(Number(req.query.employeeId))) { filters += ' AND te.employee_id=?'; values.push(Number(req.query.employeeId)); }
    if (req.query.status && ['running', 'stopped', 'approved', 'rejected'].includes(String(req.query.status))) { filters += ' AND te.status=?'; values.push(req.query.status); }
    const [rows] = await pool.execute<RowDataPacket[]>(`SELECT te.id, te.employee_id AS employeeId, u.full_name AS employeeName, te.task_id AS taskId, t.title AS taskTitle, te.started_at AS startedAt, te.ended_at AS endedAt, te.duration_minutes AS durationMinutes, te.description, te.billable, te.status, te.created_at AS createdAt FROM time_entries te JOIN employees e ON e.id=te.employee_id AND e.company_id=te.company_id JOIN users u ON u.id=e.user_id LEFT JOIN tasks t ON t.id=te.task_id AND t.company_id=te.company_id WHERE ${filters} ORDER BY te.started_at DESC LIMIT 500`, values);
    return res.json({ data: rows });
  } catch (error) { return next(error); }
});

router.post('/start', async (req, res, next) => {
  const company = currentCompany(req, res); if (!company) return;
  if (req.user?.role !== 'employee') return res.status(403).json({ error: 'Employees start their own time entries.' });
  const parsed = z.object({ taskId: z.number().int().positive().nullable().optional(), description: z.string().trim().max(1000).optional(), billable: z.boolean().default(false) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Check the time entry details.' });
  const employeeId = await employeeForUser(company, req.user.id); if (!employeeId) return res.status(403).json({ error: 'Active employee profile required.' });
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [running] = await connection.execute<RowDataPacket[]>("SELECT id FROM time_entries WHERE company_id=? AND employee_id=? AND status='running' FOR UPDATE", [company, employeeId]);
    if (running.length) { await connection.rollback(); return res.status(409).json({ error: 'Stop your current timer before starting another.' }); }
    if (parsed.data.taskId) {
      const [assigned] = await connection.execute<RowDataPacket[]>('SELECT t.id FROM tasks t JOIN task_assignees ta ON ta.task_id=t.id WHERE t.id=? AND t.company_id=? AND ta.employee_id=?', [parsed.data.taskId, company, employeeId]);
      if (!assigned.length) { await connection.rollback(); return res.status(400).json({ error: 'Choose a task assigned to you.' }); }
    }
    const [result] = await connection.execute<any>("INSERT INTO time_entries (company_id, employee_id, task_id, started_at, description, billable, status) VALUES (?, ?, ?, NOW(), ?, ?, 'running')", [company, employeeId, parsed.data.taskId ?? null, parsed.data.description ?? null, parsed.data.billable]);
    await connection.commit(); return res.status(201).json({ data: { id: result.insertId, employeeId, taskId: parsed.data.taskId ?? null, status: 'running', startedAt: new Date() } });
  } catch (error) { await connection.rollback(); return next(error); }
  finally { connection.release(); }
});

router.post('/:id/stop', async (req, res, next) => {
  const company = currentCompany(req, res); if (!company) return;
  if (req.user?.role !== 'employee') return res.status(403).json({ error: 'Employees stop their own timers.' });
  const id = Number(req.params.id); const employeeId = await employeeForUser(company, req.user.id);
  if (!Number.isSafeInteger(id) || id < 1 || !employeeId) return res.status(400).json({ error: 'Invalid time entry or employee profile.' });
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute<RowDataPacket[]>("SELECT id, started_at AS startedAt, status, description FROM time_entries WHERE id=? AND company_id=? AND employee_id=? FOR UPDATE", [id, company, employeeId]);
    if (!rows[0]) { await connection.rollback(); return res.status(404).json({ error: 'Time entry not found.' }); }
    if (rows[0].status !== 'running') { await connection.rollback(); return res.status(409).json({ error: 'This timer is already stopped.' }); }
    const end = new Date(); const start = rows[0].startedAt instanceof Date ? rows[0].startedAt : new Date(`${rows[0].startedAt}Z`); const minutes = Math.max(1, Math.floor((end.getTime() - start.getTime()) / 60000));
    await connection.execute("UPDATE time_entries SET ended_at=?, duration_minutes=?, status='stopped' WHERE id=? AND company_id=?", [end, minutes, id, company]);
    const [approval] = await connection.execute<any>("INSERT INTO approvals (company_id, requested_by, entity_type, entity_id, title) VALUES (?, ?, 'time_entry', ?, ?)", [company, req.user!.id, id, `Time entry · ${minutes} minutes`]);
    await connection.execute("INSERT INTO approval_steps (approval_id, step_number, approver_role) VALUES (?, 1, 'company_admin')", [approval.insertId]);
    const [admins] = await connection.execute<RowDataPacket[]>("SELECT id FROM users WHERE company_id=? AND role='company_admin' AND status='active'", [company]);
    for (const admin of admins) await connection.execute('INSERT INTO notifications (company_id, user_id, kind, title, body, entity_type, entity_id) VALUES (?, ?, ?, ?, ?, ?, ?)', [company, admin.id, 'time_approval', 'Time entry needs approval', `${minutes} minutes recorded.`, 'time_entry', id]);
    await connection.commit(); return res.json({ data: { id, endedAt: end, durationMinutes: minutes, status: 'stopped' } });
  } catch (error) { await connection.rollback(); return next(error); }
  finally { connection.release(); }
});

router.patch('/:id/decision', async (req, res, next) => {
  const company = currentCompany(req, res); if (!company) return;
  if (req.user?.role !== 'company_admin') return res.status(403).json({ error: 'Only company administrators approve time entries.' });
  const id = Number(req.params.id); const parsed = z.object({ status: z.enum(['approved', 'rejected']) }).safeParse(req.body);
  if (!Number.isSafeInteger(id) || !parsed.success) return res.status(400).json({ error: 'Provide a valid time entry decision.' });
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute<RowDataPacket[]>('SELECT id, employee_id AS employeeId, status FROM time_entries WHERE company_id=? AND id=? FOR UPDATE', [company, id]);
    if (!rows[0] || rows[0].status !== 'stopped') { await connection.rollback(); return res.status(409).json({ error: 'Only stopped time entries can be reviewed.' }); }
    await connection.execute('UPDATE time_entries SET status=?, approved_by=? WHERE id=? AND company_id=?', [parsed.data.status, req.user!.id, id, company]);
    await connection.execute("UPDATE approvals SET status=?, decided_by=?, decided_at=NOW() WHERE company_id=? AND entity_type='time_entry' AND entity_id=? AND status='pending'", [parsed.data.status, req.user!.id, company, id]);
    await connection.execute("UPDATE approval_steps s JOIN approvals a ON a.id=s.approval_id SET s.status=?, s.approver_user_id=?, s.decided_at=NOW() WHERE a.company_id=? AND a.entity_type='time_entry' AND a.entity_id=? AND s.status='pending'", [parsed.data.status, req.user!.id, company, id]);
    const [employee] = await connection.execute<RowDataPacket[]>('SELECT user_id AS userId FROM employees WHERE id=? AND company_id=?', [rows[0].employeeId, company]);
    if (employee[0]) await connection.execute('INSERT INTO notifications (company_id, user_id, kind, title, entity_type, entity_id) VALUES (?, ?, ?, ?, ?, ?)', [company, employee[0].userId, `time_${parsed.data.status}`, `Time entry ${parsed.data.status}`, 'time_entry', id]);
    await connection.commit(); return res.json({ data: { id, status: parsed.data.status } });
  } catch (error) { await connection.rollback(); return next(error); }
  finally { connection.release(); }
});

export default router;
