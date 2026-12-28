import type { PoolConnection } from 'mysql2/promise';

type SystemRole = {
  name: string;
  description: string;
  permissionKeys: string[] | '*';
};

const SYSTEM_ROLES: SystemRole[] = [
  { name: 'company_admin', description: 'Full company workspace access.', permissionKeys: '*' },
  {
    name: 'project_manager',
    description: 'Manage assigned projects and team work.',
    permissionKeys: ['projects.manage', 'tasks.manage', 'reports.read'],
  },
  {
    name: 'team_leader',
    description: 'Coordinate team tasks and attendance.',
    permissionKeys: ['tasks.read.assigned', 'tasks.update.assigned', 'reports.read'],
  },
  {
    name: 'employee',
    description: 'Manage own tasks, time and leave.',
    permissionKeys: ['tasks.read.assigned', 'tasks.update.assigned', 'attendance.self', 'leave.submit'],
  },
  {
    name: 'client',
    description: 'View client projects and deliverables.',
    permissionKeys: ['tasks.read.assigned', 'tasks.update.assigned', 'client.portal.read'],
  },
];

/**
 * Creates the workspace record, system roles, and default role permissions for
 * a newly created company. Safe to call inside the company creation transaction.
 */
export async function bootstrapWorkspace(
  connection: PoolConnection,
  companyId: number,
  companyName: string,
  slug: string,
): Promise<void> {
  await connection.execute(
    `INSERT INTO workspaces (company_id, name, slug) VALUES (?,?,?)
     ON DUPLICATE KEY UPDATE name=VALUES(name)`,
    [companyId, companyName, slug],
  );

  for (const role of SYSTEM_ROLES) {
    await connection.execute(
      `INSERT INTO roles (company_id, name, description, is_system) VALUES (?,?,?,TRUE)
       ON DUPLICATE KEY UPDATE description=VALUES(description), is_system=TRUE`,
      [companyId, role.name, role.description],
    );
  }

  for (const role of SYSTEM_ROLES) {
    if (role.permissionKeys === '*') {
      await connection.execute(
        `INSERT INTO role_permissions (role_id, permission_id)
         SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
         WHERE r.company_id=? AND r.name=?
         ON DUPLICATE KEY UPDATE role_id=VALUES(role_id)`,
        [companyId, role.name],
      );
      continue;
    }
    const placeholders = role.permissionKeys.map(() => '?').join(',');
    await connection.execute(
      `INSERT INTO role_permissions (role_id, permission_id)
       SELECT r.id, p.id FROM roles r JOIN permissions p ON p.permission_key IN (${placeholders})
       WHERE r.company_id=? AND r.name=?
       ON DUPLICATE KEY UPDATE role_id=VALUES(role_id)`,
      [...role.permissionKeys, companyId, role.name],
    );
  }
}
