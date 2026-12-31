import { Router } from 'express';
import type { RowDataPacket } from 'mysql2';
import { pool } from '../db/pool.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();
router.use(authenticate);

router.get('/', async (req, res, next) => {
  if (!req.user?.companyId) return res.status(403).json({ error: 'Company account required.' });
  const limit = Math.floor(Math.min(50, Math.max(1, Number(req.query.limit) || 20)));
  try {
    const [rows] = await pool.execute<RowDataPacket[]>(`SELECT id, kind, title, body, entity_type AS entityType, entity_id AS entityId, read_at AS readAt, created_at AS createdAt FROM notifications WHERE company_id=? AND user_id=? ORDER BY created_at DESC LIMIT ${limit}`, [req.user.companyId, req.user.id]);
    const [unreadRows] = await pool.execute<RowDataPacket[]>('SELECT COUNT(*) AS total FROM notifications WHERE company_id=? AND user_id=? AND read_at IS NULL', [req.user.companyId, req.user.id]);
    const unreadCount = Number(unreadRows[0]?.total ?? 0);
    return res.json({ data: rows, unreadCount });
  } catch (error) { return next(error); }
});

router.post('/read-all', async (req, res, next) => {
  if (!req.user?.companyId) return res.status(403).json({ error: 'Company account required.' });
  try {
    await pool.execute('UPDATE notifications SET read_at=NOW() WHERE company_id=? AND user_id=? AND read_at IS NULL', [req.user.companyId, req.user.id]);
    return res.status(204).end();
  } catch (error) { return next(error); }
});

router.patch('/:id/read', async (req, res, next) => {
  if (!req.user?.companyId) return res.status(403).json({ error: 'Company account required.' });
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid notification id.' });
  try {
    const [result] = await pool.execute<any>('UPDATE notifications SET read_at=COALESCE(read_at,NOW()) WHERE id=? AND company_id=? AND user_id=?', [id, req.user.companyId, req.user.id]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Notification not found.' });
    return res.status(204).end();
  } catch (error) { return next(error); }
});

export default router;
