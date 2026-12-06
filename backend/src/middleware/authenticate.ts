import type { Request, RequestHandler } from 'express';
import { ForbiddenError, UnauthenticatedError } from '../lib/errors.js';
import type { AuthService } from '../modules/auth/auth.service.js';
import type { AuthUser, UserRole } from '../modules/auth/auth.types.js';

/**
 * Requires a valid `Authorization: Bearer <token>` header. The token is verified and
 * the user is re-checked against the database so disabled accounts lose access at once.
 */
export function authenticate(authService: AuthService): RequestHandler {
  return async (req, _res, next) => {
    const header = req.headers.authorization;
    if (!header) throw new UnauthenticatedError();

    const [scheme, token] = header.split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !token) {
      throw new UnauthenticatedError('Authorization header must use the Bearer scheme');
    }

    req.user = await authService.resolveAccessToken(token);
    next();
  };
}

/** Role gate. Must run after `authenticate`. */
export function requireRole(...roles: UserRole[]): RequestHandler {
  const allowed = new Set(roles);
  return (req, _res, next) => {
    if (!req.user) throw new UnauthenticatedError();
    if (!allowed.has(req.user.role)) throw new ForbiddenError();
    next();
  };
}

/** The authenticated user of a request (routes behind `authenticate` only). */
export function currentUser(req: Request): AuthUser {
  if (!req.user) throw new UnauthenticatedError();
  return req.user;
}
