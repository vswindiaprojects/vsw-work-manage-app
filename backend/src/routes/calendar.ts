import { Router } from 'express';
import type { Request, Response } from 'express';
import type { RowDataPacket } from 'mysql2';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { authenticate } from '../middleware/auth.js';

const router = Router(); router.use(authenticate);
const input = z.object({ title: z.string().trim().min(2).max(180), description: z.string().trim().max(4000).nullable().optional(), eventType: z.enum(['meeting','schedule']).default('meeting'), startsAt: z.iso.datetime({ offset: true }), endsAt: z.iso.datetime({ offset: true }), location: z.string().trim().max(255).nullable().optional(), projectId: z.number().int().positive().nullable().optional(), taskId: z.number().int().positive().nullable().optional(), ownerUserId: z.number().int().positive().nullable().optional(), clientVisible: z.boolean().default(false) });
function scope(req: Request, res: Response) { if (!req.user?.companyId || !['company_admin','project_manager','team_leader','employee'].includes(req.user.role)) { res.status(403).json({ error: 'Calendar is not available to this account.' }); return null; } return req.user.companyId; }
function eventScope(req: Request) {
  const userId = req.user?.id ?? 0;
  const companyId = req.user?.companyId ?? 0;
  if (req.user?.role === 'company_admin') return { sql: '', values: [] as number[] };
  if (req.user?.role === 'employee') return {
    sql: ' AND (ce.owner_user_id=? OR EXISTS (SELECT 1 FROM task_assignees ta JOIN employees e ON e.id=ta.employee_id WHERE ta.task_id=ce.task_id AND e.user_id=?))',
    values: [userId, userId],
  };
  if (req.user?.role === 'team_leader') return {
    sql: ` AND (ce.created_by=? OR ce.owner_user_id=? OR EXISTS (
      SELECT 1 FROM projects p JOIN project_members pm ON pm.project_id=p.id
      JOIN employees e ON e.id=pm.employee_id AND e.company_id=p.company_id
      WHERE p.id=ce.project_id AND e.manager_id=(SELECT id FROM employees WHERE user_id=? AND company_id=p.company_id LIMIT 1)
    ))`,
    values: [userId, userId, userId],
  };
  return {
    sql: ' AND (ce.created_by=? OR ce.owner_user_id=? OR EXISTS (SELECT 1 FROM projects p WHERE p.id=ce.project_id AND (p.manager_id=(SELECT id FROM employees WHERE user_id=? AND company_id=? LIMIT 1) OR EXISTS (SELECT 1 FROM project_members pm JOIN employees e ON e.id=pm.employee_id WHERE pm.project_id=p.id AND e.user_id=?))))',
    values: [userId, userId, userId, companyId, userId],
  };
}

router.get('/', async (req, res, next) => {
  const companyId = scope(req, res); if (!companyId) return;
  const from = String(req.query.from ?? '').slice(0, 10); const to = String(req.query.to ?? '').slice(0, 10);
  if (!z.iso.date().safeParse(from).success || !z.iso.date().safeParse(to).success || from > to) return res.status(400).json({ error: 'Provide a valid calendar date range.' });
  try {
    const taskFilter = req.user?.role === 'employee'
      ? ' AND EXISTS (SELECT 1 FROM task_assignees ta JOIN employees e ON e.id=ta.employee_id WHERE ta.task_id=t.id AND e.user_id=?)'
      : req.user?.role === 'team_leader'
        ? ' AND EXISTS (SELECT 1 FROM task_assignees ta JOIN employees e ON e.id=ta.employee_id AND e.company_id=t.company_id WHERE ta.task_id=t.id AND e.manager_id=(SELECT id FROM employees WHERE user_id=? AND company_id=t.company_id LIMIT 1))'
        : req.user?.role === 'company_admin' ? ''
          : ' AND EXISTS (SELECT 1 FROM projects p WHERE p.id=t.project_id AND (p.manager_id=(SELECT id FROM employees WHERE user_id=? AND company_id=? LIMIT 1) OR EXISTS (SELECT 1 FROM project_members pm JOIN employees e ON e.id=pm.employee_id WHERE pm.project_id=p.id AND e.user_id=?)))';
    const projectFilter = req.user?.role === 'employee'
      ? ' AND (EXISTS (SELECT 1 FROM project_members pm JOIN employees e ON e.id=pm.employee_id WHERE pm.project_id=p.id AND e.user_id=?) OR EXISTS (SELECT 1 FROM tasks t JOIN task_assignees ta ON ta.task_id=t.id JOIN employees e ON e.id=ta.employee_id WHERE t.project_id=p.id AND e.user_id=?))'
      : req.user?.role === 'team_leader'
        ? ' AND EXISTS (SELECT 1 FROM project_members pm JOIN employees e ON e.id=pm.employee_id AND e.company_id=p.company_id WHERE pm.project_id=p.id AND e.manager_id=(SELECT id FROM employees WHERE user_id=? AND company_id=p.company_id LIMIT 1))'
        : req.user?.role === 'company_admin' ? ''
          : ' AND (p.manager_id=(SELECT id FROM employees WHERE user_id=? AND company_id=? LIMIT 1) OR EXISTS (SELECT 1 FROM project_members pm JOIN employees e ON e.id=pm.employee_id WHERE pm.project_id=p.id AND e.user_id=?))';
    const event = eventScope(req); const events: any[] = [];
    const [custom] = await pool.execute<RowDataPacket[]>(`SELECT ce.id, ce.title, ce.description, ce.event_type AS eventType, ce.starts_at AS startsAt, ce.ends_at AS endsAt, ce.location, ce.project_id AS projectId, ce.task_id AS taskId, ce.owner_user_id AS ownerUserId, ce.client_visible AS clientVisible, ce.created_by AS createdBy, p.name AS projectName, t.title AS taskTitle, 'scheduled' AS status FROM calendar_events ce LEFT JOIN projects p ON p.id=ce.project_id LEFT JOIN tasks t ON t.id=ce.task_id WHERE ce.company_id=? AND ce.starts_at < DATE_ADD(?, INTERVAL 1 DAY) AND ce.ends_at >= ?${event.sql} ORDER BY ce.starts_at`, [companyId, to, from, ...event.values]);
    events.push(...custom.map((row) => ({ ...row, type: row.eventType, date: row.startsAt })));
    const taskValues: any[] = [companyId, from, to]; if (req.user?.role === 'employee') taskValues.push(req.user!.id); else if (req.user?.role === 'team_leader') taskValues.push(req.user!.id); else if (req.user?.role !== 'company_admin') taskValues.push(req.user!.id, companyId, req.user!.id);
    const [tasks] = await pool.execute<RowDataPacket[]>(`SELECT t.id, t.title, t.due_date AS date, t.status, t.priority, t.project_id AS projectId, p.name AS projectName, 'task' AS type FROM tasks t JOIN projects p ON p.id=t.project_id WHERE t.company_id=? AND t.due_date BETWEEN ? AND ? AND t.status NOT IN ('completed','cancelled')${taskFilter} ORDER BY t.due_date`, taskValues);
    events.push(...tasks);
    const projectValues: any[] = [companyId, from, to]; if (req.user?.role === 'employee') projectValues.push(req.user!.id, req.user!.id); else if (req.user?.role === 'team_leader') projectValues.push(req.user!.id); else if (req.user?.role !== 'company_admin') projectValues.push(req.user!.id, companyId, req.user!.id);
    const [projects] = await pool.execute<RowDataPacket[]>(`SELECT p.id, p.name AS title, p.deadline AS date, p.status, p.priority, p.id AS projectId, p.name AS projectName, 'project' AS type FROM projects p WHERE p.company_id=? AND p.deadline BETWEEN ? AND ? AND p.status NOT IN ('completed','cancelled')${projectFilter} ORDER BY p.deadline`, projectValues);
    events.push(...projects);
    const milestoneScope = req.user?.role === 'company_admin' ? '' : req.user?.role === 'employee'
      ? ' AND (EXISTS (SELECT 1 FROM project_members pm JOIN employees e ON e.id=pm.employee_id WHERE pm.project_id=p.id AND e.user_id=?) OR EXISTS (SELECT 1 FROM tasks t JOIN task_assignees ta ON ta.task_id=t.id JOIN employees e ON e.id=ta.employee_id WHERE t.project_id=p.id AND e.user_id=?))'
      : req.user?.role === 'team_leader'
        ? ' AND EXISTS (SELECT 1 FROM project_members pm JOIN employees e ON e.id=pm.employee_id AND e.company_id=p.company_id WHERE pm.project_id=p.id AND e.manager_id=(SELECT id FROM employees WHERE user_id=? AND company_id=p.company_id LIMIT 1))'
        : ' AND (p.manager_id=(SELECT id FROM employees WHERE user_id=? AND company_id=? LIMIT 1) OR EXISTS (SELECT 1 FROM project_members pm JOIN employees e ON e.id=pm.employee_id WHERE pm.project_id=p.id AND e.user_id=?))';
    const milestoneValues: (number | string)[] = [companyId, from, to];
    if (req.user?.role === 'employee') milestoneValues.push(req.user.id, req.user.id);
    else if (req.user?.role === 'team_leader') milestoneValues.push(req.user.id);
    else if (req.user?.role !== 'company_admin') milestoneValues.push(req.user?.id ?? 0, companyId, req.user?.id ?? 0);
    const [milestones] = await pool.execute<RowDataPacket[]>(
      `SELECT m.id,m.name AS title,m.due_date AS date,m.status,m.project_id AS projectId,p.name AS projectName,'milestone' AS type
       FROM milestones m JOIN projects p ON p.id=m.project_id
       WHERE m.company_id=? AND m.due_date BETWEEN ? AND ? AND m.status<>'completed'${milestoneScope}
       ORDER BY m.due_date`,
      milestoneValues,
    );
    events.push(...milestones);
    const [holidays] = await pool.execute<RowDataPacket[]>('SELECT id, name AS title, holiday_date AS date, "holiday" AS type FROM holidays WHERE company_id=? AND holiday_date BETWEEN ? AND ? ORDER BY holiday_date', [companyId, from, to]); events.push(...holidays);
    return res.json({ data: events.sort((a, b) => String(a.date ?? a.startsAt).localeCompare(String(b.date ?? b.startsAt))) });
  } catch (error) { return next(error); }
});

router.post('/', async (req, res, next) => {
  const companyId = scope(req, res); if (!companyId) return;
  if (req.user?.role === 'employee') return res.status(403).json({ error: 'Only workspace and project leads can schedule events.' });
  const parsed = input.safeParse(req.body); if (!parsed.success || new Date(parsed.data?.endsAt ?? 0) <= new Date(parsed.data?.startsAt ?? 1)) return res.status(400).json({ error: 'Check the event details and time range.' });
  const data = parsed.data;
  try {
    if (data.projectId) { const [rows] = await pool.execute<RowDataPacket[]>('SELECT id FROM projects WHERE id=? AND company_id=?', [data.projectId, companyId]); if (!rows.length) return res.status(400).json({ error: 'Choose a project in this company.' }); }
    if (data.taskId) { const [rows] = await pool.execute<RowDataPacket[]>('SELECT id FROM tasks WHERE id=? AND company_id=?', [data.taskId, companyId]); if (!rows.length) return res.status(400).json({ error: 'Choose a task in this company.' }); }
    if (data.ownerUserId) { const [rows] = await pool.execute<RowDataPacket[]>('SELECT id FROM users WHERE id=? AND company_id=? AND status=\'active\'', [data.ownerUserId, companyId]); if (!rows.length) return res.status(400).json({ error: 'Event owner must be an active user in this company.' }); }
    const [result] = await pool.execute<any>('INSERT INTO calendar_events (company_id, created_by, owner_user_id, project_id, task_id, event_type, title, description, location, starts_at, ends_at, client_visible) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [companyId, req.user!.id, data.ownerUserId ?? null, data.projectId ?? null, data.taskId ?? null, data.eventType, data.title, data.description ?? null, data.location ?? null, new Date(data.startsAt), new Date(data.endsAt), data.clientVisible && req.user?.role === 'company_admin']);
    return res.status(201).json({ data: { id: result.insertId, ...data, createdBy: req.user!.id } });
  } catch (error) { return next(error); }
});

router.patch('/:id', async (req, res, next) => {
  const companyId = scope(req, res); if (!companyId) return; const id = Number(req.params.id);
  const parsed = input.partial().safeParse(req.body); if (!Number.isSafeInteger(id) || id < 1 || !parsed.success || !Object.keys(parsed.data).length) return res.status(400).json({ error: 'Provide valid event changes.' });
  const fields: Record<string,string> = { title:'title', description:'description', eventType:'event_type', startsAt:'starts_at', endsAt:'ends_at', location:'location', projectId:'project_id', taskId:'task_id', ownerUserId:'owner_user_id', clientVisible:'client_visible' };
  try { const [rows] = await pool.execute<RowDataPacket[]>('SELECT created_by AS createdBy FROM calendar_events WHERE id=? AND company_id=?', [id, companyId]); if (!rows.length) return res.status(404).json({ error: 'Calendar event not found.' }); if (req.user?.role !== 'company_admin' && Number(rows[0].createdBy) !== req.user?.id) return res.status(403).json({ error: 'Only the creator or company administrator can edit this event.' }); const sets:string[]=[]; const values:any[]=[]; for (const [key,value] of Object.entries(parsed.data)) { sets.push(`${fields[key]}=?`); values.push(key==='startsAt'||key==='endsAt' ? new Date(String(value)) : value); } await pool.execute(`UPDATE calendar_events SET ${sets.join(', ')} WHERE id=? AND company_id=?`, [...values,id,companyId]); return res.json({ data:{ id,...parsed.data } }); } catch(error) { return next(error); }
});

router.delete('/:id', async (req, res, next) => { const companyId = scope(req, res); if (!companyId) return; const id=Number(req.params.id); if (!Number.isSafeInteger(id)||id<1) return res.status(400).json({error:'Invalid event.'}); try { const [result]=await pool.execute<any>('DELETE FROM calendar_events WHERE id=? AND company_id=? AND (created_by=? OR ?=\'company_admin\')',[id,companyId,req.user!.id,req.user!.role]); if (!result.affectedRows) return res.status(404).json({error:'Event not found or you cannot delete it.'}); return res.status(204).end(); } catch(error) { return next(error); } });
export default router;
