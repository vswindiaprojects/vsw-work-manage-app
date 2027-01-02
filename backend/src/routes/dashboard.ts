import { Router } from 'express';
import type { RowDataPacket } from 'mysql2';
import { pool } from '../db/pool.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();
const palette = ['violet', 'peach', 'blue', 'green'];
const number = (value: unknown) => Number(value ?? 0);
const date = (value: unknown) => value instanceof Date ? value.toISOString().slice(0, 10) : value ? String(value).slice(0, 10) : '';
const label = (status: string) => ({ in_progress: 'In progress', under_review: 'In review', todo: 'To do' }[status] ?? status.replaceAll('_', ' '));

function localDate(now: Date, timezone: string) {
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now).map((part) => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

function weekStartDate(today: string) {
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

async function attendanceTimezone(companyId: number) {
  try {
    const [rows] = await pool.execute<RowDataPacket[]>('SELECT timezone FROM attendance_settings WHERE company_id=?', [companyId]);
    const timezone = typeof rows[0]?.timezone === 'string' ? rows[0].timezone.trim() : '';
    if (timezone) {
      try { new Intl.DateTimeFormat('en', { timeZone: timezone }); return timezone; } catch { /* use default */ }
    }
  } catch { /* use default */ }
  return 'Asia/Kolkata';
}

router.get('/summary', authenticate, async (req, res, next) => {
  try {
    if (!['super_admin', 'company_admin'].includes(req.user!.role)) {
      return res.status(403).json({ error: 'This dashboard is available to workspace administrators.' });
    }
    const allCompanies = req.user?.role === 'super_admin';
    const timezone = allCompanies ? 'UTC' : await attendanceTimezone(req.user!.companyId!);
    const today = localDate(new Date(), timezone);
    const weekStart = weekStartDate(today);
    const params = allCompanies ? [] : [req.user!.companyId!];
    const [clients, employees, projects, tasks, overdue, present, projectTrend, taskTrend, dayProjectTrend, dayTaskTrend, projectRows, recentTasks, workload] = await Promise.all([
      pool.execute<RowDataPacket[]>(`SELECT COUNT(*) AS total FROM clients WHERE ${allCompanies ? '1=1' : 'company_id = ?'} AND status = 'active'`, params),
      pool.execute<RowDataPacket[]>(`SELECT COUNT(*) AS total FROM employees WHERE ${allCompanies ? '1=1' : 'company_id = ?'} AND employment_status = 'active'`, params),
      pool.execute<RowDataPacket[]>(`SELECT COUNT(*) AS total FROM projects WHERE ${allCompanies ? '1=1' : 'company_id = ?'} AND status = 'active'`, params),
      pool.execute<RowDataPacket[]>(`SELECT COUNT(*) AS total FROM tasks WHERE ${allCompanies ? '1=1' : 'company_id = ?'} AND status NOT IN ('completed','cancelled')`, params),
      pool.execute<RowDataPacket[]>(`SELECT COUNT(*) AS total FROM tasks WHERE ${allCompanies ? '1=1' : 'company_id = ?'} AND due_date < ? AND status NOT IN ('completed','cancelled')`, [...params, today]),
      pool.execute<RowDataPacket[]>(`SELECT COUNT(DISTINCT employee_id) AS total FROM attendance WHERE ${allCompanies ? '1=1' : 'company_id = ?'} AND work_date = ? AND status IN ('present','half_day')`, [...params, today]),
      pool.execute<RowDataPacket[]>(`SELECT DATE_FORMAT(created_at, '%Y-%m') AS month_key, COUNT(*) AS total FROM projects WHERE ${allCompanies ? '1=1' : 'company_id = ?'} AND created_at >= DATE_SUB(CURDATE(), INTERVAL 11 MONTH) GROUP BY month_key ORDER BY month_key`, params),
      pool.execute<RowDataPacket[]>(`SELECT DATE_FORMAT(completed_at, '%Y-%m') AS month_key, COUNT(*) AS total FROM tasks WHERE ${allCompanies ? '1=1' : 'company_id = ?'} AND completed_at IS NOT NULL AND completed_at >= DATE_SUB(CURDATE(), INTERVAL 11 MONTH) GROUP BY month_key ORDER BY month_key`, params),
      pool.execute<RowDataPacket[]>(`SELECT DATE_FORMAT(created_at, '%d') AS day_key, COUNT(*) AS total FROM projects WHERE ${allCompanies ? '1=1' : 'company_id = ?'} AND created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01') GROUP BY day_key`, params),
      pool.execute<RowDataPacket[]>(`SELECT DATE_FORMAT(completed_at, '%d') AS day_key, COUNT(*) AS total FROM tasks WHERE ${allCompanies ? '1=1' : 'company_id = ?'} AND completed_at IS NOT NULL AND completed_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01') GROUP BY day_key`, params),
      pool.execute<RowDataPacket[]>(`SELECT p.id, p.project_code, COALESCE(SUM(t.status='completed'),0) AS done_tasks FROM projects p LEFT JOIN tasks t ON t.project_id=p.id AND t.company_id=p.company_id WHERE ${allCompanies ? '1=1' : 'p.company_id = ?'} GROUP BY p.id, p.project_code, p.name ORDER BY p.project_code IS NULL, p.project_code ASC, p.id ASC`, params),
      pool.execute<RowDataPacket[]>(`SELECT t.id, t.project_id, t.title, t.status, t.priority, t.due_date, p.name AS project_name, u.full_name AS assignee_name FROM tasks t JOIN projects p ON p.id=t.project_id LEFT JOIN (SELECT task_id, MIN(employee_id) AS employee_id FROM task_assignees GROUP BY task_id) ta ON ta.task_id=t.id LEFT JOIN employees e ON e.id=ta.employee_id LEFT JOIN users u ON u.id=e.user_id WHERE ${allCompanies ? '1=1' : 't.company_id = ?'} AND t.status NOT IN ('completed','cancelled') ORDER BY t.id ASC LIMIT 8`, params),
      pool.execute<RowDataPacket[]>(`SELECT e.id AS employee_id, u.full_name, e.designation, COUNT(t.id) AS task_count, SUM(t.status='completed') AS completed_count FROM employees e JOIN users u ON u.id=e.user_id LEFT JOIN task_assignees ta ON ta.employee_id=e.id AND ta.assigned_at >= ? LEFT JOIN tasks t ON t.id=ta.task_id AND t.company_id=e.company_id AND t.status NOT IN ('cancelled') WHERE ${allCompanies ? '1=1' : 'e.company_id = ?'} AND e.employment_status='active' GROUP BY e.id, u.full_name, e.designation ORDER BY task_count DESC, u.full_name ASC`, allCompanies ? [weekStart] : [weekStart, req.user!.companyId!]),
    ]);
    const count = (result: any) => number(result[0][0]?.total);
    const activeEmployees = count(employees);
    const presentToday = count(present);
    const projectTrendRows = projectTrend[0] as RowDataPacket[];
    const taskTrendRows = taskTrend[0] as RowDataPacket[];
    const trendMap = new Map<string, { projects: number; tasks: number }>();
    for (const row of projectTrendRows) trendMap.set(row.month_key, { projects: number(row.total), tasks: 0 });
    for (const row of taskTrendRows) {
      const prev = trendMap.get(row.month_key);
      trendMap.set(row.month_key, { projects: prev?.projects ?? 0, tasks: number(row.total) });
    }
    const year = Number(today.slice(0, 4));
    const fullYearTrend = Array.from({ length: 12 }, (_, i) => {
      const key = `${year}-${String(i + 1).padStart(2, '0')}`;
      const values = trendMap.get(key) ?? { projects: 0, tasks: 0 };
      return { month: new Date(`${key}-01T00:00:00Z`).toLocaleString('en', { month: 'short', timeZone: 'UTC' }), projects: values.projects, tasks: values.tasks };
    });
    const daysInMonth = new Date(Date.UTC(year, Number(today.slice(5, 7)), 0)).getUTCDate();
    const dayProjMap = new Map<string, number>();
    const dayTaskMap = new Map<string, number>();
    for (const row of dayProjectTrend[0] as RowDataPacket[]) dayProjMap.set(String(Number(row.day_key)), number(row.total));
    for (const row of dayTaskTrend[0] as RowDataPacket[]) dayTaskMap.set(String(Number(row.day_key)), number(row.total));
    const dailyTrend = Array.from({ length: daysInMonth }, (_, i) => {
      const day = String(i + 1);
      return { month: day, projects: dayProjMap.get(day) ?? 0, tasks: dayTaskMap.get(day) ?? 0 };
    });
    let runningProjects = 0, runningTasks = 0;
    const projectCumulative = (projectRows[0] as RowDataPacket[]).map((row) => {
      runningProjects += 1;
      runningTasks += number(row.done_tasks);
      return { month: String(row.project_code ?? `P-${row.id}`), projects: runningProjects, tasks: runningTasks };
    });
    const taskRows = recentTasks[0] as RowDataPacket[];
    const workloadRows = workload[0] as RowDataPacket[];
    const initial = (name: string) => name.split(/\s+/).slice(0, 2).map((part) => part[0] ?? '').join('').toUpperCase();
    return res.json({ data: {
      clients: count(clients), employees: activeEmployees, activeProjects: count(projects), pendingTasks: count(tasks),
      overdueTasks: count(overdue), presentToday,
      attendanceRate: activeEmployees ? Math.round((presentToday / activeEmployees) * 100) : 0,
      projectTrend: fullYearTrend,
      dailyTrend,
      projectCumulative,
      tasks: taskRows.map((row, index) => ({ id: number(row.id), projectId: number(row.project_id), title: row.title, project: row.project_name, assignee: row.assignee_name ?? 'Unassigned', initials: initial(row.assignee_name ?? 'Unassigned'), color: palette[index % palette.length], due: date(row.due_date) || 'No date', priority: row.priority[0].toUpperCase() + row.priority.slice(1), status: label(row.status), statusKey: String(row.status) })),
      workload: workloadRows.map((row, index) => ({ id: number(row.employee_id), name: row.full_name, initials: initial(row.full_name), role: row.designation || 'Team member', done: number(row.completed_count), total: Math.max(1, number(row.task_count)), color: palette[index % palette.length] })),
    } });
  } catch (error) { return next(error); }
});

export default router;
