import { Router } from 'express';
import type { Request, Response } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { authenticate, requirePermission } from '../middleware/auth.js';
import { canManageProjectId } from '../services/projectAccess.js';

const router = Router();
router.use(authenticate, requirePermission('projects.manage'));

function company(req: Request, res: Response) {
  if (!['company_admin', 'project_manager'].includes(req.user?.role ?? '') || !req.user?.companyId) {
    res.status(403).json({ error: 'Only workspace administrators and project managers can manage project planning.' });
    return null;
  }
  return req.user.companyId;
}

async function projectExists(req: Request, projectId: number, companyId: number) {
  if (!await canManageProjectId(req.user!, projectId)) return false;
  const [rows] = await pool.execute<RowDataPacket[]>(
    'SELECT id FROM projects WHERE id=? AND company_id=?',
    [projectId, companyId],
  );
  return rows.length > 0;
}

function projectIdFrom(req: Request, res: Response) {
  const projectId = Number(req.params.projectId);
  if (!Number.isSafeInteger(projectId) || projectId < 1) {
    res.status(400).json({ error: 'Invalid project.' });
    return null;
  }
  return projectId;
}

router.get('/:projectId/milestones', async (req, res, next) => {
  const companyId = company(req, res);
  const projectId = projectIdFrom(req, res);
  if (!companyId || !projectId) return;
  try {
    if (!await projectExists(req, projectId, companyId)) return res.status(404).json({ error: 'Project not found.' });
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT m.id,m.project_id AS projectId,m.name,m.due_date AS dueDate,m.status,m.owner_id AS ownerId,
        u.full_name AS ownerName,m.completed_at AS completedAt
       FROM milestones m
       LEFT JOIN employees e ON e.id=m.owner_id AND e.company_id=m.company_id
       LEFT JOIN users u ON u.id=e.user_id
       WHERE m.company_id=? AND m.project_id=?
       ORDER BY m.due_date IS NULL,m.due_date,m.id`,
      [companyId, projectId],
    );
    return res.json({ data: rows });
  } catch (error) { return next(error); }
});

router.post('/:projectId/milestones', async (req, res, next) => {
  const companyId = company(req, res);
  const projectId = projectIdFrom(req, res);
  if (!companyId || !projectId) return;
  const parsed = z.object({
    name: z.string().trim().min(2).max(180),
    dueDate: z.iso.date().nullable().optional(),
    ownerId: z.number().int().positive().nullable().optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Check the milestone details.' });
  try {
    if (!await projectExists(req, projectId, companyId)) return res.status(404).json({ error: 'Project not found.' });
    if (parsed.data.ownerId) {
      const [owner] = await pool.execute<RowDataPacket[]>(
        'SELECT id FROM employees WHERE id=? AND company_id=? AND employment_status=\'active\'',
        [parsed.data.ownerId, companyId],
      );
      if (!owner.length) return res.status(400).json({ error: 'Milestone owner must be an active company employee.' });
    }
    const [result] = await pool.execute<ResultSetHeader>(
      'INSERT INTO milestones (company_id,project_id,owner_id,name,due_date) VALUES (?,?,?,?,?)',
      [companyId, projectId, parsed.data.ownerId ?? null, parsed.data.name, parsed.data.dueDate ?? null],
    );
    return res.status(201).json({ data: { id: result.insertId, projectId, ...parsed.data, status: 'pending' } });
  } catch (error) { return next(error); }
});

router.patch('/:projectId/milestones/:milestoneId', async (req, res, next) => {
  const companyId = company(req, res);
  const projectId = projectIdFrom(req, res);
  const id = Number(req.params.milestoneId);
  const parsed = z.object({
    name: z.string().trim().min(2).max(180).optional(),
    dueDate: z.iso.date().nullable().optional(),
    ownerId: z.number().int().positive().nullable().optional(),
    status: z.enum(['pending', 'completed', 'at_risk']).optional(),
  }).safeParse(req.body);
  if (!companyId || !projectId) return;
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success || !Object.keys(parsed.data).length) {
    return res.status(400).json({ error: 'Provide valid milestone changes.' });
  }
  try {
    if (!await projectExists(req, projectId, companyId)) return res.status(404).json({ error: 'Project not found.' });
    if (parsed.data.ownerId) {
      const [owner] = await pool.execute<RowDataPacket[]>(
        'SELECT id FROM employees WHERE id=? AND company_id=? AND employment_status=\'active\'',
        [parsed.data.ownerId, companyId],
      );
      if (!owner.length) return res.status(400).json({ error: 'Milestone owner must be an active company employee.' });
    }
    const fields: Record<string, string> = { name: 'name', dueDate: 'due_date', ownerId: 'owner_id', status: 'status' };
    const sets: string[] = [];
    const values: (string | number | Date | null)[] = [];
    for (const [key, value] of Object.entries(parsed.data)) {
      sets.push(`${fields[key]}=?`);
      values.push(value);
    }
    if (parsed.data.status) {
      sets.push('completed_at=?');
      values.push(parsed.data.status === 'completed' ? new Date() : null);
    }
    const [result] = await pool.execute<ResultSetHeader>(
      `UPDATE milestones SET ${sets.join(',')} WHERE id=? AND project_id=? AND company_id=?`,
      [...values, id, projectId, companyId],
    );
    if (!result.affectedRows) return res.status(404).json({ error: 'Milestone not found.' });
    return res.json({ data: { id, projectId, ...parsed.data } });
  } catch (error) { return next(error); }
});

router.delete('/:projectId/milestones/:milestoneId', async (req, res, next) => {
  const companyId = company(req, res);
  const projectId = projectIdFrom(req, res);
  const id = Number(req.params.milestoneId);
  if (!companyId || !projectId) return;
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid milestone.' });
  try {
    if (!await projectExists(req, projectId, companyId)) return res.status(404).json({ error: 'Project not found.' });
    const [result] = await pool.execute<ResultSetHeader>(
      'DELETE FROM milestones WHERE id=? AND project_id=? AND company_id=?',
      [id, projectId, companyId],
    );
    if (!result.affectedRows) return res.status(404).json({ error: 'Milestone not found.' });
    return res.status(204).end();
  } catch (error) { return next(error); }
});

router.get('/:projectId/dependencies', async (req, res, next) => {
  const companyId = company(req, res);
  const projectId = projectIdFrom(req, res);
  if (!companyId || !projectId) return;
  try {
    if (!await projectExists(req, projectId, companyId)) return res.status(404).json({ error: 'Project not found.' });
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT d.task_id AS taskId,t.title AS taskTitle,t.status AS taskStatus,
        d.depends_on_task_id AS dependsOnTaskId,prerequisite.title AS dependsOnTitle,
        prerequisite.status AS dependsOnStatus,d.dependency_type AS dependencyType
       FROM task_dependencies d
       JOIN tasks t ON t.id=d.task_id
       JOIN tasks prerequisite ON prerequisite.id=d.depends_on_task_id
       WHERE t.company_id=? AND t.project_id=?
       ORDER BY t.id,prerequisite.id`,
      [companyId, projectId],
    );
    return res.json({ data: rows.map((row) => ({ ...row, blocked: row.dependsOnStatus !== 'completed' })) });
  } catch (error) { return next(error); }
});

router.post('/:projectId/dependencies', async (req, res, next) => {
  const companyId = company(req, res);
  const projectId = projectIdFrom(req, res);
  if (!companyId || !projectId) return;
  const parsed = z.object({
    taskId: z.number().int().positive(),
    dependsOnTaskId: z.number().int().positive(),
    dependencyType: z.enum(['finish_to_start', 'start_to_start', 'finish_to_finish', 'start_to_finish']).default('finish_to_start'),
  }).safeParse(req.body);
  if (!parsed.success || parsed.data.taskId === parsed.data.dependsOnTaskId) {
    return res.status(400).json({ error: 'Choose two different tasks and a dependency type.' });
  }
  try {
    if (!await projectExists(req, projectId, companyId)) return res.status(404).json({ error: 'Project not found.' });
    const [taskRows] = await pool.execute<RowDataPacket[]>(
      'SELECT id FROM tasks WHERE company_id=? AND project_id=? AND id IN (?,?)',
      [companyId, projectId, parsed.data.taskId, parsed.data.dependsOnTaskId],
    );
    if (taskRows.length !== 2) return res.status(400).json({ error: 'Both tasks must belong to this project.' });
    const [edges] = await pool.execute<RowDataPacket[]>(
      `SELECT d.task_id AS taskId,d.depends_on_task_id AS dependsOnTaskId
       FROM task_dependencies d JOIN tasks t ON t.id=d.task_id
       WHERE t.company_id=? AND t.project_id=?`,
      [companyId, projectId],
    );
    const graph = new Map<number, number[]>();
    for (const edge of edges) {
      const key = Number(edge.taskId);
      graph.set(key, [...(graph.get(key) ?? []), Number(edge.dependsOnTaskId)]);
    }
    const stack = [parsed.data.dependsOnTaskId];
    const visited = new Set<number>();
    while (stack.length) {
      const current = stack.pop()!;
      if (current === parsed.data.taskId) return res.status(409).json({ error: 'This dependency would create a cycle.' });
      if (visited.has(current)) continue;
      visited.add(current);
      stack.push(...(graph.get(current) ?? []));
    }
    await pool.execute(
      'INSERT INTO task_dependencies (task_id,depends_on_task_id,dependency_type) VALUES (?,?,?)',
      [parsed.data.taskId, parsed.data.dependsOnTaskId, parsed.data.dependencyType],
    );
    return res.status(201).json({ data: { projectId, ...parsed.data } });
  } catch (error: any) {
    if (error?.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'This dependency already exists.' });
    return next(error);
  }
});

router.delete('/:projectId/dependencies/:taskId/:dependsOnTaskId', async (req, res, next) => {
  const companyId = company(req, res);
  const projectId = projectIdFrom(req, res);
  const taskId = Number(req.params.taskId);
  const dependsOnTaskId = Number(req.params.dependsOnTaskId);
  if (!companyId || !projectId) return;
  if (![taskId, dependsOnTaskId].every((id) => Number.isSafeInteger(id) && id > 0)) {
    return res.status(400).json({ error: 'Invalid task dependency.' });
  }
  try {
    if (!await projectExists(req, projectId, companyId)) return res.status(404).json({ error: 'Project not found.' });
    const [result] = await pool.execute<ResultSetHeader>(
      `DELETE d FROM task_dependencies d JOIN tasks t ON t.id=d.task_id
       WHERE t.company_id=? AND t.project_id=? AND d.task_id=? AND d.depends_on_task_id=?`,
      [companyId, projectId, taskId, dependsOnTaskId],
    );
    if (!result.affectedRows) return res.status(404).json({ error: 'Dependency not found.' });
    return res.status(204).end();
  } catch (error) { return next(error); }
});

export default router;
