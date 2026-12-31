import { Router } from 'express';
import type { RowDataPacket } from 'mysql2';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();
router.use(authenticate);
router.use((req, res, next) => {
  if (req.user?.role !== 'company_admin' || !req.user.companyId) return res.status(403).json({ error: 'Company administrator access required.' });
  return next();
});

router.get('/overview', async (req, res, next) => {
  const companyId = req.user!.companyId!;
  try {
    const [[companies], [users], [roles], [permissions], [logs]] = await Promise.all([
      pool.execute<RowDataPacket[]>('SELECT id,name,slug,timezone,currency,status,created_at AS createdAt FROM companies WHERE id=?', [companyId]),
      pool.execute<RowDataPacket[]>("SELECT id,full_name AS fullName,email,role,status,last_login_at AS lastLoginAt,created_at AS createdAt FROM users WHERE company_id=? AND role<>'super_admin' ORDER BY created_at ASC", [companyId]),
      pool.execute<RowDataPacket[]>('SELECT r.id,r.name,r.description,r.is_system AS isSystem,GROUP_CONCAT(rp.permission_id ORDER BY rp.permission_id) AS permissionIds FROM roles r LEFT JOIN role_permissions rp ON rp.role_id=r.id WHERE r.company_id=? GROUP BY r.id ORDER BY r.id', [companyId]),
      pool.execute<RowDataPacket[]>('SELECT id,permission_key AS permissionKey,description FROM permissions ORDER BY permission_key'),
      pool.execute<RowDataPacket[]>('SELECT id,entity_type AS entityType,entity_id AS entityId,action,actor_user_id AS actorUserId,created_at AS createdAt FROM system_audit_logs WHERE company_id=? ORDER BY id DESC LIMIT 40', [companyId]),
    ]);
    return res.json({
      data: {
        company: companies[0] ?? null,
        users,
        roles: roles.map((role) => ({ ...role, permissionIds: role.permissionIds ? String(role.permissionIds).split(',').map(Number) : [] })),
        permissions,
        logs,
        summary: {
          users: users.length,
          activeUsers: users.filter((u) => u.status === 'active').length,
          roles: roles.length,
          permissions: permissions.length,
        },
      },
    });
  } catch (error) { return next(error); }
});

const companyInput = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
  currency: z.string().trim().toUpperCase().length(3).optional(),
}).refine((v) => Object.keys(v).length > 0);

router.patch('/company', async (req, res, next) => {
  const companyId = req.user!.companyId!;
  const parsed = companyInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide a valid company name, timezone and 3-letter currency code.' });
  try {
    const [existing] = await pool.execute<RowDataPacket[]>('SELECT name,timezone,currency FROM companies WHERE id=?', [companyId]);
    const nextValues = { ...parsed.data };
    await pool.execute('UPDATE companies SET name=COALESCE(?,name), timezone=COALESCE(?,timezone), currency=COALESCE(?,currency) WHERE id=?', [
      nextValues.name ?? null, nextValues.timezone ?? null, nextValues.currency ?? null, companyId,
    ]);
    await pool.execute(
      "INSERT INTO system_audit_logs (company_id,actor_user_id,entity_type,entity_id,action,before_json,after_json) VALUES (?,?, 'company', ?, 'company_updated', ?, ?)",
      [companyId, req.user!.id, companyId, JSON.stringify(existing[0] ?? {}), JSON.stringify(nextValues)],
    );
    const [rows] = await pool.execute<RowDataPacket[]>('SELECT id,name,slug,timezone,currency,status FROM companies WHERE id=?', [companyId]);
    return res.json({ data: rows[0] });
  } catch (error) { return next(error); }
});

const userPatchInput = z.object({
  role: z.enum(['company_admin', 'project_manager', 'team_leader', 'employee', 'client']).optional(),
  status: z.enum(['active', 'invited', 'disabled']).optional(),
}).refine((v) => Object.keys(v).length > 0);

router.patch('/users/:id', async (req, res, next) => {
  const companyId = req.user!.companyId!;
  const id = Number(req.params.id);
  const parsed = userPatchInput.safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success) return res.status(400).json({ error: 'Provide a valid role or account status.' });
  if (id === req.user!.id && parsed.data.status && parsed.data.status !== 'active') return res.status(400).json({ error: 'You cannot deactivate your own account.' });
  try {
    const [target] = await pool.execute<RowDataPacket[]>("SELECT id,role,status FROM users WHERE id=? AND company_id=? AND role<>'super_admin'", [id, companyId]);
    if (!target.length) return res.status(404).json({ error: 'Workspace user not found.' });
    const current = target[0];
    const nextRole = parsed.data.role ?? current.role;
    const nextStatus = parsed.data.status ?? current.status;
    if (current.role === 'company_admin' && current.status === 'active' && (nextRole !== 'company_admin' || nextStatus !== 'active')) {
      const [admins] = await pool.execute<RowDataPacket[]>("SELECT COUNT(*) AS total FROM users WHERE company_id=? AND role='company_admin' AND status='active'", [companyId]);
      if (Number(admins[0]?.total) <= 1) return res.status(409).json({ error: 'The last active company admin cannot be demoted or deactivated.' });
    }
    await pool.execute('UPDATE users SET role=?,status=? WHERE id=? AND company_id=?', [nextRole, nextStatus, id, companyId]);
    await pool.execute(
      "INSERT INTO system_audit_logs (company_id,actor_user_id,entity_type,entity_id,action,before_json,after_json) VALUES (?,?, 'user', ?, 'admin_user_updated', ?, ?)",
      [companyId, req.user!.id, id, JSON.stringify({ role: current.role, status: current.status }), JSON.stringify({ role: nextRole, status: nextStatus })],
    );
    return res.json({ data: { id, role: nextRole, status: nextStatus } });
  } catch (error) { return next(error); }
});

router.put('/roles/:id/permissions', async (req, res, next) => {
  const companyId = req.user!.companyId!;
  const id = Number(req.params.id);
  const parsed = z.object({ permissionIds: z.array(z.number().int().positive()).max(300) }).safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success) return res.status(400).json({ error: 'Provide a valid permission list.' });
  const permissionIds = [...new Set(parsed.data.permissionIds)];
  const connection = await pool.getConnection();
  let started = false;
  try {
    const [roles] = await connection.execute<RowDataPacket[]>('SELECT id,name FROM roles WHERE id=? AND company_id=?', [id, companyId]);
    if (!roles.length) { connection.release(); return res.status(404).json({ error: 'Workspace role not found.' }); }
    if (permissionIds.length) {
      const placeholders = permissionIds.map(() => '?').join(',');
      const [perms] = await connection.execute<RowDataPacket[]>(`SELECT id FROM permissions WHERE id IN (${placeholders})`, permissionIds);
      if (perms.length !== permissionIds.length) { connection.release(); return res.status(400).json({ error: 'Unknown permission selected.' }); }
    }
    await connection.beginTransaction();
    started = true;
    await connection.execute('DELETE FROM role_permissions WHERE role_id=?', [id]);
    if (permissionIds.length) {
      const tuples = permissionIds.map(() => '(?,?)').join(',');
      await connection.execute(`INSERT INTO role_permissions (role_id,permission_id) VALUES ${tuples}`, permissionIds.flatMap((pid) => [id, pid]));
    }
    await connection.execute('INSERT INTO activity_logs (company_id,actor_user_id,entity_type,entity_id,action,after_json) VALUES (?,?,?,?,?,?)', [companyId, req.user!.id, 'role', id, 'permissions_updated', JSON.stringify({ permissionIds })]);
    await connection.execute("INSERT INTO system_audit_logs (company_id,actor_user_id,entity_type,entity_id,action,after_json) VALUES (?,?, 'role', ?, 'permissions_updated', ?)", [companyId, req.user!.id, id, JSON.stringify({ permissionIds })]);
    await connection.commit();
    return res.json({ data: { id, permissionIds } });
  } catch (error) {
    if (started) await connection.rollback();
    return next(error);
  } finally {
    connection.release();
  }
});

export default router;
