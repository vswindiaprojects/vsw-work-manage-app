import { Router } from 'express';
import type { Request, Response } from 'express';
import type { RowDataPacket } from 'mysql2';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { authenticate } from '../middleware/auth.js';
import { runTaskAutomations } from '../services/automation.js';

const router = Router();
router.use(authenticate);
const statuses = ['backlog', 'todo', 'in_progress', 'under_review', 'on_hold', 'completed', 'cancelled'] as const;
const priorities = ['low', 'medium', 'high', 'urgent'] as const;
const taskFields = z.object({
  projectId: z.number().int().positive(),
  title: z.string().trim().min(2).max(240),
  description: z.string().trim().max(16000).nullable().optional(),
  status: z.enum(statuses).default('todo'),
  priority: z.enum(priorities).default('medium'),
  dueDate: z.iso.date().nullable().optional(),
  assigneeIds: z.array(z.number().int().positive()).max(50).default([]),
});
const patchFields = z.object({
  title: z.string().trim().min(2).max(240).optional(),
  description: z.string().trim().max(16000).nullable().optional(),
  status: z.enum(statuses).optional(),
  priority: z.enum(priorities).optional(),
  dueDate: z.iso.date().nullable().optional(),
  assigneeIds: z.array(z.number().int().positive()).max(50).optional(),
});

function companyId(req: Request, res: Response, allowEmployee = false) {
  const allowed = req.user?.role === 'company_admin' || req.user?.role === 'project_manager' || req.user?.role === 'team_leader' || (allowEmployee && req.user?.role === 'employee');
  if (!allowed || !req.user?.companyId) {
    res.status(403).json({ error: 'This task action is not available to your account.' });
    return null;
  }
  return req.user.companyId;
}

router.get('/', async (req, res, next) => {
  const company = companyId(req, res, true); if (!company) return;
  const search = String(req.query.q ?? '').trim().slice(0, 120);
  const status = statuses.includes(String(req.query.status) as typeof statuses[number]) ? String(req.query.status) : null;
  const projectId = req.query.projectId ? Number(req.query.projectId) : null;
  try {
    const filters = ['t.company_id = ?']; const values: any[] = [company];
    if (req.user?.role === 'project_manager') { filters.push('p.manager_id=(SELECT e.id FROM employees e WHERE e.user_id=? AND e.company_id=t.company_id)'); values.push(req.user.id); }
    if (req.user?.role === 'team_leader') { filters.push('EXISTS (SELECT 1 FROM task_assignees team_task JOIN employees te ON te.id=team_task.employee_id AND te.company_id=t.company_id WHERE team_task.task_id=t.id AND (te.user_id=? OR te.manager_id=(SELECT e.id FROM employees e WHERE e.user_id=? AND e.company_id=t.company_id)))'); values.push(req.user.id, req.user.id); }
    if (req.user?.role === 'employee') {
      const [employee] = await pool.execute<RowDataPacket[]>('SELECT id FROM employees WHERE user_id=? AND company_id=? AND employment_status=\'active\'', [req.user.id, company]);
      if (!employee[0]) return res.status(403).json({ error: 'Active employee profile required.' });
      filters.push('EXISTS (SELECT 1 FROM task_assignees mine WHERE mine.task_id=t.id AND mine.employee_id=?)'); values.push(employee[0].id);
    }
    if (search) { filters.push('(t.title LIKE ? OR p.name LIKE ? OR EXISTS (SELECT 1 FROM task_assignees sa JOIN employees se ON se.id=sa.employee_id AND se.company_id=t.company_id JOIN users su ON su.id=se.user_id WHERE sa.task_id=t.id AND su.full_name LIKE ?))'); values.push(`%${search}%`, `%${search}%`, `%${search}%`); }
    if (status) { filters.push('t.status = ?'); values.push(status); }
    if (projectId && Number.isSafeInteger(projectId)) { filters.push('t.project_id = ?'); values.push(projectId); }
    const [rows] = await pool.execute<RowDataPacket[]>(`SELECT t.id, t.project_id AS projectId, t.title, t.description, t.status, t.priority, t.due_date AS dueDate, t.completed_at AS completedAt, ANY_VALUE(p.name) AS projectName, GROUP_CONCAT(DISTINCT e.id ORDER BY e.id) AS assigneeIds, GROUP_CONCAT(DISTINCT u.full_name ORDER BY e.id SEPARATOR ', ') AS assigneeNames FROM tasks t JOIN projects p ON p.id=t.project_id AND p.company_id=t.company_id LEFT JOIN task_assignees ta ON ta.task_id=t.id LEFT JOIN employees e ON e.id=ta.employee_id AND e.company_id=t.company_id LEFT JOIN users u ON u.id=e.user_id WHERE ${filters.join(' AND ')} GROUP BY t.id ORDER BY t.id ASC LIMIT 1000`, values);
    return res.json({ data: rows.map((row) => ({ ...row, assigneeIds: row.assigneeIds ? String(row.assigneeIds).split(',').map(Number) : [], assigneeNames: row.assigneeNames ?? '' })) });
  } catch (error) { return next(error); }
});

router.post('/', async (req, res, next) => {
  const company = companyId(req, res); if (!company) return;
  if (!['company_admin', 'project_manager', 'team_leader'].includes(req.user?.role ?? '')) return res.status(403).json({ error: 'Employees can update assigned task status only.' });
  const parsed = taskFields.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Check task details and try again.', fields: parsed.error.flatten().fieldErrors });
  const data = parsed.data; const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const scopeClause = req.user?.role === 'project_manager' ? ' AND manager_id=(SELECT id FROM employees WHERE user_id=? AND company_id=?)' : req.user?.role === 'team_leader' ? ' AND EXISTS (SELECT 1 FROM project_members pm JOIN employees te ON te.id=pm.employee_id WHERE pm.project_id=projects.id AND te.manager_id=(SELECT e.id FROM employees e WHERE e.user_id=? AND e.company_id=projects.company_id))' : '';
    const scopeValues = req.user?.role === 'project_manager'
      ? [data.projectId, company, req.user!.id, company]
      : req.user?.role === 'team_leader'
        ? [data.projectId, company, req.user!.id]
        : [data.projectId, company];
    const [projects] = await connection.execute<RowDataPacket[]>(`SELECT id FROM projects WHERE id = ? AND company_id = ? AND status <> 'cancelled'${scopeClause}`, scopeValues);
    if (!projects.length) { await connection.rollback(); return res.status(400).json({ error: 'Choose a project from this workspace.' }); }
    if (data.assigneeIds.length) {
      const ids = [...new Set(data.assigneeIds)];
      const [employees] = await connection.execute<RowDataPacket[]>(`SELECT id FROM employees WHERE company_id = ? AND employment_status = 'active' AND id IN (${ids.map(() => '?').join(',')})`, [company, ...ids]);
      if (employees.length !== ids.length) { await connection.rollback(); return res.status(400).json({ error: 'Choose active employees from this workspace.' }); }
      if (req.user?.role === 'team_leader') {
        const [team] = await connection.execute<RowDataPacket[]>(`SELECT id FROM employees WHERE manager_id=(SELECT id FROM employees WHERE user_id=? AND company_id=?) AND id IN (${ids.map(() => '?').join(',')})`, [req.user.id, company, ...ids]);
        if (team.length !== ids.length) { await connection.rollback(); return res.status(403).json({ error: 'You can assign tasks only to your direct reports.' }); }
      }
    }
    const [result] = await connection.execute<any>('INSERT INTO tasks (company_id, project_id, created_by, title, description, status, priority, due_date, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [company, data.projectId, req.user!.id, data.title, data.description ?? null, data.status, data.priority, data.dueDate ?? null, data.status === 'completed' ? new Date() : null]);
    const assigneeIds = [...new Set(data.assigneeIds)];
    for (const employeeId of assigneeIds) await connection.execute('INSERT INTO task_assignees (task_id, employee_id) VALUES (?, ?)', [result.insertId, employeeId]);
    if (assigneeIds.length) {
      const [assignedUsers] = await connection.execute<RowDataPacket[]>(`SELECT user_id FROM employees WHERE company_id=? AND id IN (${assigneeIds.map(() => '?').join(',')})`, [company, ...assigneeIds]);
      for (const employee of assignedUsers) await connection.execute('INSERT INTO notifications (company_id, user_id, kind, title, body, entity_type, entity_id) VALUES (?, ?, ?, ?, ?, ?, ?)', [company, employee.user_id, 'task_assigned', 'New task assigned', data.title, 'task', result.insertId]);
    }
    await connection.execute('INSERT INTO activity_logs (company_id, actor_user_id, entity_type, entity_id, action, after_json) VALUES (?, ?, ?, ?, ?, ?)', [company, req.user!.id, 'task', result.insertId, 'created', JSON.stringify(data)]);
    await connection.commit();
    try { await runTaskAutomations(company, 'task_created', Number(result.insertId)); if (assigneeIds.length) await runTaskAutomations(company, 'task_assigned', Number(result.insertId)); if (data.status === 'completed') await runTaskAutomations(company, 'task_completed', Number(result.insertId)); } catch (automationError) { console.error('Task creation automation failed.', automationError); }
    return res.status(201).json({ data: { id: result.insertId, ...data, assigneeIds: [...new Set(data.assigneeIds)], assigneeNames: '', completedAt: data.status === 'completed' ? new Date() : null } });
  } catch (error) { await connection.rollback(); return next(error); }
  finally { connection.release(); }
});

router.patch('/:id', async (req, res, next) => {
  const company = companyId(req, res, true); if (!company) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid task id.' });
  const parsed = patchFields.safeParse(req.body);
  if (!parsed.success || !Object.keys(parsed.data ?? {}).length) return res.status(400).json({ error: 'Provide valid task fields to update.' });
  const data = parsed.data; const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const employeeMode = req.user?.role === 'employee';
    if (employeeMode && (Object.keys(data).some((key) => key !== 'status') || !['todo', 'in_progress', 'under_review', 'on_hold', 'completed'].includes(data.status ?? ''))) {
      await connection.rollback(); return res.status(403).json({ error: 'Employees can update the status of their assigned tasks only.' });
    }
    const assignmentClause = employeeMode ? ' AND EXISTS (SELECT 1 FROM task_assignees mine WHERE mine.task_id=tasks.id AND mine.employee_id=(SELECT e.id FROM employees e WHERE e.user_id=? AND e.company_id=?))' : req.user?.role === 'project_manager' ? ' AND EXISTS (SELECT 1 FROM projects p WHERE p.id=tasks.project_id AND p.manager_id=(SELECT e.id FROM employees e WHERE e.user_id=? AND e.company_id=?))' : req.user?.role === 'team_leader' ? ' AND EXISTS (SELECT 1 FROM task_assignees team_task JOIN employees te ON te.id=team_task.employee_id AND te.company_id=tasks.company_id WHERE team_task.task_id=tasks.id AND (te.user_id=? OR te.manager_id=(SELECT e.id FROM employees e WHERE e.user_id=? AND e.company_id=?)))' : '';
    const selectParams = employeeMode || req.user?.role === 'project_manager' ? [id, company, req.user!.id, company] : req.user?.role === 'team_leader' ? [id, company, req.user!.id, req.user!.id, company] : [id, company];
    const [rows] = await connection.execute<RowDataPacket[]>(`SELECT id, project_id AS projectId, title, description, status, priority, due_date AS dueDate, completed_at AS completedAt FROM tasks WHERE id=? AND company_id=?${assignmentClause} FOR UPDATE`, selectParams);
    if (!rows[0]) { await connection.rollback(); return res.status(404).json({ error: 'Task not found.' }); }
    let addedAssigneeIds: number[] = [];
    if (data.assigneeIds) {
      const ids = [...new Set(data.assigneeIds)];
      if (ids.length) {
        const [employees] = await connection.execute<RowDataPacket[]>(`SELECT id FROM employees WHERE company_id=? AND employment_status='active' AND id IN (${ids.map(() => '?').join(',')})`, [company, ...ids]);
        if (employees.length !== ids.length) { await connection.rollback(); return res.status(400).json({ error: 'Choose active employees from this workspace.' }); }
        if (req.user?.role === 'team_leader') {
          const [team] = await connection.execute<RowDataPacket[]>(`SELECT id FROM employees WHERE company_id=? AND id IN (${ids.map(() => '?').join(',')}) AND manager_id=(SELECT id FROM employees WHERE user_id=? AND company_id=?)`, [company, ...ids, req.user.id, company]);
          if (team.length !== ids.length) { await connection.rollback(); return res.status(403).json({ error: 'You can assign tasks only to your direct reports.' }); }
        }
      }
      const [existingAssignees] = await connection.execute<RowDataPacket[]>('SELECT employee_id AS employeeId FROM task_assignees WHERE task_id=?', [id]);
      const existingIds = new Set(existingAssignees.map((row) => Number(row.employeeId)));
      addedAssigneeIds = ids.filter((employeeId) => !existingIds.has(employeeId));
      await connection.execute('DELETE FROM task_assignees WHERE task_id=?', [id]);
      for (const employeeId of ids) await connection.execute('INSERT INTO task_assignees (task_id, employee_id) VALUES (?, ?)', [id, employeeId]);
      if (addedAssigneeIds.length) {
        const [assignedUsers] = await connection.execute<RowDataPacket[]>(`SELECT user_id AS userId FROM employees WHERE company_id=? AND id IN (${addedAssigneeIds.map(() => '?').join(',')})`, [company, ...addedAssigneeIds]);
        for (const employee of assignedUsers) {
          if (!employee.userId) continue;
          await connection.execute('INSERT INTO notifications (company_id, user_id, kind, title, body, entity_type, entity_id) VALUES (?, ?, ?, ?, ?, ?, ?)', [company, employee.userId, 'task_assigned', 'Task assigned to you', rows[0].title, 'task', id]);
        }
      }
    }
    const columns: Record<string, string> = { title: 'title', description: 'description', status: 'status', priority: 'priority', dueDate: 'due_date' };
    const entries = Object.entries(data).filter(([key]) => key !== 'assigneeIds');
    if (entries.length) {
      const assignments = entries.map(([key]) => `${columns[key]}=?`);
      const values: any[] = entries.map(([, value]) => value);
      if (data.status) { assignments.push('completed_at=?'); values.push(data.status === 'completed' ? new Date() : null); }
      await connection.execute(`UPDATE tasks SET ${assignments.join(', ')} WHERE id=? AND company_id=?`, [...values, id, company]);
    }
    await connection.execute('INSERT INTO activity_logs (company_id, actor_user_id, entity_type, entity_id, action, before_json, after_json) VALUES (?, ?, ?, ?, ?, ?, ?)', [company, req.user!.id, 'task', id, 'updated', JSON.stringify(rows[0]), JSON.stringify(data)]);
    const [updated] = await connection.execute<RowDataPacket[]>(`SELECT t.id, t.project_id AS projectId, t.title, t.description, t.status, t.priority, t.due_date AS dueDate, t.completed_at AS completedAt, GROUP_CONCAT(DISTINCT e.id ORDER BY e.id) AS assigneeIds, GROUP_CONCAT(DISTINCT u.full_name ORDER BY e.id SEPARATOR ', ') AS assigneeNames FROM tasks t LEFT JOIN task_assignees ta ON ta.task_id=t.id LEFT JOIN employees e ON e.id=ta.employee_id AND e.company_id=t.company_id LEFT JOIN users u ON u.id=e.user_id WHERE t.id=? AND t.company_id=? GROUP BY t.id`, [id, company]);
    await connection.commit();
    try { if (data.status && data.status !== rows[0].status) await runTaskAutomations(company, 'task_status_changed', id); if (data.status === 'completed' && rows[0].status !== 'completed') await runTaskAutomations(company, 'task_completed', id); if (data.assigneeIds) await runTaskAutomations(company, 'task_assigned', id); } catch (automationError) { console.error('Task update automation failed.', automationError); }
    const result = updated[0] ?? { ...rows[0], ...data, id };
    return res.json({ data: { ...result, assigneeIds: result.assigneeIds ? String(result.assigneeIds).split(',').map(Number) : [], assigneeNames: result.assigneeNames ?? '' } });
  } catch (error) { await connection.rollback(); return next(error); }
  finally { connection.release(); }
});

router.delete('/:id', async (req, res, next) => {
  const company = companyId(req, res); if (!company) return;
  if (req.user?.role !== 'company_admin') return res.status(403).json({ error: 'Only workspace administrators can cancel tasks.' });
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid task id.' });
  try {
    const [result] = await pool.execute<any>("UPDATE tasks SET status='cancelled', completed_at=NULL WHERE id=? AND company_id=? AND status <> 'cancelled'", [id, company]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Task not found or already cancelled.' });
    await pool.execute('INSERT INTO activity_logs (company_id, actor_user_id, entity_type, entity_id, action, after_json) VALUES (?, ?, ?, ?, ?, ?)', [company, req.user!.id, 'task', id, 'cancelled', JSON.stringify({ status: 'cancelled' })]);
    return res.status(204).end();
  } catch (error) { return next(error); }
});

export default router;
