import type { PrismaClient } from '@prisma/client';
import { Router } from 'express';

const startedAt = Date.now();

/** Liveness (process up) and readiness (dependencies reachable) probes. */
export function createHealthRouter(db: PrismaClient, version: string): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'trustdesk-api',
      version,
      uptime_seconds: Math.round((Date.now() - startedAt) / 1000),
    });
  });

  router.get('/ready', async (_req, res) => {
    try {
      await db.$queryRaw`SELECT 1`;
      res.json({ status: 'ready', checks: { database: 'ok' } });
    } catch {
      res.status(503).json({ status: 'not_ready', checks: { database: 'unreachable' } });
    }
  });

  return router;
}
