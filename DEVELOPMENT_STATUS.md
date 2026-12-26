# WorkSphere development status

Audit and update date: 2026-12-25

Integration follow-up: 2026-12-26

Backend hosting target: Render (user preference update)

## Deployment update (2026-12-26, latest)

- Removed the blocking "Connect Clerk to WorkSphere" setup page from `/`. When `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` is not configured, the home page now renders the built-in email/password sign-in UI; when the key exists, the Clerk gate is used. Sign-in/sign-up fallback notices now reference the Render API service instead of Railway.
- Backend deployed on Render: `https://worksphere-api-ihe6.onrender.com` (service `worksphere-api`, id `srv-dcnpgj6c6qcc73e4ca7g`, free plan, Singapore, branch `main`, root dir `backend`, auto-deploy on push). Render assigned the `-ihe6` suffix because `worksphere-api` was already taken. Live deploy commit `5ad7419`.
- First deploy failures fixed: `NODE_ENV=production` made `npm ci` skip devDependencies (now `npm ci --include=dev && npm run build`), and the startup `generateRecurringTasks()` rejection crashed the process when MySQL was unreachable (now caught and logged).
- Added `GET /api/health/live` (always-200 liveness probe used by Render) and kept `GET /api/health` as the database readiness probe. Render env vars set: `NODE_ENV=production`, `FRONTEND_ORIGIN`, `APP_URL`, `JWT_SECRET` (generated, server-only), `GOOGLE_AI_MODEL=gemini-2.5-flash`.
- Vercel `NEXT_PUBLIC_API_URL` updated to `https://worksphere-api-ihe6.onrender.com` for Production and Preview, and the frontend production deployment was redeployed. Live `/` returns HTTP 200, loads the WorkSphere email/password sign-in UI, and its bundle points to the Render API.
- Live checks: `GET /api/health/live` → `200 {"status":"ok"}`; `GET /api/health` → `503 {"status":"degraded","database":"unavailable"}`; `POST /api/auth/refresh` → `401 {"error":"Authentication required."}` with `Access-Control-Allow-Origin: https://worksphere-client-preview.vercel.app`.
- Still pending user action: a reachable MySQL 8 database for Render (`MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_DATABASE`, `MYSQL_USER`, `MYSQL_PASSWORD`) — the Railway MySQL service is stopped (trial expired) and private, and local MySQL port is closed. Optional Clerk keys (email/password works without Clerk), Razorpay keys, Resend and Google AI keys are also not configured.
- No database was connected, modified or migrated in this update; login/data APIs will work only after the database is configured and migrations are applied.

## Project audit

- The existing app used React, Vite and TypeScript in `frontend/`, Express and TypeScript in `backend/`, and MySQL. The root Flutter scaffold is preserved. The frontend is now transitioned locally to Next.js App Router; the Vercel deployment has not yet been updated.
- Database `worksphere` is reachable. Migrations 001–007 are applied. Existing baseline modules include admin login, clients, projects, employees, tasks, attendance, leave, time entries, notifications and goals.
- Frontend login supports company admin, employee and client. Client project APIs scope projects through `client_users`. Super-admin, project-manager and team-leader behavior is not yet consistently available across APIs and UI.
- `https://worksphere-client-preview.vercel.app` is a live frontend preview. Its current build uses the preview dashboard when no API URL is configured; it does not connect to the local MySQL-backed API.

## Live integration audit (2026-12-26)

- Vercel CLI is authenticated to the existing frontend project, but the project has no Preview or Production environment variables configured.
- Railway CLI is authenticated. The account has an existing MySQL service with a persistent volume and a separate failed website service. No WorkSphere API service exists there.
- User changed the API host preference to Render. Render CLI/API credentials and a connected Git repository are not available in this workspace, so the Render service has not been deployed.
- The existing Railway MySQL service has no active deployment. No database connection or schema inspection is possible in its current plan state.
- Local MySQL at `127.0.0.1:3306` refused connections during this audit. The previous local health result is not current verification.
- No Railway migration was run and no existing database data was modified.

## Requested platform update: Next.js, Clerk and Razorpay

- Installed Next.js 16.5.3 and Clerk Next.js SDK 7.15.3. Vercel config now uses the Next.js framework; the existing dashboard is mounted under the App Router.
- Added Clerk sign-in/sign-up routes and a verified Clerk-to-WorkSphere identity exchange. Verified Clerk users map to an existing WorkSphere user by email or can create the first company-admin workspace. Migration 009 adds the Clerk user ID to `users`.
- Added server-side Razorpay subscription and client-invoice workflows, signature/provider-payment checks and idempotent webhook handling. Prices are configured in the database rather than hardcoded. Migration 010 adds billing tables.
- Frontend billing supports subscription plan setup, company subscription checkout, admin invoice creation and client invoice checkout.
- Removed demo fallback records from dashboard, client, project, employee and task screens.
- Next.js production server smoke checks returned HTTP 200 for `/` and `/sign-in`. API and Next.js production builds pass.
- Clerk and Razorpay credentials are not configured. Vercel has no API environment variable. Provider-specific live auth/payment checks are pending.
- Added root `render.yaml` for a Singapore Render Free Node web service with the existing Express API, health check, and prompted secrets/database variables. Existing Railway MySQL must expose a public TCP proxy before Render can reach it.

## Implemented in this continuation

- **Calendar:** month/week/day views, event filters, task rescheduling, meetings, project/task deadlines, milestones and holidays. API: `/api/calendar`.
- **Automation:** admin rule CRUD, enable/disable, task-created/assigned/status triggers, deadline scan, safe actions and execution logs. API: `/api/automation`.
- **Client portal:** client-scoped projects, progress, milestones, deliverable metadata, requirement messages, communication and deliverable approve/reject. Client portal account provisioning is available to admins. APIs: `/api/client-portal`, `/api/clients/:id/portal-users`.
- **Task discussion:** threaded task comments, edit/delete, employee mentions and notifications. API is mounted under `/api/tasks`.
- **Planning:** milestone owner/deadline management and task dependencies with cycle rejection and blocked-state reporting. API is mounted under `/api/projects`.
- **Recurring tasks:** daily/weekly/monthly rules, end dates, generation history and duplicate prevention. API is mounted under `/api/tasks`.
- Migrations 005–007 add calendar events/comment mention fields, client deliverables/messages, and milestone ownership/recurrence tables.

## Authentication and frontend integration work started

- Added migration 008 for hashed, expiring account activation and password reset tokens.
- Added API flows for company registration, email activation, login, forgot/reset password, rotating refresh tokens and logout. Passwords use bcrypt. Activation/recovery emails use the server-side Resend API.
- Access tokens now expire after 15 minutes; refresh tokens are stored hashed in MySQL and delivered in an HTTP-only cookie. Protected API requests recheck active user and company status.
- CORS supports the production frontend and WorkSphere Vercel preview URLs with credentials.
- Added frontend registration, login, activation, forgot/reset password UI and refresh retry behavior. Removed hardcoded example client/project/employee/task/dashboard records from the frontend.
- API and frontend TypeScript production builds pass. These auth flows have not been verified against a live database or email provider because Railway is stopped and local MySQL is unavailable.

## Verification completed

- `npm run build:api` and `npm run build:web` passed after the implemented modules were added.
- Live MySQL/API checks passed for calendar event CRUD, client project isolation and deliverable approval, task comments/mentions, milestone/dependency workflows including cycle rejection, automation execution/disable behavior, and duplicate-safe recurrence generation.
- Vercel production deployment completed and returned HTTP 200 at the public preview URL above.

## Remaining modules and limitations

- **Files:** secure object storage, upload/download/preview, validation and document version history are not implemented. No storage provider credentials are configured.
- **Forms:** custom form builder, submissions and approval workflows are not implemented.
- **Risks/issues:** database tables exist, but complete APIs and UI are not implemented.
- **Resources:** allocations, availability, utilization and workload planning are not implemented.
- **Reports:** the existing reporting area remains primarily attendance-focused; interactive project/productivity/workload/risk reports and true PDF/XLSX exports are not complete.
- **AI assistant:** no server-side AI provider integration is configured or implemented; no API key is available in app configuration.
- **Roles:** super-admin, project-manager and team-leader portals and complete server-side permission coverage remain incomplete. Frontend visibility alone is not an authorization boundary.
- **Client portal:** deliverables are metadata only; client file upload/download and richer feedback workflows remain incomplete.
- **Planning:** timeline/Gantt view and automatic aggregate project-progress calculation are not complete. Recurrence supports daily, weekly and monthly intervals, not arbitrary custom patterns.
- **Deployment:** Vercel still has no `NEXT_PUBLIC_API_URL` or Clerk publishable key. Render service is not deployed. Railway's existing MySQL service is stopped and no public TCP proxy is configured. Clerk login and Razorpay payments cannot be live-tested until Render/GitHub are connected, DB network access is restored, secrets are configured, and migrations are applied after schema inspection.

## Existing database tables

`activity_logs`, `approvals`, `approval_steps`, `attendance`, `attendance_settings`, `automation_logs`, `automation_rules`, `calendar_events`, `client_deliverables`, `client_users`, `clients`, `companies`, `departments`, `employees`, `forms`, `form_submissions`, `goals`, `holidays`, `issues`, `key_results`, `leave_balances`, `leave_requests`, `milestones`, `notifications`, `permissions`, `project_members`, `project_messages`, `project_templates`, `projects`, `refresh_tokens`, `resources`, `resource_allocations`, `risks`, `role_permissions`, `roles`, `schema_migrations`, `shifts`, `task_assignees`, `task_attachments`, `task_comments`, `task_dependencies`, `task_recurrence_history`, `task_recurrences`, `tasks`, `time_entries`, `users`, `workspaces`.

## Next development phases

1. Configure and deploy an API plus managed MySQL and object storage, then connect the public client preview to those services.
2. Finish role-specific backend authorization and portals for super-admin, project manager and team leader.
3. Implement secure files, forms, risks/issues and resource planning workflows.
4. Finish reporting/exports, Gantt/project progress, client feedback and file workflows.
5. Apply migrations only after inspecting the Railway MySQL schema and backup/data state; then test real login, registration, activation, refresh, logout, recovery, protected routes, CORS and API health before marking this phase complete.
