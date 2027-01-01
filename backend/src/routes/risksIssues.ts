import { Router } from 'express';
import type { Request, Response } from 'express';
import type { RowDataPacket } from 'mysql2';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { authenticate } from '../middleware/auth.js';
import { canAccessProject, canManageProjectId } from '../services/projectAccess.js';
import { removeStoredFile } from '../services/fileStorage.js';

const router = Router();
router.use(authenticate);

type ModuleUser = { id: number; companyId: number | null; role: string };
const currentUser = (req: Request) => req.user as ModuleUser;

router.use('/risks', (req, res, next) => {
  if (currentUser(req).role === 'client') return res.status(403).json({ error: 'Client accounts cannot access the risk register.' });
  return next();
});
router.use('/issues', (req, res, next) => {
  if (currentUser(req).role === 'client') return res.status(403).json({ error: 'Client accounts cannot access issue management.' });
  return next();
});

const probabilities = ['low', 'medium', 'high'] as const;
const impacts = ['low', 'medium', 'high', 'critical'] as const;
const riskStatuses = ['open', 'monitoring', 'mitigated', 'closed'] as const;
const priorities = ['low', 'medium', 'high', 'urgent'] as const;
const severities = ['low', 'medium', 'high', 'critical'] as const;
const issueStatuses = ['open', 'in_progress', 'blocked', 'resolved', 'closed'] as const;
const managerRoles = ['super_admin', 'company_admin', 'project_manager'];

const riskCreateSchema = z.object({
  projectId: z.number().int().positive(),
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().max(12000).nullable().optional(),
  category: z.string().trim().min(1).max(80).default('general'),
  probability: z.enum(probabilities).default('medium'),
  impact: z.enum(impacts).default('medium'),
  ownerId: z.number().int().positive().nullable().optional(),
  mitigation: z.string().trim().max(12000).nullable().optional(),
  dueDate: z.iso.date().nullable().optional(),
  status: z.enum(riskStatuses).default('open'),
}).strict();
const riskPatchSchema = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  description: z.string().trim().max(12000).nullable().optional(),
  category: z.string().trim().min(1).max(80).optional(),
  probability: z.enum(probabilities).optional(),
  impact: z.enum(impacts).optional(),
  ownerId: z.number().int().positive().nullable().optional(),
  mitigation: z.string().trim().max(12000).nullable().optional(),
  dueDate: z.iso.date().nullable().optional(),
  status: z.enum(riskStatuses).optional(),
}).strict();
const issueCreateSchema = z.object({
  projectId: z.number().int().positive(),
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().max(12000).nullable().optional(),
  priority: z.enum(priorities).default('medium'),
  severity: z.enum(severities).default('medium'),
  ownerId: z.number().int().positive().nullable().optional(),
  dueDate: z.iso.date().nullable().optional(),
}).strict();
const issuePatchSchema = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  description: z.string().trim().max(12000).nullable().optional(),
  resolution: z.string().trim().max(12000).nullable().optional(),
  priority: z.enum(priorities).optional(),
  severity: z.enum(severities).optional(),
  ownerId: z.number().int().positive().nullable().optional(),
  dueDate: z.iso.date().nullable().optional(),
  status: z.enum(issueStatuses).optional(),
  escalationLevel: z.number().int().min(0).max(5).optional(),
}).strict();
const escalateSchema = z.object({
  level: z.number().int().min(1).max(5).optional(),
  note: z.string().trim().max(2000).nullable().optional(),
}).strict();
const commentSchema = z.object({ body: z.string().trim().min(1).max(8000) }).strict();

function parseId(raw: unknown): number | null {
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function hasManagerRole(user: ModuleUser) {
  return managerRoles.includes(user.role);
}

function parseJson(value: unknown): unknown {
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (Buffer.isBuffer(value)) {
    try {
      return JSON.parse(value.toString('utf8'));
    } catch {
      return null;
    }
  }
  return value ?? null;
}

const probabilityScore: Record<string, number> = { low: 1, medium: 2, high: 3 };
const impactScore: Record<string, number> = { low: 1, medium: 2, high: 3, critical: 4 };
function riskScore(probability: string, impact: string) {
  return (probabilityScore[probability] ?? 2) * (impactScore[impact] ?? 2);
}
function severityFor(score: number) {
  return score >= 9 ? 'critical' : score >= 6 ? 'high' : score >= 3 ? 'medium' : 'low';
}

async function requireProject(req: Request, res: Response, projectId: number, manage = false): Promise<boolean> {
  if (!Number.isSafeInteger(projectId) || projectId < 1) {
    res.status(400).json({ error: 'Invalid project id.' });
    return false;
  }
  const user = currentUser(req);
  const allowed = manage ? await canManageProjectId(user, projectId) : await canAccessProject(user, projectId);
  if (!allowed) {
    res.status(404).json({ error: 'Project not found or access denied.' });
    return false;
  }
  return true;
}

async function companyForProject(user: ModuleUser, projectId: number) {
  if (user.companyId) return user.companyId;
  const [rows] = await pool.execute<RowDataPacket[]>('SELECT company_id FROM projects WHERE id=?', [projectId]);
  return rows[0] ? Number(rows[0].company_id) : 0;
}

async function validOwner(ownerId: number, companyId: number) {
  const [rows] = await pool.execute<RowDataPacket[]>("SELECT id FROM employees WHERE id=? AND company_id=? AND employment_status <> 'inactive' LIMIT 1", [ownerId, companyId]);
  return rows.length > 0;
}

async function isIssueOwner(user: ModuleUser, ownerId: number | null) {
  if (!ownerId || !user.companyId) return false;
  const [rows] = await pool.execute<RowDataPacket[]>('SELECT id FROM employees WHERE id=? AND user_id=? AND company_id=? LIMIT 1', [ownerId, user.id, user.companyId]);
  return rows.length > 0;
}

async function addHistory(
  db: { execute: (...args: any[]) => Promise<any> },
  table: 'risk_history' | 'issue_history',
  companyId: number,
  recordId: number,
  actorId: number,
  action: string,
  before: unknown,
  after: unknown,
) {
  const column = table === 'risk_history' ? 'risk_id' : 'issue_id';
  await db.execute(
    `INSERT INTO ${table} (company_id, ${column}, actor_user_id, action, before_json, after_json) VALUES (?, ?, ?, ?, ?, ?)`,
    [companyId, recordId, actorId, action, before == null ? null : JSON.stringify(before), after == null ? null : JSON.stringify(after)],
  );
}

/* ------------------------------- Risks ------------------------------- */

const riskSelect = `SELECT r.id, r.project_id AS projectId, r.owner_id AS ownerId, r.title, r.description, r.category, r.probability, r.impact, r.mitigation,
  DATE_FORMAT(r.due_date, '%Y-%m-%d') AS dueDate, r.status, r.created_at AS createdAt, r.updated_at AS updatedAt,
  p.name AS projectName, owner.full_name AS ownerName, owner.id AS ownerUserId
  FROM risks r JOIN projects p ON p.id=r.project_id LEFT JOIN employees e ON e.id=r.owner_id LEFT JOIN users owner ON owner.id=e.user_id`;

function mapRiskRow(row: RowDataPacket) {
  const score = riskScore(String(row.probability), String(row.impact));
  return {
    ...row,
    id: Number(row.id),
    projectId: Number(row.projectId),
    ownerId: row.ownerId === null || row.ownerId === undefined ? null : Number(row.ownerId),
    ownerUserId: row.ownerUserId === null || row.ownerUserId === undefined ? null : Number(row.ownerUserId),
    riskScore: score,
    severity: severityFor(score),
  };
}

async function fetchRiskDto(id: number, companyId: number | null) {
  const [rows] = await pool.execute<RowDataPacket[]>(`${riskSelect} WHERE r.id=? AND (? IS NULL OR r.company_id=?)`, [id, companyId, companyId]);
  return rows[0] ? mapRiskRow(rows[0]) : null;
}

async function findRisk(req: Request, id: number) {
  const user = currentUser(req);
  const [rows] = await pool.execute<RowDataPacket[]>("SELECT r.*, DATE_FORMAT(r.due_date, '%Y-%m-%d') AS dueDateText FROM risks r WHERE r.id=? AND (? IS NULL OR r.company_id=?)", [id, user.companyId, user.companyId]);
  return rows[0] ?? null;
}

function riskSnapshot(row: RowDataPacket) {
  return {
    title: row.title,
    description: row.description ?? null,
    category: row.category,
    probability: row.probability,
    impact: row.impact,
    ownerId: row.owner_id === null || row.owner_id === undefined ? null : Number(row.owner_id),
    mitigation: row.mitigation ?? null,
    dueDate: row.dueDateText ?? null,
    status: row.status,
  };
}

router.get('/risks', async (req, res, next) => {
  try {
    const user = currentUser(req);
    const [rows] = await pool.execute<RowDataPacket[]>(`${riskSelect} WHERE (? IS NULL OR r.company_id=?) ORDER BY r.updated_at DESC, r.id DESC LIMIT 500`, [user.companyId, user.companyId]);
    const data = [];
    for (const row of rows) if (await canAccessProject(user, Number(row.projectId))) data.push(mapRiskRow(row));
    return res.json({ data });
  } catch (error) {
    return next(error);
  }
});

router.post('/risks', async (req, res, next) => {
  const user = currentUser(req);
  if (!hasManagerRole(user)) return res.status(403).json({ error: 'Only workspace administrators and project managers can create risks.' });
  const parsed = riskCreateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Check risk fields.', fields: parsed.error.flatten().fieldErrors });
  try {
    const data = parsed.data;
    if (!(await requireProject(req, res, data.projectId, true))) return;
    const companyId = await companyForProject(user, data.projectId);
    if (data.ownerId && !(await validOwner(data.ownerId, companyId))) return res.status(400).json({ error: 'Choose an active responsible person from this workspace.' });
    const score = riskScore(data.probability, data.impact);
    const severity = severityFor(score);
    const connection = await pool.getConnection();
    let id: number;
    try {
      await connection.beginTransaction();
      const [result] = await connection.execute<any>(
        'INSERT INTO risks (company_id, project_id, owner_id, title, description, category, probability, impact, severity, mitigation, due_date, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [companyId, data.projectId, data.ownerId ?? null, data.title, data.description ?? null, data.category, data.probability, data.impact, severity, data.mitigation ?? null, data.dueDate ?? null, data.status],
      );
      id = Number(result.insertId);
      if (!id) throw new Error('Could not save risk.');
      await addHistory(connection, 'risk_history', companyId, id, user.id, 'created', null, {
        title: data.title,
        description: data.description ?? null,
        category: data.category,
        probability: data.probability,
        impact: data.impact,
        severity,
        ownerId: data.ownerId ?? null,
        mitigation: data.mitigation ?? null,
        dueDate: data.dueDate ?? null,
        status: data.status,
      });
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    return res.status(201).json({ data: await fetchRiskDto(id, companyId) });
  } catch (error) {
    return next(error);
  }
});

router.get('/risks/:id', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid risk id.' });
    const row = await findRisk(req, id);
    if (!row) return res.status(404).json({ error: 'Risk not found.' });
    if (!(await requireProject(req, res, Number(row.project_id)))) return;
    return res.json({ data: await fetchRiskDto(id, currentUser(req).companyId) });
  } catch (error) {
    return next(error);
  }
});

router.patch('/risks/:id', async (req, res, next) => {
  const user = currentUser(req);
  if (!hasManagerRole(user)) return res.status(403).json({ error: 'Only workspace administrators and project managers can update risks.' });
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid risk id.' });
  const parsed = riskPatchSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide valid risk changes.', fields: parsed.error.flatten().fieldErrors });
  const data = parsed.data;
  if (!Object.keys(data).length) return res.status(400).json({ error: 'Provide valid risk changes.' });
  try {
    const row = await findRisk(req, id);
    if (!row) return res.status(404).json({ error: 'Risk not found.' });
    if (!(await requireProject(req, res, Number(row.project_id), true))) return;
    const companyId = Number(row.company_id);
    if (data.ownerId && !(await validOwner(data.ownerId, companyId))) return res.status(400).json({ error: 'Choose an active responsible person from this workspace.' });
    const before = riskSnapshot(row);
    const probability = data.probability ?? String(row.probability);
    const impact = data.impact ?? String(row.impact);
    const severity = severityFor(riskScore(probability, impact));
    const columnMap: Record<string, string> = { title: 'title', description: 'description', category: 'category', probability: 'probability', impact: 'impact', ownerId: 'owner_id', mitigation: 'mitigation', dueDate: 'due_date', status: 'status' };
    const fields: string[] = [];
    const values: any[] = [];
    for (const [key, value] of Object.entries(data)) {
      fields.push(`${columnMap[key]}=?`);
      values.push(value);
    }
    if (data.probability !== undefined || data.impact !== undefined) {
      fields.push('severity=?');
      values.push(severity);
    }
    const after = { ...before, ...data, ...(data.probability !== undefined || data.impact !== undefined ? { severity } : {}) };
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.execute(`UPDATE risks SET ${fields.join(', ')} WHERE id=? AND company_id=?`, [...values, id, companyId]);
      await addHistory(connection, 'risk_history', companyId, id, user.id, 'updated', before, after);
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    return res.json({ data: await fetchRiskDto(id, companyId) });
  } catch (error) {
    return next(error);
  }
});

router.delete('/risks/:id', async (req, res, next) => {
  const user = currentUser(req);
  if (!hasManagerRole(user)) return res.status(403).json({ error: 'Only workspace administrators and project managers can delete risks.' });
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid risk id.' });
  try {
    const row = await findRisk(req, id);
    if (!row) return res.status(404).json({ error: 'Risk not found.' });
    if (!(await requireProject(req, res, Number(row.project_id), true))) return;
    await pool.execute('DELETE FROM risks WHERE id=? AND company_id=?', [id, row.company_id]);
    return res.status(204).end();
  } catch (error) {
    return next(error);
  }
});

router.get('/risks/:id/history', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid risk id.' });
    const row = await findRisk(req, id);
    if (!row) return res.status(404).json({ error: 'Risk not found.' });
    if (!(await requireProject(req, res, Number(row.project_id)))) return;
    const [events] = await pool.execute<RowDataPacket[]>(
      `SELECT h.id, h.action, h.actor_user_id AS actorId, u.full_name AS actorName, h.before_json AS beforeJson, h.after_json AS afterJson, h.created_at AS createdAt
       FROM risk_history h LEFT JOIN users u ON u.id=h.actor_user_id WHERE h.risk_id=? ORDER BY h.created_at DESC, h.id DESC`,
      [id],
    );
    return res.json({
      data: events.map((event) => ({
        id: Number(event.id),
        action: event.action,
        actorId: Number(event.actorId),
        actorName: event.actorName ?? 'System',
        before: parseJson(event.beforeJson),
        after: parseJson(event.afterJson),
        createdAt: event.createdAt,
      })),
    });
  } catch (error) {
    return next(error);
  }
});

/* ------------------------------- Issues ------------------------------- */

const issueSelect = `SELECT i.id, i.project_id AS projectId, i.reported_by AS reportedById, reporter.full_name AS reportedByName,
  i.owner_id AS ownerId, owner.id AS ownerUserId, owner.full_name AS ownerName, i.title, i.description, i.resolution, i.priority, i.severity, i.status,
  i.escalation_level AS escalationLevel, DATE_FORMAT(i.due_date, '%Y-%m-%d') AS dueDate, i.resolved_at AS resolvedAt, i.created_at AS createdAt, i.updated_at AS updatedAt,
  p.name AS projectName,
  (SELECT COUNT(*) FROM issue_comments c WHERE c.issue_id=i.id) AS commentCount,
  (SELECT COUNT(*) FROM secure_files f WHERE f.issue_id=i.id) AS attachmentCount
  FROM issues i JOIN projects p ON p.id=i.project_id LEFT JOIN employees e ON e.id=i.owner_id LEFT JOIN users owner ON owner.id=e.user_id JOIN users reporter ON reporter.id=i.reported_by`;

function mapIssueRow(row: RowDataPacket) {
  return {
    ...row,
    id: Number(row.id),
    projectId: Number(row.projectId),
    reportedById: Number(row.reportedById),
    ownerId: row.ownerId === null || row.ownerId === undefined ? null : Number(row.ownerId),
    ownerUserId: row.ownerUserId === null || row.ownerUserId === undefined ? null : Number(row.ownerUserId),
    escalationLevel: Number(row.escalationLevel ?? 0),
    commentCount: Number(row.commentCount ?? 0),
    attachmentCount: Number(row.attachmentCount ?? 0),
  };
}

async function fetchIssueDto(id: number, companyId: number | null) {
  const [rows] = await pool.execute<RowDataPacket[]>(`${issueSelect} WHERE i.id=? AND (? IS NULL OR i.company_id=?)`, [id, companyId, companyId]);
  return rows[0] ? mapIssueRow(rows[0]) : null;
}

async function findIssue(req: Request, id: number) {
  const user = currentUser(req);
  const [rows] = await pool.execute<RowDataPacket[]>("SELECT i.*, DATE_FORMAT(i.due_date, '%Y-%m-%d') AS dueDateText FROM issues i WHERE i.id=? AND (? IS NULL OR i.company_id=?)", [id, user.companyId, user.companyId]);
  return rows[0] ?? null;
}

function issueSnapshot(row: RowDataPacket) {
  return {
    title: row.title,
    description: row.description ?? null,
    resolution: row.resolution ?? null,
    priority: row.priority,
    severity: row.severity,
    ownerId: row.owner_id === null || row.owner_id === undefined ? null : Number(row.owner_id),
    dueDate: row.dueDateText ?? null,
    status: row.status,
    escalationLevel: Number(row.escalation_level ?? 0),
  };
}

async function fetchIssueHistory(issueId: number) {
  const [events] = await pool.execute<RowDataPacket[]>(
    `SELECT h.id, h.action, h.actor_user_id AS actorId, u.full_name AS actorName, h.before_json AS beforeJson, h.after_json AS afterJson, h.created_at AS createdAt
     FROM issue_history h LEFT JOIN users u ON u.id=h.actor_user_id WHERE h.issue_id=? ORDER BY h.created_at DESC, h.id DESC`,
    [issueId],
  );
  return events.map((event) => ({
    id: Number(event.id),
    action: event.action,
    actorId: Number(event.actorId),
    actorName: event.actorName ?? 'System',
    before: parseJson(event.beforeJson),
    after: parseJson(event.afterJson),
    createdAt: event.createdAt,
  }));
}

router.get('/issues', async (req, res, next) => {
  try {
    const user = currentUser(req);
    const [rows] = await pool.execute<RowDataPacket[]>(`${issueSelect} WHERE (? IS NULL OR i.company_id=?) ORDER BY i.updated_at DESC, i.id DESC LIMIT 500`, [user.companyId, user.companyId]);
    const data = [];
    for (const row of rows) if (await canAccessProject(user, Number(row.projectId))) data.push(mapIssueRow(row));
    return res.json({ data });
  } catch (error) {
    return next(error);
  }
});

router.post('/issues', async (req, res, next) => {
  const user = currentUser(req);
  const parsed = issueCreateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Check issue fields.', fields: parsed.error.flatten().fieldErrors });
  try {
    const data = parsed.data;
    if (!(await requireProject(req, res, data.projectId))) return;
    const companyId = await companyForProject(user, data.projectId);
    if (data.ownerId && !(await validOwner(data.ownerId, companyId))) return res.status(400).json({ error: 'Choose an active assignee from this workspace.' });
    const connection = await pool.getConnection();
    let id: number;
    try {
      await connection.beginTransaction();
      const [result] = await connection.execute<any>(
        'INSERT INTO issues (company_id, project_id, reported_by, owner_id, title, description, priority, severity, due_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [companyId, data.projectId, user.id, data.ownerId ?? null, data.title, data.description ?? null, data.priority, data.severity, data.dueDate ?? null],
      );
      id = Number(result.insertId);
      if (!id) throw new Error('Could not save issue.');
      await addHistory(connection, 'issue_history', companyId, id, user.id, 'created', null, {
        title: data.title,
        description: data.description ?? null,
        resolution: null,
        priority: data.priority,
        severity: data.severity,
        ownerId: data.ownerId ?? null,
        dueDate: data.dueDate ?? null,
        status: 'open',
        escalationLevel: 0,
      });
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    return res.status(201).json({ data: await fetchIssueDto(id, companyId) });
  } catch (error) {
    return next(error);
  }
});

router.get('/issues/:id', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid issue id.' });
    const row = await findIssue(req, id);
    if (!row) return res.status(404).json({ error: 'Issue not found.' });
    if (!(await requireProject(req, res, Number(row.project_id)))) return;
    return res.json({ data: await fetchIssueDto(id, currentUser(req).companyId) });
  } catch (error) {
    return next(error);
  }
});

router.patch('/issues/:id', async (req, res, next) => {
  const user = currentUser(req);
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid issue id.' });
  const parsed = issuePatchSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide valid issue changes.', fields: parsed.error.flatten().fieldErrors });
  const data = parsed.data;
  if (!Object.keys(data).length) return res.status(400).json({ error: 'Provide valid issue changes.' });
  try {
    const row = await findIssue(req, id);
    if (!row) return res.status(404).json({ error: 'Issue not found.' });
    const projectId = Number(row.project_id);
    if (!(await requireProject(req, res, projectId))) return;
    const privileged = hasManagerRole(user) && (await canManageProjectId(user, projectId));
    const keys = Object.keys(data);
    if (!privileged) {
      const ownerMatch = await isIssueOwner(user, row.owner_id === null || row.owner_id === undefined ? null : Number(row.owner_id));
      const reporterMatch = Number(row.reported_by) === user.id;
      if (!ownerMatch && !reporterMatch) return res.status(403).json({ error: 'Only project managers, the reporter, or the assignee can update this issue.' });
      if (keys.some((key) => key !== 'status' && key !== 'resolution')) {
        return res.status(403).json({ error: 'Only project managers can edit issue details, assignment, priority, severity, or due dates.' });
      }
    }
    const companyId = Number(row.company_id);
    if (data.ownerId && !(await validOwner(data.ownerId, companyId))) return res.status(400).json({ error: 'Choose an active assignee from this workspace.' });

    const updates: Record<string, unknown> = { ...data };
    let nextResolution: string | null = row.resolution ?? null;
    if ('resolution' in updates) {
      const rawResolution = updates.resolution;
      nextResolution = typeof rawResolution === 'string' && rawResolution.trim() !== '' ? rawResolution : null;
      updates.resolution = nextResolution;
    }
    const nextStatus = data.status ?? String(row.status);
    if (nextStatus === 'resolved' && !nextResolution) return res.status(400).json({ error: 'Resolution is required when marking an issue as resolved.' });

    const columnMap: Record<string, string> = {
      title: 'title',
      description: 'description',
      resolution: 'resolution',
      priority: 'priority',
      severity: 'severity',
      ownerId: 'owner_id',
      dueDate: 'due_date',
      status: 'status',
      escalationLevel: 'escalation_level',
    };
    const fields: string[] = [];
    const values: any[] = [];
    for (const [key, value] of Object.entries(updates)) {
      fields.push(`${columnMap[key]}=?`);
      values.push(value);
    }
    if (data.status !== undefined) {
      if (data.status === 'resolved') fields.push('resolved_at=NOW()');
      else if (data.status === 'closed') fields.push('resolved_at=COALESCE(resolved_at, NOW())');
      else fields.push('resolved_at=NULL');
    }
    const before = issueSnapshot(row);
    const after = { ...before, ...updates };
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.execute(`UPDATE issues SET ${fields.join(', ')} WHERE id=? AND company_id=?`, [...values, id, companyId]);
      await addHistory(connection, 'issue_history', companyId, id, user.id, 'updated', before, after);
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    return res.json({ data: await fetchIssueDto(id, companyId) });
  } catch (error) {
    return next(error);
  }
});

router.post('/issues/:id/escalate', async (req, res, next) => {
  const user = currentUser(req);
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid issue id.' });
  const parsed = escalateSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Provide a valid escalation level (1-5) and an optional note.' });
  try {
    const row = await findIssue(req, id);
    if (!row) return res.status(404).json({ error: 'Issue not found.' });
    const projectId = Number(row.project_id);
    if (!(await requireProject(req, res, projectId))) return;
    const privileged = hasManagerRole(user) && (await canManageProjectId(user, projectId));
    if (!privileged) {
      const ownerMatch = await isIssueOwner(user, row.owner_id === null || row.owner_id === undefined ? null : Number(row.owner_id));
      const reporterMatch = Number(row.reported_by) === user.id;
      if (!ownerMatch && !reporterMatch) return res.status(403).json({ error: 'Only project managers, the reporter, or the assignee can escalate this issue.' });
    }
    const currentLevel = Number(row.escalation_level ?? 0);
    let nextLevel: number;
    if (parsed.data.level !== undefined) {
      if (parsed.data.level <= currentLevel) return res.status(400).json({ error: `Choose an escalation level higher than the current level (${currentLevel}).` });
      nextLevel = parsed.data.level;
    } else {
      if (currentLevel >= 5) return res.status(400).json({ error: 'This issue is already at the maximum escalation level.' });
      nextLevel = currentLevel + 1;
    }
    const note = parsed.data.note?.trim() ? parsed.data.note.trim() : null;
    const companyId = Number(row.company_id);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.execute('UPDATE issues SET escalation_level=? WHERE id=? AND company_id=?', [nextLevel, id, companyId]);
      await addHistory(connection, 'issue_history', companyId, id, user.id, 'escalated', { escalationLevel: currentLevel }, { escalationLevel: nextLevel, note });
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    return res.json({ data: await fetchIssueDto(id, companyId) });
  } catch (error) {
    return next(error);
  }
});

router.delete('/issues/:id', async (req, res, next) => {
  const user = currentUser(req);
  if (!hasManagerRole(user)) return res.status(403).json({ error: 'Only workspace administrators and project managers can delete issues.' });
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid issue id.' });
  try {
    const row = await findIssue(req, id);
    if (!row) return res.status(404).json({ error: 'Issue not found.' });
    if (!(await requireProject(req, res, Number(row.project_id), true))) return;
    const [files] = await pool.execute<RowDataPacket[]>(
      'SELECT storage_key AS storageKey FROM secure_files WHERE issue_id=? UNION SELECT v.storage_key AS storageKey FROM secure_file_versions v JOIN secure_files f ON f.id=v.file_id WHERE f.issue_id=?',
      [id, id],
    );
    await pool.execute('DELETE FROM issues WHERE id=? AND company_id=?', [id, row.company_id]);
    await Promise.all(files.map((file) => removeStoredFile(String(file.storageKey))));
    return res.status(204).end();
  } catch (error) {
    return next(error);
  }
});

router.get('/issues/:id/history', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid issue id.' });
    const row = await findIssue(req, id);
    if (!row) return res.status(404).json({ error: 'Issue not found.' });
    if (!(await requireProject(req, res, Number(row.project_id)))) return;
    return res.json({ data: await fetchIssueHistory(id) });
  } catch (error) {
    return next(error);
  }
});

router.get('/issues/:id/comments', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid issue id.' });
    const row = await findIssue(req, id);
    if (!row) return res.status(404).json({ error: 'Issue not found.' });
    if (!(await requireProject(req, res, Number(row.project_id)))) return;
    const [comments] = await pool.execute<RowDataPacket[]>(
      `SELECT c.id, c.issue_id AS issueId, c.user_id AS userId, u.full_name AS authorName, c.body, c.created_at AS createdAt
       FROM issue_comments c JOIN users u ON u.id=c.user_id WHERE c.issue_id=? AND c.company_id=? ORDER BY c.created_at ASC, c.id ASC`,
      [id, row.company_id],
    );
    return res.json({ data: comments.map((comment) => ({ ...comment, id: Number(comment.id), issueId: Number(comment.issueId), userId: Number(comment.userId) })) });
  } catch (error) {
    return next(error);
  }
});

router.post('/issues/:id/comments', async (req, res, next) => {
  const user = currentUser(req);
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid issue id.' });
  const parsed = commentSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Comment is required and must be 8,000 characters or fewer.' });
  try {
    const row = await findIssue(req, id);
    if (!row) return res.status(404).json({ error: 'Issue not found.' });
    if (!(await requireProject(req, res, Number(row.project_id)))) return;
    const [result] = await pool.execute<any>('INSERT INTO issue_comments (company_id, issue_id, user_id, body) VALUES (?, ?, ?, ?)', [row.company_id, id, user.id, parsed.data.body]);
    const [comments] = await pool.execute<RowDataPacket[]>(
      'SELECT c.id, c.issue_id AS issueId, c.user_id AS userId, u.full_name AS authorName, c.body, c.created_at AS createdAt FROM issue_comments c JOIN users u ON u.id=c.user_id WHERE c.id=?',
      [result.insertId],
    );
    const comment = comments[0];
    return res.status(201).json({ data: { ...comment, id: Number(comment.id), issueId: Number(comment.issueId), userId: Number(comment.userId) } });
  } catch (error) {
    return next(error);
  }
});

router.delete('/issues/:id/comments/:commentId', async (req, res, next) => {
  const user = currentUser(req);
  const id = parseId(req.params.id);
  const commentId = parseId(req.params.commentId);
  if (!id || !commentId) return res.status(400).json({ error: 'Invalid issue or comment id.' });
  try {
    const row = await findIssue(req, id);
    if (!row) return res.status(404).json({ error: 'Issue not found.' });
    const projectId = Number(row.project_id);
    if (!(await requireProject(req, res, projectId))) return;
    const [comments] = await pool.execute<RowDataPacket[]>('SELECT id, user_id AS userId FROM issue_comments WHERE id=? AND issue_id=? AND company_id=?', [commentId, id, row.company_id]);
    const comment = comments[0];
    if (!comment) return res.status(404).json({ error: 'Comment not found.' });
    const canDelete = Number(comment.userId) === user.id || (hasManagerRole(user) && (await canManageProjectId(user, projectId)));
    if (!canDelete) return res.status(403).json({ error: 'Only the comment author or a project manager can delete this comment.' });
    await pool.execute('DELETE FROM issue_comments WHERE id=? AND issue_id=? AND company_id=?', [commentId, id, row.company_id]);
    return res.status(204).end();
  } catch (error) {
    return next(error);
  }
});

router.get('/issues/:id/attachments', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid issue id.' });
    const row = await findIssue(req, id);
    if (!row) return res.status(404).json({ error: 'Issue not found.' });
    if (!(await requireProject(req, res, Number(row.project_id)))) return;
    const [files] = await pool.execute<RowDataPacket[]>(
      `SELECT f.id, f.project_id AS projectId, f.issue_id AS issueId, f.original_name AS name, f.mime_type AS mimeType, f.byte_size AS byteSize,
         f.current_version AS currentVersion, f.uploaded_by AS uploadedById, up.full_name AS uploadedBy, f.created_at AS createdAt, f.updated_at AS updatedAt
       FROM secure_files f JOIN users up ON up.id=f.uploaded_by WHERE f.issue_id=? AND f.company_id=? ORDER BY f.created_at DESC, f.id DESC`,
      [id, row.company_id],
    );
    return res.json({
      data: files.map((file) => ({
        ...file,
        id: Number(file.id),
        projectId: Number(file.projectId),
        issueId: Number(file.issueId),
        byteSize: Number(file.byteSize),
        currentVersion: Number(file.currentVersion),
        uploadedById: Number(file.uploadedById),
      })),
    });
  } catch (error) {
    return next(error);
  }
});

export default router;
