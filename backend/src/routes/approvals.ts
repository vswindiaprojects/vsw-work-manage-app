import { Router } from 'express';
import type { Request, Response } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import type { PoolConnection } from 'mysql2/promise';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();
router.use(authenticate);

const entityTypes = ['task', 'project', 'time_entry', 'deliverable'] as const;
const approverRoles = ['company_admin', 'project_manager', 'team_leader'] as const;
const entityTables: Record<typeof entityTypes[number], string> = {
  task: 'tasks', project: 'projects', time_entry: 'time_entries', deliverable: 'client_deliverables',
};

function company(req: Request, res: Response, adminOnly = false) {
  const allowed = adminOnly ? ['company_admin'] : ['company_admin', 'project_manager', 'team_leader', 'employee'];
  if (!allowed.includes(req.user?.role ?? '') || !req.user?.companyId) {
    res.status(403).json({ error: adminOnly ? 'Only workspace administrators can configure approval workflows.' : 'Approvals are not available to this account.' });
    return null;
  }
  return req.user.companyId;
}
function parseJson(value: unknown) {
  try { return typeof value === 'string' ? JSON.parse(value) : value; } catch { return []; }
}

const stepSchema = z.object({
  role: z.enum(approverRoles),
  label: z.string().trim().max(120).optional().default(''),
});
const workflowInput = z.object({
  name: z.string().trim().min(2).max(180),
  entityType: z.enum(entityTypes),
  steps: z.array(stepSchema).min(1).max(6),
  isActive: z.boolean().default(true),
});
const workflowPatch = workflowInput.partial();
const requestInput = z.object({
  workflowId: z.number().int().positive(),
  title: z.string().trim().min(2).max(200),
  entityId: z.number().int().positive(),
});
const decisionInput = z.object({
  decision: z.enum(['approved', 'rejected']),
  note: z.string().trim().max(1000).optional(),
});

async function notifyRole(connection: PoolConnection, companyId: number, role: string, title: string, body: string, entityType: string, entityId: number, exceptUserId?: number) {
  const [users] = await connection.execute<RowDataPacket[]>(
    "SELECT id FROM users WHERE company_id=? AND role=? AND status='active'",
    [companyId, role],
  );
  for (const user of users) {
    if (exceptUserId && Number(user.id) === Number(exceptUserId)) continue;
    await connection.execute(
      'INSERT INTO notifications (company_id,user_id,kind,title,body,entity_type,entity_id) VALUES (?,?,?,?,?,?,?)',
      [companyId, user.id, 'approval', title, body, entityType, entityId],
    );
  }
}

router.get('/workflows', async (req, res, next) => {
  const companyId = company(req, res); if (!companyId) return;
  try {
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT w.id,w.name,w.entity_type AS entityType,w.steps_json AS stepsJson,w.is_active AS isActive,
        w.created_at AS createdAt,w.updated_at AS updatedAt,u.full_name AS createdByName
       FROM approval_workflows w LEFT JOIN users u ON u.id=w.created_by
       WHERE w.company_id=? ORDER BY w.is_active DESC, w.name`,
      [companyId],
    );
    return res.json({
      data: rows.map((row) => ({ ...row, isActive: Boolean(row.isActive), steps: parseJson(row.stepsJson) })),
    });
  } catch (error) { return next(error); }
});

router.post('/workflows', async (req, res, next) => {
  const companyId = company(req, res, true); if (!companyId) return;
  const parsed = workflowInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Check the workflow name, entity type and approval steps.' });
  try {
    const [result] = await pool.execute<ResultSetHeader>(
      'INSERT INTO approval_workflows (company_id, created_by, name, entity_type, steps_json, is_active) VALUES (?,?,?,?,?,?)',
      [companyId, req.user!.id, parsed.data.name, parsed.data.entityType, JSON.stringify(parsed.data.steps), parsed.data.isActive],
    );
    return res.status(201).json({ data: { id: result.insertId, ...parsed.data } });
  } catch (error) { return next(error); }
});

router.patch('/workflows/:id', async (req, res, next) => {
  const companyId = company(req, res, true); if (!companyId) return;
  const id = Number(req.params.id);
  const parsed = workflowPatch.safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success || !Object.keys(parsed.data).length) return res.status(400).json({ error: 'Provide valid workflow changes.' });
  try {
    const [existing] = await pool.execute<RowDataPacket[]>('SELECT id FROM approval_workflows WHERE id=? AND company_id=?', [id, companyId]);
    if (!existing.length) return res.status(404).json({ error: 'Approval workflow not found.' });
    const columns: Record<string, string> = { name: 'name', entityType: 'entity_type', steps: 'steps_json', isActive: 'is_active' };
    const sets: string[] = []; const values: (string | number | boolean | null)[] = [];
    for (const [key, value] of Object.entries(parsed.data)) {
      sets.push(`${columns[key]}=?`);
      values.push((key === 'steps' ? JSON.stringify(value) : value) as string | number | boolean | null);
    }
    await pool.execute(`UPDATE approval_workflows SET ${sets.join(', ')} WHERE id=? AND company_id=?`, [...values, id, companyId]);
    return res.json({ data: { id, ...parsed.data } });
  } catch (error) { return next(error); }
});

router.delete('/workflows/:id', async (req, res, next) => {
  const companyId = company(req, res, true); if (!companyId) return;
  try {
    const [result] = await pool.execute<ResultSetHeader>('DELETE FROM approval_workflows WHERE id=? AND company_id=?', [Number(req.params.id), companyId]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Approval workflow not found.' });
    return res.status(204).end();
  } catch (error) { return next(error); }
});

router.get('/requests', async (req, res, next) => {
  const companyId = company(req, res); if (!companyId) return;
  try {
    const [approvals] = await pool.execute<RowDataPacket[]>(
      `SELECT a.id,a.entity_type AS entityType,a.entity_id AS entityId,a.title,a.status,a.current_step AS currentStep,
        a.requested_by AS requestedBy,u.full_name AS requestedByName,a.decided_by AS decidedBy,
        du.full_name AS decidedByName,a.decided_at AS decidedAt,a.decision_note AS decisionNote,
        a.created_at AS createdAt,a.updated_at AS updatedAt
       FROM approvals a JOIN users u ON u.id=a.requested_by
       LEFT JOIN users du ON du.id=a.decided_by
       WHERE a.company_id=? AND a.entity_type <> 'leave'
       ORDER BY FIELD(a.status,'pending','approved','rejected','cancelled'), a.created_at DESC LIMIT 300`,
      [companyId],
    );
    const [steps] = await pool.execute<RowDataPacket[]>(
      `SELECT s.id,s.approval_id AS approvalId,s.step_number AS stepNumber,s.approver_user_id AS approverUserId,
        s.approver_role AS approverRole,s.status,s.decision_note AS decisionNote,s.decided_at AS decidedAt,
        u.full_name AS approverName
       FROM approval_steps s JOIN approvals a ON a.id=s.approval_id
       LEFT JOIN users u ON u.id=s.approver_user_id
       WHERE a.company_id=? AND a.entity_type <> 'leave'
       ORDER BY s.approval_id, s.step_number`,
      [companyId],
    );
    const visibleApprovals = req.user?.role === 'employee'
      ? approvals.filter((approval) => Number(approval.requestedBy) === req.user!.id)
      : approvals;
    const data = visibleApprovals.map((approval) => {
      const approvalSteps = steps.filter((step) => Number(step.approvalId) === Number(approval.id));
      const current = approvalSteps.find((step) => Number(step.stepNumber) === Number(approval.currentStep) && step.status === 'pending');
      return {
        ...approval,
        steps: approvalSteps,
        currentStepRole: current?.approverRole ?? null,
        canDecide: approval.status === 'pending' && Boolean(current) && (req.user?.role === 'company_admin' || current?.approverRole === req.user?.role),
        canCancel: approval.status === 'pending' && (Number(approval.requestedBy) === req.user?.id || req.user?.role === 'company_admin'),
      };
    });
    return res.json({ data });
  } catch (error) { return next(error); }
});

router.post('/requests', async (req, res, next) => {
  const companyId = company(req, res); if (!companyId) return;
  const parsed = requestInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Choose a workflow, title and linked record.' });
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [workflows] = await connection.execute<RowDataPacket[]>(
      'SELECT id,name,entity_type AS entityType,steps_json AS stepsJson,is_active AS isActive FROM approval_workflows WHERE id=? AND company_id=? FOR UPDATE',
      [parsed.data.workflowId, companyId],
    );
    const workflow = workflows[0];
    if (!workflow) { await connection.rollback(); return res.status(404).json({ error: 'Approval workflow not found.' }); }
    if (!workflow.isActive) { await connection.rollback(); return res.status(400).json({ error: 'This approval workflow is paused.' }); }
    const steps = parseJson(workflow.stepsJson) as { role: string; label?: string }[];
    if (!Array.isArray(steps) || !steps.length) { await connection.rollback(); return res.status(400).json({ error: 'The selected workflow has no approval steps.' }); }
    const table = entityTables[workflow.entityType as typeof entityTypes[number]];
    const [entity] = await connection.execute<RowDataPacket[]>(`SELECT id FROM ${table} WHERE id=? AND company_id=? LIMIT 1`, [parsed.data.entityId, companyId]);
    if (!entity.length) { await connection.rollback(); return res.status(400).json({ error: `The selected ${String(workflow.entityType).replace('_', ' ')} was not found in this workspace.` }); }
    const [result] = await connection.execute<ResultSetHeader>(
      'INSERT INTO approvals (company_id,requested_by,entity_type,entity_id,title,status,current_step) VALUES (?,?,?,?,?,?,1)',
      [companyId, req.user!.id, workflow.entityType, parsed.data.entityId, parsed.data.title, 'pending'],
    );
    const approvalId = Number(result.insertId);
    for (let index = 0; index < steps.length; index++) {
      await connection.execute(
        'INSERT INTO approval_steps (approval_id,step_number,approver_role,status) VALUES (?,?,?,?)',
        [approvalId, index + 1, steps[index].role, 'pending'],
      );
    }
    await notifyRole(connection, companyId, steps[0].role, 'Approval requested', `${parsed.data.title} requires your review.`, String(workflow.entityType), parsed.data.entityId, req.user!.id);
    await connection.execute(
      'INSERT INTO activity_logs (company_id,actor_user_id,entity_type,entity_id,action,after_json) VALUES (?,?,?,?,?,?)',
      [companyId, req.user!.id, 'approval', approvalId, 'requested', JSON.stringify({ workflowId: workflow.id, entityType: workflow.entityType, entityId: parsed.data.entityId, title: parsed.data.title })],
    );
    await connection.commit();
    return res.status(201).json({ data: { id: approvalId, status: 'pending', currentStep: 1 } });
  } catch (error) { await connection.rollback(); return next(error); }
  finally { connection.release(); }
});

router.post('/requests/:id/decision', async (req, res, next) => {
  const companyId = company(req, res); if (!companyId) return;
  const id = Number(req.params.id);
  const parsed = decisionInput.safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success) return res.status(400).json({ error: 'Provide a valid approval decision.' });
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT id,requested_by AS requestedBy,entity_type AS entityType,entity_id AS entityId,title,status,current_step AS currentStep
       FROM approvals WHERE id=? AND company_id=? AND entity_type <> 'leave' FOR UPDATE`,
      [id, companyId],
    );
    const approval = rows[0];
    if (!approval) { await connection.rollback(); return res.status(404).json({ error: 'Approval request not found.' }); }
    if (approval.status !== 'pending') { await connection.rollback(); return res.status(409).json({ error: 'This approval request has already been decided.' }); }
    const [stepRows] = await connection.execute<RowDataPacket[]>(
      'SELECT id,step_number AS stepNumber,approver_role AS approverRole,status FROM approval_steps WHERE approval_id=? AND step_number=? FOR UPDATE',
      [id, approval.currentStep],
    );
    const currentStep = stepRows[0];
    if (!currentStep) { await connection.rollback(); return res.status(409).json({ error: 'The current approval step could not be found.' }); }
    if (req.user?.role !== 'company_admin' && currentStep.approverRole !== req.user?.role) {
      await connection.rollback(); return res.status(403).json({ error: `This step must be decided by a ${String(currentStep.approverRole).replace('_', ' ')}.` });
    }
    await connection.execute(
      'UPDATE approval_steps SET status=?, approver_user_id=?, decision_note=?, decided_at=NOW() WHERE id=?',
      [parsed.data.decision, req.user!.id, parsed.data.note ?? null, currentStep.id],
    );
    if (parsed.data.decision === 'rejected') {
      await connection.execute(
        "UPDATE approvals SET status='rejected', decided_by=?, decided_at=NOW(), decision_note=? WHERE id=? AND company_id=?",
        [req.user!.id, parsed.data.note ?? null, id, companyId],
      );
      await connection.execute(
        'INSERT INTO notifications (company_id,user_id,kind,title,body,entity_type,entity_id) VALUES (?,?,?,?,?,?,?)',
        [companyId, approval.requestedBy, 'approval_rejected', 'Approval request rejected', `${approval.title}: ${parsed.data.note ?? 'No note provided.'}`, approval.entityType, approval.entityId],
      );
    } else {
      const [nextRows] = await connection.execute<RowDataPacket[]>(
        "SELECT step_number AS stepNumber,approver_role AS approverRole FROM approval_steps WHERE approval_id=? AND step_number>? ORDER BY step_number LIMIT 1",
        [id, approval.currentStep],
      );
      if (nextRows[0]) {
        await connection.execute('UPDATE approvals SET current_step=? WHERE id=? AND company_id=?', [nextRows[0].stepNumber, id, companyId]);
        await notifyRole(connection, companyId, nextRows[0].approverRole, 'Approval requested', `${approval.title} requires your review.`, approval.entityType, approval.entityId, req.user!.id);
      } else {
        await connection.execute(
          "UPDATE approvals SET status='approved', decided_by=?, decided_at=NOW(), decision_note=? WHERE id=? AND company_id=?",
          [req.user!.id, parsed.data.note ?? null, id, companyId],
        );
        await connection.execute(
          'INSERT INTO notifications (company_id,user_id,kind,title,body,entity_type,entity_id) VALUES (?,?,?,?,?,?,?)',
          [companyId, approval.requestedBy, 'approval_approved', 'Approval request approved', `${approval.title}: ${parsed.data.note ?? 'Approved.'}`, approval.entityType, approval.entityId],
        );
      }
    }
    await connection.execute(
      'INSERT INTO activity_logs (company_id,actor_user_id,entity_type,entity_id,action,after_json) VALUES (?,?,?,?,?,?)',
      [companyId, req.user!.id, 'approval', id, parsed.data.decision, JSON.stringify({ step: approval.currentStep, note: parsed.data.note ?? null })],
    );
    await connection.commit();
    return res.json({ data: { id, decision: parsed.data.decision } });
  } catch (error) { await connection.rollback(); return next(error); }
  finally { connection.release(); }
});

router.post('/requests/:id/cancel', async (req, res, next) => {
  const companyId = company(req, res); if (!companyId) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid approval request.' });
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute<RowDataPacket[]>(
      "SELECT id,requested_by AS requestedBy,status FROM approvals WHERE id=? AND company_id=? AND entity_type <> 'leave' FOR UPDATE",
      [id, companyId],
    );
    const approval = rows[0];
    if (!approval) { await connection.rollback(); return res.status(404).json({ error: 'Approval request not found.' }); }
    if (approval.status !== 'pending') { await connection.rollback(); return res.status(409).json({ error: 'Only pending requests can be cancelled.' }); }
    if (req.user?.role !== 'company_admin' && Number(approval.requestedBy) !== req.user?.id) {
      await connection.rollback(); return res.status(403).json({ error: 'Only the requester or a workspace administrator can cancel this request.' });
    }
    await connection.execute(
      "UPDATE approvals SET status='cancelled', decided_by=?, decided_at=NOW(), decision_note='Cancelled' WHERE id=? AND company_id=?",
      [req.user!.id, id, companyId],
    );
    await connection.execute("UPDATE approval_steps SET status='skipped' WHERE approval_id=? AND status='pending'", [id]);
    await connection.commit();
    return res.json({ data: { id, status: 'cancelled' } });
  } catch (error) { await connection.rollback(); return next(error); }
  finally { connection.release(); }
});

export default router;
