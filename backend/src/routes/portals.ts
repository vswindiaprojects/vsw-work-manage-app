import { Router } from 'express';
import type { RowDataPacket } from 'mysql2';
import { pool } from '../db/pool.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();
router.use(authenticate);

const portals: Record<string, { title: string; navigation: string[] }> = {
  super_admin: { title: 'Global dashboard', navigation: ['Global dashboard', 'Features', 'Users', 'Admins', 'Projects', 'Roles & permissions', 'System settings', 'Audit logs', 'Global reports', 'Billing', 'Notifications'] },
  company_admin: { title: 'Workspace dashboard', navigation: ['Overview', 'Features', 'Projects', 'Portfolios', 'Templates', 'My tasks', 'Clients', 'People', 'Team assignment', 'Attendance', 'Time tracking', 'Resource planning', 'Calendar', 'Risks', 'Issues', 'Documents', 'Forms', 'Approvals', 'Cross-team', 'Billing', 'Reports', 'AI assistant', 'Goals & OKRs', 'Strategic planning', 'Automation', 'Inbox', 'Settings'] },
  project_manager: { title: 'Project dashboard', navigation: ['Project dashboard', 'Features', 'Projects', 'Portfolios', 'Templates', 'My tasks', 'Team assignment', 'Milestones', 'Resource planning', 'Calendar', 'Risks', 'Issues', 'Documents', 'Client communication', 'Forms', 'Approvals', 'Cross-team', 'Reports', 'AI assistant', 'Strategic planning'] },
  team_leader: { title: 'Team dashboard', navigation: ['Team dashboard', 'Features', 'Team members', 'My tasks', 'Workload', 'Resource planning', 'Calendar', 'Approvals', 'Cross-team', 'Issues', 'Documents', 'Assigned forms', 'Reports', 'AI assistant'] },
  employee: { title: 'My dashboard', navigation: ['My dashboard', 'Features', 'My tasks', 'My projects', 'Attendance', 'Calendar', 'Time tracking', 'My leave', 'Approvals', 'File upload', 'Comments', 'Issues', 'Resource planning', 'Cross-team', 'Reports', 'AI assistant', 'Inbox', 'Assigned forms'] },
  client: { title: 'Client dashboard', navigation: ['Client dashboard', 'Features', 'My projects', 'Milestones', 'Documents', 'Approvals', 'Feedback', 'Communication', 'Billing', 'Reports'] },
};

router.get('/me', async (req, res, next) => {
  const role = req.user!.role;
  const portal = portals[role];
  if (!portal) return res.status(403).json({ error: 'No portal is configured for this role.' });
  try {
    const companyId = req.user!.companyId;
    let employeeId: number | null = null;
    if (companyId && ['project_manager', 'team_leader', 'employee'].includes(role)) {
      const [employees] = await pool.execute<RowDataPacket[]>('SELECT id FROM employees WHERE user_id=? AND company_id=? AND employment_status <> \'inactive\' LIMIT 1', [req.user!.id, companyId]);
      employeeId = employees[0] ? Number(employees[0].id) : null;
      if (!employeeId) return res.status(403).json({ error: 'An active employee record is required for this portal.' });
    }
    if (role === 'client') {
      const [links] = await pool.execute<RowDataPacket[]>('SELECT client_id FROM client_users WHERE user_id=? AND company_id=? LIMIT 1', [req.user!.id, companyId]);
      if (!links.length) return res.status(403).json({ error: 'This account is not linked to a client record.' });
    }
    const data: Record<string, unknown> = { userId: req.user!.id, role, title: portal.title, navigation: portal.navigation, stats: [], projects: [], tasks: [], milestones: [], risks: [], issues: [], members: [] };
    const projectScope = role === 'project_manager'
      ? 'p.manager_id=?'
      : role === 'team_leader'
        ? 'EXISTS (SELECT 1 FROM project_members pm JOIN employees te ON te.id=pm.employee_id AND te.company_id=p.company_id WHERE pm.project_id=p.id AND te.manager_id=?)'
        : role === 'employee'
          ? '(EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id=p.id AND pm.employee_id=?) OR EXISTS (SELECT 1 FROM tasks tx JOIN task_assignees ta ON ta.task_id=tx.id WHERE tx.project_id=p.id AND ta.employee_id=?))'
          : role === 'client'
            ? 'EXISTS (SELECT 1 FROM client_users cu WHERE cu.client_id=p.client_id AND cu.user_id=?)'
            : '1=1';
    const scopeValues: number[] = role === 'employee' ? [employeeId!, employeeId!] : ['project_manager', 'team_leader'].includes(role) ? [employeeId!] : role === 'client' ? [req.user!.id] : [];

    if (role === 'super_admin') {
      const [stats] = await pool.execute<RowDataPacket[]>(`SELECT (SELECT COUNT(*) FROM companies WHERE status='active') AS companies, (SELECT COUNT(*) FROM users WHERE status='active') AS users, (SELECT COUNT(*) FROM projects WHERE status='active') AS activeProjects, (SELECT COUNT(*) FROM tasks WHERE status NOT IN ('completed','cancelled')) AS openTasks`);
      data.stats = Object.entries(stats[0] ?? {}).map(([label, value]) => ({ label, value: Number(value) }));
      const [activity] = await pool.execute<RowDataPacket[]>('SELECT al.id, al.entity_type AS entityType, al.entity_id AS entityId, al.action, al.created_at AS createdAt, u.full_name AS actor FROM activity_logs al LEFT JOIN users u ON u.id=al.actor_user_id ORDER BY al.created_at DESC LIMIT 12');
      data.activity = activity;
    } else if (!companyId) return res.status(403).json({ error: 'This role needs a workspace assignment.' });
    else {
      const [projectStats] = await pool.execute<RowDataPacket[]>(`SELECT COUNT(*) AS total, COALESCE(SUM(p.status='active'),0) AS active, COALESCE(SUM(p.status='completed'),0) AS completed FROM projects p WHERE p.company_id=? AND ${projectScope}`, [companyId, ...scopeValues]);
      const taskScope = role === 'employee' ? 'EXISTS (SELECT 1 FROM task_assignees ta WHERE ta.task_id=t.id AND ta.employee_id=?)'
        : role === 'team_leader' ? 'EXISTS (SELECT 1 FROM task_assignees ta JOIN employees te ON te.id=ta.employee_id AND te.company_id=t.company_id WHERE ta.task_id=t.id AND te.manager_id=?)'
          : role === 'client' ? `EXISTS (SELECT 1 FROM client_users cu JOIN projects cp ON cp.client_id=cu.client_id WHERE cp.id=t.project_id AND cu.user_id=?)`
            : role === 'project_manager' ? 'EXISTS (SELECT 1 FROM projects mp WHERE mp.id=t.project_id AND mp.manager_id=?)' : '1=1';
      const taskValues = role === 'company_admin' ? [] : role === 'client' ? [req.user!.id] : [employeeId!];
      const [taskStats] = await pool.execute<RowDataPacket[]>(`SELECT COUNT(*) AS total, COALESCE(SUM(t.status NOT IN ('completed','cancelled')),0) AS open, COALESCE(SUM(t.status='under_review'),0) AS awaitingReview, COALESCE(SUM(t.due_date<CURRENT_DATE AND t.status NOT IN ('completed','cancelled')),0) AS overdue FROM tasks t WHERE t.company_id=? AND ${taskScope}`, [companyId, ...taskValues]);
      data.stats = [
        { label: 'Projects', value: Number(projectStats[0]?.total ?? 0) },
        { label: 'Active projects', value: Number(projectStats[0]?.active ?? 0) },
        { label: role === 'client' ? 'Open items' : 'Open tasks', value: Number(taskStats[0]?.open ?? 0) },
        { label: role === 'team_leader' ? 'Awaiting review' : 'Overdue', value: Number(role === 'team_leader' ? taskStats[0]?.awaitingReview : taskStats[0]?.overdue ?? 0) },
      ];
      const [projects] = await pool.execute<RowDataPacket[]>(`SELECT p.id,p.project_code AS code,p.name,p.status,p.priority,p.start_date AS startDate,p.deadline,p.budget,COUNT(DISTINCT CASE WHEN t.status<>'cancelled' THEN t.id END) AS taskCount,COUNT(DISTINCT CASE WHEN t.status='completed' THEN t.id END) AS completedTasks FROM projects p LEFT JOIN tasks t ON t.project_id=p.id AND t.company_id=p.company_id WHERE p.company_id=? AND ${projectScope} GROUP BY p.id ORDER BY p.deadline IS NULL,p.deadline LIMIT 100`, [companyId, ...scopeValues]);
      data.projects = projects.map((p) => {
        const mapped: Record<string, unknown> = { ...p, progress: Number(p.taskCount) ? Math.round(Number(p.completedTasks) * 100 / Number(p.taskCount)) : 0 };
        if (role === 'employee') delete mapped.budget;
        return mapped;
      });
      const [tasks] = await pool.execute<RowDataPacket[]>(`SELECT t.id,t.project_id AS projectId,t.title,t.status,t.priority,t.due_date AS dueDate,p.name AS projectName FROM tasks t JOIN projects p ON p.id=t.project_id AND p.company_id=t.company_id WHERE t.company_id=? AND ${taskScope} ORDER BY t.due_date IS NULL,t.due_date LIMIT 30`, [companyId, ...taskValues]);
      data.tasks = tasks;
      if (['project_manager','team_leader'].includes(role)) {
        const [milestones] = await pool.execute<RowDataPacket[]>(`SELECT m.id,m.project_id AS projectId,m.name,m.due_date AS dueDate,m.status,p.name AS projectName FROM milestones m JOIN projects p ON p.id=m.project_id WHERE p.company_id=? AND ${projectScope} ORDER BY m.due_date LIMIT 100`, [companyId, ...scopeValues]);
        const [risks] = await pool.execute<RowDataPacket[]>(`SELECT r.id,r.project_id AS projectId,r.title,r.impact,r.status,p.name AS projectName FROM risks r JOIN projects p ON p.id=r.project_id WHERE r.company_id=? AND ${projectScope} ORDER BY r.created_at DESC LIMIT 20`, [companyId, ...scopeValues]);
        const [issues] = await pool.execute<RowDataPacket[]>(`SELECT i.id,i.project_id AS projectId,i.title,i.severity,i.status,p.name AS projectName FROM issues i JOIN projects p ON p.id=i.project_id WHERE i.company_id=? AND ${projectScope} ORDER BY i.created_at DESC LIMIT 20`, [companyId, ...scopeValues]);
        data.milestones = milestones; data.risks = risks; data.issues = issues;
        const [communications] = await pool.execute<RowDataPacket[]>(`SELECT pm.id,pm.project_id AS projectId,pm.body,pm.created_at AS createdAt,u.full_name AS authorName,p.name AS projectName FROM project_messages pm JOIN projects p ON p.id=pm.project_id JOIN users u ON u.id=pm.user_id WHERE pm.company_id=? AND ${projectScope} ORDER BY pm.created_at DESC LIMIT 50`, [companyId, ...scopeValues]);
        data.communications = communications;
        if (role === 'project_manager') {
          const [resources] = await pool.execute<RowDataPacket[]>(`SELECT ra.id,ra.project_id AS projectId,r.name AS resourceName,ra.start_date AS startDate,ra.end_date AS endDate,ra.allocated_hours_per_week AS hours,p.name AS projectName FROM resource_allocations ra JOIN resources r ON r.id=ra.resource_id JOIN projects p ON p.id=ra.project_id WHERE ra.company_id=? AND ${projectScope} ORDER BY ra.start_date DESC LIMIT 100`, [companyId, ...scopeValues]);
          data.resources = resources;
        }
        if (role === 'team_leader') {
          const [approvals] = await pool.execute<RowDataPacket[]>(`SELECT t.id,t.id AS taskId,t.title,t.project_id AS projectId,
            p.name AS projectName,t.status,'task' AS entityType,t.updated_at AS submittedAt
            FROM tasks t JOIN projects p ON p.id=t.project_id AND p.company_id=t.company_id
            WHERE t.company_id=? AND t.status='under_review'
              AND EXISTS (SELECT 1 FROM task_assignees ta JOIN employees e ON e.id=ta.employee_id AND e.company_id=t.company_id
                WHERE ta.task_id=t.id AND e.manager_id=?)
            ORDER BY t.updated_at DESC LIMIT 100`, [companyId, employeeId]);
          data.approvals = approvals;
        }
      }
      if (role === 'team_leader') {
        const [members] = await pool.execute<RowDataPacket[]>('SELECT e.id,ANY_VALUE(u.full_name) AS name,e.designation,COUNT(DISTINCT ta.task_id) AS assignedTasks,COALESCE(SUM(t.status NOT IN (\'completed\',\'cancelled\')),0) AS openTasks FROM employees e JOIN users u ON u.id=e.user_id LEFT JOIN task_assignees ta ON ta.employee_id=e.id LEFT JOIN tasks t ON t.id=ta.task_id AND t.company_id=e.company_id WHERE e.company_id=? AND e.manager_id=? AND e.employment_status <> \'inactive\' GROUP BY e.id ORDER BY name', [companyId, employeeId]);
        data.members = members;
      }
      if (role === 'client') {
        const [milestones] = await pool.execute<RowDataPacket[]>(`SELECT m.id,m.project_id AS projectId,m.name,m.due_date AS dueDate,m.status,p.name AS projectName FROM milestones m JOIN projects p ON p.id=m.project_id WHERE p.company_id=? AND ${projectScope} ORDER BY m.due_date LIMIT 100`, [companyId, ...scopeValues]);
        data.milestones = milestones;
      }
    }
    return res.json({ data });
  } catch (error) { return next(error); }
});

export default router;
