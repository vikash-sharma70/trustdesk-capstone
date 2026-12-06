import { Router } from 'express';
import type { RequestHandler } from 'express';
import { parseInput } from '../../lib/validation.js';
import { loginSchema } from './auth.schemas.js';
import type { AuthService } from './auth.service.js';

export function createAuthRouter(
  authService: AuthService,
  deps: { loginLimiter: RequestHandler; authenticate: RequestHandler },
): Router {
  const router = Router();

  /** POST /auth/login -> short-lived bearer token. */
  router.post('/login', deps.loginLimiter, async (req, res) => {
    const input = parseInput(loginSchema, req.body);
    res.json(await authService.login(input));
  });

  /** GET /auth/me -> the authenticated principal. */
  router.get('/me', deps.authenticate, (req, res) => {
    res.json({ user: req.user });
  });

  return router;
}
