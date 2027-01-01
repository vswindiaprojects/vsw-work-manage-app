import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import type { Request, Response } from 'express';
import type { RowDataPacket } from 'mysql2';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();
router.use(authenticate);
const input = z.object({
  fullName: z.string().trim().min(2).max(160),
  email: z.email().max(254),
  password: z.string().min(12).max(200),
  phone: z.string().trim().max(32).nullable().optional(),
  department: z.string().trim().max(120).nullable().optional(),
  designation: z.string().trim().max(120).default(''),
  joinedOn: z.iso.date().nullable().optional(),
});
const employeePatch = z.object({
  fullName: z.string().trim().min(2).max(160).optional(),
  phone: z.string().trim().max(32).nullable().optional(),
  department: z.string().trim().max(120).nullable().optional(),
  designation: z.string().trim().max(120).optional(),
  joinedOn: z.iso.date().nullable().optional(),
  employmentStatus: z.enum(['active', 'on_leave', 'inactive']).optional(),
});

function companyId(req: Request, res: Response) {
  if (req.user?.role !== 'company_admin' || !req.user.companyId) {
    res.status(403).json({ error: 'Only company administrators can manage employees.' });
    return null;
  }
  return req.user.companyId;
}

function readCompany(req: Request, res: Response) {
  if (!['company_admin', 'project_manager', 'team_leader'].includes(req.user?.role ?? '') || !req.user?.companyId) {
    res.status(403).json({ error: 'Employee directory is not available to your account.' });
    return null;
  }
  return req.user.companyId;
}

router.get('/', async (req, res, next) => {
  const company = readCompany(req, res); if (!company) return;
  const search = String(req.query.q ?? '').trim().slice(0, 120);
  try {
    let searchSql = '';
    const searchValues: any[] = [];
    if (search) { searchSql = ' AND (u.full_name LIKE ? OR u.email LIKE ? OR e.employee_code LIKE ? OR e.designation LIKE ?)'; searchValues.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`); }
    const role = req.user!.role;
    if (role === 'company_admin') {
      const [rows] = await pool.execute<RowDataPacket[]>(`SELECT e.id, e.employee_code AS employeeCode, e.designation, e.phone, e.joined_on AS joinedOn, e.employment_status AS employmentStatus, u.full_name AS fullName, u.email, u.status AS accountStatus, d.name AS department FROM employees e JOIN users u ON u.id=e.user_id LEFT JOIN departments d ON d.id=e.department_id AND d.company_id=e.company_id WHERE e.company_id=?${searchSql} ORDER BY e.id ASC LIMIT 500`, [company, ...searchValues]);
      return res.json({ data: rows });
    }
    let scopeSql = '';
    const scopeValues: any[] = [];
    if (role === 'project_manager') scopeSql = " AND e.employment_status <> 'inactive'";
    if (role === 'team_leader') {
      scopeSql = ' AND e.manager_id=(SELECT me.id FROM employees me WHERE me.user_id=? AND me.company_id=e.company_id)';
      scopeValues.push(req.user!.id);
    }
    const [rows] = await pool.execute<RowDataPacket[]>(`SELECT e.id, e.employee_code AS employeeCode, e.designation, e.phone, e.joined_on AS joinedOn, e.employment_status AS employmentStatus, u.full_name AS fullName, u.email, d.name AS department FROM employees e JOIN users u ON u.id=e.user_id LEFT JOIN departments d ON d.id=e.department_id AND d.company_id=e.company_id WHERE e.company_id=?${scopeSql}${searchSql} ORDER BY e.id ASC LIMIT 500`, [company, ...scopeValues, ...searchValues]);
    return res.json({ data: rows });
  } catch (error) { return next(error); }
});

router.get('/:id/projects', async (req, res, next) => {
  const company = readCompany(req, res); if (!company) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid employee id.' });
  try {
    const [employeeRows] = await pool.execute<RowDataPacket[]>(`SELECT e.id, e.employee_code AS employeeCode, e.designation,
        e.employment_status AS employmentStatus, u.full_name AS fullName, u.email, d.name AS department
      FROM employees e
      JOIN users u ON u.id=e.user_id AND u.company_id=e.company_id
      LEFT JOIN departments d ON d.id=e.department_id AND d.company_id=e.company_id
      WHERE e.id=? AND e.company_id=? LIMIT 1`, [id, company]);
    if (!employeeRows[0]) return res.status(404).json({ error: 'Employee not found.' });
    const role = req.user!.role;
    if (role === 'team_leader') {
      const [leaderRows] = await pool.execute<RowDataPacket[]>('SELECT id FROM employees WHERE user_id=? AND company_id=? LIMIT 1', [req.user!.id, company]);
      if (!leaderRows[0]) return res.status(403).json({ error: 'Active team leader profile required.' });
      const [reportRows] = await pool.execute<RowDataPacket[]>('SELECT id FROM employees WHERE id=? AND company_id=? AND manager_id=? LIMIT 1', [id, company, leaderRows[0].id]);
      if (!reportRows.length) return res.status(403).json({ error: 'You can only view projects for your direct team members.' });
    }

    const filters = ['p.company_id=?', `(p.manager_id=? OR EXISTS (SELECT 1 FROM project_members pmt WHERE pmt.project_id=p.id AND pmt.employee_id=?) OR EXISTS (SELECT 1 FROM tasks tx JOIN task_assignees ta ON ta.task_id=tx.id WHERE tx.project_id=p.id AND ta.employee_id=?))`];
    const values: any[] = [id, id, company, id, id, id];
    if (role === 'project_manager') {
      filters.push('p.manager_id=(SELECT me.id FROM employees me WHERE me.user_id=? AND me.company_id=p.company_id)');
      values.push(req.user!.id);
    }
    if (role === 'team_leader') {
      filters.push('EXISTS (SELECT 1 FROM project_members pmv JOIN employees te ON te.id=pmv.employee_id AND te.company_id=p.company_id WHERE pmv.project_id=p.id AND te.manager_id=(SELECT me.id FROM employees me WHERE me.user_id=? AND me.company_id=p.company_id))');
      values.push(req.user!.id);
    }
    const [projectRows] = await pool.execute<RowDataPacket[]>(`SELECT p.id, p.project_code AS code, p.name, p.description, p.status, p.priority,
        DATE_FORMAT(p.start_date, '%Y-%m-%d') AS startDate, DATE_FORMAT(p.deadline, '%Y-%m-%d') AS deadline, p.budget,
        CASE WHEN p.manager_id=? THEN 1 ELSE 0 END AS isManager,
        ANY_VALUE(c.name) AS clientName, ANY_VALUE(mu.full_name) AS managerName,
        COUNT(DISTINCT t.id) AS taskCount, COUNT(DISTINCT CASE WHEN t.status='completed' THEN t.id END) AS completedTasks,
        (SELECT COUNT(*) FROM project_members pmc WHERE pmc.project_id=p.id) AS teamSize,
        COALESCE(MAX(mine.assignedTaskCount),0) AS assignedTaskCount,
        COALESCE(MAX(mine.completedAssignedTasks),0) AS completedAssignedTasks,
        COALESCE(MAX(mine.openAssignedTasks),0) AS openAssignedTasks,
        COALESCE(MAX(mine.overdueAssignedTasks),0) AS overdueAssignedTasks
      FROM projects p
      LEFT JOIN clients c ON c.id=p.client_id AND c.company_id=p.company_id
      LEFT JOIN employees mgr ON mgr.id=p.manager_id AND mgr.company_id=p.company_id
      LEFT JOIN users mu ON mu.id=mgr.user_id AND mu.company_id=mgr.company_id
      LEFT JOIN tasks t ON t.project_id=p.id AND t.company_id=p.company_id
      LEFT JOIN (SELECT t2.project_id,
          SUM(t2.status <> 'cancelled') AS assignedTaskCount,
          SUM(t2.status='completed') AS completedAssignedTasks,
          SUM(t2.status NOT IN ('completed','cancelled')) AS openAssignedTasks,
          SUM(t2.status NOT IN ('completed','cancelled') AND t2.due_date IS NOT NULL AND t2.due_date < CURRENT_DATE) AS overdueAssignedTasks
        FROM tasks t2 JOIN task_assignees ta2 ON ta2.task_id=t2.id
        WHERE ta2.employee_id=? GROUP BY t2.project_id) mine ON mine.project_id=p.id
      WHERE ${filters.join(' AND ')}
      GROUP BY p.id
      ORDER BY p.project_code IS NULL, p.project_code ASC, p.id ASC LIMIT 500`, values);

    const projects = projectRows.map((row) => {
      const taskCount = Number(row.taskCount ?? 0) || 0;
      const completedTasks = Number(row.completedTasks ?? 0) || 0;
      const assignedTaskCount = Number(row.assignedTaskCount ?? 0) || 0;
      const completedAssignedTasks = Number(row.completedAssignedTasks ?? 0) || 0;
      return {
        ...row,
        id: Number(row.id),
        budget: row.budget === null || row.budget === undefined ? null : Number(row.budget),
        isManager: Boolean(Number(row.isManager)),
        taskCount, completedTasks,
        teamSize: Number(row.teamSize ?? 0) || 0,
        progress: taskCount ? Math.round(completedTasks / taskCount * 100) : 0,
        assignedTaskCount, completedAssignedTasks,
        openAssignedTasks: Number(row.openAssignedTasks ?? 0) || 0,
        overdueAssignedTasks: Number(row.overdueAssignedTasks ?? 0) || 0,
        assignedProgress: assignedTaskCount ? Math.round(completedAssignedTasks / assignedTaskCount * 100) : 0,
      };
    });

    const employee = employeeRows[0];
    return res.json({
      data: {
        employee: {
          id: Number(employee.id), employeeCode: employee.employeeCode, designation: employee.designation,
          employmentStatus: employee.employmentStatus, fullName: employee.fullName, email: employee.email,
          department: employee.department ?? null,
        },
        projects,
      },
    });
  } catch (error) { return next(error); }
});

router.post('/', async (req, res, next) => {
  const company = companyId(req, res); if (!company) return;
  const parsed = input.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Check employee details and use a password of at least 12 characters.', fields: parsed.error.flatten().fieldErrors });
  const data = parsed.data; const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const email = data.email.toLowerCase();
    const [existing] = await connection.execute<RowDataPacket[]>('SELECT id FROM users WHERE email=? LIMIT 1', [email]);
    if (existing.length) { await connection.rollback(); return res.status(409).json({ error: 'An account already exists for this email.' }); }
    let departmentId: number | null = null;
    if (data.department?.trim()) {
      const [department] = await connection.execute<any>('INSERT INTO departments (company_id, name) VALUES (?, ?) ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id)', [company, data.department.trim()]);
      departmentId = Number(department.insertId);
    }
    const code = `EMP-${new Date().getFullYear()}-${randomBytes(3).toString('hex').toUpperCase()}`;
    const hash = await bcrypt.hash(data.password, 12);
    const [user] = await connection.execute<any>("INSERT INTO users (company_id, email, password_hash, full_name, role) VALUES (?, ?, ?, ?, 'employee')", [company, email, hash, data.fullName]);
    const [employee] = await connection.execute<any>('INSERT INTO employees (company_id, user_id, department_id, employee_code, designation, phone, joined_on) VALUES (?, ?, ?, ?, ?, ?, ?)', [company, user.insertId, departmentId, code, data.designation, data.phone ?? null, data.joinedOn ?? null]);
    const balanceYear = new Date().getFullYear();
    for (const [leaveType, days] of [['paid', 12], ['sick', 10], ['personal', 5], ['unpaid', 0], ['other', 0]] as const) {
      await connection.execute('INSERT INTO leave_balances (company_id, employee_id, leave_type, balance_year, entitled_days) VALUES (?, ?, ?, ?, ?)', [company, employee.insertId, leaveType, balanceYear, days]);
    }
    await connection.execute('INSERT INTO activity_logs (company_id, actor_user_id, entity_type, entity_id, action, after_json) VALUES (?, ?, ?, ?, ?, ?)', [company, req.user!.id, 'employee', employee.insertId, 'created', JSON.stringify({ email, department: data.department, designation: data.designation })]);
    await connection.commit();
    return res.status(201).json({ data: { id: employee.insertId, employeeCode: code, fullName: data.fullName, email, phone: data.phone ?? null, department: data.department ?? null, designation: data.designation, joinedOn: data.joinedOn ?? null, employmentStatus: 'active', accountStatus: 'active' } });
  } catch (error) { await connection.rollback(); return next(error); }
  finally { connection.release(); }
});

router.patch('/:id', async (req, res, next) => {
  const company = companyId(req, res); if (!company) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid employee id.' });
  const parsed = employeePatch.safeParse(req.body);
  if (!parsed.success || !Object.keys(parsed.data ?? {}).length) return res.status(400).json({ error: 'Provide valid employee fields to update.' });
  const data = parsed.data; const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute<RowDataPacket[]>('SELECT e.id, e.user_id AS userId, e.department_id AS departmentId FROM employees e WHERE e.id=? AND e.company_id=? FOR UPDATE', [id, company]);
    if (!rows[0]) { await connection.rollback(); return res.status(404).json({ error: 'Employee not found.' }); }
    let departmentId = rows[0].departmentId as number | null;
    if (data.department !== undefined) {
      if (data.department) {
        const [department] = await connection.execute<any>('INSERT INTO departments (company_id, name) VALUES (?, ?) ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id)', [company, data.department.trim()]);
        departmentId = Number(department.insertId);
      } else departmentId = null;
    }
    if (data.fullName !== undefined) await connection.execute('UPDATE users SET full_name=? WHERE id=? AND company_id=?', [data.fullName, rows[0].userId, company]);
    const employeeFields: Record<string, string> = { designation: 'designation', phone: 'phone', joinedOn: 'joined_on', employmentStatus: 'employment_status' };
    const entries = Object.entries(data).filter(([key]) => key in employeeFields);
    const assignments = entries.map(([key]) => `${employeeFields[key]}=?`); const values: any[] = entries.map(([, value]) => value);
    if (data.department !== undefined) { assignments.push('department_id=?'); values.push(departmentId); }
    if (data.employmentStatus === 'inactive') await connection.execute("UPDATE users SET status='disabled' WHERE id=? AND company_id=?", [rows[0].userId, company]);
    if (data.employmentStatus === 'active') await connection.execute("UPDATE users SET status='active' WHERE id=? AND company_id=?", [rows[0].userId, company]);
    if (assignments.length) await connection.execute(`UPDATE employees SET ${assignments.join(', ')} WHERE id=? AND company_id=?`, [...values, id, company]);
    await connection.execute('INSERT INTO activity_logs (company_id, actor_user_id, entity_type, entity_id, action, after_json) VALUES (?, ?, ?, ?, ?, ?)', [company, req.user!.id, 'employee', id, 'updated', JSON.stringify(data)]);
    await connection.commit();
    return res.json({ data: { id, ...data } });
  } catch (error) { await connection.rollback(); return next(error); }
  finally { connection.release(); }
});

export default router;
