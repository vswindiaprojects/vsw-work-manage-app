import { Router } from 'express';
import type { Request, Response } from 'express';
import type { RowDataPacket } from 'mysql2';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { authenticate } from '../middleware/auth.js';
import { canAccessProject, canManageProjectId } from '../services/projectAccess.js';

const router = Router();
router.use(authenticate);

type User = { id: number; companyId: number | null; role: string };
const user = (req: Request) => req.user as User;
const managerRoles = ['company_admin', 'project_manager', 'team_leader'];
const availabilityInput = z.object({
  employeeId: z.number().int().positive(),
  date: z.iso.date(),
  availableHours: z.number().min(0).max(24),
  note: z.string().trim().max(500).nullable().optional(),
});
const allocationFields = z.object({
  projectId: z.number().int().positive(),
  employeeId: z.number().int().positive(),
  taskId: z.number().int().positive().nullable().optional(),
  startDate: z.iso.date(),
  endDate: z.iso.date(),
  hoursPerWeek: z.number().positive().max(168),
});
const allocationInput = allocationFields.refine((data) => data.endDate >= data.startDate, { path: ['endDate'], message: 'End date must not precede start date.' });

function companyScope(req: Request, res: Response) {
  if (!req.user?.companyId || !['company_admin', 'project_manager', 'team_leader', 'employee'].includes(req.user.role)) {
    res.status(403).json({ error: 'Resource planning is not available to this account.' });
    return null;
  }
  return req.user.companyId;
}

async function canManageResourceProject(actor: User, projectId: number) {
  return await canManageProjectId(actor, projectId) || actor.role === 'team_leader' && await canAccessProject(actor, projectId);
}

async function employeeExists(companyId: number, employeeId: number) {
  const [rows] = await pool.execute<RowDataPacket[]>('SELECT id FROM employees WHERE id=? AND company_id=? AND employment_status<>\'inactive\'', [employeeId, companyId]);
  return rows.length > 0;
}

async function canManageEmployee(actor: User, employeeId: number) {
  if (!actor.companyId) return false;
  if (actor.role === 'company_admin') return employeeExists(actor.companyId, employeeId);
  if (!['project_manager', 'team_leader'].includes(actor.role)) return false;
  const teamFilter = actor.role === 'team_leader' ? 'e.manager_id=(SELECT id FROM employees WHERE user_id=? AND company_id=?)' : `EXISTS (
    SELECT 1 FROM project_members mine
    JOIN employees me ON me.id=mine.employee_id
    JOIN project_members their ON their.project_id=mine.project_id
    WHERE mine.employee_id=(SELECT id FROM employees WHERE user_id=? AND company_id=?)
      AND their.employee_id=e.id
  ) OR EXISTS (SELECT 1 FROM projects p WHERE p.manager_id=(SELECT id FROM employees WHERE user_id=? AND company_id=?) AND
       (p.manager_id=e.id OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id=p.id AND pm.employee_id=e.id)))`;
  const values = actor.role === 'team_leader'
    ? [employeeId, actor.companyId, actor.id, actor.companyId]
    : [employeeId, actor.companyId, actor.id, actor.companyId, actor.id, actor.companyId];
  const [rows] = await pool.execute<RowDataPacket[]>(`SELECT e.id FROM employees e WHERE e.id=? AND e.company_id=? AND (${teamFilter}) LIMIT 1`, values);
  return rows.length > 0;
}

async function accessibleProjectIds(actor: User) {
  if (!actor.companyId) return [];
  const [rows] = await pool.execute<RowDataPacket[]>('SELECT id FROM projects WHERE company_id=? AND status<>\'cancelled\' ORDER BY name LIMIT 500', [actor.companyId]);
  const ids: number[] = [];
  for (const row of rows) if (await canAccessProject(actor, Number(row.id))) ids.push(Number(row.id));
  return ids;
}

router.get('/', async (req, res, next) => {
  const companyId = companyScope(req, res); if (!companyId) return;
  try {
    const projectIds = await accessibleProjectIds(user(req));
    if (!projectIds.length) return res.json({ data: [] });
    const projectPlaceholders = projectIds.map(() => '?').join(',');
    const [rows] = await pool.execute<RowDataPacket[]>(`SELECT e.id AS employeeId,e.employee_code AS employeeCode,u.full_name AS fullName,
      d.name AS department,e.designation,e.employment_status AS employmentStatus,
      COALESCE(c.weekly_capacity_hours,40) AS weeklyCapacityHours,
      (SELECT COUNT(DISTINCT ta.task_id) FROM task_assignees ta JOIN tasks t ON t.id=ta.task_id
        WHERE ta.employee_id=e.id AND t.project_id IN (${projectPlaceholders}) AND t.status NOT IN ('completed','cancelled')) AS activeTasks,
      (SELECT COALESCE(SUM(ra.allocated_hours_per_week),0) FROM resource_allocations ra
        WHERE ra.resource_id=r.id AND ra.project_id IN (${projectPlaceholders}) AND ra.start_date<=CURRENT_DATE AND ra.end_date>=CURRENT_DATE) AS allocatedHours,
      (SELECT COALESCE(SUM(te.duration_minutes),0) FROM time_entries te
        WHERE te.employee_id=e.id AND te.started_at>=DATE_SUB(CURRENT_DATE,INTERVAL 7 DAY) AND te.status<>'rejected'
        AND EXISTS(SELECT 1 FROM tasks tt WHERE tt.id=te.task_id AND tt.project_id IN (${projectPlaceholders}))) AS minutesTracked
      FROM employees e JOIN users u ON u.id=e.user_id
      LEFT JOIN departments d ON d.id=e.department_id AND d.company_id=e.company_id
      LEFT JOIN employee_resource_capacity c ON c.employee_id=e.id AND c.company_id=e.company_id
      LEFT JOIN resources r ON r.employee_id=e.id AND r.company_id=e.company_id
      WHERE e.company_id=? AND e.employment_status<>'inactive'
      ORDER BY u.full_name LIMIT 500`, [...projectIds,...projectIds,...projectIds,companyId]);
    const [ownEmployee] = await pool.execute<RowDataPacket[]>('SELECT id FROM employees WHERE user_id=? AND company_id=? LIMIT 1', [user(req).id, companyId]);
    const ownId = Number(ownEmployee[0]?.id ?? 0);
    const data = [];
    for (const row of rows) {
      const permitted = user(req).role === 'company_admin'
        ? true
        : Number(row.employeeId) === ownId
          || await canManageEmployee(user(req), Number(row.employeeId));
      if (permitted) {
        const capacity = Number(row.weeklyCapacityHours);
        const allocated = Number(row.allocatedHours);
        const canManage = user(req).role === 'company_admin' ? true : await canManageEmployee(user(req), Number(row.employeeId));
        data.push({ ...row, canManage, utilizationPercent: capacity ? Math.round(allocated * 100 / capacity) : 0, overAllocated: allocated > capacity });
      }
    }
    return res.json({ data });
  } catch (error) { return next(error); }
});

router.put('/employees/:employeeId/capacity', async (req, res, next) => {
  const companyId = companyScope(req, res); if (!companyId) return;
  if (!['company_admin', 'project_manager', 'team_leader'].includes(user(req).role)) return res.status(403).json({ error: 'Only authorized managers can update employee capacity.' });
  const employeeId = Number(req.params.employeeId);
  const parsed = z.object({ weeklyCapacityHours: z.number().min(0).max(168) }).safeParse(req.body);
  if (!Number.isSafeInteger(employeeId) || employeeId < 1 || !parsed.success) return res.status(400).json({ error: 'Provide a valid employee id and weekly capacity.' });
  try {
    if (!await canManageEmployee(user(req), employeeId)) return res.status(404).json({ error: 'Employee not found or access denied.' });
    await pool.execute(`INSERT INTO employee_resource_capacity(employee_id,company_id,weekly_capacity_hours,updated_by)
      VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE weekly_capacity_hours=VALUES(weekly_capacity_hours),updated_by=VALUES(updated_by)`,
    [employeeId, companyId, parsed.data.weeklyCapacityHours, user(req).id]);
    return res.json({ data: { employeeId, ...parsed.data } });
  } catch (error) { return next(error); }
});

router.get('/availability', async (req, res, next) => {
  const companyId = companyScope(req, res); if (!companyId) return;
  const from = String(req.query.from ?? new Date().toISOString().slice(0, 10));
  const to = String(req.query.to ?? new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10));
  if (!z.iso.date().safeParse(from).success || !z.iso.date().safeParse(to).success || from > to) return res.status(400).json({ error: 'Provide a valid availability date range.' });
  try {
    const [rows] = await pool.execute<RowDataPacket[]>(`SELECT a.id,a.employee_id AS employeeId,e.employee_code AS employeeCode,u.full_name AS fullName,
      a.available_date AS date,a.available_hours AS availableHours,a.note,a.created_at AS createdAt,a.updated_at AS updatedAt
      FROM employee_availability a JOIN employees e ON e.id=a.employee_id JOIN users u ON u.id=e.user_id
      WHERE a.company_id=? AND a.available_date BETWEEN ? AND ? ORDER BY a.available_date,u.full_name LIMIT 1000`, [companyId, from, to]);
    const data = [];
    for (const row of rows) {
      const canEdit = await canManageEmployee(user(req), Number(row.employeeId)) || await isOwnEmployee(user(req), Number(row.employeeId), companyId);
      if (canEdit) data.push({ ...row, canEdit });
    }
    return res.json({ data });
  } catch (error) { return next(error); }
});

async function isOwnEmployee(actor: User, employeeId: number, companyId: number) {
  const [rows] = await pool.execute<RowDataPacket[]>('SELECT id FROM employees WHERE id=? AND user_id=? AND company_id=?', [employeeId, actor.id, companyId]);
  return rows.length > 0;
}

router.post('/availability', async (req, res, next) => {
  const companyId = companyScope(req, res); if (!companyId) return;
  const parsed = availabilityInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Check employee availability fields.', fields: parsed.error.flatten().fieldErrors });
  try {
    const permitted = await canManageEmployee(user(req), parsed.data.employeeId) || await isOwnEmployee(user(req), parsed.data.employeeId, companyId);
    if (!permitted) return res.status(404).json({ error: 'Employee not found or access denied.' });
    const [result] = await pool.execute<any>(`INSERT INTO employee_availability(company_id,employee_id,available_date,available_hours,note,created_by)
      VALUES(?,?,?,?,?,?) ON DUPLICATE KEY UPDATE available_hours=VALUES(available_hours),note=VALUES(note),created_by=VALUES(created_by)`,
    [companyId, parsed.data.employeeId, parsed.data.date, parsed.data.availableHours, parsed.data.note ?? null, user(req).id]);
    const [rows] = await pool.execute<RowDataPacket[]>('SELECT id FROM employee_availability WHERE employee_id=? AND available_date=?', [parsed.data.employeeId, parsed.data.date]);
    return res.status(result.affectedRows === 1 ? 201 : 200).json({ data: { id: rows[0]?.id, ...parsed.data } });
  } catch (error) { return next(error); }
});

router.patch('/availability/:id', async (req, res, next) => {
  const companyId = companyScope(req, res); if (!companyId) return;
  const id = Number(req.params.id);
  const parsed = z.object({ availableHours: z.number().min(0).max(24).optional(), note: z.string().trim().max(500).nullable().optional() }).refine((v) => Object.keys(v).length > 0).safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success) return res.status(400).json({ error: 'Provide valid availability changes.' });
  try {
    const [rows] = await pool.execute<RowDataPacket[]>('SELECT employee_id AS employeeId FROM employee_availability WHERE id=? AND company_id=?', [id, companyId]);
    if (!rows[0]) return res.status(404).json({ error: 'Availability record not found.' });
    if (!await canManageEmployee(user(req), Number(rows[0].employeeId)) && !await isOwnEmployee(user(req), Number(rows[0].employeeId), companyId)) return res.status(404).json({ error: 'Availability record not found.' });
    const columns: Record<string, string> = { availableHours: 'available_hours', note: 'note' };
    const entries = Object.entries(parsed.data);
    await pool.execute(`UPDATE employee_availability SET ${entries.map(([key]) => `${columns[key]}=?`).join(',')} WHERE id=? AND company_id=?`, [...entries.map(([, value]) => value), id, companyId]);
    return res.json({ data: { id, ...parsed.data } });
  } catch (error) { return next(error); }
});

router.delete('/availability/:id', async (req, res, next) => {
  const companyId = companyScope(req, res); if (!companyId) return;
  const id = Number(req.params.id);
  try {
    const [rows] = await pool.execute<RowDataPacket[]>('SELECT employee_id AS employeeId FROM employee_availability WHERE id=? AND company_id=?', [id, companyId]);
    if (!rows[0]) return res.status(404).json({ error: 'Availability record not found.' });
    if (!await canManageEmployee(user(req), Number(rows[0].employeeId)) && !await isOwnEmployee(user(req), Number(rows[0].employeeId), companyId)) return res.status(404).json({ error: 'Availability record not found.' });
    await pool.execute('DELETE FROM employee_availability WHERE id=? AND company_id=?', [id, companyId]);
    return res.status(204).end();
  } catch (error) { return next(error); }
});

router.get('/allocations', async (req, res, next) => {
  const companyId = companyScope(req, res); if (!companyId) return;
  try {
    const projectIds = await accessibleProjectIds(user(req));
    if (!projectIds.length) return res.json({ data: [] });
    const [rows] = await pool.execute<RowDataPacket[]>(`SELECT ra.id,ra.project_id AS projectId,p.name AS projectName,ra.task_id AS taskId,t.title AS taskTitle,
      e.id AS employeeId,u.full_name AS employeeName,e.employee_code AS employeeCode,
      ra.start_date AS startDate,ra.end_date AS endDate,ra.allocated_hours_per_week AS hoursPerWeek
      FROM resource_allocations ra JOIN resources r ON r.id=ra.resource_id JOIN employees e ON e.id=r.employee_id
      JOIN users u ON u.id=e.user_id JOIN projects p ON p.id=ra.project_id LEFT JOIN tasks t ON t.id=ra.task_id
      WHERE ra.company_id=? AND ra.project_id IN (${projectIds.map(() => '?').join(',')})
      ORDER BY ra.start_date DESC LIMIT 1000`, [companyId, ...projectIds]);
    const [ownEmployee] = await pool.execute<RowDataPacket[]>('SELECT id FROM employees WHERE user_id=? AND company_id=? LIMIT 1', [user(req).id, companyId]);
    const ownId = Number(ownEmployee[0]?.id ?? 0);
    const data = [];
    for (const row of rows) {
      const permitted = user(req).role === 'company_admin'
        || Number(row.employeeId) === ownId
        || await canManageEmployee(user(req), Number(row.employeeId));
      if (permitted) data.push(row);
    }
    return res.json({ data });
  } catch (error) { return next(error); }
});

router.post('/allocations', async (req, res, next) => {
  const companyId = companyScope(req, res); if (!companyId) return;
  if (!managerRoles.includes(user(req).role)) return res.status(403).json({ error: 'Only managers can allocate project resources.' });
  const parsed = allocationInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Check resource allocation fields.', fields: parsed.error.flatten().fieldErrors });
  try {
    const data = parsed.data;
    if (!await canManageResourceProject(user(req), data.projectId)) return res.status(404).json({ error: 'Project not found or access denied.' });
    if (user(req).role === 'team_leader' && !await canManageEmployee(user(req), data.employeeId)) return res.status(403).json({ error: 'Team leaders can allocate only their direct reports.' });
    const [members] = await pool.execute<RowDataPacket[]>(`SELECT e.id FROM employees e JOIN projects p ON p.company_id=e.company_id
      WHERE e.id=? AND e.company_id=? AND p.id=? AND e.employment_status='active'
      AND (p.manager_id=e.id OR EXISTS(SELECT 1 FROM project_members pm WHERE pm.project_id=p.id AND pm.employee_id=e.id))`,
    [data.employeeId, companyId, data.projectId]);
    if (!members.length) return res.status(400).json({ error: 'Choose an active employee assigned to this project.' });
    if (data.taskId) {
      const [tasks] = await pool.execute<RowDataPacket[]>('SELECT id FROM tasks WHERE id=? AND project_id=? AND company_id=?', [data.taskId, data.projectId, companyId]);
      if (!tasks.length) return res.status(400).json({ error: 'Choose a task from this project.' });
    }
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [existing] = await connection.execute<RowDataPacket[]>('SELECT id FROM resources WHERE employee_id=? AND company_id=? FOR UPDATE', [data.employeeId, companyId]);
      let resourceId: number;
      if (existing[0]) resourceId = Number(existing[0].id);
      else {
        const [employee] = await connection.execute<RowDataPacket[]>('SELECT u.full_name AS name FROM employees e JOIN users u ON u.id=e.user_id WHERE e.id=? AND e.company_id=?', [data.employeeId, companyId]);
        const [inserted] = await connection.execute<any>(`INSERT INTO resources(company_id,employee_id,name,resource_type,capacity_hours_per_week) VALUES(?,?,?,'employee',40)`, [companyId, data.employeeId, employee[0].name]);
        resourceId = Number(inserted.insertId);
      }
      const [insert] = await connection.execute<any>('INSERT INTO resource_allocations(company_id,resource_id,project_id,task_id,start_date,end_date,allocated_hours_per_week) VALUES(?,?,?,?,?,?,?)',
        [companyId, resourceId, data.projectId, data.taskId ?? null, data.startDate, data.endDate, data.hoursPerWeek]);
      await connection.commit();
      const projectIds = await accessibleProjectIds(user(req));
      const projectScope = projectIds.length ? ` AND project_id IN (${projectIds.map(() => '?').join(',')})` : ' AND 1=0';
      const [overlap] = await pool.execute<RowDataPacket[]>(`SELECT COALESCE(SUM(allocated_hours_per_week),0) AS allocatedHours FROM resource_allocations
        WHERE resource_id=? AND start_date<=? AND end_date>=?${projectScope}`, [resourceId, data.endDate, data.startDate, ...projectIds]);
      const [capacity] = await pool.execute<RowDataPacket[]>('SELECT weekly_capacity_hours AS weeklyCapacityHours FROM employee_resource_capacity WHERE employee_id=?', [data.employeeId]);
      const weeklyCapacityHours = Number(capacity[0]?.weeklyCapacityHours ?? 40);
      const allocatedHours = Number(overlap[0]?.allocatedHours ?? 0);
      return res.status(201).json({ data: { id: insert.insertId, ...data, allocatedHours, weeklyCapacityHours, overAllocated: allocatedHours > weeklyCapacityHours } });
    } catch (error) { await connection.rollback(); throw error; }
    finally { connection.release(); }
  } catch (error) { return next(error); }
});

router.patch('/allocations/:id', async (req, res, next) => {
  const companyId = companyScope(req, res); if (!companyId) return;
  if (!managerRoles.includes(user(req).role)) return res.status(403).json({ error: 'Only managers can update project allocations.' });
  const id = Number(req.params.id);
  const parsed = allocationFields.omit({ projectId: true, employeeId: true }).partial().refine((v) => Object.keys(v).length > 0).safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success) return res.status(400).json({ error: 'Provide valid allocation changes.' });
  try {
    const [rows] = await pool.execute<RowDataPacket[]>('SELECT project_id AS projectId, start_date AS startDate, end_date AS endDate FROM resource_allocations WHERE id=? AND company_id=?', [id, companyId]);
    if (!rows[0] || !await canManageResourceProject(user(req), Number(rows[0].projectId))) return res.status(404).json({ error: 'Allocation not found or access denied.' });
    const dateOnly = (value: unknown) => !value ? '' : value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
    const startDate = parsed.data.startDate ?? dateOnly(rows[0].startDate);
    const endDate = parsed.data.endDate ?? dateOnly(rows[0].endDate);
    if (startDate && endDate && endDate < startDate) return res.status(400).json({ error: 'End date must be on or after the start date.' });
    const columns: Record<string, string> = { taskId: 'task_id', startDate: 'start_date', endDate: 'end_date', hoursPerWeek: 'allocated_hours_per_week' };
    const entries = Object.entries(parsed.data);
    if (parsed.data.taskId) {
      const [tasks] = await pool.execute<RowDataPacket[]>('SELECT id FROM tasks WHERE id=? AND project_id=? AND company_id=?', [parsed.data.taskId, rows[0].projectId, companyId]);
      if (!tasks.length) return res.status(400).json({ error: 'Choose a task from this project.' });
    }
    await pool.execute(`UPDATE resource_allocations SET ${entries.map(([key]) => `${columns[key]}=?`).join(',')} WHERE id=? AND company_id=?`,
      [...entries.map(([, value]) => value), id, companyId]);
    return res.json({ data: { id, ...parsed.data } });
  } catch (error) { return next(error); }
});

router.delete('/allocations/:id', async (req, res, next) => {
  const companyId = companyScope(req, res); if (!companyId) return;
  if (!managerRoles.includes(user(req).role)) return res.status(403).json({ error: 'Only managers can remove project allocations.' });
  const id = Number(req.params.id);
  try {
    const [rows] = await pool.execute<RowDataPacket[]>('SELECT project_id AS projectId FROM resource_allocations WHERE id=? AND company_id=?', [id, companyId]);
    if (!rows[0] || !await canManageResourceProject(user(req), Number(rows[0].projectId))) return res.status(404).json({ error: 'Allocation not found or access denied.' });
    await pool.execute('DELETE FROM resource_allocations WHERE id=? AND company_id=?', [id, companyId]);
    return res.status(204).end();
  } catch (error) { return next(error); }
});

router.put('/tasks/:taskId/allocation', async (req, res, next) => {
  const companyId = companyScope(req, res); if (!companyId) return;
  if (!managerRoles.includes(user(req).role)) return res.status(403).json({ error: 'Only managers can allocate tasks.' });
  const taskId = Number(req.params.taskId);
  const parsed = z.object({ employeeIds: z.array(z.number().int().positive()).max(50) }).safeParse(req.body);
  if (!Number.isSafeInteger(taskId) || taskId < 1 || !parsed.success) return res.status(400).json({ error: 'Provide a valid task and employee list.' });
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [tasks] = await connection.execute<RowDataPacket[]>('SELECT project_id AS projectId FROM tasks WHERE id=? AND company_id=? FOR UPDATE', [taskId, companyId]);
    const task = tasks[0];
    if (!task || !await canManageResourceProject(user(req), Number(task.projectId))) { await connection.rollback(); return res.status(404).json({ error: 'Task not found or access denied.' }); }
    const ids = [...new Set(parsed.data.employeeIds)];
    if (ids.length) {
      const [members] = await connection.execute<RowDataPacket[]>(`SELECT DISTINCT e.id FROM employees e
        WHERE e.company_id=? AND e.employment_status='active' AND e.id IN (${ids.map(() => '?').join(',')})
        AND (EXISTS(SELECT 1 FROM project_members pm WHERE pm.project_id=? AND pm.employee_id=e.id)
          OR EXISTS(SELECT 1 FROM projects p WHERE p.id=? AND p.manager_id=e.id))`,
      [companyId, ...ids, task.projectId, task.projectId]);
      if (members.length !== ids.length) { await connection.rollback(); return res.status(400).json({ error: 'Choose active employees assigned to the task project.' }); }
      if (user(req).role === 'team_leader') {
        const [team] = await connection.execute<RowDataPacket[]>(`SELECT id FROM employees WHERE company_id=? AND id IN (${ids.map(() => '?').join(',')}) AND manager_id=(SELECT id FROM employees WHERE user_id=? AND company_id=?)`, [companyId, ...ids, user(req).id, companyId]);
        if (team.length !== ids.length) { await connection.rollback(); return res.status(403).json({ error: 'Team leaders can assign tasks only to their direct reports.' }); }
      }
    }
    await connection.execute('DELETE FROM task_assignees WHERE task_id=?', [taskId]);
    for (const employeeId of ids) await connection.execute('INSERT INTO task_assignees(task_id,employee_id) VALUES(?,?)', [taskId, employeeId]);
    await connection.execute('INSERT INTO activity_logs(company_id,actor_user_id,entity_type,entity_id,action,after_json) VALUES(?,?,?,?,?,?)',
      [companyId, user(req).id, 'task', taskId, 'resource_allocation_updated', JSON.stringify({ employeeIds: ids })]);
    await connection.commit();
    return res.json({ data: { taskId, employeeIds: ids } });
  } catch (error) { await connection.rollback(); return next(error); }
  finally { connection.release(); }
});

export default router;
