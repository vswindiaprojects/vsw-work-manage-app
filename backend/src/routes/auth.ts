import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { createClerkClient, verifyToken } from '@clerk/backend';
import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { requiredSecret } from '../middleware/auth.js';
import { bootstrapWorkspace } from '../services/workspaceBootstrap.js';

const router = Router();
const loginSchema = z.object({ email: z.email().max(254), password: z.string().min(1).max(200) });
const passwordSchema = z.string().min(12).max(200);
const registerSchema = z.object({ name: z.string().trim().min(2).max(160), companyName: z.string().trim().min(2).max(160), email: z.email().max(254), password: passwordSchema });
const tokenSchema = z.object({ token: z.string().min(40).max(200) });
const refreshCookie = 'worksphere_refresh';
const refreshLifetimeMs = 30 * 24 * 60 * 60 * 1000;
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

function appUrl() {
  const url = process.env.APP_URL?.replace(/\/$/, '');
  if (!url) throw new Error('APP_URL is not configured.');
  return url;
}

function setRefreshCookie(res: import('express').Response, token: string) {
  const production = process.env.NODE_ENV === 'production';
  res.cookie(refreshCookie, token, { httpOnly: true, secure: production, sameSite: production ? 'none' : 'lax', path: '/api/auth', maxAge: refreshLifetimeMs });
}

function readCookie(req: import('express').Request, name: string) {
  const header = req.headers.cookie ?? '';
  const item = header.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return item ? decodeURIComponent(item.slice(name.length + 1)) : null;
}

function createAccessToken(user: { id: number; company_id: number | null; role: string }) {
  return jwt.sign({ sub: String(user.id), companyId: user.company_id, role: user.role }, requiredSecret(), {
    expiresIn: '15m', issuer: 'worksphere-api', audience: 'worksphere-web',
  });
}

async function sendAuthEmail(to: string, subject: string, url: string) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.AUTH_EMAIL_FROM;
  if (!apiKey || !from) throw new Error('Email delivery is not configured.');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: [to], subject, html: `<p>${subject}</p><p><a href="${url}">Continue to WorkSphere</a></p><p>This link expires in 30 minutes.</p>` }),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error('The email provider could not send the message.');
}

async function createOneTimeToken(userId: number, purpose: 'activate_account' | 'reset_password') {
  const token = randomBytes(32).toString('base64url');
  await pool.execute('INSERT INTO auth_tokens (user_id,token_hash,purpose,expires_at) VALUES (?,?,?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 30 MINUTE))', [userId, sha256(token), purpose]);
  return token;
}

function userResult(user: any) {
  return { id: user.id, companyId: user.company_id, email: user.email, name: user.full_name, role: user.role };
}

async function issueSession(user: any, res: import('express').Response) {
  const refresh = randomBytes(48).toString('base64url');
  await pool.execute('INSERT INTO refresh_tokens (user_id,token_hash,expires_at) VALUES (?,?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 30 DAY))', [user.id, sha256(refresh)]);
  setRefreshCookie(res, refresh);
  return { accessToken: createAccessToken(user), user: userResult(user) };
}

router.post('/login', async (req, res, next) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Enter a valid email and password.' });
  try {
    const [rows] = await pool.execute<any[]>(
      `SELECT u.id,u.company_id,u.email,u.password_hash,u.full_name,u.role,u.status,c.status AS company_status
       FROM users u LEFT JOIN companies c ON c.id=u.company_id WHERE u.email=? LIMIT 1`,
      [parsed.data.email.toLowerCase()],
    );
    const user = rows[0];
    const passwordMatches = user ? await bcrypt.compare(parsed.data.password, user.password_hash) : false;
    if (!user || !passwordMatches || user.status !== 'active' || (user.company_id && user.company_status !== 'active')) {
      return res.status(401).json({ error: 'Email or password is incorrect.' });
    }
    await pool.execute('UPDATE users SET last_login_at=UTC_TIMESTAMP() WHERE id=?', [user.id]);
    const session = await issueSession(user, res);
    return res.json({ data: session });
  } catch (error) { return next(error); }
});

router.post('/clerk/exchange', async (req, res, next) => {
  const authorization = req.header('authorization');
  const clerkToken = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
  const companyName = z.string().trim().min(2).max(160).optional().safeParse(req.body?.companyName);
  if (!clerkToken) return res.status(401).json({ error: 'Sign in with Clerk first.' });
  if (!companyName.success) return res.status(400).json({ error: 'Company name is invalid.' });
  const secretKey = process.env.CLERK_SECRET_KEY;
  if (!secretKey) return res.status(503).json({ error: 'Clerk is not configured on the API.' });
  try {
    const verified = await verifyToken(clerkToken, {
      secretKey,
      authorizedParties: (process.env.FRONTEND_ORIGIN ?? '').split(',').map((origin) => origin.trim()).filter(Boolean),
    });
    const clerk = createClerkClient({ secretKey });
    const clerkUser = await clerk.users.getUser(verified.sub);
    const primaryAddress = clerkUser.emailAddresses.find((item) => item.id === clerkUser.primaryEmailAddressId);
    const primaryEmail = primaryAddress?.emailAddress.toLowerCase();
    if (!primaryEmail || primaryAddress?.verification?.status !== 'verified' || clerkUser.banned || clerkUser.locked) return res.status(403).json({ error: 'Verify an email address in Clerk and use an active Clerk account.' });
    let [matches] = await pool.execute<any[]>('SELECT id,company_id,email,password_hash,full_name,role,status,clerk_user_id AS clerkUserId FROM users WHERE clerk_user_id=? OR email=? LIMIT 1', [verified.sub, primaryEmail]);
    let user = matches[0];
    if (!user) {
      if (!companyName.data) return res.status(409).json({ code: 'WORKSPACE_REQUIRED', error: 'Create a company workspace to continue.' });
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        const baseSlug = companyName.data.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'workspace';
        const companySlug = `${baseSlug}-${randomBytes(4).toString('hex')}`;
        const [company] = await connection.execute<any>('INSERT INTO companies (name,slug) VALUES (?,?)', [companyName.data, companySlug]);
        await bootstrapWorkspace(connection, Number(company.insertId), companyName.data, companySlug);
        const passwordHash = await bcrypt.hash(randomBytes(48).toString('base64url'), 12);
        const fullName = [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(' ') || primaryEmail.split('@')[0];
        const [created] = await connection.execute<any>(`INSERT INTO users (company_id,email,password_hash,full_name,role,status,clerk_user_id)
          VALUES (?,?,?,?,'company_admin','active',?)`, [company.insertId, primaryEmail, passwordHash, fullName.slice(0, 160), verified.sub]);
        await connection.commit();
        user = { id: created.insertId, company_id: company.insertId, email: primaryEmail, full_name: fullName, role: 'company_admin', status: 'active' };
      } catch (error) { await connection.rollback(); return next(error); }
      finally { connection.release(); }
    } else {
      if (user.clerkUserId && user.clerkUserId !== verified.sub) return res.status(409).json({ error: 'This account is already linked to a different Clerk user.' });
      if (user.status !== 'active') return res.status(403).json({ error: 'This WorkSphere account is inactive.' });
      await pool.execute('UPDATE users SET clerk_user_id=? WHERE id=? AND clerk_user_id IS NULL', [verified.sub, user.id]);
      const [companies] = await pool.execute<any[]>('SELECT status FROM companies WHERE id=?', [user.company_id]);
      if (user.company_id && companies[0]?.status !== 'active') return res.status(403).json({ error: 'This workspace is inactive.' });
    }
    const session = await issueSession(user, res);
    return res.json({ data: session });
  } catch (error) {
    if (error instanceof Error && /token|jwt|signature|expired/i.test(error.message)) return res.status(401).json({ error: 'Clerk session is invalid or expired.' });
    return next(error);
  }
});

router.post('/register', async (req, res, next) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Enter your name, company, valid email, and a password of at least 12 characters.' });
  if (!process.env.RESEND_API_KEY || !process.env.AUTH_EMAIL_FROM || !process.env.APP_URL) return res.status(503).json({ error: 'Account activation email is not configured yet.' });
  const input = parsed.data;
  const email = input.email.toLowerCase();
  const connection = await pool.getConnection();
  let userId = 0;
  let activationToken = '';
  try {
    await connection.beginTransaction();
    const [existing] = await connection.execute<any[]>('SELECT id FROM users WHERE email=? LIMIT 1 FOR UPDATE', [email]);
    if (existing.length) { await connection.rollback(); return res.status(409).json({ error: 'An account already exists for this email.' }); }
    const baseSlug = input.companyName.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'workspace';
    const companySlug = `${baseSlug}-${randomBytes(4).toString('hex')}`;
    const [company] = await connection.execute<any>('INSERT INTO companies (name,slug) VALUES (?,?)', [input.companyName, companySlug]);
    await bootstrapWorkspace(connection, Number(company.insertId), input.companyName, companySlug);
    const passwordHash = await bcrypt.hash(input.password, 12);
    const [user] = await connection.execute<any>('INSERT INTO users (company_id,email,password_hash,full_name,role,status) VALUES (?,?,?,?,\'company_admin\',\'invited\')', [company.insertId, email, passwordHash, input.name]);
    userId = Number(user.insertId);
    activationToken = randomBytes(32).toString('base64url');
    await connection.execute('INSERT INTO auth_tokens (user_id,token_hash,purpose,expires_at) VALUES (?,?,\'activate_account\',DATE_ADD(UTC_TIMESTAMP(),INTERVAL 30 MINUTE))', [userId, sha256(activationToken)]);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    return next(error);
  } finally { connection.release(); }
  try {
    await sendAuthEmail(email, 'Activate your WorkSphere account', `${appUrl()}/?activate=${encodeURIComponent(activationToken)}`);
    return res.status(202).json({ message: 'Check your email to activate your account.' });
  } catch (error) { return next(error); }
});

router.post('/activate', async (req, res, next) => {
  const parsed = tokenSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Activation link is invalid or expired.' });
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute<any[]>('SELECT t.id,t.user_id AS userId FROM auth_tokens t JOIN users u ON u.id=t.user_id WHERE t.token_hash=? AND t.purpose=\'activate_account\' AND t.used_at IS NULL AND t.expires_at>UTC_TIMESTAMP() AND u.status=\'invited\' FOR UPDATE', [sha256(parsed.data.token)]);
    if (!rows[0]) { await connection.rollback(); return res.status(400).json({ error: 'Activation link is invalid or expired.' }); }
    await connection.execute('UPDATE users SET status=\'active\' WHERE id=?', [rows[0].userId]);
    await connection.execute('UPDATE auth_tokens SET used_at=UTC_TIMESTAMP() WHERE id=?', [rows[0].id]);
    await connection.commit();
    return res.json({ message: 'Account activated. You can now sign in.' });
  } catch (error) { await connection.rollback(); return next(error); }
  finally { connection.release(); }
});

router.post('/forgot-password', async (req, res, next) => {
  const parsed = z.object({ email: z.email().max(254) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Enter a valid email address.' });
  try {
    const [rows] = await pool.execute<any[]>('SELECT id,email,status FROM users WHERE email=? LIMIT 1', [parsed.data.email.toLowerCase()]);
    const user = rows[0];
    if (user?.status === 'active' && process.env.RESEND_API_KEY && process.env.AUTH_EMAIL_FROM && process.env.APP_URL) {
      const token = await createOneTimeToken(Number(user.id), 'reset_password');
      try { await sendAuthEmail(user.email, 'Reset your WorkSphere password', `${appUrl()}/?reset=${encodeURIComponent(token)}`); }
      catch { await pool.execute('UPDATE auth_tokens SET used_at=UTC_TIMESTAMP() WHERE token_hash=?', [sha256(token)]); }
    }
  } catch (error) { return next(error); }
  return res.status(202).json({ message: 'If the account can reset its password, instructions will be sent.' });
});

router.post('/reset-password', async (req, res, next) => {
  const parsed = z.object({ token: tokenSchema.shape.token, password: passwordSchema }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Use a valid reset link and a password of at least 12 characters.' });
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute<any[]>('SELECT t.id,t.user_id AS userId FROM auth_tokens t JOIN users u ON u.id=t.user_id WHERE t.token_hash=? AND t.purpose=\'reset_password\' AND t.used_at IS NULL AND t.expires_at>UTC_TIMESTAMP() AND u.status=\'active\' FOR UPDATE', [sha256(parsed.data.token)]);
    if (!rows[0]) { await connection.rollback(); return res.status(400).json({ error: 'Reset link is invalid or expired.' }); }
    const passwordHash = await bcrypt.hash(parsed.data.password, 12);
    await connection.execute('UPDATE users SET password_hash=? WHERE id=?', [passwordHash, rows[0].userId]);
    await connection.execute('UPDATE auth_tokens SET used_at=UTC_TIMESTAMP() WHERE user_id=? AND purpose=\'reset_password\' AND used_at IS NULL', [rows[0].userId]);
    await connection.execute('UPDATE refresh_tokens SET revoked_at=UTC_TIMESTAMP() WHERE user_id=? AND revoked_at IS NULL', [rows[0].userId]);
    await connection.commit();
    res.clearCookie(refreshCookie, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax', path: '/api/auth' });
    return res.json({ message: 'Password updated. Sign in with your new password.' });
  } catch (error) { await connection.rollback(); return next(error); }
  finally { connection.release(); }
});

router.post('/refresh', async (req, res, next) => {
  const rawToken = readCookie(req, refreshCookie);
  if (!rawToken) return res.status(401).json({ error: 'Session expired. Sign in again.' });
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute<any[]>(`SELECT rt.id AS refreshId,u.id,u.company_id,u.email,u.full_name,u.role,u.clerk_user_id AS clerkUserId
      FROM refresh_tokens rt JOIN users u ON u.id=rt.user_id LEFT JOIN companies c ON c.id=u.company_id
      WHERE rt.token_hash=? AND rt.revoked_at IS NULL AND rt.expires_at>UTC_TIMESTAMP() AND u.status='active' AND (u.company_id IS NULL OR c.status='active') FOR UPDATE`, [sha256(rawToken)]);
    if (!rows[0]) { await connection.rollback(); return res.status(401).json({ error: 'Session expired. Sign in again.' }); }
    if (rows[0].clerkUserId) {
      const secretKey = process.env.CLERK_SECRET_KEY;
      if (!secretKey) { await connection.rollback(); return res.status(503).json({ error: 'Clerk is not configured on the API.' }); }
      try {
        const clerkUser = await createClerkClient({ secretKey }).users.getUser(rows[0].clerkUserId);
        if (clerkUser.banned || clerkUser.locked) {
          await connection.execute('UPDATE refresh_tokens SET revoked_at=UTC_TIMESTAMP() WHERE user_id=? AND revoked_at IS NULL', [rows[0].id]);
          await connection.commit();
          return res.status(401).json({ error: 'This Clerk account is no longer active.' });
        }
      } catch (error) { await connection.rollback(); console.error('Clerk session check failed.', error); return res.status(503).json({ error: 'Clerk account status could not be checked. Try again.' }); }
    }
    await connection.execute('UPDATE refresh_tokens SET revoked_at=UTC_TIMESTAMP() WHERE id=?', [rows[0].refreshId]);
    const newRefresh = randomBytes(48).toString('base64url');
    await connection.execute('INSERT INTO refresh_tokens (user_id,token_hash,expires_at) VALUES (?,?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 30 DAY))', [rows[0].id, sha256(newRefresh)]);
    await connection.commit();
    setRefreshCookie(res, newRefresh);
    return res.json({ data: { accessToken: createAccessToken(rows[0]), user: userResult(rows[0]) } });
  } catch (error) { await connection.rollback(); return next(error); }
  finally { connection.release(); }
});

router.post('/logout', async (req, res, next) => {
  const rawToken = readCookie(req, refreshCookie);
  try {
    if (rawToken) await pool.execute('UPDATE refresh_tokens SET revoked_at=UTC_TIMESTAMP() WHERE token_hash=? AND revoked_at IS NULL', [sha256(rawToken)]);
    res.clearCookie(refreshCookie, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax', path: '/api/auth' });
    return res.status(204).end();
  } catch (error) { return next(error); }
});

export default router;
