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
ON DUPLICATE KEY UPDATE description=VALUES(description);

INSERT INTO permissions (permission_key, description) VALUES
('workspace.manage','Manage workspace settings'),('clients.manage','Manage clients'),('employees.manage','Manage employees'),
('projects.manage','Manage projects'),('tasks.manage','Manage all tasks'),('tasks.read.assigned','Read assigned tasks'),
('tasks.update.assigned','Update assigned task status'),('attendance.manage','Manage attendance'),('attendance.self','Check in and out'),
('leave.submit','Submit leave requests'),('leave.review','Review leave requests'),('reports.read','Read company reports'),
('automation.manage','Manage automation rules'),('goals.manage','Manage goals and key results'),('client.portal.read','Read own client projects')
ON DUPLICATE KEY UPDATE description=VALUES(description);

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p WHERE r.name='company_admin'
ON DUPLICATE KEY UPDATE role_id=VALUES(role_id);

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.permission_key IN ('tasks.read.assigned','tasks.update.assigned','attendance.self','leave.submit') WHERE r.name='employee'
ON DUPLICATE KEY UPDATE role_id=VALUES(role_id);

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.permission_key IN ('tasks.read.assigned','tasks.update.assigned','client.portal.read') WHERE r.name='client'
ON DUPLICATE KEY UPDATE role_id=VALUES(role_id);

INSERT INTO leave_balances (company_id, employee_id, leave_type, balance_year, entitled_days)
SELECT e.company_id, e.id, kinds.leave_type, YEAR(CURDATE()), kinds.entitled_days
FROM employees e
CROSS JOIN (
  SELECT 'paid' AS leave_type, 12 AS entitled_days UNION ALL SELECT 'sick', 10 UNION ALL
  SELECT 'personal', 5 UNION ALL SELECT 'unpaid', 0 UNION ALL SELECT 'other', 0
) kinds
WHERE 1=1
ON DUPLICATE KEY UPDATE employee_id=VALUES(employee_id);
