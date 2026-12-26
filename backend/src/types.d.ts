import type { UserRole } from './middleware/auth.js';

declare global {
  namespace Express {
    interface Request {
      user?: { id: number; companyId: number | null; role: UserRole };
      rawBody?: Buffer;
    }
  }
}

export {};
