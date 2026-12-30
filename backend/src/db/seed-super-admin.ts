import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { pool } from './pool.js';

const email = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.SUPER_ADMIN_PASSWORD;
if (!email) throw new Error('Set SUPER_ADMIN_EMAIL to the super-admin email address.');
if (password !== undefined && password !== '' && password.length < 12) throw new Error('SUPER_ADMIN_PASSWORD must be at least 12 characters.');

try {
  const [existing] = await pool.execute<any[]>('SELECT id,role,company_id FROM users WHERE email=? LIMIT 1', [email]);
  if (existing[0]) {
    if (existing[0].role !== 'super_admin' || existing[0].company_id !== null) throw new Error('This email already belongs to a non-super-admin account. Resolve that identity explicitly before retrying.');
    if (password) {
      const passwordHash = await bcrypt.hash(password, 12);
      await pool.execute("UPDATE users SET password_hash=?, status='active' WHERE id=?", [passwordHash, existing[0].id]);
      console.log(`Updated super-admin password for ${email}. Sign in with email/password or Clerk.`);
    } else {
      console.log(`Super-admin account already exists for ${email}.`);
    }
  } else {
    const passwordHash = await bcrypt.hash(password || randomBytes(48).toString('base64url'), 12);
    await pool.execute(`INSERT INTO users (company_id,email,password_hash,full_name,role,status)
      VALUES (NULL,?,?,?,'super_admin','active')`, [email, passwordHash, 'WorkSphere System Administrator']);
    console.log(password
      ? `Created super-admin account for ${email}. Sign in with email/password or Clerk.`
      : `Created super-admin identity for ${email}. Sign in through Clerk using this email.`);
  }
} finally { await pool.end(); }
