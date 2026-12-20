import type { Request } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { RateLimitedError } from '../lib/errors.js';

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  message?: string;
  /** Bucket key; defaults to the client IP (IPv6 addresses grouped by /56). */
  keyGenerator?: (req: Request) => string;
  /**
   * Count only failed requests (status >= 400). Used for login: brute-force attempts are
   * limited while users who sign in successfully are never locked out.
   */
  skipSuccessfulRequests?: boolean;
}

/**
 * Fixed-window limiter with IETF `RateLimit` headers. Uses the in-memory store, which is
 * correct for a single instance; swap in a shared store (e.g. Redis) when scaling out.
 */
export function createRateLimiter({
  windowMs,
  max,
  message,
  keyGenerator,
  skipSuccessfulRequests = false,
}: RateLimitOptions) {
  return rateLimit({
    windowMs,
    limit: max,
    skipSuccessfulRequests,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    ...(keyGenerator && { keyGenerator }),
    handler: (_req, _res, next) => next(new RateLimitedError(message)),
  });
}

/** Per-user key for authenticated routes (falls back to the client IP). */
export function userKey(req: Request): string {
  return req.user ? `user:${req.user.id}` : `ip:${ipKeyGenerator(req.ip ?? '')}`;
}
