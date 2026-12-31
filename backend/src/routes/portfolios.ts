import { Router } from 'express';
import type { Request, Response } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();
router.use(authenticate);

function company(req: Request, res: Response, write = false) {
  const allowed = write ? ['company_admin', 'project_manager'] : ['company_admin', 'project_manager', 'team_leader'];
  if (!allowed.includes(req.user?.role ?? '') || !req.user?.companyId) {
    res.status(403).json({ error: write ? 'Only workspace administrators and project managers can manage portfolios.' : 'Portfolio access is not available to this account.' });
    return null;
  }
  return req.user.companyId;
}

const portfolioInput = z.object({
  name: z.string().trim().min(2).max(180),
  description: z.string().trim().max(4000).nullable().optional(),
  ownerUserId: z.number().int().positive().nullable().optional(),
  status: z.enum(['active', 'on_hold', 'archived']).default('active'),
});
const portfolioPatch = portfolioInput.partial();

async function ownerBelongs(ownerUserId: number, companyId: number) {
  const [rows] = await pool.execute<RowDataPacket[]>('SELECT id FROM users WHERE id=? AND company_id=?', [ownerUserId, companyId]);
  return rows.length > 0;
}

router.get('/', async (req, res, next) => {
  const companyId = company(req, res); if (!companyId) return;
  try {
    const [portfolios] = await pool.execute<RowDataPacket[]>(
      `SELECT pf.id, pf.name, pf.description, pf.status, pf.owner_user_id AS ownerUserId,
        u.full_name AS ownerName, pf.created_at AS createdAt, pf.updated_at AS updatedAt
       FROM portfolios pf LEFT JOIN users u ON u.id=pf.owner_user_id AND u.company_id=pf.company_id
       WHERE pf.company_id=? ORDER BY FIELD(pf.status,'active','on_hold','archived'), pf.name`,
      [companyId],
    );
    type ProjectRow = RowDataPacket & { portfolioId: number; status: string; budget: number | string | null };
    const [projects] = await pool.execute<ProjectRow[]>(
      `SELECT pp.portfolio_id AS portfolioId, p.id, p.project_code AS code, p.name, p.status, p.priority,
        p.start_date AS startDate, p.deadline, p.budget,
        COUNT(t.id) AS taskCount, COALESCE(SUM(t.status='completed'),0) AS completedTasks
       FROM portfolio_projects pp
       JOIN projects p ON p.id=pp.project_id AND p.company_id=pp.company_id
       LEFT JOIN tasks t ON t.project_id=p.id AND t.company_id=p.company_id
       WHERE pp.company_id=?
       GROUP BY pp.portfolio_id, p.id
       ORDER BY p.deadline IS NULL, p.deadline, p.name`,
      [companyId],
    );
    const [allProjects] = await pool.execute<RowDataPacket[]>(
      `SELECT id, project_code AS code, name, status FROM projects WHERE company_id=? AND status <> 'cancelled' ORDER BY name`,
      [companyId],
    );
    const [owners] = await pool.execute<RowDataPacket[]>(
      "SELECT id, full_name AS fullName FROM users WHERE company_id=? AND status='active' ORDER BY full_name",
      [companyId],
    );
    return res.json({
      owners,
      data: portfolios.map((portfolio) => {
        const linked = projects.filter((project) => Number(project.portfolioId) === Number(portfolio.id)).map((project) => ({
          ...project,
          progress: Number(project.taskCount) ? Math.round(Number(project.completedTasks) * 100 / Number(project.taskCount)) : 0,
        }));
        return {
          ...portfolio,
          projects: linked,
          projectCount: linked.length,
          activeProjects: linked.filter((project) => project.status === 'active').length,
          totalBudget: linked.reduce((total, project) => total + Number(project.budget ?? 0), 0),
          progress: linked.length ? Math.round(linked.reduce((total, project) => total + project.progress, 0) / linked.length) : 0,
        };
      }),
      allProjects,
    });
  } catch (error) { return next(error); }
});

router.post('/', async (req, res, next) => {
  const companyId = company(req, res, true); if (!companyId) return;
  const parsed = portfolioInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Check the portfolio name, owner and status.' });
  try {
    if (parsed.data.ownerUserId && !(await ownerBelongs(parsed.data.ownerUserId, companyId))) return res.status(400).json({ error: 'Portfolio owner must belong to this workspace.' });
    const [result] = await pool.execute<ResultSetHeader>(
      'INSERT INTO portfolios (company_id, owner_user_id, name, description, status) VALUES (?,?,?,?,?)',
      [companyId, parsed.data.ownerUserId ?? null, parsed.data.name, parsed.data.description ?? null, parsed.data.status],
    );
    return res.status(201).json({ data: { id: result.insertId, ...parsed.data, projects: [] } });
  } catch (error) { return next(error); }
});

router.patch('/:id', async (req, res, next) => {
  const companyId = company(req, res, true); if (!companyId) return;
  const id = Number(req.params.id);
  const parsed = portfolioPatch.safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success || !Object.keys(parsed.data).length) return res.status(400).json({ error: 'Provide valid portfolio changes.' });
  try {
    const [existing] = await pool.execute<RowDataPacket[]>('SELECT id FROM portfolios WHERE id=? AND company_id=?', [id, companyId]);
    if (!existing.length) return res.status(404).json({ error: 'Portfolio not found.' });
    if (parsed.data.ownerUserId && !(await ownerBelongs(parsed.data.ownerUserId, companyId))) return res.status(400).json({ error: 'Portfolio owner must belong to this workspace.' });
    const columns: Record<string, string> = { name: 'name', description: 'description', ownerUserId: 'owner_user_id', status: 'status' };
    const sets: string[] = []; const values: (string | number | boolean | null)[] = [];
    for (const [key, value] of Object.entries(parsed.data)) { sets.push(`${columns[key]}=?`); values.push(value ?? null); }
    await pool.execute(`UPDATE portfolios SET ${sets.join(', ')} WHERE id=? AND company_id=?`, [...values, id, companyId]);
    return res.json({ data: { id, ...parsed.data } });
  } catch (error) { return next(error); }
});

router.delete('/:id', async (req, res, next) => {
  const companyId = company(req, res, true); if (!companyId) return;
  if (req.user?.role !== 'company_admin') return res.status(403).json({ error: 'Only workspace administrators can delete portfolios.' });
  try {
    const [result] = await pool.execute<ResultSetHeader>('DELETE FROM portfolios WHERE id=? AND company_id=?', [Number(req.params.id), companyId]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Portfolio not found.' });
    return res.status(204).end();
  } catch (error) { return next(error); }
});

router.post('/:id/projects', async (req, res, next) => {
  const companyId = company(req, res, true); if (!companyId) return;
  const id = Number(req.params.id);
  const parsed = z.object({ projectId: z.number().int().positive() }).safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success) return res.status(400).json({ error: 'Choose a valid portfolio and project.' });
  try {
    const [portfolio] = await pool.execute<RowDataPacket[]>('SELECT id FROM portfolios WHERE id=? AND company_id=?', [id, companyId]);
    if (!portfolio.length) return res.status(404).json({ error: 'Portfolio not found.' });
    const [project] = await pool.execute<RowDataPacket[]>("SELECT id FROM projects WHERE id=? AND company_id=? AND status <> 'cancelled'", [parsed.data.projectId, companyId]);
    if (!project.length) return res.status(404).json({ error: 'Project not found.' });
    await pool.execute('INSERT IGNORE INTO portfolio_projects (portfolio_id, project_id, company_id) VALUES (?,?,?)', [id, parsed.data.projectId, companyId]);
    await pool.execute('UPDATE projects SET portfolio_id=? WHERE id=? AND company_id=?', [id, parsed.data.projectId, companyId]);
    return res.status(201).json({ data: { portfolioId: id, projectId: parsed.data.projectId } });
  } catch (error) { return next(error); }
});

router.delete('/:id/projects/:projectId', async (req, res, next) => {
  const companyId = company(req, res, true); if (!companyId) return;
  const id = Number(req.params.id); const projectId = Number(req.params.projectId);
  if (!Number.isSafeInteger(id) || !Number.isSafeInteger(projectId)) return res.status(400).json({ error: 'Invalid portfolio project.' });
  try {
    const [result] = await pool.execute<ResultSetHeader>('DELETE FROM portfolio_projects WHERE portfolio_id=? AND project_id=? AND company_id=?', [id, projectId, companyId]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Project is not linked to this portfolio.' });
    await pool.execute('UPDATE projects SET portfolio_id=NULL WHERE id=? AND company_id=? AND portfolio_id=?', [projectId, companyId, id]);
    return res.status(204).end();
  } catch (error) { return next(error); }
});

export default router;
