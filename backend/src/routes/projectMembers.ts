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
    res.status(403).json({ error: 'Only workspace administrators and project managers can assign project members.' });
    return null;
  }
  return req.user.companyId;
}

async function accessibleProject(req: Request, projectId: number, companyId: number) {
  if (!await canManageProjectId(req.user!, projectId)) return false;
  const [rows] = await pool.execute<RowDataPacket[]>(
    'SELECT id FROM projects WHERE id=? AND company_id=?',
    [projectId, companyId],
  );
  return rows.length > 0;
}

router.get('/:projectId/members', async (req, res, next) => {
  const companyId = company(req, res);
  const projectId = Number(req.params.projectId);
  if (!companyId) return;
  if (!Number.isSafeInteger(projectId) || projectId < 1) return res.status(400).json({ error: 'Invalid project.' });
  try {
    if (!await accessibleProject(req, projectId, companyId)) return res.status(404).json({ error: 'Project not found.' });
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT e.id,u.full_name AS name,e.designation,e.department_id AS departmentId,
        (pm.employee_id IS NOT NULL) AS assigned
       FROM employees e JOIN users u ON u.id=e.user_id AND u.company_id=e.company_id
       LEFT JOIN project_members pm ON pm.employee_id=e.id AND pm.project_id=?
       WHERE e.company_id=? AND e.employment_status='active' AND u.status='active'
       ORDER BY u.full_name`,
      [projectId, companyId],
    );
    return res.json({ data: rows.map((row) => ({ ...row, assigned: Boolean(row.assigned) })) });
  } catch (error) { return next(error); }
});

router.put('/:projectId/members', async (req, res, next) => {
  const companyId = company(req, res);
  const projectId = Number(req.params.projectId);
  const parsed = z.object({ employeeIds: z.array(z.number().int().positive()).max(300) }).safeParse(req.body);
  if (!companyId) return;
  if (!Number.isSafeInteger(projectId) || projectId < 1 || !parsed.success) {
    return res.status(400).json({ error: 'Provide a valid project and employee list.' });
  }
  const employeeIds = [...new Set(parsed.data.employeeIds)];
  const connection = await pool.getConnection();
  let transactionStarted = false;
  try {
    if (!await accessibleProject(req, projectId, companyId)) {
      return res.status(404).json({ error: 'Project not found.' });
    }
    if (employeeIds.length) {
      const placeholders = employeeIds.map(() => '?').join(',');
      const [employees] = await connection.execute<RowDataPacket[]>(
        `SELECT e.id FROM employees e JOIN users u ON u.id=e.user_id AND u.company_id=e.company_id
         WHERE e.company_id=? AND e.employment_status='active' AND u.status='active' AND e.id IN (${placeholders})`,
        [companyId, ...employeeIds],
      );
      if (employees.length !== employeeIds.length) {
        return res.status(400).json({ error: 'Every assigned member must be an active employee in this workspace.' });
      }
    }
    await connection.beginTransaction();
    transactionStarted = true;
    await connection.execute('DELETE FROM project_members WHERE project_id=?', [projectId]);
    if (employeeIds.length) {
      const values = employeeIds.map(() => '(?,?)').join(',');
      const params = employeeIds.flatMap((employeeId) => [projectId, employeeId]);
      await connection.execute<ResultSetHeader>(
        `INSERT INTO project_members (project_id,employee_id) VALUES ${values}`,
        params,
      );
    }
    await connection.execute(
      `INSERT INTO activity_logs (company_id,actor_user_id,entity_type,entity_id,action,after_json)
       VALUES (?,?,?,?,?,?)`,
      [companyId, req.user!.id, 'project', projectId, 'members_updated', JSON.stringify({ employeeIds })],
    );
    await connection.commit();
    return res.json({ data: { projectId, employeeIds } });
  } catch (error) {
    if (transactionStarted) await connection.rollback();
    return next(error);
  } finally { connection.release(); }
});

export default router;
