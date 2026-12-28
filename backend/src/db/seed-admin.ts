import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { pool } from './pool.js';
import { bootstrapWorkspace } from '../services/workspaceBootstrap.js';

const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD;
const companyName = process.env.COMPANY_NAME?.trim();
if (!email || !password || !companyName || password.length < 12) {
  throw new Error('Set ADMIN_EMAIL, COMPANY_NAME, and an ADMIN_PASSWORD of at least 12 characters in .env.');
}

const connection = await pool.getConnection();
try {
  await connection.beginTransaction();
  const [existing] = await connection.execute<any[]>('SELECT id FROM users WHERE email = ? LIMIT 1', [email]);
  if (existing.length) throw new Error('That administrator email already exists.');
  const slug = companyName.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 90);
  const companySlug = `${slug}-${Date.now().toString(36)}`;
  const [company] = await connection.execute<any>('INSERT INTO companies (name, slug) VALUES (?, ?)', [companyName, companySlug]);
  await bootstrapWorkspace(connection, Number(company.insertId), companyName, companySlug);
  const hash = await bcrypt.hash(password, 12);
  await connection.execute('INSERT INTO users (company_id, email, password_hash, full_name, role) VALUES (?, ?, ?, ?, ?)', [company.insertId, email, hash, 'Workspace Admin', 'company_admin']);
  await connection.commit();
  console.log(`Created company admin ${email}.`);
} catch (error) {
  await connection.rollback();
  throw error;
} finally {
  connection.release();
  await pool.end();
}
