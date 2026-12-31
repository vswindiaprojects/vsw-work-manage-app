import { Router } from 'express';
import type { Request, Response } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();
router.use(authenticate);

function company(req: Request, res: Response) {
  if (!['company_admin', 'project_manager'].includes(req.user?.role ?? '') || !req.user?.companyId) {
    res.status(403).json({ error: 'Strategic planning is available to workspace administrators and project managers.' });
    return null;
  }
  return req.user.companyId;
}

const initiativeInput = z.object({
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().max(4000).nullable().optional(),
  goalId: z.number().int().positive().nullable().optional(),
  portfolioId: z.number().int().positive().nullable().optional(),
  ownerUserId: z.number().int().positive().nullable().optional(),
  status: z.enum(['planning', 'active', 'on_hold', 'completed', 'cancelled']).default('planning'),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).default('medium'),
  startDate: z.iso.date().nullable().optional(),
  targetDate: z.iso.date().nullable().optional(),
  progress: z.number().int().min(0).max(100).default(0),
});
const initiativePatch = initiativeInput.partial();

async function belongs(table: 'goals' | 'portfolios' | 'users', id: number, companyId: number) {
  const [rows] = await pool.execute<RowDataPacket[]>(`SELECT id FROM ${table} WHERE id=? AND company_id=? LIMIT 1`, [id, companyId]);
  return rows.length > 0;
}

router.get('/', async (req, res, next) => {
  const companyId = company(req, res); if (!companyId) return;
  try {
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT si.id, si.title, si.description, si.status, si.priority, si.progress,
        si.goal_id AS goalId, g.title AS goalTitle, si.portfolio_id AS portfolioId, pf.name AS portfolioName,
        si.owner_user_id AS ownerUserId, u.full_name AS ownerName,
        si.start_date AS startDate, si.target_date AS targetDate, si.created_at AS createdAt, si.updated_at AS updatedAt
       FROM strategic_initiatives si
       LEFT JOIN goals g ON g.id=si.goal_id AND g.company_id=si.company_id
       LEFT JOIN portfolios pf ON pf.id=si.portfolio_id AND pf.company_id=si.company_id
       LEFT JOIN users u ON u.id=si.owner_user_id AND u.company_id=si.company_id
       WHERE si.company_id=? ORDER BY FIELD(si.status,'active','planning','on_hold','completed','cancelled'), si.target_date IS NULL, si.target_date, si.id DESC`,
      [companyId],
    );
    const [goals] = await pool.execute<RowDataPacket[]>('SELECT id, title FROM goals WHERE company_id=? ORDER BY title', [companyId]);
    const [portfolios] = await pool.execute<RowDataPacket[]>('SELECT id, name FROM portfolios WHERE company_id=? ORDER BY name', [companyId]);
    const [owners] = await pool.execute<RowDataPacket[]>("SELECT id, full_name AS fullName FROM users WHERE company_id=? AND status='active' ORDER BY full_name", [companyId]);
    return res.json({ data: rows, goals, portfolios, owners });
  } catch (error) { return next(error); }
});

router.post('/', async (req, res, next) => {
  const companyId = company(req, res); if (!companyId) return;
  const parsed = initiativeInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Check the initiative details.' });
  const data = parsed.data;
  if (data.startDate && data.targetDate && data.targetDate < data.startDate) return res.status(400).json({ error: 'Target date must be on or after the start date.' });
  try {
    if (data.goalId && !(await belongs('goals', data.goalId, companyId))) return res.status(400).json({ error: 'Linked goal must belong to this workspace.' });
    if (data.portfolioId && !(await belongs('portfolios', data.portfolioId, companyId))) return res.status(400).json({ error: 'Linked portfolio must belong to this workspace.' });
    if (data.ownerUserId && !(await belongs('users', data.ownerUserId, companyId))) return res.status(400).json({ error: 'Initiative owner must belong to this workspace.' });
    const [result] = await pool.execute<ResultSetHeader>(
      `INSERT INTO strategic_initiatives (company_id, goal_id, portfolio_id, owner_user_id, title, description, status, priority, start_date, target_date, progress)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [companyId, data.goalId ?? null, data.portfolioId ?? null, data.ownerUserId ?? null, data.title, data.description ?? null, data.status, data.priority, data.startDate ?? null, data.targetDate ?? null, data.progress],
    );
    return res.status(201).json({ data: { id: result.insertId, ...data } });
  } catch (error) { return next(error); }
});

router.patch('/:id', async (req, res, next) => {
  const companyId = company(req, res); if (!companyId) return;
  const id = Number(req.params.id);
  const parsed = initiativePatch.safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success || !Object.keys(parsed.data).length) return res.status(400).json({ error: 'Provide valid initiative changes.' });
  try {
    const [existingRows] = await pool.execute<RowDataPacket[]>(
      'SELECT start_date AS startDate, target_date AS targetDate FROM strategic_initiatives WHERE id=? AND company_id=?',
      [id, companyId],
    );
    if (!existingRows[0]) return res.status(404).json({ error: 'Initiative not found.' });
    const startDate = parsed.data.startDate !== undefined ? parsed.data.startDate : existingRows[0].startDate?.toISOString?.().slice(0, 10) ?? existingRows[0].startDate;
    const targetDate = parsed.data.targetDate !== undefined ? parsed.data.targetDate : existingRows[0].targetDate?.toISOString?.().slice(0, 10) ?? existingRows[0].targetDate;
    if (startDate && targetDate && String(targetDate).slice(0, 10) < String(startDate).slice(0, 10)) return res.status(400).json({ error: 'Target date must be on or after the start date.' });
    if (parsed.data.goalId && !(await belongs('goals', parsed.data.goalId, companyId))) return res.status(400).json({ error: 'Linked goal must belong to this workspace.' });
    if (parsed.data.portfolioId && !(await belongs('portfolios', parsed.data.portfolioId, companyId))) return res.status(400).json({ error: 'Linked portfolio must belong to this workspace.' });
    if (parsed.data.ownerUserId && !(await belongs('users', parsed.data.ownerUserId, companyId))) return res.status(400).json({ error: 'Initiative owner must belong to this workspace.' });
    const columns: Record<string, string> = {
      title: 'title', description: 'description', goalId: 'goal_id', portfolioId: 'portfolio_id', ownerUserId: 'owner_user_id',
      status: 'status', priority: 'priority', startDate: 'start_date', targetDate: 'target_date', progress: 'progress',
    };
    const sets: string[] = []; const values: (string | number | boolean | null)[] = [];
    for (const [key, value] of Object.entries(parsed.data)) { sets.push(`${columns[key]}=?`); values.push(value ?? null); }
    await pool.execute(`UPDATE strategic_initiatives SET ${sets.join(', ')} WHERE id=? AND company_id=?`, [...values, id, companyId]);
    return res.json({ data: { id, ...parsed.data } });
  } catch (error) { return next(error); }
});

router.delete('/:id', async (req, res, next) => {
  const companyId = company(req, res); if (!companyId) return;
  if (req.user?.role !== 'company_admin') return res.status(403).json({ error: 'Only workspace administrators can delete initiatives.' });
  try {
    const [result] = await pool.execute<ResultSetHeader>('DELETE FROM strategic_initiatives WHERE id=? AND company_id=?', [Number(req.params.id), companyId]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Initiative not found.' });
    return res.status(204).end();
  } catch (error) { return next(error); }
});

export default router;
