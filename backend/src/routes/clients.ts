import { Router } from 'express';
import bcrypt from 'bcryptjs';
import type { Request, Response } from 'express';
import type { RowDataPacket } from 'mysql2';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();
router.use(authenticate);

const clientInput = z.object({
  name: z.string().trim().min(2).max(180),
  contactName: z.string().trim().max(160).default(''),
  email: z.union([z.email().max(254), z.literal('')]).nullable().optional(),
  phone: z.string().trim().max(32).nullable().optional(),
  address: z.string().trim().max(4000).nullable().optional(),
  status: z.enum(['active', 'inactive', 'prospect']).default('active'),
});
const clientPatch = z.object({
  name: z.string().trim().min(2).max(180).optional(),
  contactName: z.string().trim().max(160).optional(),
  email: z.union([z.email().max(254), z.literal('')]).nullable().optional(),
  phone: z.string().trim().max(32).nullable().optional(),
  address: z.string().trim().max(4000).nullable().optional(),
  status: z.enum(['active', 'inactive', 'prospect']).optional(),
});

function companyId(req: Request, res: Response) {
  if (req.user?.role !== 'company_admin' || !req.user.companyId) {
    res.status(403).json({ error: 'Only company administrators can manage clients.' });
    return null;
  }
  return req.user.companyId;
}

function readCompany(req: Request, res: Response) {
  if (!['company_admin', 'project_manager'].includes(req.user?.role ?? '') || !req.user?.companyId) {
    res.status(403).json({ error: 'Client directory is not available to your account.' });
    return null;
  }
  return req.user.companyId;
}

router.get('/', async (req, res, next) => {
  const company = readCompany(req, res);
  if (!company) return;
  const search = String(req.query.q ?? '').trim().slice(0, 120);
  const status = ['active', 'inactive', 'prospect'].includes(String(req.query.status)) ? String(req.query.status) : null;
  try {
    const filters = ['c.company_id = ?'];
    const values: any[] = [company];
    if (search) { filters.push('(c.name LIKE ? OR c.contact_name LIKE ? OR c.email LIKE ?)'); values.push(`%${search}%`, `%${search}%`, `%${search}%`); }
    if (status) { filters.push('c.status = ?'); values.push(status); }
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT c.id, c.name, c.contact_name AS contactName, c.email, c.phone, c.address, c.status, c.created_at AS createdAt, COUNT(p.id) AS projectCount FROM clients c LEFT JOIN projects p ON p.client_id = c.id WHERE ${filters.join(' AND ')} GROUP BY c.id ORDER BY c.updated_at DESC LIMIT 250`,
      values,
    );
    return res.json({ data: rows });
  } catch (error) { return next(error); }
});

router.post('/', async (req, res, next) => {
  const company = companyId(req, res);
  if (!company) return;
  const input = clientInput.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Check the client details and try again.', fields: input.error.flatten().fieldErrors });
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const data = input.data;
    const [result] = await connection.execute<any>('INSERT INTO clients (company_id, name, contact_name, email, phone, address, status) VALUES (?, ?, ?, ?, ?, ?, ?)', [company, data.name, data.contactName, data.email || null, data.phone || null, data.address || null, data.status]);
    await connection.execute('INSERT INTO activity_logs (company_id, actor_user_id, entity_type, entity_id, action, after_json) VALUES (?, ?, ?, ?, ?, ?)', [company, req.user!.id, 'client', result.insertId, 'created', JSON.stringify(data)]);
    await connection.commit();
    return res.status(201).json({ data: { id: result.insertId, ...data, projectCount: 0 } });
  } catch (error) { await connection.rollback(); return next(error); }
  finally { connection.release(); }
});

router.patch('/:id', async (req, res, next) => {
  const company = companyId(req, res);
  if (!company) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid client id.' });
  const input = clientPatch.safeParse(req.body);
  if (!input.success || Object.keys(input.data ?? {}).length === 0) return res.status(400).json({ error: 'Provide valid client fields to update.' });
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute<RowDataPacket[]>('SELECT id, name, contact_name AS contactName, email, phone, address, status FROM clients WHERE id = ? AND company_id = ? FOR UPDATE', [id, company]);
    if (!rows[0]) { await connection.rollback(); return res.status(404).json({ error: 'Client not found.' }); }
    const before = rows[0];
    const data = input.data;
    const columns: Record<string, string> = { name: 'name', contactName: 'contact_name', email: 'email', phone: 'phone', address: 'address', status: 'status' };
    const assignments = Object.entries(data).map(([key]) => `${columns[key]} = ?`);
    const values = Object.entries(data).map(([key, value]) => key === 'email' || key === 'phone' || key === 'address' ? value || null : value);
    await connection.execute(`UPDATE clients SET ${assignments.join(', ')} WHERE id = ? AND company_id = ?`, [...values, id, company]);
    await connection.execute('INSERT INTO activity_logs (company_id, actor_user_id, entity_type, entity_id, action, before_json, after_json) VALUES (?, ?, ?, ?, ?, ?, ?)', [company, req.user!.id, 'client', id, 'updated', JSON.stringify(before), JSON.stringify(data)]);
    await connection.commit();
    return res.json({ data: { ...before, ...data, id } });
  } catch (error) { await connection.rollback(); return next(error); }
  finally { connection.release(); }
});

router.delete('/:id', async (req, res, next) => {
  const company = companyId(req, res);
  if (!company) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid client id.' });
  try {
    const [result] = await pool.execute<any>("UPDATE clients SET status = 'inactive' WHERE id = ? AND company_id = ? AND status <> 'inactive'", [id, company]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Client not found or already archived.' });
    await pool.execute('INSERT INTO activity_logs (company_id, actor_user_id, entity_type, entity_id, action, after_json) VALUES (?, ?, ?, ?, ?, ?)', [company, req.user!.id, 'client', id, 'archived', JSON.stringify({ status: 'inactive' })]);
    return res.status(204).end();
  } catch (error) { return next(error); }
});

router.get('/:id/portal-users', async (req,res,next)=>{const company=companyId(req,res);if(!company)return;const clientId=Number(req.params.id);if(!Number.isSafeInteger(clientId)||clientId<1)return res.status(400).json({error:'Invalid client id.'});try{const [rows]=await pool.execute<RowDataPacket[]>('SELECT u.id,u.full_name AS fullName,u.email,u.status,cu.created_at AS linkedAt FROM client_users cu JOIN users u ON u.id=cu.user_id WHERE cu.client_id=? AND cu.company_id=? ORDER BY u.full_name',[clientId,company]);return res.json({data:rows});}catch(error){return next(error);}});
router.post('/:id/portal-users', async (req,res,next)=>{const company=companyId(req,res);if(!company)return;const clientId=Number(req.params.id);const parsed=z.object({fullName:z.string().trim().min(2).max(160),email:z.email().max(254),password:z.string().min(12).max(200)}).safeParse(req.body);if(!Number.isSafeInteger(clientId)||clientId<1||!parsed.success)return res.status(400).json({error:'Enter a name, valid email, and password of at least 12 characters.'});const connection=await pool.getConnection();try{await connection.beginTransaction();const [clients]=await connection.execute<RowDataPacket[]>('SELECT id FROM clients WHERE id=? AND company_id=? AND status=\'active\' FOR UPDATE',[clientId,company]);if(!clients.length){await connection.rollback();return res.status(404).json({error:'Active client not found.'});}const [existing]=await connection.execute<RowDataPacket[]>('SELECT id FROM users WHERE email=?',[parsed.data.email.toLowerCase()]);if(existing.length){await connection.rollback();return res.status(409).json({error:'An account with this email already exists.'});}const passwordHash=await bcrypt.hash(parsed.data.password,12);const [created]=await connection.execute<any>('INSERT INTO users (company_id,email,password_hash,full_name,role,status) VALUES (?,?,?,?,\'client\',\'active\')',[company,parsed.data.email.toLowerCase(),passwordHash,parsed.data.fullName]);await connection.execute('INSERT INTO client_users (client_id,user_id,company_id) VALUES (?,?,?)',[clientId,created.insertId,company]);await connection.commit();return res.status(201).json({data:{id:created.insertId,clientId,fullName:parsed.data.fullName,email:parsed.data.email.toLowerCase(),status:'active'}});}catch(error){await connection.rollback();return next(error);}finally{connection.release();}});

export default router;
