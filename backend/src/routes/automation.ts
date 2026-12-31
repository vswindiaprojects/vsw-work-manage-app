import { Router } from 'express';
import type { Request, Response } from 'express';
import type { RowDataPacket } from 'mysql2';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();
router.use(authenticate);

const trigger = z.enum(['task_created', 'task_assigned', 'task_status_changed', 'task_completed', 'deadline_approaching']);
const priorities = ['low', 'medium', 'high', 'urgent'] as const;
const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('notify_assignees') }),
  z.object({ type: z.literal('notify_admins') }),
  z.object({ type: z.literal('notify_project_manager') }),
  z.object({ type: z.literal('create_task_approval') }),
  z.object({ type: z.literal('set_priority'), priority: z.enum(priorities) }),
  z.object({ type: z.literal('assign_employees'), employeeIds: z.array(z.number().int().positive()).min(1).max(50) }),
]);
const conditions = z.object({
  status: z.enum(['backlog', 'todo', 'in_progress', 'under_review', 'on_hold', 'completed', 'cancelled']).optional(),
  priority: z.enum(priorities).optional(),
  daysBefore: z.number().int().min(0).max(365).optional(),
});
const createSchema = z.object({ name: z.string().trim().min(2).max(180), triggerKey: trigger, conditions, actions: z.array(action).min(1).max(10), isEnabled: z.boolean().default(true) });
const patchSchema = z.object({ name: z.string().trim().min(2).max(180).optional(), triggerKey: trigger.optional(), conditions: conditions.optional(), actions: z.array(action).min(1).max(10).optional(), isEnabled: z.boolean().optional() });

function company(req: Request, res: Response) {
  if (req.user?.role !== 'company_admin' || !req.user.companyId) {
    res.status(403).json({ error: 'Only company administrators can configure automations.' });
    return null;
  }
  return req.user.companyId;
}
async function validateEmployees(companyId: number, actions: { type: string; employeeIds?: number[] }[]) {
  const ids = [...new Set(actions.flatMap((item) => item.type === 'assign_employees' ? item.employeeIds ?? [] : []))];
  if (!ids.length) return true;
  const [rows] = await pool.execute<RowDataPacket[]>(`SELECT id FROM employees WHERE company_id=? AND employment_status='active' AND id IN (${ids.map(() => '?').join(',')})`, [companyId, ...ids]);
  return rows.length === ids.length;
}
function json(value: unknown) { return typeof value === 'string' ? JSON.parse(value) : value; }

router.get('/logs', async (req, res, next) => {
  const companyId = company(req, res); if (!companyId) return;
  const limit = Math.floor(Math.min(200, Math.max(1, Number(req.query.limit) || 50)));
  const before = Number(req.query.beforeId);
  try {
    const values: any[] = [companyId]; let cursor = '';
    if (Number.isSafeInteger(before) && before > 0) { cursor = ' AND l.id<?'; values.push(before); }
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT l.id,l.rule_id AS ruleId,r.name AS ruleName,l.trigger_key AS triggerKey,l.entity_type AS entityType,l.entity_id AS entityId,l.status,l.details_json AS details,l.created_at AS createdAt
       FROM automation_logs l LEFT JOIN automation_rules r ON r.id=l.rule_id
       WHERE l.company_id=?${cursor} ORDER BY l.id DESC LIMIT ${limit}`, values,
    );
    return res.json({ data: rows.map((row) => ({ ...row, details: row.details ? json(row.details) : [] })), nextBeforeId: rows.length === limit ? rows.at(-1)?.id : null });
  } catch (error) { return next(error); }
});

router.get('/', async (req, res, next) => {
  const companyId = company(req, res); if (!companyId) return;
  try {
    const [rows] = await pool.execute<RowDataPacket[]>(
      'SELECT id,name,trigger_key AS triggerKey,conditions_json AS conditions,actions_json AS actions,is_enabled AS isEnabled,created_at AS createdAt,updated_at AS updatedAt FROM automation_rules WHERE company_id=? ORDER BY updated_at DESC,id DESC',
      [companyId],
    );
    return res.json({ data: rows.map((row) => ({ ...row, isEnabled: Boolean(row.isEnabled), conditions: json(row.conditions), actions: json(row.actions) })) });
  } catch (error) { return next(error); }
});

router.post('/', async (req, res, next) => {
  const companyId = company(req, res); if (!companyId) return;
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Check the automation name, trigger, conditions and actions.' });
  try {
    if (!(await validateEmployees(companyId, parsed.data.actions))) return res.status(400).json({ error: 'Assignment actions must use active employees from this company.' });
    const [result] = await pool.execute<any>(
      'INSERT INTO automation_rules (company_id,created_by,name,trigger_key,conditions_json,actions_json,is_enabled) VALUES (?,?,?,?,?,?,?)',
      [companyId, req.user!.id, parsed.data.name, parsed.data.triggerKey, JSON.stringify(parsed.data.conditions), JSON.stringify(parsed.data.actions), parsed.data.isEnabled],
    );
    return res.status(201).json({ data: { id: result.insertId, ...parsed.data } });
  } catch (error) { return next(error); }
});

router.patch('/:id', async (req, res, next) => {
  const companyId = company(req, res); if (!companyId) return;
  const id = Number(req.params.id);
  const parsed = patchSchema.safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success || !Object.keys(parsed.data).length) return res.status(400).json({ error: 'Provide valid automation changes.' });
  try {
    if (parsed.data.actions && !(await validateEmployees(companyId, parsed.data.actions))) return res.status(400).json({ error: 'Assignment actions must use active employees from this company.' });
    const columns: Record<string, string> = { name: 'name', triggerKey: 'trigger_key', conditions: 'conditions_json', actions: 'actions_json', isEnabled: 'is_enabled' };
    const sets: string[] = []; const values: any[] = [];
    for (const [key, value] of Object.entries(parsed.data)) {
      sets.push(`${columns[key]}=?`);
      values.push(key === 'conditions' || key === 'actions' ? JSON.stringify(value) : value);
    }
    const [result] = await pool.execute<any>(`UPDATE automation_rules SET ${sets.join(',')} WHERE id=? AND company_id=?`, [...values, id, companyId]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Automation rule not found.' });
    return res.json({ data: { id, ...parsed.data } });
  } catch (error) { return next(error); }
});

router.delete('/:id', async (req, res, next) => {
  const companyId = company(req, res); if (!companyId) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid rule.' });
  try {
    const [result] = await pool.execute<any>('DELETE FROM automation_rules WHERE id=? AND company_id=?', [id, companyId]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Automation rule not found.' });
    return res.status(204).end();
  } catch (error) { return next(error); }
});

export default router;
