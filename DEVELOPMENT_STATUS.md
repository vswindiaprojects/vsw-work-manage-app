# WorkSphere development status

Audit and update date: 2026-12-28

Backend hosting target: Render (`https://worksphere-api-ihe6.onrender.com`)

Frontend hosting: Vercel (`https://worksphere-client-preview.vercel.app`)

## Latest update (2026-12-28)

### Completed modules

- **Secure File Upload** (`/api/files`): project document upload, listing, metadata, authenticated download/preview, replacement with version history, and delete. Allowed types: PNG, JPG, GIF, WEBP, PDF, XLSX, XLS, CSV, DOCX, DOC, TXT; 25 MB limit; extension + MIME + file-signature validation. Files are stored outside the web root under `FILE_STORAGE_DIR` (default `backend/.private-storage`) with restrictive permissions and path-traversal guards. Clients are read-only; employees/team leaders can upload/replace/delete within project scope; managers can manage within their project scope. PDF and raster images can be previewed inline; everything else downloads as an attachment with `X-Content-Type-Options: nosniff`. Rejected/empty/mismatched/oversized uploads leave no orphan rows or files.
- **Dynamic Form Builder** (`/api/forms`): manager-only builder CRUD (company admin any company form, project manager own forms), field types `text`, `number`, `email`, `date`, `dropdown`, `checkbox`, `radio`, `file`, strict schema validation, project/employee assignments with due dates and dedupe, employee submissions with required/type/option validation, submission listing/detail, editable submissions with history (`014_form_submission_history.sql`), review statuses (`reviewing`, `accepted`, `rejected`), and real CSV, XLSX (native Excel numeric cells) and PDF exports. Clients are blocked from forms.
- **Risk Management** (`/api/risks`): company/project-scoped register with category, probability, impact, computed score/severity, owner, mitigation, due date, status, full history (`/api/risks/:id/history`), and manager-only delete. Clients blocked.
- **Issue Management** (`/api/issues`): create/assign, priority/severity, due date, comments, attachments (`/api/issues/:id/attachments`), resolution, status history, and dedicated escalation (`POST /api/issues/:id/escalate`). Managers edit all fields; reporters/owners can update only `status`/`resolution`; `resolved` requires a resolution; only managers delete. Clients blocked. Issue attachments reuse the secure file validation/storage pipeline.
- **Role portals & assignments**: `/api/portals/me` returns role-specific title, navigation, stats and scoped data plus `userId`. Team leaders see direct-report `under_review` tasks as approvals and can approve (→ `completed` with `completed_at`) or request changes (→ `in_progress`). `GET/PUT /api/projects/:projectId/members` manages project membership with role/permission ownership checks. Project planning routes support milestones, owners, dependencies and cycle rejection.
- **Super Admin** (`/api/super-admin`): global overview, user listing/filtering/search, user status and role changes with validation (cannot deactivate self, cannot grant `super_admin` via role endpoint, role changes require matching employee/client records), global project listing/update with `activity_logs`, role/permission listing and permission editing, JSON `system_settings`, combined audit log feed (`activity_logs` + `system_audit_logs`), and global notifications feed. All routes require `super_admin`.
- **Resource Planning, Reports, AI Assistant**: company/project-scoped resource availability and allocations; 12 report types with filters and PDF/XLSX/CSV exports; Gemini-backed assistant using authorized live database summaries only, clean `503` when `GOOGLE_AI_API_KEY` is missing.
- **Auth hardening**: `requirePermission` middleware reads `role_permissions` per request (super admin bypasses; disabled users rejected); `bootstrapWorkspace` shared by `seed-admin`, registration, and Clerk first-company exchange; migration `016` backfills roles and default permissions for existing companies.

### Frontend updates

- Dashboard no longer shows sample chart data or the stale "All systems operational" footer. Unauthenticated/API-failure states show honest unavailable/empty messages (`Sign in to load live project activity`, `Dashboard data unavailable`).
- Added role-specific navigation/pages: Team Approvals (`TeamApprovalsPage`), Project Team Assignment (`ProjectTeamAssignmentPage`), Super Admin console (`SuperAdminPage`), and the Files/Forms/Risks/Issues modules under `frontend/src/enterprise/`.
- Removed hardcoded demo records from delivered screens; responsive CSS added for the new modules and pages.
- Next.js production build passes (`npm run build` in `frontend/`, Next.js 16.5.3, TypeScript clean).

### Database migrations

Migrations `001`–`016` are in `backend/migrations/`:

- `011_secure_modules.sql` — secure files/versions, forms/assignments/submissions, risks/history, issues/history/comments.
- `012_issue_resolution.sql` — issue resolution metadata.
- `013_resource_planning.sql` — availability and allocations.
- `014_form_submission_history.sql` — form submission history.
- `015_role_portals_and_system_settings.sql` — `system_settings`, `system_audit_logs`.
- `016_backfill_workspace_roles.sql` — workspace + five system roles + default permission mappings for existing companies (idempotent).

### Verification completed (local, real MariaDB 10.4.32)

All integration suites run against local XAMPP MariaDB database `worksphere_mod_test` with baseline dump/restore and storage cleanup after each run:

- Full module integration suite (`mod-test-main.mjs`): **35 passed, 0 failed** — setup/roles/logins, portals, files, forms, risks, issues, reports, resources, assistant configuration states. Evidence: `mod-test-final.log` (36,178 ms).
- Admin/members/super-admin smoke (`mod-test-admin-members.mjs`): **17 passed, 0 failed** — migration 016 roles, login validation/refresh/logout, registration/assistant error states, project members authorization/validation, project planning milestones, super-admin overview/users/status/role/projects/roles/permissions/settings/audit-logs/notifications, reports, resources. Evidence: `mod-test-admin-members-run2.log` (24,759 ms).
- Team leader approvals smoke (`mod-test-tl-approvals.mjs`): **2 passed, 0 failed** (includes baseline restore check) — direct-report `under_review` queue, approve → `completed`, request changes → `in_progress`. Evidence: `mod-test-tl-approvals.log`.
- Fresh-database bootstrap check: created `worksphere_seed_test`, ran migrations `001`–`016` and `seed-admin.ts`; verified workspace, 5 roles with permission counts `company_admin` 15, `project_manager` 3, `team_leader` 3, `employee` 4, `client` 3, and active company admin. Test database dropped.
- Backend TypeScript build (`node node_modules/typescript/bin/tsc -p tsconfig.json`): exit 0. Frontend Next.js production build: exit 0.

### Live deployment state

- Render API `https://worksphere-api-ihe6.onrender.com`: `/api/health/live` → `200 {"status":"ok"}`; `/api/health` → `503 {"status":"degraded","database":"unavailable"}` because `MYSQL_*` is still unset on Render. Backend auto-deploys from `main` (`npm ci --include=dev && npm run build`, `npm start`).
- Vercel Production `https://worksphere-client-preview.vercel.app` is redeployed from `main` with the updated UI (no sample dashboard data/footer); `NEXT_PUBLIC_API_URL` points to the Render API.
- Production login, registration, role CRUD and all module data APIs remain blocked until a reachable MySQL database is configured on Render and migrations `001`–`016` are applied. No cloud database was provisioned, per user decision to continue without a DB for now ("Abhi DB ke bina hi rehne do").

### Still pending / limitations

- **Render MySQL**: supply `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_DATABASE`, `MYSQL_USER`, `MYSQL_PASSWORD` in Render (plus `FILE_STORAGE_DIR` on a persistent disk), run `npm run db:migrate` (migrations `001`–`016`), then seed admin/super-admin as needed. After that verify `GET /api/health` → `200`, production login, role CRUD, notifications, and each module CRUD against the live API.
- **Optional provider keys**: `RESEND_API_KEY` + `AUTH_EMAIL_FROM` (registration/reset emails; clean `503` without them), Clerk keys (Clerk sign-in and super-admin Clerk login), Razorpay keys (billing), `GOOGLE_AI_API_KEY` (AI assistant; clean `503` without it). These flows could only be verified for validation/error behavior locally, not against live providers.
- **Persistent storage**: Render free service uses an ephemeral filesystem; uploaded files are lost on redeploy unless a private persistent disk is mounted at `FILE_STORAGE_DIR`.
- **Live provider tests**: Clerk sign-in, Resend email delivery, Razorpay checkout/webhooks and live Gemini responses are not tested without those keys.

## Earlier history

### Deployment update (2026-12-26)

- Removed the blocking "Connect Clerk to WorkSphere" setup page from `/`. When `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` is not configured, the home page renders the built-in email/password sign-in UI; when the key exists, the Clerk gate is used.
- Backend deployed on Render: `https://worksphere-api-ihe6.onrender.com` (service `worksphere-api`, id `srv-dcnpgj6c6qcc73e4ca7g`, free plan, Singapore, branch `main`, root dir `backend`, auto-deploy on push). Render assigned the `-ihe6` suffix because `worksphere-api` was already taken.
- First deploy failures fixed: `NODE_ENV=production` made `npm ci` skip devDependencies (now `npm ci --include=dev && npm run build`), and the startup `generateRecurringTasks()` rejection crashed the process when MySQL was unreachable (now caught and logged).
- Added `GET /api/health/live` (always-200 liveness probe) and kept `GET /api/health` as the database readiness probe. Render env vars set: `NODE_ENV=production`, `FRONTEND_ORIGIN`, `APP_URL`, `JWT_SECRET` (generated, server-only), `GOOGLE_AI_MODEL=gemini-2.5-flash`.

### Earlier modules (2026-12-25/26)

- **Calendar:** month/week/day views, event filters, task rescheduling, meetings, project/task deadlines, milestones and holidays (`/api/calendar`).
- **Automation:** admin rule CRUD, enable/disable, task-created/assigned/status triggers, deadline scan, safe actions and execution logs (`/api/automation`).
- **Client portal:** client-scoped projects, progress, milestones, deliverable metadata, requirement messages, communication and deliverable approve/reject; client portal account provisioning (`/api/client-portal`, `/api/clients/:id/portal-users`).
- **Task discussion:** threaded task comments, edit/delete, employee mentions and notifications.
- **Recurring tasks:** daily/weekly/monthly rules, end dates, generation history and duplicate prevention.
- **Clerk + Razorpay:** verified Clerk-to-WorkSphere identity exchange (migration `009`); server-side Razorpay subscriptions/invoices, signature checks and idempotent webhooks (migration `010`).
- **Auth lifecycle:** registration/activation/login/forgot/reset, bcrypt passwords, 15-minute access tokens, hashed rotating refresh tokens in HTTP-only cookies, protected-request active user/company checks, CORS allowlist (migrations `008`).

## Existing database tables

`activity_logs`, `approvals`, `approval_steps`, `attendance`, `attendance_settings`, `automation_logs`, `automation_rules`, `calendar_events`, `client_deliverables`, `client_users`, `clients`, `companies`, `departments`, `employees`, `forms`, `form_assignments`, `form_submission_history`, `form_submissions`, `goals`, `holidays`, `issues`, `issue_comments`, `issue_history`, `key_results`, `leave_balances`, `leave_requests`, `milestones`, `notifications`, `permissions`, `project_members`, `project_messages`, `project_templates`, `projects`, `refresh_tokens`, `resource_allocations`, `resources`, `risks`, `risk_history`, `role_permissions`, `roles`, `schema_migrations`, `secure_files`, `secure_file_versions`, `shifts`, `system_audit_logs`, `system_settings`, `task_assignees`, `task_attachments`, `task_comments`, `task_dependencies`, `task_recurrence_history`, `task_recurrences`, `tasks`, `time_entries`, `users`, `workspaces`.

## Next development phases

1. Configure a reachable MySQL database on Render and apply migrations `001`–`016`; attach persistent storage (`FILE_STORAGE_DIR`).
2. Verify live production login, registration/activation (with Resend), super-admin login (with Clerk), role/permission CRUD, notifications and all module CRUD/export paths.
3. Configure optional Clerk/Razorpay/Resend/Google AI keys and run provider-specific end-to-end tests.
4. Remaining enhancements if requested: Gantt/timeline view and automatic aggregate project progress; richer client file upload/feedback workflows; arbitrary recurrence patterns.
