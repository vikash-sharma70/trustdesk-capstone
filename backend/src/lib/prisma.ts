import { PrismaClient } from '@prisma/client';
import { logger } from './logger.js';

/** Single shared Prisma client (connection pool) for the process. */
export const prisma = new PrismaClient({
  log: [
    { emit: 'event', level: 'warn' },
    { emit: 'event', level: 'error' },
  ],
});

prisma.$on('warn', (event) => logger.warn({ prisma: event }, 'prisma warning'));
prisma.$on('error', (event) => logger.error({ prisma: event }, 'prisma error'));

export type Db = PrismaClient;
