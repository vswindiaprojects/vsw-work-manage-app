import { SignIn } from '@clerk/nextjs';

export default function SignInPage() {
  if (!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) return <AuthSetupNotice />;
  return <main className="clerk-auth-page"><SignIn routing="path" path="/sign-in" signUpUrl="/sign-up" forceRedirectUrl="/" /></main>;
}

function AuthSetupNotice() {
  return <main className="clerk-auth-page"><section><div className="brand-mark">W</div><h1>Clerk is not configured</h1><p>Add the Clerk publishable key in Vercel and the Clerk secret key in the Render API service. Email and password sign-in is available on the <a href="/">WorkSphere home page</a>.</p></section></main>;
}
