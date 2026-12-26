import { ClerkProvider } from '@clerk/nextjs';
import type { ReactNode } from 'react';
import '../src/index.css';

export const metadata = {
  title: 'WorkSphere',
  description: 'Project and team management workspace',
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  const clerkConfigured = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);
  return (
    <html lang="en">
      <body>{clerkConfigured ? <ClerkProvider>{children}</ClerkProvider> : children}</body>
    </html>
  );
}
