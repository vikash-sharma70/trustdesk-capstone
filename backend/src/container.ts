import type { PrismaClient } from '@prisma/client';
import type { LlmProvider } from './ai/llm.types.js';
import { createLlmProvider } from './ai/providers/index.js';
import { StructuredLlmClient } from './ai/structuredOutput.js';
import { env } from './config/env.js';
import { logger as rootLogger, type Logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { Semaphore } from './lib/semaphore.js';
import { ActionsRepository } from './modules/actions/actions.repository.js';
import { ActionsService } from './modules/actions/actions.service.js';
import { defaultExecutors, type ToolExecutor } from './modules/actions/executors.js';
import { AgentQueries } from './modules/agent/agent.queries.js';
import { FeedbackService } from './modules/feedback/feedback.service.js';
import { AgentRunsRepository } from './modules/agent/agentRuns.repository.js';
import { DraftService } from './modules/agent/draft.service.js';
import { DraftWorkflowService } from './modules/agent/draftWorkflow.service.js';
import { EvalsRepository } from './modules/evals/evals.repository.js';
import { EvalService } from './modules/evals/evals.service.js';
import type { JudgeMode } from './modules/evals/evals.types.js';
import { PolicyRetriever } from './modules/agent/policyRetriever.js';
import { TriageService } from './modules/agent/triage.service.js';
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
 * Services receive collaborators through their constructors, so tests can substitute
 * implementations (e.g. a scripted LLM provider) without touching business code.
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
  llm: StructuredLlmClient;
  triage: TriageService;
  drafts: DraftService;
  agentQueries: AgentQueries;
  feedback: FeedbackService;
  draftWorkflow: DraftWorkflowService;
  actions: ActionsService;
  evals: EvalService;
}

export interface ContainerOverrides {
  db?: PrismaClient;
  logger?: Logger;
  auth?: Partial<AuthConfig>;
  llmProvider?: LlmProvider;
  llmConcurrency?: number;
  retrievalTopK?: number;
  timeZone?: string;
  /** Replace tool connectors (tests use failing or counting connectors). */
  executors?: Record<string, ToolExecutor>;
  evalJudge?: JudgeMode;
  evalConcurrency?: number;
}

export function createContainer(overrides: ContainerOverrides = {}): Container {
  const db = overrides.db ?? prisma;
  const logger = overrides.logger ?? rootLogger;

  const knowledge = new KnowledgeService(new KnowledgeRepository(db), logger);
  const ticketsRepository = new TicketsRepository(db);
  const tools = new ToolsService(db);
  const timeZone = overrides.timeZone ?? env.BUSINESS_TIMEZONE;

  // AI core: one provider and one concurrency gate shared by every agent service.
  const llm = new StructuredLlmClient(
    overrides.llmProvider ?? createLlmProvider(env),
    new Semaphore(overrides.llmConcurrency ?? env.LLM_MAX_CONCURRENCY),
  );
  const runs = new AgentRunsRepository(db);
  const retriever = new PolicyRetriever(knowledge, overrides.retrievalTopK ?? env.RETRIEVAL_TOP_K);
  const triage = new TriageService({
    db,
    tickets: ticketsRepository,
    runs,
    retriever,
    llm,
    logger,
    timeZone,
  });
  const drafts = new DraftService({
    db,
    tickets: ticketsRepository,
    runs,
    retriever,
    llm,
    tools,
    triage,
    logger,
    timeZone,
  });

  const agentQueries = new AgentQueries(db, runs);
  const evalJudge: JudgeMode =
    overrides.evalJudge ??
    (env.EVAL_JUDGE === 'auto'
      ? llm.providerName === 'gemini'
        ? 'llm'
        : 'rules'
      : env.EVAL_JUDGE);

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
    tickets: new TicketsService(db, ticketsRepository),
    knowledge,
    tools,
    seed: new SeedService(db, knowledge, logger),
    llm,
    triage,
    drafts,
    agentQueries,
    draftWorkflow: new DraftWorkflowService(db, agentQueries, logger),
    feedback: new FeedbackService(db),
    actions: new ActionsService({
      db,
      repository: new ActionsRepository(db),
      tickets: ticketsRepository,
      tools,
      executors: overrides.executors ?? defaultExecutors,
      logger,
      timeZone,
    }),
    evals: new EvalService({
      repository: new EvalsRepository(db),
      triage,
      drafts,
      agentQueries,
      tools,
      llm,
      logger,
      defaultJudge: evalJudge,
      concurrency: overrides.evalConcurrency ?? env.EVAL_CONCURRENCY,
    }),
  };
}
