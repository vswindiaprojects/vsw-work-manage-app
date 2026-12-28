INSERT INTO workspaces (company_id, name, slug)
SELECT id, name, slug FROM companies
ON DUPLICATE KEY UPDATE name=VALUES(name);

INSERT INTO roles (company_id, name, description, is_system)
SELECT c.id, r.name, r.description, TRUE
FROM companies c
JOIN (
  SELECT 'company_admin' AS name, 'Full company workspace access.' AS description UNION ALL
  SELECT 'project_manager', 'Manage assigned projects and team work.' UNION ALL
  SELECT 'team_leader', 'Coordinate team tasks and attendance.' UNION ALL
  SELECT 'employee', 'Manage own tasks, time and leave.' UNION ALL
  SELECT 'client', 'View client projects and deliverables.'
) r
WHERE 1=1
ON DUPLICATE KEY UPDATE description=VALUES(description), is_system=TRUE;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p WHERE r.name='company_admin'
ON DUPLICATE KEY UPDATE role_id=VALUES(role_id);

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p
  ON p.permission_key IN ('projects.manage','tasks.manage','reports.read')
WHERE r.name='project_manager'
ON DUPLICATE KEY UPDATE role_id=VALUES(role_id);

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p
  ON p.permission_key IN ('tasks.read.assigned','tasks.update.assigned','reports.read')
WHERE r.name='team_leader'
ON DUPLICATE KEY UPDATE role_id=VALUES(role_id);

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p
  ON p.permission_key IN ('tasks.read.assigned','tasks.update.assigned','attendance.self','leave.submit')
WHERE r.name='employee'
ON DUPLICATE KEY UPDATE role_id=VALUES(role_id);

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p
  ON p.permission_key IN ('tasks.read.assigned','tasks.update.assigned','client.portal.read')
WHERE r.name='client'
ON DUPLICATE KEY UPDATE role_id=VALUES(role_id);
