import ClerkWorkspaceGate from '../src/ClerkWorkspaceGate';
import LocalWorkspaceGate from '../src/LocalWorkspaceGate';

export default function HomePage() {
  // Use Clerk when its publishable key is configured in Vercel; otherwise fall back to the built-in email/password sign-in.
  if (!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) return <LocalWorkspaceGate />;
  return <ClerkWorkspaceGate />;
}
