# WorkSphere

WorkSphere is an existing project and team management app. Its web frontend is transitioning to Next.js App Router with Clerk authentication; the Express API uses MySQL and verifies Clerk identity. Razorpay supports SaaS subscriptions and client invoices. The root Flutter scaffold is preserved.

## Local setup

1. Install Node.js 20.19 or newer and MySQL 8 (or connect a hosted MySQL service).
2. Configure `backend/.env` from `backend/.env.example`, including JWT and Clerk server secrets. Add Razorpay test keys when testing checkout.
3. Inspect the current database before applying missing migrations; run `npm run db:migrate` only against the intended database.
4. Copy `frontend/.env.example` to `frontend/.env.local`; configure the Clerk publishable key and API URL.
5. Run `npm run dev:api` and `npm run dev:web` in separate terminals.
6. Open `http://localhost:3000`. Sign in with Clerk using the email for an existing WorkSphere account, or create a new workspace.

## Scripts

- `npm run dev:web` â€” Vite development server.
- `npm run build:web` â€” TypeScript check and production frontend build.
- `npm run dev:api` â€” Express API in watch mode.
- `npm run build:api` â€” compile the API.
- `npm run db:migrate` â€” apply SQL migrations once.
- `npm run db:seed-admin` â€” create the first company and company administrator.

Dashboard records come from the API; the frontend no longer seeds demo client, project, employee or task data. API and payment secrets belong in ignored backend environment files or provider settings only.

## Current workflow coverage

- Clerk sign-in/sign-up with WorkSphere role mapping, plus a short-lived API access token and refresh cookie.
- Dashboard counts and task/project trends from company-scoped MySQL queries.
- Clients: search, add, edit, and archive with activity records.
- Projects: search, add, edit, progress from task completion, and cancel while retaining history.
- Employees: directory, add employee login accounts, update profile details, and activate or deactivate access.
- Tasks: create and assign tasks, search/filter, update status, and cancel with history retained.
- Attendance: admin daily summary, editable shift/grace/overtime settings, employee check-in/out, late/early tracking, and worked/overtime minutes.
- Leave: employee leave requests, balance checks, administrator approvals/rejections, and in-app notifications.
- Monthly attendance: month summaries, employee-level attendance, holiday and leave handling, Excel-compatible CSV export, and browser print/PDF.
- Time tracking: employee task timers, billable flag, stop-and-submit approval, and administrator review.
- Goals & OKRs: company-admin goal creation/deletion, key-result tracking, and current-versus-target progress.
