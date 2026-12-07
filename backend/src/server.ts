import { createServer } from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { createContainer } from './container.js';
import { logger } from './lib/logger.js';

const SHUTDOWN_GRACE_MS = 10_000;

async function main(): Promise<void> {
  const container = createContainer();
  await container.db.$connect();
  // Single-process runner: runs left active by a previous process can never finish.
  await container.evals.recoverInterrupted();

  const server = createServer(createApp(container));
  // Generous request timeout leaves room for AI calls; keep-alive above typical proxy idle.
  server.requestTimeout = 120_000;
  server.headersTimeout = 65_000;
  server.keepAliveTimeout = 61_000;

  server.listen(env.PORT, env.HOST, () => {
    logger.info({ host: env.HOST, port: env.PORT, env: env.NODE_ENV }, 'TrustDesk API listening');
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down gracefully');

    const force = setTimeout(() => {
      logger.error('graceful shutdown timed out, forcing exit');
      process.exit(1);
    }, SHUTDOWN_GRACE_MS);
    force.unref();

    // Let in-flight eval cases finish (bounded) so their traces are complete.
    const evalsStopped = container.evals.shutdown(SHUTDOWN_GRACE_MS / 2);
    server.close(async (err) => {
      await evalsStopped;
      await container.db.$disconnect().catch(() => undefined);
      if (err) {
        logger.error({ err }, 'error while closing HTTP server');
        process.exit(1);
      }
      process.exit(0);
    });
    server.closeIdleConnections();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

process.on('unhandledRejection', (reason) => {
  logger.fatal({ err: reason }, 'unhandled promise rejection');
  process.exit(1);
});

main().catch((err: unknown) => {
  logger.fatal({ err }, 'failed to start TrustDesk API');
  process.exit(1);
});
