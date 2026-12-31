import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import authRoutes from './routes/auth.js';
import dashboardRoutes from './routes/dashboard.js';
import { pool } from './db/pool.js';
import { requiredSecret } from './middleware/auth.js';
import clientRoutes from './routes/clients.js';
import projectRoutes from './routes/projects.js';
import taskRoutes from './routes/tasks.js';
import employeeRoutes from './routes/employees.js';
import attendanceRoutes from './routes/attendance.js';
import leaveRoutes from './routes/leave.js';
import notificationRoutes from './routes/notifications.js';
import timeEntryRoutes from './routes/timeEntries.js';
import goalRoutes from './routes/goals.js';
import calendarRoutes from './routes/calendar.js';
import clientPortalRoutes from './routes/clientPortal.js';
import taskCommentRoutes from './routes/taskComments.js';
import projectPlanningRoutes from './routes/projectPlanning.js';
import projectMemberRoutes from './routes/projectMembers.js';
import automationRoutes from './routes/automation.js';
import { runDeadlineAutomations } from './services/automation.js';
import taskRecurrenceRoutes from './routes/taskRecurrence.js';
import { generateRecurringTasks } from './services/recurrence.js';
import billingRoutes, { razorpayWebhook } from './routes/billing.js';
import portalRoutes from './routes/portals.js';
import secureFileRoutes from './routes/files.js';
import formRoutes from './routes/forms.js';
import riskIssueRoutes from './routes/risksIssues.js';
import resourceRoutes from './routes/resources.js';
import reportRoutes from './routes/reports.js';
import assistantRoutes from './routes/assistant.js';
import adminControlsRoutes from './routes/adminControls.js';
import superAdminRoutes from './routes/superAdmin.js';
import portfolioRoutes from './routes/portfolios.js';
import templateRoutes from './routes/templates.js';
import collaborationRoutes from './routes/collaboration.js';
import strategicPlanningRoutes from './routes/strategicPlanning.js';
import approvalRoutes from './routes/approvals.js';

requiredSecret();
const app = express();
const port = Number(process.env.PORT ?? 4000);
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet());
const frontendOrigins = (process.env.FRONTEND_ORIGIN ?? 'http://localhost:3000').split(',').map((origin) => origin.trim()).filter(Boolean);
app.use((req, res, next) => {
  const origin = req.header('Origin');
  if (origin && !frontendOrigins.includes(origin)) return res.status(403).json({ error: 'Origin is not allowed by CORS.' });
  return next();
});
app.use(cors({
  origin(origin, callback) {
    return callback(null, !origin || frontendOrigins.includes(origin));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));
app.use(express.json({ limit: '1mb', verify(req, _res, buffer) { const request = req as express.Request; if (request.url?.startsWith('/api/billing/webhook')) request.rawBody = Buffer.from(buffer); } }));
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false }));
app.use('/api/auth', authRoutes);
app.use('/api/clients', clientRoutes);
app.use('/api/projects', projectRoutes);
app.use('/api/projects', projectMemberRoutes);
app.use('/api/tasks', taskRoutes);
app.use('/api/employees', employeeRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/leave', leaveRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/time-entries', timeEntryRoutes);
app.use('/api/goals', goalRoutes);
app.use('/api/calendar', calendarRoutes);
app.use('/api/client-portal', clientPortalRoutes);
app.use('/api/tasks', taskCommentRoutes);
app.use('/api/tasks', taskRecurrenceRoutes);
app.use('/api/projects', projectPlanningRoutes);
app.use('/api/automation', automationRoutes);
app.post('/api/billing/webhook', razorpayWebhook);
app.use('/api/billing', billingRoutes);
app.get('/api/health/live', (_req, res) => res.json({ status: 'ok' }));
app.get('/api/health', async (_req, res) => {
  try { await pool.query('SELECT 1'); return res.json({ status: 'ok', database: 'connected' }); }
  catch { return res.status(503).json({ status: 'degraded', database: 'unavailable' }); }
});
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/portals', portalRoutes);
app.use('/api/super-admin', superAdminRoutes);
app.use('/api/files', secureFileRoutes);
app.use('/api/forms', formRoutes);
app.use('/api/resources', resourceRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/assistant', rateLimit({ windowMs: 60 * 1000, limit: 15, standardHeaders: 'draft-8', legacyHeaders: false }));
app.use('/api/assistant', assistantRoutes);
app.use('/api/portfolios', portfolioRoutes);
app.use('/api/templates', templateRoutes);
app.use('/api/collaboration', collaborationRoutes);
app.use('/api/strategic-planning', strategicPlanningRoutes);
app.use('/api/approvals', approvalRoutes);
app.use('/api/admin-controls', adminControlsRoutes);
app.use('/api', riskIssueRoutes);
app.use((_req, res) => res.status(404).json({ error: 'Endpoint not found.' }));
app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(error);
  return res.status(500).json({ error: 'The request could not be completed.' });
});

const server = app.listen(port, () => console.log(`WorkSphere API listening on http://localhost:${port}`));
const deadlineAutomationTimer = setInterval(() => { void runDeadlineAutomations(); }, 15 * 60 * 1000);
deadlineAutomationTimer.unref();
void generateRecurringTasks();
const recurrenceTimer = setInterval(() => { void generateRecurringTasks(); }, 60 * 1000);
recurrenceTimer.unref();
const shutdown = () => server.close(() => { void pool.end().finally(() => process.exit(0)); });
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
