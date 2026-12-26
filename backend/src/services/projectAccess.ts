import type { RowDataPacket } from 'mysql2';
import { pool } from '../db/pool.js';

export type AccessUser = { id: number; role: string; companyId: number | null };

export async function canAccessProject(user: AccessUser, projectId: number): Promise<boolean> {
  const [rows] = await pool.execute<RowDataPacket[]>(`SELECT p.id FROM projects p
    WHERE p.id=? AND (? IS NULL OR p.company_id=?) AND (
      ?='super_admin' OR
      (?='company_admin' AND p.company_id=?) OR
      (?='project_manager' AND p.manager_id=(SELECT e.id FROM employees e WHERE e.user_id=? AND e.company_id=p.company_id)) OR
      (?='team_leader' AND EXISTS(SELECT 1 FROM project_members pm JOIN employees e ON e.id=pm.employee_id AND e.company_id=p.company_id WHERE pm.project_id=p.id AND e.manager_id=(SELECT me.id FROM employees me WHERE me.user_id=? AND me.company_id=p.company_id))) OR
      (?='employee' AND (EXISTS(SELECT 1 FROM project_members pm JOIN employees e ON e.id=pm.employee_id WHERE pm.project_id=p.id AND e.user_id=?) OR EXISTS(SELECT 1 FROM tasks t JOIN task_assignees ta ON ta.task_id=t.id JOIN employees e ON e.id=ta.employee_id WHERE t.project_id=p.id AND e.user_id=?))) OR
      (?='client' AND EXISTS(SELECT 1 FROM client_users cu WHERE cu.client_id=p.client_id AND cu.company_id=p.company_id AND cu.user_id=?))
    ) LIMIT 1`, [projectId, user.companyId, user.companyId, user.role, user.role, user.companyId, user.role, user.id, user.role, user.id, user.role, user.id, user.id, user.role, user.id]);
  return rows.length > 0;
}

export function canManageProject(user: AccessUser): boolean {
  return ['super_admin', 'company_admin', 'project_manager'].includes(user.role);
}

export function canManageProjectId(user: AccessUser, projectId: number): Promise<boolean> {
  if (['super_admin', 'company_admin'].includes(user.role)) return canAccessProject(user, projectId);
  return user.role === 'project_manager' ? canAccessProject(user, projectId) : Promise.resolve(false);
}
