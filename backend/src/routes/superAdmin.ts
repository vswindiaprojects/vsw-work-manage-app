import { Router } from 'express';
import type { Request, Response } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();
router.use(authenticate);
router.use((req, res, next) => {
  if (req.user?.role !== 'super_admin') return res.status(403).json({ error: 'Super administrator access required.' });
  return next();
});

router.get('/overview', async (_req, res, next) => {
  try {
    const [rows] = await pool.execute<RowDataPacket[]>(`SELECT
      (SELECT COUNT(*) FROM companies) AS companies,
      (SELECT COUNT(*) FROM companies WHERE status='active') AS activeCompanies,
      (SELECT COUNT(*) FROM users) AS users,
      (SELECT COUNT(*) FROM users WHERE status='active') AS activeUsers,
      (SELECT COUNT(*) FROM projects) AS projects,
      (SELECT COUNT(*) FROM projects WHERE status='active') AS activeProjects,
      (SELECT COUNT(*) FROM tasks WHERE status NOT IN ('completed','cancelled')) AS openTasks`);
    return res.json({ data: rows[0] });
  } catch (error) { return next(error); }
});

router.get('/users', async (req, res, next) => {
  const search = String(req.query.q ?? '').trim().slice(0, 120);
  const role = ['super_admin', 'company_admin', 'project_manager', 'team_leader', 'employee', 'client'].includes(String(req.query.role))
    ? String(req.query.role) : null;
  const filters: string[] = [];
  const values: (string | number)[] = [];
  if (search) { filters.push('(u.full_name LIKE ? OR u.email LIKE ? OR c.name LIKE ?)'); values.push(`%${search}%`, `%${search}%`, `%${search}%`); }
  if (role) { filters.push('u.role=?'); values.push(role); }
  try {
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT u.id,u.full_name AS name,u.email,u.role,u.status,u.company_id AS companyId,
        c.name AS companyName,u.last_login_at AS lastLoginAt,u.created_at AS createdAt
       FROM users u LEFT JOIN companies c ON c.id=u.company_id
       ${filters.length ? `WHERE ${filters.join(' AND ')}` : ''}
       ORDER BY u.created_at DESC LIMIT 300`,
      values,
    );
    return res.json({ data: rows });
  } catch (error) { return next(error); }
});

router.patch('/users/:id/status', async (req, res, next) => {
  const id = Number(req.params.id);
  const parsed = z.object({ status: z.enum(['active', 'invited', 'disabled']) }).safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success) return res.status(400).json({ error: 'Provide a valid account status.' });
  if (id === req.user!.id && parsed.data.status !== 'active') return res.status(400).json({ error: 'You cannot deactivate your own account.' });
  try {
    const [target] = await pool.execute<RowDataPacket[]>('SELECT id,company_id AS companyId,role,status FROM users WHERE id=?', [id]);
    if (!target.length) return res.status(404).json({ error: 'User not found.' });
    if (target[0].role === 'super_admin' && parsed.data.status !== 'active' && target[0].status === 'active') {
      const [activeAdmins] = await pool.execute<RowDataPacket[]>(
        'SELECT COUNT(*) AS count FROM users WHERE role=\'super_admin\' AND status=\'active\'',
      );
      if (Number(activeAdmins[0]?.count) <= 1) return res.status(409).json({ error: 'The last active super administrator cannot be deactivated.' });
    }
    await pool.execute('UPDATE users SET status=? WHERE id=?', [parsed.data.status, id]);
    await pool.execute(
      `INSERT INTO system_audit_logs (company_id,actor_user_id,entity_type,entity_id,action,before_json,after_json)
       VALUES (?,?, 'user', ?, 'status_updated', ?, ?)`,
      [target[0].companyId, req.user!.id, id, JSON.stringify({ status: target[0].status }), JSON.stringify({ status: parsed.data.status })],
    );
    return res.json({ data: { id, status: parsed.data.status } });
  } catch (error) { return next(error); }
});

router.patch('/users/:id/role', async (req, res, next) => {
  const id = Number(req.params.id);
  const parsed = z.object({ role: z.enum(['company_admin', 'project_manager', 'team_leader', 'employee', 'client']) }).safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success) return res.status(400).json({ error: 'Provide a valid workspace role.' });
  try {
    const [target] = await pool.execute<RowDataPacket[]>(
      'SELECT id,company_id AS companyId,role FROM users WHERE id=? AND company_id IS NOT NULL AND role<>\'super_admin\'',
      [id],
    );
    if (!target[0]) return res.status(404).json({ error: 'Workspace user not found.' });
    const companyId = Number(target[0].companyId);
    if (target[0].role === parsed.data.role) return res.json({ data: { id, role: parsed.data.role } });
    if (['project_manager', 'team_leader', 'employee'].includes(parsed.data.role)) {
      const [employees] = await pool.execute<RowDataPacket[]>(
        'SELECT id FROM employees WHERE user_id=? AND company_id=? AND employment_status<>\'inactive\' LIMIT 1',
        [id, companyId],
      );
      if (!employees.length) return res.status(400).json({ error: 'This role requires an active employee record in the workspace.' });
    }
    if (parsed.data.role === 'client') {
      const [clients] = await pool.execute<RowDataPacket[]>(
        'SELECT client_id FROM client_users WHERE user_id=? AND company_id=? LIMIT 1',
        [id, companyId],
      );
      if (!clients.length) return res.status(400).json({ error: 'This role requires an active client assignment in the workspace.' });
    }
    const [result] = await pool.execute<ResultSetHeader>(
      'UPDATE users SET role=? WHERE id=? AND company_id IS NOT NULL AND role<>\'super_admin\'',
      [parsed.data.role, id],
    );
    if (!result.affectedRows) return res.status(404).json({ error: 'Workspace user not found.' });
    await pool.execute(
      `INSERT INTO system_audit_logs (company_id,actor_user_id,entity_type,entity_id,action,before_json,after_json)
       VALUES (?,?, 'user', ?, 'role_updated', ?, ?)`,
      [companyId, req.user!.id, id, JSON.stringify({ role: target[0].role }), JSON.stringify({ role: parsed.data.role })],
    );
    return res.json({ data: { id, role: parsed.data.role } });
  } catch (error) { return next(error); }
});

router.get('/projects', async (_req, res, next) => {
  try {
    const [rows] = await pool.execute<RowDataPacket[]>(`SELECT p.id,p.company_id AS companyId,ANY_VALUE(c.name) AS companyName,
      p.project_code AS code,p.name,p.status,p.priority,p.deadline,p.budget,
      COUNT(DISTINCT CASE WHEN t.status NOT IN ('completed','cancelled') THEN t.id END) AS openTasks,
      COUNT(DISTINCT t.id) AS taskCount
      FROM projects p JOIN companies c ON c.id=p.company_id
      LEFT JOIN tasks t ON t.project_id=p.id AND t.company_id=p.company_id
      GROUP BY p.id ORDER BY p.updated_at DESC LIMIT 300`);
    return res.json({ data: rows });
  } catch (error) { return next(error); }
});

router.patch('/projects/:id', async (req, res, next) => {
  const id = Number(req.params.id);
  const parsed = z.object({
    status: z.enum(['planning', 'active', 'on_hold', 'completed', 'cancelled']).optional(),
    deadline: z.iso.date().nullable().optional(),
    budget: z.number().min(0).max(999999999999).nullable().optional(),
  }).safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success || !Object.keys(parsed.data).length) {
    return res.status(400).json({ error: 'Provide valid project changes.' });
  }
  const fields: Record<string, string> = { status: 'status', deadline: 'deadline', budget: 'budget' };
  const sets: string[] = [];
  const values: (string | number | Date | null)[] = [];
  for (const [key, value] of Object.entries(parsed.data)) { sets.push(`${fields[key]}=?`); values.push(value); }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [projects] = await connection.execute<RowDataPacket[]>('SELECT id,company_id AS companyId FROM projects WHERE id=? FOR UPDATE', [id]);
    if (!projects[0]) { await connection.rollback(); return res.status(404).json({ error: 'Project not found.' }); }
    const companyId = Number(projects[0].companyId);
    await connection.execute(`UPDATE projects SET ${sets.join(',')} WHERE id=?`, [...values, id]);
    await connection.execute(
      `INSERT INTO activity_logs (company_id,actor_user_id,entity_type,entity_id,action,after_json)
       VALUES (?,?,?,?,?,?)`,
      [companyId, req.user!.id, 'project', id, 'super_admin_updated', JSON.stringify(parsed.data)],
    );
    await connection.commit();
    return res.json({ data: { id, ...parsed.data } });
  } catch (error) {
    await connection.rollback();
    return next(error);
  } finally { connection.release(); }
});

router.get('/roles', async (_req, res, next) => {
  try {
    const [rows] = await pool.execute<RowDataPacket[]>(`SELECT r.id,r.company_id AS companyId,ANY_VALUE(c.name) AS companyName,
      r.name,r.description,r.is_system AS isSystem,
      GROUP_CONCAT(p.id ORDER BY p.permission_key) AS permissionIds,
      GROUP_CONCAT(p.permission_key ORDER BY p.permission_key) AS permissionKeys
      FROM roles r LEFT JOIN companies c ON c.id=r.company_id
      LEFT JOIN role_permissions rp ON rp.role_id=r.id
      LEFT JOIN permissions p ON p.id=rp.permission_id
      GROUP BY r.id ORDER BY companyName,r.name LIMIT 1000`);
    return res.json({ data: rows.map((row) => ({
      ...row,
      permissionIds: row.permissionIds ? String(row.permissionIds).split(',').map(Number) : [],
      permissionKeys: row.permissionKeys ? String(row.permissionKeys).split(',') : [],
    })) });
  } catch (error) { return next(error); }
});

router.get('/permissions', async (_req, res, next) => {
  try {
    const [rows] = await pool.execute<RowDataPacket[]>('SELECT id,permission_key AS permissionKey,description FROM permissions ORDER BY permission_key');
    return res.json({ data: rows.map((row) => ({ id: row.id, key: row.permissionKey, description: row.description })) });
  } catch (error) { return next(error); }
});

router.put('/roles/:id/permissions', async (req, res, next) => {
  const id = Number(req.params.id);
  const parsed = z.object({ permissionIds: z.array(z.number().int().positive()).max(300) }).safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success) return res.status(400).json({ error: 'Provide a valid role permission list.' });
  const permissionIds = [...new Set(parsed.data.permissionIds)];
  const connection = await pool.getConnection();
  let transactionStarted = false;
  try {
    const [roles] = await connection.execute<RowDataPacket[]>('SELECT id,company_id AS companyId FROM roles WHERE id=?', [id]);
    if (!roles.length || !roles[0].companyId) return res.status(404).json({ error: 'Workspace role not found.' });
    if (permissionIds.length) {
      const placeholders = permissionIds.map(() => '?').join(',');
      const [permissions] = await connection.execute<RowDataPacket[]>(
        `SELECT id FROM permissions WHERE id IN (${placeholders})`,
        permissionIds,
      );
      if (permissions.length !== permissionIds.length) return res.status(400).json({ error: 'Unknown permission selected.' });
    }
    await connection.beginTransaction();
    transactionStarted = true;
    await connection.execute('DELETE FROM role_permissions WHERE role_id=?', [id]);
    if (permissionIds.length) {
      const tuples = permissionIds.map(() => '(?,?)').join(',');
      await connection.execute(
        `INSERT INTO role_permissions (role_id,permission_id) VALUES ${tuples}`,
        permissionIds.flatMap((permissionId) => [id, permissionId]),
      );
    }
    await connection.execute(
      `INSERT INTO activity_logs (company_id,actor_user_id,entity_type,entity_id,action,after_json)
       VALUES (?,?,?,?,?,?)`,
      [Number(roles[0].companyId), req.user!.id, 'role', id, 'permissions_updated', JSON.stringify({ permissionIds })],
    );
    await connection.commit();
    return res.json({ data: { id, permissionIds } });
  } catch (error) {
    if (transactionStarted) await connection.rollback();
    return next(error);
  } finally { connection.release(); }
});

function parsedJson(value: unknown) {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return value; }
}

router.get('/settings', async (_req, res, next) => {
  try {
    const [rows] = await pool.execute<RowDataPacket[]>(
      'SELECT setting_key AS `key`,setting_value AS value,updated_by AS updatedBy,updated_at AS updatedAt FROM system_settings ORDER BY setting_key',
    );
    return res.json({ data: rows.map((row) => ({ ...row, value: parsedJson(row.value) })) });
  } catch (error) { return next(error); }
});

router.put('/settings/:key', async (req, res, next) => {
  const key = z.string().regex(/^[a-zA-Z0-9._-]{1,100}$/).safeParse(req.params.key);
  if (!key.success || !Object.prototype.hasOwnProperty.call(req.body ?? {}, 'value')) {
    return res.status(400).json({ error: 'Provide a valid setting key and value.' });
  }
  try {
    const value = JSON.stringify(req.body.value);
    await pool.execute(
      `INSERT INTO system_settings (setting_key,setting_value,updated_by) VALUES (?,?,?)
       ON DUPLICATE KEY UPDATE setting_value=VALUES(setting_value),updated_by=VALUES(updated_by)`,
      [key.data, value, req.user!.id],
    );
    return res.json({ data: { key: key.data, value: req.body.value } });
  } catch (error) { return next(error); }
});

router.get('/audit-logs', async (req, res, next) => {
  const companyId = Number(req.query.companyId);
  try {
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT al.id,al.company_id AS companyId,c.name AS companyName,al.entity_type AS entityType,
        al.entity_id AS entityId,al.action,al.before_json AS beforeData,al.after_json AS afterData,
        al.created_at AS createdAt,u.full_name AS actor
       FROM activity_logs al JOIN companies c ON c.id=al.company_id
       LEFT JOIN users u ON u.id=al.actor_user_id
       ${Number.isSafeInteger(companyId) && companyId > 0 ? 'WHERE al.company_id=?' : ''}
       UNION ALL
       SELECT -sl.id AS id,sl.company_id AS companyId,c.name AS companyName,sl.entity_type AS entityType,
        sl.entity_id AS entityId,sl.action,sl.before_json AS beforeData,sl.after_json AS afterData,
        sl.created_at AS createdAt,u.full_name AS actor
       FROM system_audit_logs sl LEFT JOIN companies c ON c.id=sl.company_id
       LEFT JOIN users u ON u.id=sl.actor_user_id
       ${Number.isSafeInteger(companyId) && companyId > 0 ? 'WHERE sl.company_id=?' : ''}
       ORDER BY createdAt DESC LIMIT 300`,
      Number.isSafeInteger(companyId) && companyId > 0 ? [companyId, companyId] : [],
    );
    return res.json({ data: rows.map((row) => ({ ...row, beforeData: parsedJson(row.beforeData), afterData: parsedJson(row.afterData) })) });
  } catch (error) { return next(error); }
});

router.get('/notifications', async (_req, res, next) => {
  try {
    const [rows] = await pool.execute<RowDataPacket[]>(`SELECT n.id,n.company_id AS companyId,c.name AS companyName,
      n.user_id AS userId,u.full_name AS userName,n.kind,n.title,n.body,n.read_at AS readAt,n.created_at AS createdAt
      FROM notifications n JOIN companies c ON c.id=n.company_id
      JOIN users u ON u.id=n.user_id ORDER BY n.created_at DESC LIMIT 200`);
    return res.json({ data: rows });
  } catch (error) { return next(error); }
});

export default router;
