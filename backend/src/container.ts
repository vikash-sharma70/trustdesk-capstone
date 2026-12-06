import type { PrismaClient } from '@prisma/client';
import { env } from './config/env.js';
import { logger as rootLogger, type Logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { AuthService, type AuthConfig } from './modules/auth/auth.service.js';
import { CustomersService } from './modules/customers/customers.service.js';
import { KnowledgeRepository } from './modules/knowledge/knowledge.repository.js';
import { KnowledgeService } from './modules/knowledge/knowledge.service.js';
import { OrdersService } from './modules/orders/orders.service.js';
import { TicketsRepository } from './modules/tickets/tickets.repository.js';
import { TicketsService } from './modules/tickets/tickets.service.js';
import { ToolsService } from './modules/tools/tools.service.js';
import { SeedService } from './seed/seed.service.js';

/**
 * Composition root: the single place where concrete dependencies are wired together.
 * Services receive collaborators through their constructors, so tests (and later the AI
 * provider adapter) can substitute implementations without touching business code.
 */
export interface Container {
  db: PrismaClient;
  logger: Logger;
  auth: AuthService;
  customers: CustomersService;
  orders: OrdersService;
  tickets: TicketsService;
  knowledge: KnowledgeService;
  tools: ToolsService;
  seed: SeedService;
}

export interface ContainerOverrides {
  db?: PrismaClient;
  logger?: Logger;
  auth?: Partial<AuthConfig>;
}

export function createContainer(overrides: ContainerOverrides = {}): Container {
  const db = overrides.db ?? prisma;
  const logger = overrides.logger ?? rootLogger;

  const knowledge = new KnowledgeService(new KnowledgeRepository(db), logger);

  return {
    db,
    logger,
    auth: new AuthService(db, {
      jwtSecret: env.JWT_SECRET,
      jwtExpiresIn: env.JWT_EXPIRES_IN,
      jwtIssuer: env.JWT_ISSUER,
      jwtAudience: env.JWT_AUDIENCE,
      ...overrides.auth,
    }),
    customers: new CustomersService(db),
    orders: new OrdersService(db),
    tickets: new TicketsService(db, new TicketsRepository(db)),
    knowledge,
    tools: new ToolsService(db),
    seed: new SeedService(db, knowledge, logger),
  };
}
