import { existsSync } from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express, { Router, type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import type { Container } from './container.js';
import { authenticate, requireRole } from './middleware/authenticate.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createRateLimiter, userKey, type RateLimitOptions } from './middleware/rateLimit.js';
import { resolveRequestId } from './middleware/requestId.js';
import { createActionsRouter } from './modules/actions/actions.routes.js';
import { createAgentRouter } from './modules/agent/agent.routes.js';
import { createFeedbackRouter } from './modules/feedback/feedback.routes.js';
import { createAuthRouter } from './modules/auth/auth.routes.js';
import { createEvalsRouter } from './modules/evals/evals.routes.js';
import { createCustomersRouter } from './modules/customers/customers.routes.js';
import { createHealthRouter } from './modules/health/health.routes.js';
import { createKnowledgeRouter } from './modules/knowledge/knowledge.routes.js';
import { createOrdersRouter } from './modules/orders/orders.routes.js';
import { createTicketsRouter } from './modules/tickets/tickets.routes.js';
import { createToolsRouter } from './modules/tools/tools.routes.js';

export const API_PREFIX = '/api/v1';
export const APP_VERSION = process.env.npm_package_version ?? '1.0.0';

export interface AppOptions {
  rateLimit?: RateLimitOptions;
  loginRateLimit?: RateLimitOptions;
  aiRateLimit?: RateLimitOptions;
  corsOrigins?: string[];
  /** Built support-agent UI to serve at `/` (defaults to STATIC_DIR). */
  staticDir?: string;
}

/**
 * Builds the HTTP application. Pure factory (no listening, no global state) so the same
 * app is used by the server and by integration tests.
 */
export function createApp(container: Container, options: AppOptions = {}): Express {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY);
  app.set('query parser', 'simple');

  app.use(
    pinoHttp({
      logger: container.logger,
      genReqId: resolveRequestId,
      customLogLevel: (_req, res, err) =>
        err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
      serializers: {
        req: (req: { id: string; method: string; url: string }) => ({
          id: req.id,
          method: req.method,
          url: req.url,
        }),
      },
    }),
  );
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          // TLS is terminated by the reverse proxy; upgrading would break plain-HTTP local runs.
          upgradeInsecureRequests: null,
        },
      },
    }),
  );

  const corsOrigins = options.corsOrigins ?? env.CORS_ORIGINS;
  if (corsOrigins.length > 0) {
    app.use(
      cors({
        origin: corsOrigins,
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
        allowedHeaders: ['Authorization', 'Content-Type', 'X-Request-Id'],
        exposedHeaders: ['X-Request-Id', 'Location', 'Idempotent-Replayed'],
        maxAge: 600,
      }),
    );
  }

  app.use(express.json({ limit: env.JSON_BODY_LIMIT }));

  // Probes stay outside the rate limiter and authentication.
  const health = createHealthRouter(container.db, APP_VERSION);
  app.use('/health', health);

  const api = Router();
  api.use(
    createRateLimiter(
      options.rateLimit ?? { windowMs: env.RATE_LIMIT_WINDOW_MS, max: env.RATE_LIMIT_MAX },
    ),
  );

  const requireAuth = authenticate(container.auth);
  // Only failed logins count, so brute force is limited without locking out real users.
  const loginLimiter = createRateLimiter({
    ...(options.loginRateLimit ?? {
      windowMs: env.LOGIN_RATE_LIMIT_WINDOW_MS,
      max: env.LOGIN_RATE_LIMIT_MAX,
      message: 'Too many failed login attempts, please retry later',
    }),
    skipSuccessfulRequests: true,
  });

  api.use('/health', health);
  api.use('/auth', createAuthRouter(container.auth, { loginLimiter, authenticate: requireAuth }));

  // Everything below requires a valid access token.
  api.use(requireAuth);
  api.use('/tickets', createTicketsRouter(container.tickets));
  api.use('/customers', createCustomersRouter(container.customers));
  api.use('/orders', createOrdersRouter(container.orders));
  api.use(
    '/documents',
    createKnowledgeRouter(container.knowledge, { requireAdmin: requireRole('admin') }),
  );
  api.use('/tools', createToolsRouter(container.tools));
  api.use(
    '/tool-actions',
    createActionsRouter(container.actions, {
      requireApprover: requireRole('support_manager', 'admin'),
    }),
  );
  api.use(createEvalsRouter(container.evals, { requireAdmin: requireRole('admin') }));
  api.use(createFeedbackRouter(container.feedback));
  api.use(
    createAgentRouter({
      triage: container.triage,
      drafts: container.drafts,
      queries: container.agentQueries,
      workflow: container.draftWorkflow,
      aiLimiter: createRateLimiter({
        ...(options.aiRateLimit ?? {
          windowMs: env.AI_RATE_LIMIT_WINDOW_MS,
          max: env.AI_RATE_LIMIT_MAX,
        }),
        message: 'Too many AI requests, please retry later',
        keyGenerator: userKey,
      }),
    }),
  );

  app.use(API_PREFIX, api);

  const staticDir = options.staticDir ?? env.STATIC_DIR;
  if (staticDir) mountFrontend(app, path.resolve(staticDir), container);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

/**
 * Serves the built single-page UI: hashed assets are cached for a year, `index.html` is
 * never cached, and unknown non-API GET paths fall back to `index.html` (client routing).
 */
function mountFrontend(app: Express, dir: string, container: Container): void {
  const indexFile = path.join(dir, 'index.html');
  if (!existsSync(indexFile)) {
    container.logger.warn({ dir }, 'STATIC_DIR has no index.html; UI not served');
    return;
  }
  app.use(
    express.static(dir, {
      index: false,
      setHeaders: (res, filePath) => {
        res.setHeader(
          'Cache-Control',
          filePath.includes(`${path.sep}assets${path.sep}`)
            ? 'public, max-age=31536000, immutable'
            : 'no-cache',
        );
      },
    }),
  );
  app.use((req, res, next) => {
    const isPage = req.method === 'GET' || req.method === 'HEAD';
    if (!isPage || req.path.startsWith(`${API_PREFIX}/`) || req.path === API_PREFIX) return next();
    if (req.path.startsWith('/health') || path.extname(req.path) !== '') return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(indexFile);
  });
}
