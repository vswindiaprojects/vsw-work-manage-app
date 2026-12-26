import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import Razorpay from 'razorpay';
import { Router } from 'express';
import type { Request, Response } from 'express';
import type { RowDataPacket } from 'mysql2';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();
router.use(authenticate);
const planInput = z.object({ planKey: z.string().trim().min(2).max(80), name: z.string().trim().min(2).max(120), description: z.string().trim().max(1000).nullable().optional(), amountPaise: z.number().int().positive().max(100_000_000), billingInterval: z.enum(['monthly', 'yearly']), razorpayPlanId: z.string().trim().min(3).max(100), isActive: z.boolean().default(true) });
const invoiceInput = z.object({ clientId: z.number().int().positive(), projectId: z.number().int().positive().nullable().optional(), description: z.string().trim().min(2).max(2000), amountPaise: z.number().int().positive().max(100_000_000), dueDate: z.iso.date().nullable().optional() });

function getRazorpay() {
  const key_id = process.env.RAZORPAY_KEY_ID;
  const key_secret = process.env.RAZORPAY_KEY_SECRET;
  if (!key_id || !key_secret) throw new Error('Razorpay is not configured on the server.');
  return { client: new Razorpay({ key_id, key_secret }), key_id, key_secret };
}

function authorizedCompany(req: Request, res: Response) {
  if (!req.user?.companyId) { res.status(403).json({ error: 'A company workspace is required.' }); return null; }
  return req.user.companyId;
}

function signatureMatches(expected: string, received: string) {
  if (!/^[a-f0-9]{64}$/i.test(received)) return false;
  const a = Buffer.from(expected, 'hex'); const b = Buffer.from(received, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

router.get('/plans', async (req, res, next) => {
  if (req.user?.role !== 'company_admin' && req.user?.role !== 'super_admin') return res.status(403).json({ error: 'Only workspace administrators can view subscription plans.' });
  try {
    const [rows] = await pool.execute<RowDataPacket[]>(`SELECT id,plan_key AS planKey,name,description,amount_paise AS amountPaise,
      billing_interval AS billingInterval,razorpay_plan_id AS razorpayPlanId FROM billing_plans WHERE is_active=1 ORDER BY amount_paise`);
    return res.json({ data: rows });
  } catch (error) { return next(error); }
});

router.post('/plans', async (req, res, next) => {
  if (req.user?.role !== 'super_admin') return res.status(403).json({ error: 'Only a system administrator can configure subscription plans.' });
  const parsed = planInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Check the plan details and amount.' });
  try {
    const p = parsed.data;
    const [result] = await pool.execute<any>(`INSERT INTO billing_plans (plan_key,name,description,amount_paise,billing_interval,razorpay_plan_id,is_active,created_by)
      VALUES (?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE name=VALUES(name),description=VALUES(description),amount_paise=VALUES(amount_paise),billing_interval=VALUES(billing_interval),razorpay_plan_id=VALUES(razorpay_plan_id),is_active=VALUES(is_active)`,
    [p.planKey, p.name, p.description ?? null, p.amountPaise, p.billingInterval, p.razorpayPlanId, p.isActive, req.user!.id]);
    return res.status(201).json({ data: { id: result.insertId } });
  } catch (error) { return next(error); }
});

router.get('/subscription', async (req, res, next) => {
  const companyId = authorizedCompany(req, res); if (!companyId) return;
  if (req.user!.role !== 'company_admin' && req.user!.role !== 'super_admin') return res.status(403).json({ error: 'Only workspace administrators can view billing.' });
  try {
    const [rows] = await pool.execute<RowDataPacket[]>(`SELECT s.id,s.status,s.razorpay_subscription_id AS razorpaySubscriptionId,
      s.current_period_start AS currentPeriodStart,s.current_period_end AS currentPeriodEnd,p.name AS planName,p.billing_interval AS billingInterval,p.amount_paise AS amountPaise
      FROM company_subscriptions s JOIN billing_plans p ON p.id=s.plan_id WHERE s.company_id=? ORDER BY s.id DESC LIMIT 1`, [companyId]);
    return res.json({ data: rows[0] ?? null });
  } catch (error) { return next(error); }
});

router.post('/subscription', async (req, res, next) => {
  const companyId = authorizedCompany(req, res); if (!companyId) return;
  if (req.user!.role !== 'company_admin') return res.status(403).json({ error: 'Only a workspace administrator can start a subscription.' });
  const parsed = z.object({ planId: z.number().int().positive() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Choose a valid plan.' });
  try {
    const [plans] = await pool.execute<RowDataPacket[]>('SELECT id,razorpay_plan_id AS razorpayPlanId,billing_interval AS billingInterval,amount_paise AS amountPaise FROM billing_plans WHERE id=? AND is_active=1', [parsed.data.planId]);
    if (!plans[0]) return res.status(404).json({ error: 'This plan is unavailable.' });
    const [existing] = await pool.execute<RowDataPacket[]>("SELECT id FROM company_subscriptions WHERE company_id=? AND status IN ('created','authenticated','active','past_due') LIMIT 1", [companyId]);
    if (existing.length) return res.status(409).json({ error: 'This workspace already has a current subscription.' });
    const { client, key_id } = getRazorpay();
    const totalCount = plans[0].billingInterval === 'yearly' ? 10 : 120;
    const subscription = await client.subscriptions.create({ plan_id: String(plans[0].razorpayPlanId), customer_notify: 1, total_count: totalCount, quantity: 1, notes: { company_id: String(companyId), user_id: String(req.user!.id) } });
    const [created] = await pool.execute<any>('INSERT INTO company_subscriptions (company_id,plan_id,razorpay_subscription_id,status) VALUES (?,?,?,?)', [companyId, parsed.data.planId, subscription.id, subscription.status === 'created' ? 'created' : 'authenticated']);
    await pool.execute("INSERT INTO billing_payments (company_id,subscription_id,payment_type,razorpay_subscription_id,amount_paise,status) VALUES (?,?,'subscription',?,?,'created')", [companyId, created.insertId, subscription.id, plans[0].amountPaise]);
    return res.status(201).json({ data: { keyId: key_id, subscriptionId: subscription.id, planId: parsed.data.planId } });
  } catch (error) { return next(error); }
});

router.post('/subscription/verify', async (req, res, next) => {
  const companyId = authorizedCompany(req, res); if (!companyId) return;
  const parsed = z.object({ subscriptionId: z.string().min(4).max(100), paymentId: z.string().min(4).max(100), signature: z.string().min(64).max(64) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Payment verification data is invalid.' });
  try {
    const { client, key_secret } = getRazorpay();
    const expected = createHmac('sha256', key_secret).update(`${parsed.data.paymentId}|${parsed.data.subscriptionId}`).digest('hex');
    if (!signatureMatches(expected, parsed.data.signature)) return res.status(400).json({ error: 'Razorpay signature verification failed.' });
    const providerPayment = await client.payments.fetch(parsed.data.paymentId);
    if (String(providerPayment.subscription_id ?? '') !== parsed.data.subscriptionId || !['captured', 'authorized'].includes(String(providerPayment.status))) return res.status(400).json({ error: 'Razorpay payment does not match this subscription.' });
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [rows] = await connection.execute<RowDataPacket[]>('SELECT s.id,p.id AS paymentRowId,p.amount_paise AS amountPaise FROM company_subscriptions s JOIN billing_payments p ON p.subscription_id=s.id WHERE s.company_id=? AND s.razorpay_subscription_id=? AND p.razorpay_subscription_id=? FOR UPDATE', [companyId, parsed.data.subscriptionId, parsed.data.subscriptionId]);
      if (!rows[0]) { await connection.rollback(); return res.status(404).json({ error: 'Subscription was not found for this workspace.' }); }
      await connection.execute("UPDATE company_subscriptions SET status='authenticated' WHERE id=? AND status='created'", [rows[0].id]);
      if (Number(providerPayment.amount) !== Number(rows[0].amountPaise)) { await connection.rollback(); return res.status(400).json({ error: 'Razorpay payment amount does not match this plan.' }); }
      await connection.execute("UPDATE billing_payments SET razorpay_payment_id=?,status=?,signature_verified=1 WHERE id=?", [providerPayment.status === 'captured' ? 'captured' : 'authorized', parsed.data.paymentId, rows[0].paymentRowId]);
      await connection.commit();
      return res.json({ message: 'Subscription payment verified. Activation will follow Razorpay confirmation.' });
    } catch (error) { await connection.rollback(); return next(error); }
    finally { connection.release(); }
  } catch (error) { return next(error); }
});

router.get('/invoices', async (req, res, next) => {
  const companyId = authorizedCompany(req, res); if (!companyId) return;
  if (!['company_admin', 'client'].includes(req.user!.role)) return res.status(403).json({ error: 'Invoice access is unavailable for this role.' });
  try {
    const clientClause = req.user!.role === 'client' ? ' AND EXISTS (SELECT 1 FROM client_users cu WHERE cu.client_id=i.client_id AND cu.user_id=? AND cu.company_id=i.company_id)' : '';
    const params = req.user!.role === 'client' ? [companyId, req.user!.id] : [companyId];
    const [rows] = await pool.execute<RowDataPacket[]>(`SELECT i.id,i.invoice_number AS invoiceNumber,i.description,i.amount_paise AS amountPaise,
      i.currency,i.due_date AS dueDate,i.status,i.paid_at AS paidAt,c.name AS clientName,p.name AS projectName
      FROM client_invoices i JOIN clients c ON c.id=i.client_id LEFT JOIN projects p ON p.id=i.project_id AND p.company_id=i.company_id
      WHERE i.company_id=? AND i.status<>'void'${clientClause} ORDER BY i.created_at DESC LIMIT 250`, params);
    return res.json({ data: rows });
  } catch (error) { return next(error); }
});

router.post('/invoices', async (req, res, next) => {
  const companyId = authorizedCompany(req, res); if (!companyId) return;
  if (req.user!.role !== 'company_admin') return res.status(403).json({ error: 'Only workspace administrators can create client invoices.' });
  const parsed = invoiceInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Check invoice amount and details.' });
  try {
    const data = parsed.data;
    const [clients] = await pool.execute<RowDataPacket[]>('SELECT id FROM clients WHERE id=? AND company_id=?', [data.clientId, companyId]);
    if (!clients.length) return res.status(400).json({ error: 'Choose a client in this workspace.' });
    if (data.projectId) {
      const [projects] = await pool.execute<RowDataPacket[]>('SELECT id FROM projects WHERE id=? AND company_id=? AND client_id=?', [data.projectId, companyId, data.clientId]);
      if (!projects.length) return res.status(400).json({ error: 'Choose a project linked to this client.' });
    }
    const invoiceNumber = `WS-${new Date().getUTCFullYear()}-${randomBytes(4).toString('hex').toUpperCase()}`;
    const [result] = await pool.execute<any>(`INSERT INTO client_invoices (company_id,client_id,project_id,invoice_number,description,amount_paise,due_date,status,created_by)
      VALUES (?,?,?,?,?,?,?,'sent',?)`, [companyId, data.clientId, data.projectId ?? null, invoiceNumber, data.description, data.amountPaise, data.dueDate ?? null, req.user!.id]);
    return res.status(201).json({ data: { id: result.insertId, invoiceNumber } });
  } catch (error) { return next(error); }
});

router.post('/invoices/:id/order', async (req, res, next) => {
  const companyId = authorizedCompany(req, res); if (!companyId) return;
  const invoiceId = Number(req.params.id); if (!Number.isSafeInteger(invoiceId) || invoiceId <= 0) return res.status(400).json({ error: 'Invoice id is invalid.' });
  if (!['company_admin', 'client'].includes(req.user!.role)) return res.status(403).json({ error: 'Invoice payment is unavailable for this role.' });
  try {
    const clientClause = req.user!.role === 'client' ? ' AND EXISTS (SELECT 1 FROM client_users cu WHERE cu.client_id=i.client_id AND cu.user_id=? AND cu.company_id=i.company_id)' : '';
    const params = req.user!.role === 'client' ? [invoiceId, companyId, req.user!.id] : [invoiceId, companyId];
    const [rows] = await pool.execute<RowDataPacket[]>(`SELECT i.id,i.amount_paise AS amountPaise,i.invoice_number AS invoiceNumber,i.status
      FROM client_invoices i WHERE i.id=? AND i.company_id=? AND i.status='sent'${clientClause} LIMIT 1`, params);
    if (!rows[0]) return res.status(404).json({ error: 'Payable invoice was not found.' });
    const { client, key_id } = getRazorpay();
    const order = await client.orders.create({ amount: Number(rows[0].amountPaise), currency: 'INR', receipt: String(rows[0].invoiceNumber), notes: { invoice_id: String(invoiceId), company_id: String(companyId) } });
    await pool.execute("INSERT INTO billing_payments (company_id,invoice_id,payment_type,razorpay_order_id,amount_paise,status) VALUES (?,?,'invoice',?,?,'created')", [companyId, invoiceId, order.id, rows[0].amountPaise]);
    return res.status(201).json({ data: { keyId: key_id, orderId: order.id, amountPaise: Number(rows[0].amountPaise), currency: 'INR', invoiceNumber: rows[0].invoiceNumber } });
  } catch (error) { return next(error); }
});

router.post('/invoices/:id/verify', async (req, res, next) => {
  const companyId = authorizedCompany(req, res); if (!companyId) return;
  if (!['company_admin', 'client'].includes(req.user!.role)) return res.status(403).json({ error: 'Invoice payment is unavailable for this role.' });
  const invoiceId = Number(req.params.id);
  const parsed = z.object({ orderId: z.string().min(4).max(100), paymentId: z.string().min(4).max(100), signature: z.string().min(64).max(64) }).safeParse(req.body);
  if (!Number.isSafeInteger(invoiceId) || invoiceId <= 0 || !parsed.success) return res.status(400).json({ error: 'Payment verification data is invalid.' });
  try {
    const { client, key_secret } = getRazorpay();
    const expected = createHmac('sha256', key_secret).update(`${parsed.data.orderId}|${parsed.data.paymentId}`).digest('hex');
    if (!signatureMatches(expected, parsed.data.signature)) return res.status(400).json({ error: 'Razorpay signature verification failed.' });
    const providerPayment = await client.payments.fetch(parsed.data.paymentId);
    if (String(providerPayment.order_id ?? '') !== parsed.data.orderId || providerPayment.status !== 'captured') return res.status(409).json({ error: 'Razorpay has not confirmed this payment as captured yet.' });
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const clientClause = req.user!.role === 'client' ? ' AND EXISTS (SELECT 1 FROM client_users cu WHERE cu.client_id=i.client_id AND cu.user_id=? AND cu.company_id=i.company_id)' : '';
      const params = req.user!.role === 'client' ? [invoiceId, companyId, parsed.data.orderId, req.user!.id] : [invoiceId, companyId, parsed.data.orderId];
      const [rows] = await connection.execute<RowDataPacket[]>(`SELECT i.id,p.id AS paymentRowId,p.amount_paise AS amountPaise FROM client_invoices i JOIN billing_payments p ON p.invoice_id=i.id
        WHERE i.id=? AND i.company_id=? AND i.status='sent' AND p.razorpay_order_id=? AND p.status='created'${clientClause} FOR UPDATE`, params);
      if (!rows[0]) { await connection.rollback(); return res.status(404).json({ error: 'Matching invoice payment was not found.' }); }
      if (Number(providerPayment.amount) !== Number(rows[0].amountPaise)) { await connection.rollback(); return res.status(400).json({ error: 'Razorpay payment amount does not match this invoice.' }); }
      await connection.execute("UPDATE billing_payments SET razorpay_payment_id=?,status='captured',signature_verified=1 WHERE id=?", [parsed.data.paymentId, rows[0].paymentRowId]);
      await connection.execute("UPDATE client_invoices SET status='paid',paid_at=UTC_TIMESTAMP() WHERE id=?", [invoiceId]);
      await connection.commit();
      return res.json({ message: 'Invoice payment verified.' });
    } catch (error) { await connection.rollback(); return next(error); }
    finally { connection.release(); }
  } catch (error) { return next(error); }
});

export async function razorpayWebhook(req: Request, res: Response) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  const received = req.header('x-razorpay-signature') ?? '';
  const eventId = req.header('x-razorpay-event-id');
  const raw = req.rawBody;
  if (!secret || !raw || !eventId || !signatureMatches(createHmac('sha256', secret).update(raw).digest('hex'), received)) return res.status(400).json({ error: 'Webhook signature verification failed.' });
  let event: any;
  try { event = JSON.parse(raw.toString('utf8')); } catch { return res.status(400).json({ error: 'Webhook body is invalid.' }); }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    try { await connection.execute('INSERT INTO billing_webhook_events (razorpay_event_id,event_type) VALUES (?,?)', [eventId, event.event ?? 'unknown']); }
    catch (error: any) { if (error?.code === 'ER_DUP_ENTRY') { await connection.rollback(); return res.json({ received: true, duplicate: true }); } throw error; }
    const payment = event.payload?.payment?.entity;
    if (payment?.order_id && payment?.id) {
      await connection.execute("UPDATE billing_payments SET razorpay_payment_id=?,status='captured',signature_verified=1 WHERE razorpay_order_id=? AND status IN ('created','authorized')", [payment.id, payment.order_id]);
      await connection.execute("UPDATE client_invoices i JOIN billing_payments p ON p.invoice_id=i.id SET i.status='paid',i.paid_at=COALESCE(i.paid_at,UTC_TIMESTAMP()) WHERE p.razorpay_order_id=? AND p.signature_verified=1", [payment.order_id]);
    }
    const subscription = event.payload?.subscription?.entity;
    const subscriptionStatus: Record<string, string> = { 'subscription.activated': 'active', 'subscription.charged': 'active', 'subscription.halted': 'past_due', 'subscription.cancelled': 'cancelled', 'subscription.completed': 'completed' };
    const status = subscriptionStatus[event.event];
    if (subscription?.id && status) await connection.execute('UPDATE company_subscriptions SET status=? WHERE razorpay_subscription_id=?', [status, subscription.id]);
    await connection.commit();
    return res.json({ received: true });
  } catch (error) { await connection.rollback(); console.error('Razorpay webhook processing failed.', error); return res.status(500).json({ error: 'Webhook processing failed.' }); }
  finally { connection.release(); }
}

export default router;
