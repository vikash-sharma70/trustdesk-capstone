import type { AuthUser } from '../modules/auth/auth.types.js';

// `req.id` (correlation ID) is declared by pino-http and assigned by `resolveRequestId`.
declare global {
  namespace Express {
    interface Request {
      /** Populated by the `authenticate` middleware. */
      user?: AuthUser;
    }
  }
}

export {};
