# WorkSphere Next.js frontend

This existing WorkSphere dashboard now runs in the Next.js App Router. Clerk provides sign-in/sign-up; the Express API verifies Clerk identity and maps it to a WorkSphere role before serving MySQL data.

## Local setup

1. Copy `.env.example` to `.env.local` and add a Clerk development publishable key.
2. Set `NEXT_PUBLIC_API_URL` to the reachable WorkSphere API. The backend also needs `CLERK_SECRET_KEY` and a matching `FRONTEND_ORIGIN`.
3. Run `npm run dev` and open `http://localhost:3000`.

## Scripts

- `npm run dev` / `npm run build` / `npm start`: Next.js development, production build and server.
- `npm run dev:vite` / `npm run build:vite`: retained Vite compatibility scripts while the Next.js move is being finalized.

Clerk and Razorpay credentials belong in provider/backend environments, not frontend source or committed files. If `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` is not set, the home page falls back to the built-in email/password sign-in. See the repository's `DEPLOYMENT.md` for Render, Vercel, migrations and payment setup.
