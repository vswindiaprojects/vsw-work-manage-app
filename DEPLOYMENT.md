# WorkSphere deployment configuration

Last updated: 2026-12-28

## Render backend and Vercel integration

The existing Render API is `https://worksphere-api-ihe6.onrender.com` (`worksphere-api`, root directory `backend`); the Vercel frontend is `https://worksphere-client-preview.vercel.app`. Vercel's `NEXT_PUBLIC_API_URL` variable is present in both Preview and Production, and the live Production bundle points to this Render API.

The Render API liveness check currently returns `200`, but the readiness check returns `503` because no reachable MySQL database is configured. Add the following values in the Render service's Environment settings; use a MySQL host reachable from Render and enter secrets directly in Render, not chat or Vercel:

```text
MYSQL_HOST=<reachable MySQL host>
MYSQL_PORT=<MySQL TCP port>
MYSQL_DATABASE=<database name>
MYSQL_USER=<database user>
MYSQL_PASSWORD=<database password>
FILE_STORAGE_DIR=<private persistent disk mount, for example /var/data/worksphere-files>
```

Keep `NODE_ENV=production`, `FRONTEND_ORIGIN=https://worksphere-client-preview.vercel.app`, and `APP_URL=https://worksphere-client-preview.vercel.app`. Add every approved Vercel Preview and Production frontend origin to `FRONTEND_ORIGIN` as a comma-separated list of exact origins; wildcard Vercel preview origins are intentionally not trusted. The API also accepts Railway's native MySQL variable names as aliases, but the Render deployment should use the `MYSQL_*` variables above.

After setting database variables, redeploy and verify `GET /api/health` returns `200` with `database: connected`. Inspect the target schema and `schema_migrations` before manually running `npm run db:migrate`; migrations are not run as part of the Render web-service build. The current Railway MySQL service is offline and its data volume is detached, so do not point Render at it unless you deliberately reactivate it, enable network access, and confirm the existing data and any associated charges.

Account registration, activation, and password reset also require `RESEND_API_KEY` and a verified `AUTH_EMAIL_FROM` on Render. Configure these server-side only. Do not place `JWT_SECRET`, database credentials, Resend, Clerk, Razorpay, or AI provider secrets in Vercel.

## Current state

- The repository includes the complete backend for Secure File Upload, Dynamic Form Builder, Risk Management, Issue Management, Resource Planning, Reports, AI Assistant, role portals and Super Admin. Client and project authorization is enforced server-side; see `DEVELOPMENT_STATUS.md` for the full feature and test summary.
- Database migrations `001`–`016` exist under `backend/migrations/`. The latest ones are:
  - `011_secure_modules.sql` — secure files, versions, forms, form assignments/submissions, risks, risk history, issues, issue history/comments.
  - `012_issue_resolution.sql` — issue resolution metadata.
  - `013_resource_planning.sql` — resource availability and allocations.
  - `014_form_submission_history.sql` — form submission edit history.
  - `015_role_portals_and_system_settings.sql` — global `system_settings` and `system_audit_logs`.
  - `016_backfill_workspace_roles.sql` — creates workspaces, the five system roles and their permission mappings for existing companies.
- New workspaces are bootstrapped automatically. `seed-admin`, email registration, and Clerk first-company creation all call the shared `bootstrapWorkspace` service, which creates the workspace, five system roles (`company_admin`, `project_manager`, `team_leader`, `employee`, `client`) and default permissions in the same transaction. Existing databases need migration `016` (idempotent).
- Vercel project `worksphere-client-preview` serves `https://worksphere-client-preview.vercel.app` from `frontend/` using Next.js App Router. The latest frontend build is deployed from `main`; the earlier stale preview bundle (sample chart, "All systems operational" footer) is replaced.
- The frontend works without Clerk keys: when `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` is absent, `/` renders the built-in email/password sign-in instead of the "Connect Clerk" setup page. When the key is present, the Clerk gate is used.
- GitHub repository: `https://github.com/vswindiaprojects/vsw-work-manage-app` (public, deployed to Render and Vercel from `main`).
- Render backend is live at `https://worksphere-api-ihe6.onrender.com` (service `worksphere-api`, id `srv-dcnpgj6c6qcc73e4ca7g`, free plan, Singapore, branch `main`, root dir `backend`). `/api/health/live` returns `{"status":"ok"}`. The service name `worksphere-api` was already taken on Render, so Render assigned the `-ihe6` suffix; Vercel `NEXT_PUBLIC_API_URL` (Production + Preview) points to the assigned URL.
- `/api/health` currently returns `503 {"status":"degraded","database":"unavailable"}` because no reachable MySQL database is configured on Render yet (`MYSQL_*` env vars are not set). Login, registration, role management and all module APIs will fail until a public MySQL database is supplied and migrations `001`–`016` are applied.
- `render.yaml` is kept in sync with the service settings (`npm ci --include=dev && npm run build`, `npm start`, health check `/api/health/live`). `NODE_ENV=production` makes plain `npm ci` skip devDependencies, so `--include=dev` is required for the TypeScript build.
- Railway still contains the old MySQL service and persistent volume, but the service is stopped (trial expired) and has no public TCP proxy.
- Clerk publishable/secret keys, Razorpay keys, Resend/Google AI keys and MySQL credentials are not configured yet.

## Render backend

The live service is `https://worksphere-api-ihe6.onrender.com` (name `worksphere-api`). It was created with a Singapore free Node web service from `backend/`, build command `npm ci --include=dev && npm run build`, start command `npm start` and Render health check `/api/health/live`. Render supplies `PORT`; `NODE_ENV=production`, `FRONTEND_ORIGIN`, `APP_URL` and a generated `JWT_SECRET` are already set server-side.

`/api/health/live` is the liveness probe used by Render (it returns `{"status":"ok"}` even while the database is down). `/api/health` is the readiness probe: it returns `{"status":"ok","database":"connected"}` only when MySQL answers `SELECT 1`, otherwise `503 {"status":"degraded","database":"unavailable"}`.

If you instead deploy from the Blueprint page (`https://render.com/deploy?repo=https://github.com/vswindiaprojects/vsw-work-manage-app`), Render will create another service (or you can copy these settings). `FRONTEND_ORIGIN` and `APP_URL` are prefilled for the Vercel preview domain. Set the Blueprint's prompted secret/database variables:

```text
MYSQL_HOST=<reachable public MySQL host>
MYSQL_PORT=<reachable public MySQL TCP port>
MYSQL_DATABASE=<existing database name>
MYSQL_USER=<database user>
MYSQL_PASSWORD=<database password>
FILE_STORAGE_DIR=<private persistent disk mount>
CLERK_SECRET_KEY=<server-only Clerk secret; needed for Clerk sign-in>
RAZORPAY_KEY_ID=<Razorpay test/live key ID>
RAZORPAY_KEY_SECRET=<server-only Razorpay secret>
RAZORPAY_WEBHOOK_SECRET=<Razorpay webhook secret>
RESEND_API_KEY=<Resend API key; needed for registration/reset emails>
AUTH_EMAIL_FROM=WorkSphere <no-reply@your-verified-domain>
GOOGLE_AI_API_KEY=<optional Gemini key for the AI assistant>
```

`JWT_SECRET` is generated by Render (`generateValue: true`) and `GOOGLE_AI_MODEL` defaults to `gemini-2.5-flash`.

Database notes:

- The existing Railway MySQL service is stopped and private by default. To use it from Render, reactivate the Railway service, enable its **Public Access / TCP Proxy**, and use the generated public host and port in the Render variables above. Do not use Railway's private `mysql.railway.internal` host from Render.
- Alternatively, provide any reachable MySQL 8 (or MariaDB 10.4+) database from another host. TiDB Cloud Serverless is MySQL-compatible: use its public host/port/user/password/database; TLS (TLSv1.2) is enabled automatically for `*.tidbcloud.com` hosts. Override with `MYSQL_SSL=true|false` or set `MYSQL_SSL_CA_PATH` for a custom CA file.
- Before migrating, inspect and back up the existing database. Then run only missing migrations from the backend deploy environment (`npm run db:migrate` in `backend/`, or from the Render Shell). Migrations `001`–`016` cover the schema through workspace role backfill. Do not put migrations in the automatic web-service build command.
- For a fresh install, set `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `COMPANY_NAME` and run `npm run db:seed-admin` after migrating; it creates the company admin and bootstraps the workspace/roles. For the global super admin, set `SUPER_ADMIN_EMAIL` and run `npm run db:seed-super-admin`; if you also set a 12+ character `SUPER_ADMIN_PASSWORD`, the super admin can sign in with the built-in email/password login (and re-running the seed updates that password); without it, the account uses a random password hash meant for Clerk sign-in (`CLERK_SECRET_KEY` on Render).

After configuring MySQL, verify `GET https://worksphere-api-ihe6.onrender.com/api/health` returns `{"status":"ok","database":"connected"}` and `GET https://worksphere-api-ihe6.onrender.com/api/health/live` returns `{"status":"ok"}`. If the Render service URL changes, update `NEXT_PUBLIC_API_URL` on Vercel and redeploy the frontend.

## Vercel frontend

Set these values in Vercel **Preview** and **Production**:

```text
NEXT_PUBLIC_API_URL=https://worksphere-api-ihe6.onrender.com
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_or_pk_live_...
```

`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` is optional: if it is omitted, the home page uses the built-in email/password sign-in. Add it only after creating a Clerk application and adding the matching `CLERK_SECRET_KEY` to Render.

Never add Clerk secret or Razorpay secret values to Vercel. Redeploy the `frontend/` project after changing environment variables. For manual CLI deploys, move `frontend/.env.local` aside first so local API settings are not baked into the production bundle, then run `vercel --prod --yes` from `frontend/` and restore the file.

## Accounts and email

- Clerk flow: sign in/sign up in the browser, then the frontend calls `POST /api/auth/clerk/exchange` on Render. The API verifies the Clerk token with `CLERK_SECRET_KEY`, maps the verified email to a WorkSphere user (or creates a workspace with default roles), and returns a WorkSphere access token.
- Email/password flow (when Clerk is not configured): `/api/auth/login`, `/api/auth/register`, `/api/auth/activate`, `/api/auth/forgot-password`, `/api/auth/reset-password` and refresh-cookie endpoints are served by the same Render API. Registration creates the company workspace and system roles in one transaction once the activation email is sent.
- Registration and password-reset emails need `RESEND_API_KEY` and `AUTH_EMAIL_FROM` on Render; without them registration returns `503` and no account is created.

## Secure file storage

- Files are stored outside the web root under `FILE_STORAGE_DIR` (default `backend/.private-storage`). They are only served through authenticated `/api/files/:id/download` and preview endpoints after project-permission checks.
- Uploads are limited to 25 MB and validated by extension, MIME type and file signature: PNG, JPG, GIF, WEBP, PDF, XLSX, XLS, CSV, DOCX, DOC and TXT. PDF and raster images can be previewed inline; all other formats download as attachments.
- Version replacement keeps prior versions on disk and in `secure_file_versions`; deletion removes the file and all stored versions.
- Render's free instance filesystem is ephemeral. Attach a private persistent disk and point `FILE_STORAGE_DIR` at its mount before accepting production uploads, otherwise uploaded files are lost on redeploy/restart.

## Role permission bootstrap

- System roles and their default permissions: `company_admin` (all 15 permissions), `project_manager` (`projects.manage`, `tasks.manage`, `reports.read`), `team_leader` (`tasks.read.assigned`, `tasks.update.assigned`, `reports.read`), `employee` (`tasks.read.assigned`, `tasks.update.assigned`, `attendance.self`, `leave.submit`), `client` (`tasks.read.assigned`, `tasks.update.assigned`, `client.portal.read`).
- Project member assignment and project planning routes require the `projects.manage` permission plus project ownership checks (admins: any company project; project managers: projects where `projects.manager_id` matches their employee record).
- Super-admin role permission edits take effect immediately because `requirePermission` reads `role_permissions` on each request.

## Razorpay setup and checks

- Create recurring Razorpay plans first, then configure each provider plan ID and price from Billing as a system administrator.
- Workspace administrators create client invoices in INR; the API stores amount in paise and clients only see/pay invoices mapped to their own client account.
- Configure Razorpay webhook URL `https://worksphere-api-ihe6.onrender.com/api/billing/webhook` with the same webhook secret stored on Render.
- Test Clerk sign-in, signup, identity mapping, workspace creation, account deactivation, subscription checkout, invoice checkout, server-side signature/provider-status checks and duplicate webhook delivery using test credentials.

## Provider notes

Render's free web service sleeps after inactivity. The Render health check uses `/api/health/live` so the service can start and serve CORS/error responses even when MySQL is down; `/api/health` returns HTTP 503 while MySQL is unreachable, so make sure the database is running and publicly reachable before using the app. Uploaded files are stored outside the public web root with restrictive filesystem permissions. Set the backend-only `FILE_STORAGE_DIR` to a private persistent-disk mount before accepting uploads in production; the default instance filesystem is ephemeral and files are lost on redeploy. See [Render health checks](https://render.com/docs/health-checks), [Railway MySQL public access](https://docs.railway.com/databases/mysql), and [Razorpay payment integration](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps).
