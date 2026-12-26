'use client';

import { SignInButton, SignUpButton, useAuth, useClerk } from '@clerk/nextjs';
import { useEffect, useState } from 'react';
import App from './App';

type WorkspaceUser = { id: number; companyId: number | null; email: string; name: string; role: string };
const apiBase = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, '');

export default function ClerkWorkspaceGate() {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const { signOut } = useClerk();
  const [status, setStatus] = useState<'checking' | 'setup' | 'ready' | 'error'>('checking');
  const [companyName, setCompanyName] = useState('');
  const [error, setError] = useState('');

  async function exchange(workspaceName?: string) {
    try {
      const clerkToken = await getToken();
      if (!clerkToken) throw new Error('Clerk session token was unavailable.');
      const response = await fetch(`${apiBase}/api/auth/clerk/exchange`, { method: 'POST', headers: { Authorization: `Bearer ${clerkToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ companyName: workspaceName || undefined }), credentials: 'include' });
      const result = await response.json();
      if (response.status === 409 && result.code === 'WORKSPACE_REQUIRED') { setStatus('setup'); return; }
      if (!response.ok) throw new Error(result.error ?? 'Could not connect this Clerk account to the workspace.');
      const user = result.data.user as WorkspaceUser;
      localStorage.setItem('worksphere_access_token', result.data.accessToken);
      localStorage.setItem('worksphere_user', JSON.stringify(user));
      setStatus('ready');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Authentication failed.'); setStatus('error'); }
  }

  useEffect(() => {
    if (!isLoaded) return;
    if (!isSignedIn) { localStorage.removeItem('worksphere_access_token'); localStorage.removeItem('worksphere_user'); setStatus('error'); return; }
    if (!apiBase) { setError('The Render API URL (NEXT_PUBLIC_API_URL) is missing from this Vercel environment.'); setStatus('error'); return; }
    setStatus('checking');
    void exchange();
  }, [isLoaded, isSignedIn]);

  useEffect(() => {
    const onSignOut = () => { void signOut(); };
    window.addEventListener('worksphere:clerk-signout', onSignOut);
    return () => window.removeEventListener('worksphere:clerk-signout', onSignOut);
  }, [signOut]);

  async function createWorkspace(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError('');
    if (companyName.trim().length < 2) { setError('Enter your company name.'); return; }
    setStatus('checking');
    await exchange(companyName.trim());
  }

  if (status === 'ready') return <App />;
  if (status === 'checking' || !isLoaded) return <main className="clerk-auth-page"><section><div className="brand-mark">W</div><h1>Connecting your workspace…</h1><p>Checking your Clerk session and WorkSphere account.</p></section></main>;
  if (status === 'setup') return <main className="clerk-auth-page"><form className="clerk-setup-card" onSubmit={createWorkspace}><div className="brand-mark">W</div><h1>Create your workspace</h1><p>Your Clerk account is ready. Add a company name to create the first admin workspace.</p><label>Company name<input required minLength={2} maxLength={160} value={companyName} onChange={(event) => setCompanyName(event.target.value)} /></label>{error && <p className="login-error">{error}</p>}<button className="primary-button login-submit">Continue</button></form></main>;
  return <main className="clerk-auth-page"><section className="clerk-welcome-card"><div className="brand-mark">W</div><h1>Welcome to WorkSphere</h1><p>Sign in or create an account. WorkSphere verifies your Clerk identity before opening workspace data.</p>{error && <p className="login-error">{error}</p>}<div className="clerk-welcome-actions"><SignInButton mode="modal"><button className="primary-button">Sign in</button></SignInButton><SignUpButton mode="modal"><button className="secondary-button">Create account</button></SignUpButton></div></section></main>;
}
