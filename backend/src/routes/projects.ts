import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import type { Request, Response } from 'express';
import type { RowDataPacket } from 'mysql2';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();
router.use(authenticate);
const statuses = ['planning', 'active', 'on_hold', 'completed', 'cancelled'] as const;
const priorities = ['low', 'medium', 'high', 'urgent'] as const;
const projectFields = z.object({
  name: z.string().trim().min(2).max(180),
  clientId: z.number().int().positive().nullable().optional(),
  description: z.string().trim().max(12000).nullable().optional(),
  status: z.enum(statuses).default('planning'),
  priority: z.enum(priorities).default('medium'),
  startDate: z.iso.date().nullable().optional(),
  deadline: z.iso.date().nullable().optional(),
  budget: z.number().nonnegative().max(999999999999.99).nullable().optional(),
});
const projectInput = projectFields.refine((data) => !data.startDate || !data.deadline || data.deadline >= data.startDate, { message: 'Deadline must be on or after the start date.' });
const projectPatch = z.object({
  name: z.string().trim().min(2).max(180).optional(), clientId: z.number().int().positive().nullable().optional(),
  description: z.string().trim().max(12000).nullable().optional(), status: z.enum(statuses).optional(), priority: z.enum(priorities).optional(),
  startDate: z.iso.date().nullable().optional(), deadline: z.iso.date().nullable().optional(), budget: z.number().nonnegative().max(999999999999.99).nullable().optional(),
});

function companyId(req: Request, res: Response) {
  if (!['company_admin', 'project_manager', 'team_leader'].includes(req.user?.role ?? '') || !req.user?.companyId) {
    res.status(403).json({ error: 'Project access is not available to this account.' });
    return null;
  }
  return req.user.companyId;
}

router.get('/', async (req, res, next) => {
  const company = companyId(req, res); if (!company) return;
  const search = String(req.query.q ?? '').trim().slice(0, 120);
  const status = statuses.includes(String(req.query.status) as typeof statuses[number]) ? String(req.query.status) : null;
  try {
    const filters = ['p.company_id = ?']; const values: any[] = [company];
    if (req.user?.role === 'project_manager') { filters.push('p.manager_id=(SELECT e.id FROM employees e WHERE e.user_id=? AND e.company_id=p.company_id)'); values.push(req.user.id); }
    if (req.user?.role === 'team_leader') { filters.push('EXISTS (SELECT 1 FROM project_members pm JOIN employees te ON te.id=pm.employee_id WHERE pm.project_id=p.id AND te.manager_id=(SELECT e.id FROM employees e WHERE e.user_id=? AND e.company_id=p.company_id))'); values.push(req.user.id); }
    if (search) { filters.push('(p.name LIKE ? OR p.project_code LIKE ? OR c.name LIKE ?)'); values.push(`%${search}%`, `%${search}%`, `%${search}%`); }
    if (status) { filters.push('p.status = ?'); values.push(status); }
    const [rows] = await pool.execute<RowDataPacket[]>(`SELECT p.id, p.project_code AS code, p.name, p.description, p.status, p.priority, p.start_date AS startDate, p.deadline, p.budget, ANY_VALUE(c.id) AS clientId, ANY_VALUE(c.name) AS clientName, COUNT(t.id) AS taskCount, COALESCE(SUM(t.status='completed'),0) AS completedTasks FROM projects p LEFT JOIN clients c ON c.id=p.client_id AND c.company_id=p.company_id LEFT JOIN tasks t ON t.project_id=p.id AND t.company_id=p.company_id WHERE ${filters.join(' AND ')} GROUP BY p.id ORDER BY FIELD(p.status,'active','planning','on_hold','completed','cancelled'), p.deadline IS NULL, p.deadline LIMIT 250`, values);
    return res.json({ data: rows.map((row) => ({ ...row, progress: Number(row.taskCount) ? Math.round(Number(row.completedTasks) / Number(row.taskCount) * 100) : 0 })) });
  } catch (error) { return next(error); }
});

router.post('/', async (req, res, next) => {
  const company = companyId(req, res); if (!company) return;
  if (req.user?.role === 'team_leader') return res.status(403).json({ error: 'Team leaders can manage assigned project tasks, not create projects.' });
  const parsed = projectInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Check project details and date range.', fields: parsed.error.flatten().fieldErrors });
  const data = parsed.data; const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    if (data.clientId) {
      const [client] = await connection.execute<RowDataPacket[]>('SELECT id FROM clients WHERE id = ? AND company_id = ?', [data.clientId, company]);
      if (!client.length) { await connection.rollback(); return res.status(400).json({ error: 'Choose a client from this workspace.' }); }
    }
    const code = `WS-${new Date().getFullYear()}-${randomBytes(3).toString('hex').toUpperCase()}`;
    const [manager] = req.user?.role === 'project_manager' ? await connection.execute<RowDataPacket[]>('SELECT id FROM employees WHERE user_id=? AND company_id=?', [req.user.id, company]) : [[] as RowDataPacket[]];
    const [result] = await connection.execute<any>('INSERT INTO projects (company_id, client_id, manager_id, project_code, name, description, status, priority, start_date, deadline, budget) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [company, data.clientId ?? null, manager[0]?.id ?? null, code, data.name, data.description ?? null, data.status, data.priority, data.startDate ?? null, data.deadline ?? null, data.budget ?? null]);
    await connection.execute('INSERT INTO activity_logs (company_id, actor_user_id, entity_type, entity_id, action, after_json) VALUES (?, ?, ?, ?, ?, ?)', [company, req.user!.id, 'project', result.insertId, 'created', JSON.stringify(data)]);
    await connection.commit();
    return res.status(201).json({ data: { id: result.insertId, code, ...data, progress: 0, taskCount: 0 } });
  } catch (error) { await connection.rollback(); return next(error); }
  finally { connection.release(); }
});

router.patch('/:id', async (req, res, next) => {
  const company = companyId(req, res); if (!company) return;
  if (req.user?.role === 'team_leader') return res.status(403).json({ error: 'Team leaders cannot edit project settings.' });
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid project id.' });
  const parsed = projectPatch.safeParse(req.body);
  if (!parsed.success || !Object.keys(parsed.data ?? {}).length) return res.status(400).json({ error: 'Provide valid project fields to update.' });
  const data = parsed.data; const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const managerFilter = req.user?.role === 'project_manager' ? ' AND manager_id=(SELECT id FROM employees WHERE user_id=? AND company_id=?)' : '';
    const [rows] = await connection.execute<RowDataPacket[]>(`SELECT id, name, client_id AS clientId, description, status, priority, start_date AS startDate, deadline, budget FROM projects WHERE id=? AND company_id=?${managerFilter} FOR UPDATE`, req.user?.role === 'project_manager' ? [id, company, req.user.id, company] : [id, company]);
    if (!rows[0]) { await connection.rollback(); return res.status(404).json({ error: 'Project not found.' }); }
    const startDate = data.startDate ?? rows[0].startDate?.toISOString?.().slice(0, 10) ?? rows[0].startDate;
    const deadline = data.deadline ?? rows[0].deadline?.toISOString?.().slice(0, 10) ?? rows[0].deadline;
    if (startDate && deadline && String(deadline).slice(0, 10) < String(startDate).slice(0, 10)) {
      await connection.rollback(); return res.status(400).json({ error: 'Deadline must be on or after the start date.' });
    }
    if (data.clientId) {
      const [client] = await connection.execute<RowDataPacket[]>('SELECT id FROM clients WHERE id=? AND company_id=?', [data.clientId, company]);
      if (!client.length) { await connection.rollback(); return res.status(400).json({ error: 'Choose a client from this workspace.' }); }
    }
    const columns: Record<string, string> = { name: 'name', clientId: 'client_id', description: 'description', status: 'status', priority: 'priority', startDate: 'start_date', deadline: 'deadline', budget: 'budget' };
    const entries = Object.entries(data); const assignments = entries.map(([key]) => `${columns[key]}=?`); const values = entries.map(([, value]) => value);
    await connection.execute(`UPDATE projects SET ${assignments.join(', ')} WHERE id=? AND company_id=?`, [...values, id, company]);
    await connection.execute('INSERT INTO activity_logs (company_id, actor_user_id, entity_type, entity_id, action, before_json, after_json) VALUES (?, ?, ?, ?, ?, ?, ?)', [company, req.user!.id, 'project', id, 'updated', JSON.stringify(rows[0]), JSON.stringify(data)]);
    await connection.commit();
    return res.json({ data: { ...rows[0], ...data, id } });
  } catch (error) { await connection.rollback(); return next(error); }
  finally { connection.release(); }
});

router.delete('/:id', async (req, res, next) => {
  const company = companyId(req, res); if (!company) return;
  if (req.user?.role !== 'company_admin') return res.status(403).json({ error: 'Only workspace administrators can cancel projects.' });
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid project id.' });
  try {
    const [result] = await pool.execute<any>("UPDATE projects SET status='cancelled' WHERE id=? AND company_id=? AND status <> 'cancelled'", [id, company]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Project not found or already cancelled.' });
    await pool.execute('INSERT INTO activity_logs (company_id, actor_user_id, entity_type, entity_id, action, after_json) VALUES (?, ?, ?, ?, ?, ?)', [company, req.user!.id, 'project', id, 'cancelled', JSON.stringify({ status: 'cancelled' })]);
    return res.status(204).end();
  } catch (error) { return next(error); }
});

export default router;
