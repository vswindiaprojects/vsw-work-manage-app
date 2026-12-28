import type { NextFunction, Request, Response } from 'express';
import type { RowDataPacket } from 'mysql2';
import jwt from 'jsonwebtoken';
import { pool } from '../db/pool.js';

export type UserRole = 'super_admin' | 'company_admin' | 'project_manager' | 'team_leader' | 'employee' | 'client';
type AccessPayload = { sub: string; companyId: number | null; role: UserRole };

export async function authenticate(req: Request, res: Response, next: NextFunction) {
  const header = req.header('authorization');
  const bearer = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
  if (!bearer) return res.status(401).json({ error: 'Authentication required.' });

  let payload: AccessPayload;
  try {
    payload = jwt.verify(bearer, requiredSecret(), { issuer: 'worksphere-api', audience: 'worksphere-web' }) as AccessPayload;
  } catch {
    return res.status(401).json({ error: 'Session is invalid or expired.' });
  }
  const userId = Number(payload.sub);
  if (!Number.isSafeInteger(userId) || userId <= 0) return res.status(401).json({ error: 'Session is invalid or expired.' });
  try {
    const [rows] = await pool.execute<any[]>(`SELECT u.id,u.company_id AS companyId,u.role
      FROM users u LEFT JOIN companies c ON c.id=u.company_id
      WHERE u.id=? AND u.status='active' AND (u.company_id IS NULL OR c.status='active') LIMIT 1`, [userId]);
    const currentUser = rows[0];
    if (!currentUser || Number(currentUser.companyId ?? 0) !== Number(payload.companyId ?? 0) || currentUser.role !== payload.role) {
      return res.status(401).json({ error: 'Account is inactive or the session has expired.' });
    }
    req.user = { id: userId, companyId: currentUser.companyId, role: currentUser.role };
    return next();
  } catch (error) { return next(error); }
}

export function requiredSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) throw new Error('JWT_SECRET must contain at least 32 characters.');
  return secret;
}

export function companyScope(req: Request) {
  if (req.user?.role === 'super_admin') return { sql: '', params: [] as number[] };
  if (!req.user?.companyId) throw new Error('This account has no company assigned.');
  return { sql: ' AND company_id = ?', params: [req.user.companyId] };
}

export function requirePermission(permissionKey: string) {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (req.user?.role === 'super_admin') return next();
    if (!req.user?.companyId) return res.status(403).json({ error: 'This account has no workspace permission.' });
    try {
      const [rows] = await pool.execute<RowDataPacket[]>(
        `SELECT 1 FROM roles r
         JOIN role_permissions rp ON rp.role_id=r.id
         JOIN permissions p ON p.id=rp.permission_id
         WHERE r.company_id=? AND r.name=? AND p.permission_key=? LIMIT 1`,
        [req.user.companyId, req.user.role, permissionKey],
      );
      if (!rows.length) return res.status(403).json({ error: 'Your role does not have permission for this action.' });
      return next();
    } catch (error) { return next(error); }
  };
}
