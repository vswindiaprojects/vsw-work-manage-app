import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import type { Request, Response } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();
router.use(authenticate);

const statuses = ['planning', 'active', 'on_hold', 'completed', 'cancelled'] as const;
const priorities = ['low', 'medium', 'high', 'urgent'] as const;
const taskStatuses = ['backlog', 'todo', 'in_progress', 'under_review', 'on_hold', 'completed', 'cancelled'] as const;

function company(req: Request, res: Response, write = false) {
  const allowed = write ? ['company_admin', 'project_manager'] : ['company_admin', 'project_manager', 'team_leader'];
  if (!allowed.includes(req.user?.role ?? '') || !req.user?.companyId) {
    res.status(403).json({ error: 'Project template access is not available to this account.' });
    return null;
  }
  return req.user.companyId;
}

const templateTask = z.object({
  title: z.string().trim().min(2).max(240),
  description: z.string().trim().max(4000).nullable().optional(),
  priority: z.enum(priorities).default('medium'),
  status: z.enum(taskStatuses).default('todo'),
  dueOffsetDays: z.number().int().min(0).max(3650).nullable().optional(),
});
const templateMilestone = z.object({
  name: z.string().trim().min(2).max(180),
  dueOffsetDays: z.number().int().min(0).max(3650).nullable().optional(),
});
const templateInput = z.object({
  name: z.string().trim().min(2).max(180),
  description: z.string().trim().max(4000).nullable().optional(),
  isDefault: z.boolean().default(false),
  projectStatus: z.enum(statuses).default('planning'),
  projectPriority: z.enum(priorities).default('medium'),
  projectDescription: z.string().trim().max(12000).nullable().optional(),
  tasks: z.array(templateTask).max(100).default([]),
  milestones: z.array(templateMilestone).max(50).default([]),
});
const templatePatch = templateInput.partial();
const applyInput = z.object({
  name: z.string().trim().min(2).max(180),
  clientId: z.number().int().positive().nullable().optional(),
  startDate: z.iso.date().nullable().optional(),
  deadline: z.iso.date().nullable().optional(),
});

function parseJson(value: unknown) {
  try { return typeof value === 'string' ? JSON.parse(value) : value; } catch { return {}; }
}
function templatePayload(row: RowDataPacket) {
  const payload = parseJson(row.templateJson) as Record<string, unknown>;
  return {
    id: row.id, name: row.name, description: row.description, isDefault: Boolean(row.isDefault),
    projectStatus: payload.projectStatus ?? 'planning', projectPriority: payload.projectPriority ?? 'medium',
    projectDescription: payload.projectDescription ?? '',
    tasks: Array.isArray(payload.tasks) ? payload.tasks : [],
    milestones: Array.isArray(payload.milestones) ? payload.milestones : [],
    createdAt: row.createdAt, updatedAt: row.updatedAt,
  };
}
function serialize(data: z.infer<typeof templateInput>) {
  return JSON.stringify({
    projectStatus: data.projectStatus, projectPriority: data.projectPriority,
    projectDescription: data.projectDescription ?? null, tasks: data.tasks, milestones: data.milestones,
  });
}
function addDays(baseDate: string, offset: number | null | undefined) {
  if (offset === null || offset === undefined) return null;
  const date = new Date(`${baseDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}
router.get('/', async (req, res, next) => {
  const companyId = company(req, res); if (!companyId) return;
  try {
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT id,name,description,template_json AS templateJson,is_default AS isDefault,created_at AS createdAt,updated_at AS updatedAt
       FROM project_templates WHERE company_id=? ORDER BY is_default DESC, updated_at DESC, id DESC`,
      [companyId],
    );
    return res.json({ data: rows.map(templatePayload) });
  } catch (error) { return next(error); }
});

router.post('/', async (req, res, next) => {
  const companyId = company(req, res, true); if (!companyId) return;
  const parsed = templateInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Check the template name, tasks and milestone offsets.' });
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    if (parsed.data.isDefault) await connection.execute('UPDATE project_templates SET is_default=0 WHERE company_id=?', [companyId]);
    const [result] = await connection.execute<ResultSetHeader>(
      'INSERT INTO project_templates (company_id, created_by, name, description, template_json, is_default) VALUES (?,?,?,?,?,?)',
      [companyId, req.user!.id, parsed.data.name, parsed.data.description ?? null, serialize(parsed.data), parsed.data.isDefault],
    );
    await connection.commit();
    return res.status(201).json({ data: { id: result.insertId, ...parsed.data } });
  } catch (error) { await connection.rollback(); return next(error); }
  finally { connection.release(); }
});

router.patch('/:id', async (req, res, next) => {
  const companyId = company(req, res, true); if (!companyId) return;
  const id = Number(req.params.id);
  const parsed = templatePatch.safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success || !Object.keys(parsed.data).length) return res.status(400).json({ error: 'Provide valid template changes.' });
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [existingRows] = await connection.execute<RowDataPacket[]>(
      'SELECT id,name,description,template_json AS templateJson,is_default AS isDefault FROM project_templates WHERE id=? AND company_id=? FOR UPDATE',
      [id, companyId],
    );
    if (!existingRows[0]) { await connection.rollback(); return res.status(404).json({ error: 'Project template not found.' }); }
    const existing = templatePayload(existingRows[0]);
    const merged = templateInput.parse({
      name: parsed.data.name ?? existing.name,
      description: parsed.data.description !== undefined ? parsed.data.description : existing.description,
      isDefault: parsed.data.isDefault ?? existing.isDefault,
      projectStatus: parsed.data.projectStatus ?? existing.projectStatus,
      projectPriority: parsed.data.projectPriority ?? existing.projectPriority,
      projectDescription: parsed.data.projectDescription !== undefined ? parsed.data.projectDescription : existing.projectDescription,
      tasks: parsed.data.tasks ?? existing.tasks,
      milestones: parsed.data.milestones ?? existing.milestones,
    });
    if (merged.isDefault) await connection.execute('UPDATE project_templates SET is_default=0 WHERE company_id=? AND id<>?', [companyId, id]);
    await connection.execute(
      'UPDATE project_templates SET name=?, description=?, template_json=?, is_default=? WHERE id=? AND company_id=?',
      [merged.name, merged.description ?? null, serialize(merged), merged.isDefault, id, companyId],
    );
    await connection.commit();
    return res.json({ data: { id, ...merged } });
  } catch (error) { await connection.rollback(); return next(error); }
  finally { connection.release(); }
});

router.delete('/:id', async (req, res, next) => {
  const companyId = company(req, res, true); if (!companyId) return;
  try {
    const [result] = await pool.execute<ResultSetHeader>('DELETE FROM project_templates WHERE id=? AND company_id=?', [Number(req.params.id), companyId]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Project template not found.' });
    return res.status(204).end();
  } catch (error) { return next(error); }
});

router.post('/:id/apply', async (req, res, next) => {
  const companyId = company(req, res, true); if (!companyId) return;
  const id = Number(req.params.id);
  const parsed = applyInput.safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success) return res.status(400).json({ error: 'Check the new project name and dates.' });
  if (parsed.data.startDate && parsed.data.deadline && parsed.data.deadline < parsed.data.startDate) return res.status(400).json({ error: 'Deadline must be on or after the start date.' });
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute<RowDataPacket[]>(
      'SELECT id,name,description,template_json AS templateJson,is_default AS isDefault FROM project_templates WHERE id=? AND company_id=? FOR UPDATE',
      [id, companyId],
    );
    if (!rows[0]) { await connection.rollback(); return res.status(404).json({ error: 'Project template not found.' }); }
    const template = templatePayload(rows[0]);
    if (parsed.data.clientId) {
      const [client] = await connection.execute<RowDataPacket[]>('SELECT id FROM clients WHERE id=? AND company_id=?', [parsed.data.clientId, companyId]);
      if (!client.length) { await connection.rollback(); return res.status(400).json({ error: 'Choose a client from this workspace.' }); }
    }
    let managerId: number | null = null;
    if (req.user?.role === 'project_manager') {
      const [manager] = await connection.execute<RowDataPacket[]>('SELECT id FROM employees WHERE user_id=? AND company_id=?', [req.user.id, companyId]);
      managerId = manager[0]?.id ? Number(manager[0].id) : null;
    }
    const code = `WS-${new Date().getFullYear()}-${randomBytes(3).toString('hex').toUpperCase()}`;
    const description = template.projectDescription || template.description || null;
    const [projectResult] = await connection.execute<ResultSetHeader>(
      `INSERT INTO projects (company_id, client_id, manager_id, project_code, name, description, status, priority, start_date, deadline)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [companyId, parsed.data.clientId ?? null, managerId, code, parsed.data.name, description, template.projectStatus, template.projectPriority, parsed.data.startDate ?? null, parsed.data.deadline ?? null],
    );
    const projectId = Number(projectResult.insertId);
    const baseDate = parsed.data.startDate ?? new Date().toISOString().slice(0, 10);
    for (const task of template.tasks) {
      await connection.execute(
        `INSERT INTO tasks (company_id, project_id, created_by, title, description, status, priority, due_date, completed_at)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [companyId, projectId, req.user!.id, task.title, task.description ?? null, task.status, task.priority, addDays(baseDate, task.dueOffsetDays), task.status === 'completed' ? new Date() : null],
      );
    }
    for (const milestone of template.milestones) {
      await connection.execute(
        'INSERT INTO milestones (company_id, project_id, name, due_date) VALUES (?,?,?,?)',
        [companyId, projectId, milestone.name, addDays(baseDate, milestone.dueOffsetDays)],
      );
    }
    await connection.execute(
      'INSERT INTO activity_logs (company_id, actor_user_id, entity_type, entity_id, action, after_json) VALUES (?,?,?,?,?,?)',
      [companyId, req.user!.id, 'project', projectId, 'created_from_template', JSON.stringify({ templateId: id, templateName: template.name, taskCount: template.tasks.length, milestoneCount: template.milestones.length })],
    );
    await connection.commit();
    return res.status(201).json({ data: { id: projectId, code, name: parsed.data.name, taskCount: template.tasks.length, milestoneCount: template.milestones.length } });
  } catch (error) { await connection.rollback(); return next(error); }
  finally { connection.release(); }
});

export default router;
