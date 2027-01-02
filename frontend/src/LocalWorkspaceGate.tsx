'use client';

import { useEffect, useState } from 'react';
import App from './App';
import { WorkspaceBootScreen } from './WorkspaceLoader';

export default function LocalWorkspaceGate({ portal }: { portal?: 'admin' | 'super-admin' }) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => { setMounted(true); }, []);

  if (!mounted) {
    return <WorkspaceBootScreen label={portal === 'admin' ? 'Opening admin portal' : portal === 'super-admin' ? 'Opening super admin portal' : 'Opening WorkSphere'} detail="Loading your workspace data and live records…" />;
  }

  return <App portal={portal} />;
}
