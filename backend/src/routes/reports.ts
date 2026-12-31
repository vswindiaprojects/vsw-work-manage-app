import { Router } from 'express';
import type { Request, Response } from 'express';
import type { RowDataPacket } from 'mysql2';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { authenticate } from '../middleware/auth.js';
import { canAccessProject } from '../services/projectAccess.js';

const router = Router();
router.use(authenticate);
const reportTypes = ['project-performance','project-progress','task-completion','employee-performance','team-performance','resource-utilization','risk-reports','issue-reports','project-budget','time-tracking','overdue-tasks','client-reports'] as const;
type User = { id: number; companyId: number | null; role: string };
type Filters = { from: string | null; to: string | null; projectId: number | null; employeeId: number | null };
const user = (req: Request) => req.user as User;

function scope(req: Request, res: Response) {
  if (!req.user?.companyId || !['company_admin','project_manager','team_leader','employee','client'].includes(req.user.role)) {
    res.status(403).json({ error: 'Reports are not available to this account.' });
    return null;
  }
  return req.user.companyId;
}

function parseFilters(req: Request, res: Response): Filters | null {
  const from = req.query.from ? String(req.query.from) : null;
  const to = req.query.to ? String(req.query.to) : null;
  const projectId = req.query.projectId ? Number(req.query.projectId) : null;
  const employeeId = req.query.employeeId ? Number(req.query.employeeId) : null;
  if (from && !z.iso.date().safeParse(from).success || to && !z.iso.date().safeParse(to).success || from && to && from > to) {
    res.status(400).json({ error: 'Provide a valid report date range.' });
    return null;
  }
  if (projectId !== null && (!Number.isSafeInteger(projectId) || projectId < 1) || employeeId !== null && (!Number.isSafeInteger(employeeId) || employeeId < 1)) {
    res.status(400).json({ error: 'Invalid project or employee filter.' });
    return null;
  }
  return { from, to, projectId, employeeId };
}

async function projectIds(actor: User, companyId: number, requestedProject: number | null) {
  const [rows] = await pool.execute<RowDataPacket[]>('SELECT id FROM projects WHERE company_id=? AND status<>\'cancelled\' ORDER BY name LIMIT 500', [companyId]);
  const ids: number[] = [];
  for (const row of rows) {
    const id = Number(row.id);
    if ((!requestedProject || requestedProject === id) && await canAccessProject(actor, id)) ids.push(id);
  }
  return ids;
}

async function employeeFilter(actor: User, companyId: number, requestedEmployee: number | null) {
  const [rows] = await pool.execute<RowDataPacket[]>('SELECT e.id FROM employees e WHERE e.company_id=? AND e.employment_status<>\'inactive\'', [companyId]);
  const accessible: number[] = [];
  for (const row of rows) {
    const id = Number(row.id);
    let allowed = actor.role === 'company_admin';
    if (actor.role === 'employee') {
      const [own] = await pool.execute<RowDataPacket[]>('SELECT id FROM employees WHERE id=? AND user_id=?', [id, actor.id]);
      allowed = own.length > 0;
    } else if (actor.role === 'team_leader') {
      const [team] = await pool.execute<RowDataPacket[]>('SELECT id FROM employees WHERE id=? AND manager_id=(SELECT id FROM employees WHERE user_id=? AND company_id=?)', [id, actor.id, companyId]);
      const [self] = await pool.execute<RowDataPacket[]>('SELECT id FROM employees WHERE id=? AND user_id=?', [id, actor.id]);
      allowed = team.length > 0 || self.length > 0;
    } else if (actor.role === 'project_manager') {
      const [visible] = await pool.execute<RowDataPacket[]>(`SELECT e.id FROM employees e WHERE e.id=? AND (
        EXISTS(SELECT 1 FROM projects p WHERE p.company_id=e.company_id AND p.manager_id=(SELECT id FROM employees WHERE user_id=? AND company_id=?) AND
          (p.manager_id=e.id OR EXISTS(SELECT 1 FROM project_members pm WHERE pm.project_id=p.id AND pm.employee_id=e.id)))
        OR EXISTS(SELECT 1 FROM project_members mine JOIN employees me ON me.id=mine.employee_id
          JOIN project_members other ON other.project_id=mine.project_id
          WHERE me.user_id=? AND other.employee_id=e.id))`, [id, actor.id, companyId, actor.id]);
      allowed = visible.length > 0;
    }
    if (allowed && (!requestedEmployee || requestedEmployee === id)) accessible.push(id);
  }
  return accessible;
}

function inFilter(column: string, ids: number[]) {
  if (!ids.length) return { sql: '1=0', values: [] as number[] };
  return { sql: `${column} IN (${ids.map(() => '?').join(',')})`, values: ids };
}

router.get('/filters', async (req, res, next) => {
  const companyId = scope(req, res); if (!companyId) return;
  try {
    const ids = await projectIds(user(req), companyId, null);
    const employees = await employeeFilter(user(req), companyId, null);
    const projects = ids.length
      ? (await pool.execute<RowDataPacket[]>(`SELECT id,name FROM projects WHERE company_id=? AND id IN (${ids.map(() => '?').join(',')}) ORDER BY name`, [companyId, ...ids]))[0]
      : [];
    const people = employees.length
      ? (await pool.execute<RowDataPacket[]>(`SELECT e.id,u.full_name AS fullName,e.employee_code AS employeeCode FROM employees e JOIN users u ON u.id=e.user_id WHERE e.company_id=? AND e.id IN (${employees.map(() => '?').join(',')}) ORDER BY u.full_name`, [companyId, ...employees]))[0]
      : [];
    return res.json({ data: { projects, employees: people } });
  } catch (error) { return next(error); }
});

router.get('/:type', async (req, res, next) => {
  const companyId = scope(req, res); if (!companyId) return;
  const type = String(req.params.type) as typeof reportTypes[number];
  if (!reportTypes.includes(type)) return res.status(404).json({ error: 'Report type not found.' });
  if (user(req).role === 'client' && !['project-performance','project-progress','task-completion','client-reports'].includes(type)) {
    return res.status(403).json({ error: 'This report is not available to client accounts.' });
  }
  const filters = parseFilters(req, res); if (!filters) return;
  try {
    const projects = await projectIds(user(req), companyId, filters.projectId);
    if (filters.projectId && !projects.length) return res.status(404).json({ error: 'Project not found or access denied.' });
    const employees = await employeeFilter(user(req), companyId, filters.employeeId);
    if (filters.employeeId && !employees.length) return res.status(404).json({ error: 'Employee not found or access denied.' });
    const projectIn = inFilter('p.id', projects);
    const taskProjectIn = inFilter('t.project_id', projects);
    const employeeIn = inFilter('e.id', employees);
    const budgetProjection = user(req).role === 'client' ? '' : ',p.budget';
    const from = filters.from ?? '1000-01-01';
    const to = filters.to ?? '9999-12-30';
    let rows: RowDataPacket[] = [];

    if (type === 'project-performance' || type === 'project-progress') {
      [rows] = await pool.execute<RowDataPacket[]>(`SELECT p.id AS projectId,p.name AS projectName,p.status,p.priority,p.start_date AS startDate,p.deadline${budgetProjection},
        COUNT(DISTINCT t.id) AS totalTasks,COUNT(DISTINCT CASE WHEN t.status='completed' THEN t.id END) AS completedTasks,
        COUNT(DISTINCT CASE WHEN t.status NOT IN ('completed','cancelled') AND t.due_date<CURRENT_DATE THEN t.id END) AS overdueTasks,
        ROUND(100*COUNT(DISTINCT CASE WHEN t.status='completed' THEN t.id END)/NULLIF(COUNT(DISTINCT CASE WHEN t.status<>'cancelled' THEN t.id END),0),1) AS progressPercent
        FROM projects p LEFT JOIN tasks t ON t.project_id=p.id AND t.company_id=p.company_id
          AND (t.created_at BETWEEN ? AND DATE_ADD(?,INTERVAL 1 DAY))
        WHERE p.company_id=? AND ${projectIn.sql} GROUP BY p.id ORDER BY p.deadline IS NULL,p.deadline,p.name`, [from,to,companyId,...projectIn.values]);
    } else if (type === 'task-completion' || type === 'overdue-tasks') {
      const taskDateCondition = type === 'overdue-tasks' ? 't.due_date BETWEEN ? AND ?' : 't.created_at BETWEEN ? AND DATE_ADD(?,INTERVAL 1 DAY)';
      const overdueCondition = type === 'overdue-tasks' ? " AND t.due_date<CURRENT_DATE AND t.status NOT IN ('completed','cancelled')" : '';
      const assigneeColumn = user(req).role === 'client' ? "'' AS assignees" : "GROUP_CONCAT(DISTINCT u.full_name ORDER BY u.full_name SEPARATOR ', ') AS assignees";
      [rows] = await pool.execute<RowDataPacket[]>(`SELECT t.id AS taskId,t.title AS taskTitle,t.status,t.priority,t.start_date AS startDate,t.due_date AS dueDate,
        t.completed_at AS completedAt,ANY_VALUE(p.id) AS projectId,ANY_VALUE(p.name) AS projectName,${assigneeColumn}
        FROM tasks t JOIN projects p ON p.id=t.project_id LEFT JOIN task_assignees ta ON ta.task_id=t.id
        LEFT JOIN employees e ON e.id=ta.employee_id LEFT JOIN users u ON u.id=e.user_id
        WHERE t.company_id=? AND ${taskProjectIn.sql} AND ${taskDateCondition}${overdueCondition}
        ${filters.employeeId ? `AND EXISTS(SELECT 1 FROM task_assignees filter_ta WHERE filter_ta.task_id=t.id AND filter_ta.employee_id IN (${employees.map(() => '?').join(',')}))` : ''}
        GROUP BY t.id ORDER BY t.due_date IS NULL,t.due_date,t.title LIMIT 1000`,
      [companyId,...taskProjectIn.values,from,to,...(filters.employeeId ? employees : [])]);
    } else if (type === 'employee-performance' || type === 'team-performance' || type === 'resource-utilization') {
      [rows] = await pool.execute<RowDataPacket[]>(`SELECT e.id AS employeeId,u.full_name AS employeeName,e.employee_code AS employeeCode,d.name AS department,
        COUNT(DISTINCT CASE WHEN t.status NOT IN ('cancelled') THEN t.id END) AS assignedTasks,
        COUNT(DISTINCT CASE WHEN t.status='completed' THEN t.id END) AS completedTasks,
        COUNT(DISTINCT CASE WHEN t.status NOT IN ('completed','cancelled') AND t.due_date<CURRENT_DATE THEN t.id END) AS overdueTasks,
        COALESCE(c.weekly_capacity_hours,40) AS weeklyCapacityHours,
        COALESCE((SELECT SUM(ra.allocated_hours_per_week) FROM resources r JOIN resource_allocations ra ON ra.resource_id=r.id
          WHERE r.employee_id=e.id AND ra.project_id IN (${projects.length ? projects.map(() => '?').join(',') : 'NULL'})
            AND ra.start_date<=CURRENT_DATE AND ra.end_date>=CURRENT_DATE),0) AS allocatedHours,
        COALESCE((SELECT SUM(te.duration_minutes) FROM time_entries te WHERE te.employee_id=e.id
          AND te.started_at BETWEEN ? AND DATE_ADD(?,INTERVAL 1 DAY) AND te.status<>'rejected'
          AND EXISTS(SELECT 1 FROM tasks tt WHERE tt.id=te.task_id AND tt.project_id IN (${projects.length ? projects.map(() => '?').join(',') : 'NULL'}))),0) AS trackedMinutes
        FROM employees e JOIN users u ON u.id=e.user_id LEFT JOIN departments d ON d.id=e.department_id
        LEFT JOIN employee_resource_capacity c ON c.employee_id=e.id
        LEFT JOIN task_assignees ta ON ta.employee_id=e.id LEFT JOIN tasks t ON t.id=ta.task_id
          AND t.project_id IN (${projects.length ? projects.map(() => '?').join(',') : 'NULL'}) AND t.created_at BETWEEN ? AND DATE_ADD(?,INTERVAL 1 DAY)
        WHERE e.company_id=? AND ${employeeIn.sql} GROUP BY e.id, u.full_name, e.employee_code, d.name, c.weekly_capacity_hours ORDER BY assignedTasks DESC, u.full_name`,
      [...projects,from,to,...projects,...projects,from,to,companyId,...employeeIn.values]);
      rows = rows.map((row) => ({ ...row, utilizationPercent: Number(row.weeklyCapacityHours) ? Math.round(Number(row.allocatedHours) * 100 / Number(row.weeklyCapacityHours)) : 0, overAllocated: Number(row.allocatedHours) > Number(row.weeklyCapacityHours) }));
    } else if (type === 'risk-reports') {
      [rows] = await pool.execute<RowDataPacket[]>(`SELECT r.id AS riskId,r.title,r.category,r.probability,r.impact,r.severity,r.status,r.due_date AS dueDate,
        e.id AS employeeId,u.full_name AS ownerName,p.id AS projectId,p.name AS projectName,r.updated_at AS updatedAt
        FROM risks r JOIN projects p ON p.id=r.project_id LEFT JOIN employees e ON e.id=r.owner_id LEFT JOIN users u ON u.id=e.user_id
        WHERE r.company_id=? AND ${projectIn.sql} AND r.updated_at BETWEEN ? AND DATE_ADD(?,INTERVAL 1 DAY)
        ${filters.employeeId ? `AND r.owner_id IN (${employees.map(() => '?').join(',')})` : ''}
        ORDER BY FIELD(r.severity,'critical','high','medium','low'),r.due_date LIMIT 1000`,
      [companyId,...projectIn.values,from,to,...(filters.employeeId ? employees : [])]);
    } else if (type === 'issue-reports') {
      [rows] = await pool.execute<RowDataPacket[]>(`SELECT i.id AS issueId,i.title,i.priority,i.severity,i.status,i.due_date AS dueDate,i.resolution,
        e.id AS employeeId,u.full_name AS ownerName,p.id AS projectId,p.name AS projectName,i.updated_at AS updatedAt
        FROM issues i JOIN projects p ON p.id=i.project_id LEFT JOIN employees e ON e.id=i.owner_id LEFT JOIN users u ON u.id=e.user_id
        WHERE i.company_id=? AND ${projectIn.sql} AND i.updated_at BETWEEN ? AND DATE_ADD(?,INTERVAL 1 DAY)
        ${filters.employeeId ? `AND i.owner_id IN (${employees.map(() => '?').join(',')})` : ''}
        ORDER BY FIELD(i.priority,'urgent','high','medium','low'),i.due_date LIMIT 1000`,
      [companyId,...projectIn.values,from,to,...(filters.employeeId ? employees : [])]);
    } else if (type === 'project-budget') {
      [rows] = await pool.execute<RowDataPacket[]>(`SELECT p.id AS projectId,p.name AS projectName,p.status,p.budget,
        COALESCE(SUM(te.duration_minutes),0) AS trackedMinutes,p.deadline
        FROM projects p LEFT JOIN tasks t ON t.project_id=p.id LEFT JOIN time_entries te ON te.task_id=t.id AND te.status<>'rejected'
          AND te.started_at BETWEEN ? AND DATE_ADD(?,INTERVAL 1 DAY)
        WHERE p.company_id=? AND ${projectIn.sql} GROUP BY p.id ORDER BY p.name`, [from,to,companyId,...projectIn.values]);
    } else if (type === 'time-tracking') {
      [rows] = await pool.execute<RowDataPacket[]>(`SELECT te.id AS timeEntryId,u.full_name AS employeeName,e.id AS employeeId,t.id AS taskId,t.title AS taskTitle,
        p.id AS projectId,p.name AS projectName,te.started_at AS startedAt,te.ended_at AS endedAt,te.duration_minutes AS durationMinutes,te.billable,te.status
        FROM time_entries te JOIN employees e ON e.id=te.employee_id JOIN users u ON u.id=e.user_id
        JOIN tasks t ON t.id=te.task_id JOIN projects p ON p.id=t.project_id
        WHERE te.company_id=? AND te.started_at BETWEEN ? AND DATE_ADD(?,INTERVAL 1 DAY)
        AND ${employeeIn.sql} AND p.id IN (${projects.length ? projects.map(() => '?').join(',') : 'NULL'})
        ORDER BY te.started_at DESC LIMIT 1000`, [companyId,from,to,...employeeIn.values,...projects]);
    } else {
      [rows] = await pool.execute<RowDataPacket[]>(`SELECT p.id AS projectId,p.name AS projectName,p.status,p.deadline${budgetProjection},ANY_VALUE(c.name) AS clientName,
        COUNT(DISTINCT t.id) AS totalTasks,COUNT(DISTINCT CASE WHEN t.status='completed' THEN t.id END) AS completedTasks
        FROM projects p LEFT JOIN clients c ON c.id=p.client_id AND c.company_id=p.company_id
        LEFT JOIN tasks t ON t.project_id=p.id AND t.company_id=p.company_id
        WHERE p.company_id=? AND ${projectIn.sql} AND p.updated_at BETWEEN ? AND DATE_ADD(?,INTERVAL 1 DAY)
        GROUP BY p.id ORDER BY p.name`, [companyId,...projectIn.values,from,to]);
    }
    const summary = { count: rows.length, completed: rows.filter((row) => row.status === 'completed').length, overdue: rows.filter((row) => row.dueDate && String(row.dueDate).slice(0,10) < new Date().toISOString().slice(0,10) && !['completed','cancelled'].includes(String(row.status))).length };
    return res.json({ data: { type, filters, rows, summary } });
  } catch (error) { return next(error); }
});

export default router;
