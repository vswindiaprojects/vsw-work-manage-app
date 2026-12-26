import { clerkMiddleware } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';

const configured = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && process.env.CLERK_SECRET_KEY);
const clerkProxy = clerkMiddleware();

export default function proxy(request: Request, event: Parameters<typeof clerkProxy>[1]) {
  if (!configured) return NextResponse.next();
  return clerkProxy(request as never, event);
}

export const config = {
  matcher: [
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    '/(api|trpc)(.*)',
    '/__clerk/(.*)',
  ],
};
