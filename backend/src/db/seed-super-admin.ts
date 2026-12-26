import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { pool } from './pool.js';

const email = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
if (!email) throw new Error('Set SUPER_ADMIN_EMAIL to the email used by your verified Clerk account.');

try {
  const [existing] = await pool.execute<any[]>('SELECT id,role,company_id FROM users WHERE email=? LIMIT 1', [email]);
  if (existing[0]) {
    if (existing[0].role !== 'super_admin' || existing[0].company_id !== null) throw new Error('This email already belongs to a non-super-admin account. Resolve that identity explicitly before retrying.');
    console.log(`Super-admin account already exists for ${email}.`);
  } else {
    const passwordHash = await bcrypt.hash(randomBytes(48).toString('base64url'), 12);
    await pool.execute(`INSERT INTO users (company_id,email,password_hash,full_name,role,status)
      VALUES (NULL,?,?,?,'super_admin','active')`, [email, passwordHash, 'WorkSphere System Administrator']);
    console.log(`Created super-admin identity for ${email}. Sign in through Clerk using this email.`);
  }
} finally { await pool.end(); }
