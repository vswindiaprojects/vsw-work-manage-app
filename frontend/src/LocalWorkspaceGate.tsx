'use client';

import { useEffect, useState } from 'react';
import App from './App';

export default function LocalWorkspaceGate({ portal }: { portal?: 'admin' | 'super-admin' }) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => { setMounted(true); }, []);

  if (!mounted) {
    return <main className="clerk-auth-page"><section><div className="brand-mark">W</div><h1>Loading WorkSphere…</h1><p>Opening your workspace.</p></section></main>;
  }

  return <App portal={portal} />;
}
