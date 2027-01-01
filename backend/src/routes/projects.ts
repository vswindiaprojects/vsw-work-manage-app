import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import type { Request, Response } from 'express';
import type { RowDataPacket } from 'mysql2';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { authenticate } from '../middleware/auth.js';
import { canAccessProject } from '../services/projectAccess.js';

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

function readCompany(req: Request, res: Response) {
  if (!['company_admin', 'project_manager', 'team_leader', 'employee'].includes(req.user?.role ?? '') || !req.user?.companyId) {
    res.status(403).json({ error: 'Project access is not available to this account.' });
    return null;
  }
  return req.user.companyId;
}

async function activeEmployeeId(userId: number, companyId: number) {
  const [rows] = await pool.execute<RowDataPacket[]>("SELECT id FROM employees WHERE user_id=? AND company_id=? AND employment_status='active' LIMIT 1", [userId, companyId]);
  return rows[0] ? Number(rows[0].id) : null;
}

function numberOrZero(value: unknown) { return Number(value ?? 0) || 0; }
function progressOf(completed: unknown, total: unknown) { const count = numberOrZero(total); return count ? Math.round(numberOrZero(completed) / count * 100) : 0; }
function employeeProjectDto(row: RowDataPacket) {
  const taskCount = numberOrZero(row.taskCount); const myTaskCount = numberOrZero(row.myTaskCount);
  const completedTasks = numberOrZero(row.completedTasks); const myCompletedTasks = numberOrZero(row.myCompletedTasks);
  return {
    ...row, taskCount, completedTasks, myTaskCount, myCompletedTasks,
    myOpenTasks: numberOrZero(row.myOpenTasks), myOverdueTasks: numberOrZero(row.myOverdueTasks),
    teamSize: numberOrZero(row.teamSize),
    progress: progressOf(completedTasks, taskCount), myProgress: progressOf(myCompletedTasks, myTaskCount),
  };
}

async function projectRelations(projectId: number, companyId: number, employeeId: number | null) {
  const [[taskRows], [memberRows], [milestoneRows], [riskRows], [issueRows], [fileRows]] = await Promise.all([
    pool.execute<RowDataPacket[]>(`SELECT t.id, t.project_id AS projectId, t.title, t.description, t.status, t.priority,
        DATE_FORMAT(t.start_date, '%Y-%m-%d') AS startDate, DATE_FORMAT(t.due_date, '%Y-%m-%d') AS dueDate,
        t.completed_at AS completedAt, t.created_at AS createdAt, t.updated_at AS updatedAt,
        GROUP_CONCAT(DISTINCT e.id ORDER BY e.id) AS assigneeIds,
        GROUP_CONCAT(DISTINCT u.full_name ORDER BY e.id SEPARATOR ', ') AS assigneeNames
      FROM tasks t
      LEFT JOIN task_assignees ta ON ta.task_id=t.id
      LEFT JOIN employees e ON e.id=ta.employee_id AND e.company_id=t.company_id
      LEFT JOIN users u ON u.id=e.user_id AND u.company_id=e.company_id
      WHERE t.project_id=? AND t.company_id=?
      GROUP BY t.id ORDER BY t.id ASC`, [projectId, companyId]),
    pool.execute<RowDataPacket[]>(`SELECT e.id, u.full_name AS name, e.designation, e.employee_code AS employeeCode,
        d.name AS departmentName, CASE WHEN p.manager_id=e.id THEN 1 ELSE 0 END AS isManager
      FROM project_members pm
      JOIN projects p ON p.id=pm.project_id AND p.company_id=?
      JOIN employees e ON e.id=pm.employee_id AND e.company_id=p.company_id
      JOIN users u ON u.id=e.user_id AND u.company_id=e.company_id
      LEFT JOIN departments d ON d.id=e.department_id AND d.company_id=e.company_id
      WHERE pm.project_id=? ORDER BY isManager DESC, u.full_name ASC`, [companyId, projectId]),
    pool.execute<RowDataPacket[]>(`SELECT m.id, m.name, DATE_FORMAT(m.due_date, '%Y-%m-%d') AS dueDate, m.status,
        m.owner_id AS ownerId, u.full_name AS ownerName, m.completed_at AS completedAt
      FROM milestones m
      LEFT JOIN employees e ON e.id=m.owner_id AND e.company_id=m.company_id
      LEFT JOIN users u ON u.id=e.user_id AND u.company_id=e.company_id
      WHERE m.company_id=? AND m.project_id=? ORDER BY m.due_date IS NULL, m.due_date, m.id`, [companyId, projectId]),
    pool.execute<RowDataPacket[]>(`SELECT r.id, r.title, r.description, r.category, r.probability, r.impact, r.severity,
        DATE_FORMAT(r.due_date, '%Y-%m-%d') AS dueDate, r.status, r.mitigation, r.owner_id AS ownerId, u.full_name AS ownerName
      FROM risks r
      LEFT JOIN employees e ON e.id=r.owner_id AND e.company_id=r.company_id
      LEFT JOIN users u ON u.id=e.user_id AND u.company_id=e.company_id
      WHERE r.company_id=? AND r.project_id=? ORDER BY FIELD(r.status,'open','monitoring','mitigated','closed'), r.id DESC`, [companyId, projectId]),
    pool.execute<RowDataPacket[]>(`SELECT i.id, i.title, i.description, i.resolution, i.priority, i.severity, i.status,
        DATE_FORMAT(i.due_date, '%Y-%m-%d') AS dueDate, i.escalation_level AS escalationLevel, i.owner_id AS ownerId,
        owner_user.full_name AS ownerName, reporter.full_name AS reporterName,
        i.created_at AS createdAt, i.updated_at AS updatedAt, i.resolved_at AS resolvedAt
      FROM issues i
      LEFT JOIN employees oe ON oe.id=i.owner_id AND oe.company_id=i.company_id
      LEFT JOIN users owner_user ON owner_user.id=oe.user_id AND owner_user.company_id=oe.company_id
      LEFT JOIN users reporter ON reporter.id=i.reported_by AND reporter.company_id=i.company_id
      WHERE i.company_id=? AND i.project_id=? ORDER BY FIELD(i.status,'open','in_progress','blocked','resolved','closed'), i.id DESC`, [companyId, projectId]),
    pool.execute<RowDataPacket[]>(`SELECT f.id, f.original_name AS name, f.mime_type AS mimeType, f.byte_size AS byteSize,
        f.current_version AS version, f.issue_id AS issueId, f.created_at AS createdAt, u.full_name AS uploadedBy
      FROM secure_files f LEFT JOIN users u ON u.id=f.uploaded_by AND u.company_id=f.company_id
      WHERE f.company_id=? AND f.project_id=? ORDER BY f.created_at DESC, f.id DESC`, [companyId, projectId]),
  ]);

  return {
    tasks: taskRows.map((row) => {
      const assigneeIds = row.assigneeIds ? String(row.assigneeIds).split(',').map(Number) : [];
      return {
        ...row, id: Number(row.id), projectId: Number(row.projectId), assigneeIds,
        assigneeNames: row.assigneeNames ?? '',
        isMine: employeeId !== null && assigneeIds.includes(employeeId),
      };
    }),
    members: memberRows.map((row) => ({ ...row, id: Number(row.id), isManager: Boolean(Number(row.isManager)) })),
    milestones: milestoneRows.map((row) => ({ ...row, id: Number(row.id), ownerId: row.ownerId == null ? null : Number(row.ownerId) })),
    risks: riskRows.map((row) => ({ ...row, id: Number(row.id), ownerId: row.ownerId == null ? null : Number(row.ownerId) })),
    issues: issueRows.map((row) => ({
      ...row, id: Number(row.id), ownerId: row.ownerId == null ? null : Number(row.ownerId),
      escalationLevel: numberOrZero(row.escalationLevel),
    })),
    files: fileRows.map((row) => ({
      ...row, id: Number(row.id), byteSize: numberOrZero(row.byteSize), version: numberOrZero(row.version) || 1,
      issueId: row.issueId == null ? null : Number(row.issueId),
    })),
  };
}

router.get('/', async (req, res, next) => {
  const company = readCompany(req, res); if (!company) return;
  const search = String(req.query.q ?? '').trim().slice(0, 120);
  const status = statuses.includes(String(req.query.status) as typeof statuses[number]) ? String(req.query.status) : null;
  try {
    if (req.user?.role === 'employee') {
      const employeeId = await activeEmployeeId(req.user.id, company);
      if (!employeeId) return res.status(403).json({ error: 'Active employee profile required.' });
      const filters = ['p.company_id = ?', '(EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id=p.id AND pm.employee_id=?) OR EXISTS (SELECT 1 FROM tasks tx JOIN task_assignees ta ON ta.task_id=tx.id WHERE tx.project_id=p.id AND ta.employee_id=?))'];
      const values: any[] = [employeeId, company, employeeId, employeeId];
      if (search) { filters.push('(p.name LIKE ? OR p.project_code LIKE ? OR c.name LIKE ?)'); values.push(`%${search}%`, `%${search}%`, `%${search}%`); }
      if (status) { filters.push('p.status = ?'); values.push(status); }
      const [rows] = await pool.execute<RowDataPacket[]>(`SELECT p.id, p.project_code AS code, p.name, p.description, p.status, p.priority, p.start_date AS startDate, p.deadline, NULL AS budget, ANY_VALUE(c.id) AS clientId, ANY_VALUE(c.name) AS clientName, COUNT(DISTINCT t.id) AS taskCount, COUNT(DISTINCT CASE WHEN t.status='completed' THEN t.id END) AS completedTasks, COALESCE(MAX(mine.myTaskCount),0) AS myTaskCount, COALESCE(MAX(mine.myCompletedTasks),0) AS myCompletedTasks, COALESCE(MAX(mine.myOpenTasks),0) AS myOpenTasks, COALESCE(MAX(mine.myOverdueTasks),0) AS myOverdueTasks, (SELECT COUNT(*) FROM project_members pmc WHERE pmc.project_id=p.id) AS teamSize FROM projects p LEFT JOIN clients c ON c.id=p.client_id AND c.company_id=p.company_id LEFT JOIN tasks t ON t.project_id=p.id AND t.company_id=p.company_id LEFT JOIN (SELECT t2.project_id, SUM(t2.status <> 'cancelled') AS myTaskCount, SUM(t2.status='completed') AS myCompletedTasks, SUM(t2.status NOT IN ('completed','cancelled')) AS myOpenTasks, SUM(t2.status NOT IN ('completed','cancelled') AND t2.due_date IS NOT NULL AND t2.due_date < CURRENT_DATE) AS myOverdueTasks FROM tasks t2 JOIN task_assignees ta2 ON ta2.task_id=t2.id WHERE ta2.employee_id=? GROUP BY t2.project_id) mine ON mine.project_id=p.id WHERE ${filters.join(' AND ')} GROUP BY p.id ORDER BY p.project_code IS NULL, p.project_code ASC, p.id ASC LIMIT 500`, values);
      return res.json({ data: rows.map(employeeProjectDto) });
    }
    const filters = ['p.company_id = ?']; const values: any[] = [company];
    if (req.user?.role === 'project_manager') { filters.push('p.manager_id=(SELECT e.id FROM employees e WHERE e.user_id=? AND e.company_id=p.company_id)'); values.push(req.user.id); }
    if (req.user?.role === 'team_leader') { filters.push('EXISTS (SELECT 1 FROM project_members pm JOIN employees te ON te.id=pm.employee_id WHERE pm.project_id=p.id AND te.manager_id=(SELECT e.id FROM employees e WHERE e.user_id=? AND e.company_id=p.company_id))'); values.push(req.user.id); }
    if (search) { filters.push('(p.name LIKE ? OR p.project_code LIKE ? OR c.name LIKE ?)'); values.push(`%${search}%`, `%${search}%`, `%${search}%`); }
    if (status) { filters.push('p.status = ?'); values.push(status); }
    const [rows] = await pool.execute<RowDataPacket[]>(`SELECT p.id, p.project_code AS code, p.name, p.description, p.status, p.priority, p.start_date AS startDate, p.deadline, p.budget, ANY_VALUE(c.id) AS clientId, ANY_VALUE(c.name) AS clientName, COUNT(t.id) AS taskCount, COALESCE(SUM(t.status='completed'),0) AS completedTasks FROM projects p LEFT JOIN clients c ON c.id=p.client_id AND c.company_id=p.company_id LEFT JOIN tasks t ON t.project_id=p.id AND t.company_id=p.company_id WHERE ${filters.join(' AND ')} GROUP BY p.id ORDER BY p.project_code IS NULL, p.project_code ASC, p.id ASC LIMIT 500`, values);
    return res.json({ data: rows.map((row) => ({ ...row, progress: progressOf(row.completedTasks, row.taskCount) })) });
  } catch (error) { return next(error); }
});

router.get('/:id', async (req, res, next) => {
  const company = readCompany(req, res); if (!company) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid project id.' });
  try {
    if (!(await canAccessProject(req.user!, id))) return res.status(404).json({ error: 'Project not found or access denied.' });
    if (req.user?.role === 'employee') {
      const employeeId = await activeEmployeeId(req.user.id, company);
      if (!employeeId) return res.status(403).json({ error: 'Active employee profile required.' });
      const [rows] = await pool.execute<RowDataPacket[]>(`SELECT p.id, p.project_code AS code, p.name, p.description, p.status, p.priority, DATE_FORMAT(p.start_date, '%Y-%m-%d') AS startDate, DATE_FORMAT(p.deadline, '%Y-%m-%d') AS deadline, NULL AS budget, ANY_VALUE(c.id) AS clientId, ANY_VALUE(c.name) AS clientName, ANY_VALUE(c.contact_name) AS clientContactName, ANY_VALUE(mu.full_name) AS managerName, p.created_at AS createdAt, p.updated_at AS updatedAt, COUNT(DISTINCT t.id) AS taskCount, COUNT(DISTINCT CASE WHEN t.status='completed' THEN t.id END) AS completedTasks, (SELECT SUM(mt.status <> 'cancelled') FROM tasks mt JOIN task_assignees mta ON mta.task_id=mt.id WHERE mt.project_id=p.id AND mta.employee_id=?) AS myTaskCount, (SELECT COUNT(*) FROM tasks mt JOIN task_assignees mta ON mta.task_id=mt.id WHERE mt.project_id=p.id AND mta.employee_id=? AND mt.status='completed') AS myCompletedTasks, (SELECT COUNT(*) FROM tasks mt JOIN task_assignees mta ON mta.task_id=mt.id WHERE mt.project_id=p.id AND mta.employee_id=? AND mt.status NOT IN ('completed','cancelled')) AS myOpenTasks, (SELECT COUNT(*) FROM tasks mt JOIN task_assignees mta ON mta.task_id=mt.id WHERE mt.project_id=p.id AND mta.employee_id=? AND mt.status NOT IN ('completed','cancelled') AND mt.due_date IS NOT NULL AND mt.due_date < CURRENT_DATE) AS myOverdueTasks, (SELECT COUNT(*) FROM project_members pmc WHERE pmc.project_id=p.id) AS teamSize FROM projects p LEFT JOIN clients c ON c.id=p.client_id AND c.company_id=p.company_id LEFT JOIN employees mgr ON mgr.id=p.manager_id AND mgr.company_id=p.company_id LEFT JOIN users mu ON mu.id=mgr.user_id AND mu.company_id=mgr.company_id LEFT JOIN tasks t ON t.project_id=p.id AND t.company_id=p.company_id WHERE p.id=? AND p.company_id=? GROUP BY p.id`, [employeeId, employeeId, employeeId, employeeId, id, company]);
      if (!rows[0]) return res.status(404).json({ error: 'Project not found.' });
      return res.json({ data: { ...employeeProjectDto(rows[0]), ...(await projectRelations(id, company, employeeId)) } });
    }
    const [rows] = await pool.execute<RowDataPacket[]>(`SELECT p.id, p.project_code AS code, p.name, p.description, p.status, p.priority, DATE_FORMAT(p.start_date, '%Y-%m-%d') AS startDate, DATE_FORMAT(p.deadline, '%Y-%m-%d') AS deadline, p.budget, ANY_VALUE(c.id) AS clientId, ANY_VALUE(c.name) AS clientName, ANY_VALUE(c.contact_name) AS clientContactName, ANY_VALUE(mu.full_name) AS managerName, p.created_at AS createdAt, p.updated_at AS updatedAt, COUNT(DISTINCT t.id) AS taskCount, COUNT(DISTINCT CASE WHEN t.status='completed' THEN t.id END) AS completedTasks, (SELECT COUNT(*) FROM project_members pmc WHERE pmc.project_id=p.id) AS teamSize FROM projects p LEFT JOIN clients c ON c.id=p.client_id AND c.company_id=p.company_id LEFT JOIN employees mgr ON mgr.id=p.manager_id AND mgr.company_id=p.company_id LEFT JOIN users mu ON mu.id=mgr.user_id AND mu.company_id=mgr.company_id LEFT JOIN tasks t ON t.project_id=p.id AND t.company_id=p.company_id WHERE p.id=? AND p.company_id=? GROUP BY p.id`, [id, company]);
    if (!rows[0]) return res.status(404).json({ error: 'Project not found.' });
    return res.json({ data: { ...rows[0], taskCount: numberOrZero(rows[0].taskCount), completedTasks: numberOrZero(rows[0].completedTasks), teamSize: numberOrZero(rows[0].teamSize), progress: progressOf(rows[0].completedTasks, rows[0].taskCount), ...(await projectRelations(id, company, null)) } });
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
