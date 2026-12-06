import { rateLimit } from 'express-rate-limit';
import { RateLimitedError } from '../lib/errors.js';

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  message?: string;
}

/**
 * Fixed-window limiter with IETF `RateLimit` headers. Uses the in-memory store, which is
 * correct for a single instance; swap in a shared store (e.g. Redis) when scaling out.
 */
export function createRateLimiter({ windowMs, max, message }: RateLimitOptions) {
  return rateLimit({
    windowMs,
    limit: max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) => next(new RateLimitedError(message)),
  });
}
