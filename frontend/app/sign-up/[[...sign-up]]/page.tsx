import { SignUp } from '@clerk/nextjs';

export default function SignUpPage() {
  if (!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) return <main className="clerk-auth-page"><section><div className="brand-mark">W</div><h1>Clerk is not configured</h1><p>Add the Clerk publishable key in Vercel and the Clerk secret key in the Render API service. Account creation is available on the <a href="/">WorkSphere home page</a>.</p></section></main>;
  return <main className="clerk-auth-page"><SignUp routing="path" path="/sign-up" signInUrl="/sign-in" forceRedirectUrl="/" /></main>;
}
