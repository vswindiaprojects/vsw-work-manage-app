import { Router } from 'express';
import type { Request, Response } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();
router.use(authenticate);

function company(req: Request, res: Response) {
  if (!['company_admin', 'project_manager', 'team_leader', 'employee'].includes(req.user?.role ?? '') || !req.user?.companyId) {
    res.status(403).json({ error: 'Cross-team collaboration is not available to this account.' });
    return null;
  }
  return req.user.companyId;
}

const spaceInput = z.object({
  title: z.string().trim().min(2).max(180),
  description: z.string().trim().max(4000).nullable().optional(),
  dueDate: z.iso.date().nullable().optional(),
  memberIds: z.array(z.number().int().positive()).max(200).default([]),
});
const spacePatch = z.object({
  title: z.string().trim().min(2).max(180).optional(),
  description: z.string().trim().max(4000).nullable().optional(),
  dueDate: z.iso.date().nullable().optional(),
  status: z.enum(['active', 'archived']).optional(),
});

async function activeEmployees(companyId: number, ids: number[]) {
  const unique = [...new Set(ids)];
  if (!unique.length) return [];
  const [rows] = await pool.execute<RowDataPacket[]>(
    `SELECT id FROM employees WHERE company_id=? AND employment_status='active' AND id IN (${unique.map(() => '?').join(',')})`,
    [companyId, ...unique],
  );
  return rows.map((row) => Number(row.id));
}
async function spaceAccess(spaceId: number, companyId: number) {
  const [rows] = await pool.execute<RowDataPacket[]>(
    'SELECT s.id, s.created_by AS createdBy, s.title, s.description, s.status, s.due_date AS dueDate, u.full_name AS createdByName FROM collaboration_spaces s JOIN users u ON u.id=s.created_by WHERE s.id=? AND s.company_id=?',
    [spaceId, companyId],
  );
  return rows[0] ?? null;
}
async function canManageSpace(req: Request, space: RowDataPacket) {
  return req.user?.role === 'company_admin' || Number(space.createdBy) === Number(req.user?.id);
}
async function employeeIdForUser(userId: number, companyId: number) {
  const [rows] = await pool.execute<RowDataPacket[]>('SELECT id FROM employees WHERE user_id=? AND company_id=? LIMIT 1', [userId, companyId]);
  return rows[0] ? Number(rows[0].id) : null;
}
async function isSpaceMember(spaceId: number, employeeId: number) {
  const [rows] = await pool.execute<RowDataPacket[]>('SELECT 1 FROM collaboration_members WHERE space_id=? AND employee_id=? LIMIT 1', [spaceId, employeeId]);
  return rows.length > 0;
}

router.get('/employees', async (req, res, next) => {
  const companyId = company(req, res); if (!companyId) return;
  try {
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT e.id, u.full_name AS fullName, e.designation, d.name AS department
       FROM employees e JOIN users u ON u.id=e.user_id AND u.company_id=e.company_id
       LEFT JOIN departments d ON d.id=e.department_id AND d.company_id=e.company_id
       WHERE e.company_id=? AND e.employment_status='active' AND u.status='active'
       ORDER BY d.name IS NULL, d.name, u.full_name`,
      [companyId],
    );
    return res.json({ data: rows });
  } catch (error) { return next(error); }
});

router.get('/', async (req, res, next) => {
  const companyId = company(req, res); if (!companyId) return;
  try {
    let scope = 's.company_id=?'; const params: number[] = [companyId];
    if (req.user?.role === 'employee') {
      const employeeId = await employeeIdForUser(req.user.id, companyId);
      if (!employeeId) return res.status(403).json({ error: 'Active employee profile required.' });
      scope += ' AND EXISTS (SELECT 1 FROM collaboration_members mine WHERE mine.space_id=s.id AND mine.employee_id=?)';
      params.push(employeeId);
    }
    const [spaces] = await pool.execute<RowDataPacket[]>(
      `SELECT s.id, s.title, s.description, s.status, s.due_date AS dueDate, s.created_by AS createdBy,
        u.full_name AS createdByName, s.created_at AS createdAt, s.updated_at AS updatedAt,
        (SELECT COUNT(*) FROM collaboration_members cm WHERE cm.space_id=s.id) AS memberCount,
        (SELECT COUNT(*) FROM collaboration_messages msg WHERE msg.space_id=s.id) AS messageCount
       FROM collaboration_spaces s JOIN users u ON u.id=s.created_by
       WHERE ${scope} ORDER BY FIELD(s.status,'active','archived'), s.updated_at DESC, s.id DESC`,
      params,
    );
    return res.json({ data: spaces });
  } catch (error) { return next(error); }
});

router.get('/:id', async (req, res, next) => {
  const companyId = company(req, res); if (!companyId) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid collaboration space.' });
  try {
    const space = await spaceAccess(id, companyId);
    if (!space) return res.status(404).json({ error: 'Collaboration space not found.' });
    if (req.user?.role === 'employee') {
      const employeeId = await employeeIdForUser(req.user.id, companyId);
      if (!employeeId || !(await isSpaceMember(id, employeeId))) return res.status(404).json({ error: 'Collaboration space not found.' });
    }
    const [members] = await pool.execute<RowDataPacket[]>(
      `SELECT e.id AS employeeId, u.full_name AS name, e.designation, d.name AS department, cm.added_at AS addedAt
       FROM collaboration_members cm JOIN employees e ON e.id=cm.employee_id AND e.company_id=?
       JOIN users u ON u.id=e.user_id
       LEFT JOIN departments d ON d.id=e.department_id AND d.company_id=e.company_id
       WHERE cm.space_id=? ORDER BY d.name IS NULL, d.name, u.full_name`,
      [companyId, id],
    );
    const [messages] = await pool.execute<RowDataPacket[]>(
      `SELECT m.id, m.body, m.author_user_id AS authorUserId, u.full_name AS authorName,
        e.designation AS authorDesignation, m.created_at AS createdAt
       FROM collaboration_messages m JOIN users u ON u.id=m.author_user_id
       LEFT JOIN employees e ON e.user_id=u.id AND e.company_id=m.company_id
       WHERE m.space_id=? AND m.company_id=? ORDER BY m.created_at, m.id`,
      [id, companyId],
    );
    return res.json({ data: { ...space, canManage: await canManageSpace(req, space), members, messages } });
  } catch (error) { return next(error); }
});

router.post('/', async (req, res, next) => {
  const companyId = company(req, res); if (!companyId) return;
  const parsed = spaceInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Check the collaboration title, due date and members.' });
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [creatorEmployee] = await connection.execute<RowDataPacket[]>('SELECT id FROM employees WHERE user_id=? AND company_id=? LIMIT 1', [req.user!.id, companyId]);
    const requestedMemberIds = creatorEmployee[0] ? [...parsed.data.memberIds, Number(creatorEmployee[0].id)] : parsed.data.memberIds;
    const validMembers = (await activeEmployees(companyId, requestedMemberIds)).filter((id) => requestedMemberIds.includes(id));
    if (!parsed.data.memberIds.every((id) => validMembers.includes(id))) {
      await connection.rollback(); return res.status(400).json({ error: 'Every member must be an active employee in this workspace.' });
    }
    const [result] = await connection.execute<ResultSetHeader>(
      'INSERT INTO collaboration_spaces (company_id, created_by, title, description, due_date) VALUES (?,?,?,?,?)',
      [companyId, req.user!.id, parsed.data.title, parsed.data.description ?? null, parsed.data.dueDate ?? null],
    );
    const spaceId = Number(result.insertId);
    for (const employeeId of validMembers) await connection.execute('INSERT INTO collaboration_members (space_id, employee_id) VALUES (?,?)', [spaceId, employeeId]);
    if (validMembers.length) {
      const [recipients] = await connection.execute<RowDataPacket[]>(
        `SELECT user_id AS userId FROM employees WHERE company_id=? AND id IN (${validMembers.map(() => '?').join(',')})`,
        [companyId, ...validMembers],
      );
      for (const recipient of recipients) {
        if (Number(recipient.userId) === req.user!.id) continue;
        await connection.execute(
          'INSERT INTO notifications (company_id,user_id,kind,title,body,entity_type,entity_id) VALUES (?,?,?,?,?,?,?)',
          [companyId, recipient.userId, 'collaboration', 'Added to a cross-team space', parsed.data.title, 'collaboration', spaceId],
        );
      }
    }
    await connection.execute(
      'INSERT INTO activity_logs (company_id,actor_user_id,entity_type,entity_id,action,after_json) VALUES (?,?,?,?,?,?)',
      [companyId, req.user!.id, 'collaboration', spaceId, 'created', JSON.stringify({ title: parsed.data.title, memberIds: validMembers })],
    );
    await connection.commit();
    return res.status(201).json({ data: { id: spaceId, ...parsed.data, memberIds: validMembers } });
  } catch (error) { await connection.rollback(); return next(error); }
  finally { connection.release(); }
});

router.patch('/:id', async (req, res, next) => {
  const companyId = company(req, res); if (!companyId) return;
  const id = Number(req.params.id);
  const parsed = spacePatch.safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success || !Object.keys(parsed.data).length) return res.status(400).json({ error: 'Provide valid collaboration changes.' });
  try {
    const space = await spaceAccess(id, companyId);
    if (!space) return res.status(404).json({ error: 'Collaboration space not found.' });
    if (!(await canManageSpace(req, space))) return res.status(403).json({ error: 'Only workspace administrators or the space creator can edit this space.' });
    const columns: Record<string, string> = { title: 'title', description: 'description', dueDate: 'due_date', status: 'status' };
    const sets: string[] = []; const values: (string | number | boolean | null)[] = [];
    for (const [key, value] of Object.entries(parsed.data)) { sets.push(`${columns[key]}=?`); values.push(value ?? null); }
    await pool.execute(`UPDATE collaboration_spaces SET ${sets.join(', ')} WHERE id=? AND company_id=?`, [...values, id, companyId]);
    return res.json({ data: { id, ...parsed.data } });
  } catch (error) { return next(error); }
});

router.delete('/:id', async (req, res, next) => {
  const companyId = company(req, res); if (!companyId) return;
  const id = Number(req.params.id);
  try {
    const space = await spaceAccess(id, companyId);
    if (!space) return res.status(404).json({ error: 'Collaboration space not found.' });
    if (!(await canManageSpace(req, space))) return res.status(403).json({ error: 'Only workspace administrators or the space creator can delete this space.' });
    await pool.execute('DELETE FROM collaboration_spaces WHERE id=? AND company_id=?', [id, companyId]);
    return res.status(204).end();
  } catch (error) { return next(error); }
});

router.post('/:id/members', async (req, res, next) => {
  const companyId = company(req, res); if (!companyId) return;
  const id = Number(req.params.id);
  const parsed = z.object({ employeeIds: z.array(z.number().int().positive()).min(1).max(200) }).safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success) return res.status(400).json({ error: 'Choose at least one employee to add.' });
  try {
    const space = await spaceAccess(id, companyId);
    if (!space) return res.status(404).json({ error: 'Collaboration space not found.' });
    if (!(await canManageSpace(req, space))) return res.status(403).json({ error: 'Only workspace administrators or the space creator can manage members.' });
    const unique = [...new Set(parsed.data.employeeIds)];
    const valid = await activeEmployees(companyId, unique);
    if (valid.length !== unique.length) return res.status(400).json({ error: 'Every member must be an active employee in this workspace.' });
    for (const employeeId of valid) await pool.execute('INSERT IGNORE INTO collaboration_members (space_id, employee_id) VALUES (?,?)', [id, employeeId]);
    return res.status(201).json({ data: { spaceId: id, employeeIds: valid } });
  } catch (error) { return next(error); }
});

router.delete('/:id/members/:employeeId', async (req, res, next) => {
  const companyId = company(req, res); if (!companyId) return;
  const id = Number(req.params.id); const employeeId = Number(req.params.employeeId);
  if (!Number.isSafeInteger(id) || !Number.isSafeInteger(employeeId)) return res.status(400).json({ error: 'Invalid member.' });
  try {
    const space = await spaceAccess(id, companyId);
    if (!space) return res.status(404).json({ error: 'Collaboration space not found.' });
    if (!(await canManageSpace(req, space))) return res.status(403).json({ error: 'Only workspace administrators or the space creator can manage members.' });
    const [result] = await pool.execute<ResultSetHeader>('DELETE FROM collaboration_members WHERE space_id=? AND employee_id=?', [id, employeeId]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Member not found in this space.' });
    return res.status(204).end();
  } catch (error) { return next(error); }
});

router.post('/:id/messages', async (req, res, next) => {
  const companyId = company(req, res); if (!companyId) return;
  const id = Number(req.params.id);
  const parsed = z.object({ body: z.string().trim().min(1).max(2000) }).safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success) return res.status(400).json({ error: 'Write a message before sending.' });
  try {
    const space = await spaceAccess(id, companyId);
    if (!space) return res.status(404).json({ error: 'Collaboration space not found.' });
    const [myEmployee] = await pool.execute<RowDataPacket[]>('SELECT id FROM employees WHERE user_id=? AND company_id=? LIMIT 1', [req.user!.id, companyId]);
    let isMember = false;
    if (myEmployee[0]) {
      const [membership] = await pool.execute<RowDataPacket[]>('SELECT 1 FROM collaboration_members WHERE space_id=? AND employee_id=? LIMIT 1', [id, myEmployee[0].id]);
      isMember = membership.length > 0;
    }
    if (req.user?.role !== 'company_admin' && !isMember) return res.status(403).json({ error: 'Join this collaboration space before posting a message.' });
    const [result] = await pool.execute<ResultSetHeader>(
      'INSERT INTO collaboration_messages (space_id, company_id, author_user_id, body) VALUES (?,?,?,?)',
      [id, companyId, req.user!.id, parsed.data.body],
    );
    await pool.execute('UPDATE collaboration_spaces SET updated_at=CURRENT_TIMESTAMP WHERE id=?', [id]);
    const [recipients] = await pool.execute<RowDataPacket[]>(
      `SELECT u.id AS userId, u.full_name AS authorName FROM collaboration_members cm
       JOIN employees e ON e.id=cm.employee_id AND e.company_id=?
       JOIN users u ON u.id=e.user_id WHERE cm.space_id=?`,
      [companyId, id],
    );
    const [authorRows] = await pool.execute<RowDataPacket[]>('SELECT full_name AS authorName FROM users WHERE id=?', [req.user!.id]);
    for (const recipient of recipients) {
      if (Number(recipient.userId) === req.user!.id) continue;
      await pool.execute(
        'INSERT INTO notifications (company_id,user_id,kind,title,body,entity_type,entity_id) VALUES (?,?,?,?,?,?,?)',
        [companyId, recipient.userId, 'collaboration_message', `New message in ${space.title}`, parsed.data.body.slice(0, 500), 'collaboration', id],
      );
    }
    return res.status(201).json({
      data: { id: result.insertId, spaceId: id, body: parsed.data.body, authorUserId: req.user!.id, authorName: authorRows[0]?.authorName ?? 'Workspace user', createdAt: new Date().toISOString() },
    });
  } catch (error) { return next(error); }
});

export default router;
