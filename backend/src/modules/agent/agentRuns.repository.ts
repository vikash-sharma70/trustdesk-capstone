import type { AgentRunStatus, AgentRunType, Prisma, PrismaClient } from '@prisma/client';

/**
 * Persistence for agent run traces. A run row is created (status `running`) before any
 * model call, so even crashes and provider failures leave an auditable trace.
 */

export interface StartRunInput {
  runId: string;
  ticketId: string;
  runType: AgentRunType;
  actor: string;
  modelProvider: string;
  modelName: string;
  promptVersion: string;
  evalRunId?: string | null;
}

export interface FinishRunInput {
  status: AgentRunStatus;
  retrievedDocIds: string[];
  toolCalls: Prisma.InputJsonValue;
  guardrailResults: Prisma.InputJsonValue;
  modelName: string;
  latencyMs: number;
  attempts: number;
  tokenUsage: Prisma.InputJsonValue | null;
  modelOutput: Prisma.InputJsonValue | null;
  error?: string | null;
}

export function finishRunData(input: FinishRunInput): Prisma.AgentRunUpdateInput {
  return {
    status: input.status,
    retrievedDocIds: input.retrievedDocIds,
    toolCalls: input.toolCalls,
    guardrailResults: input.guardrailResults,
    modelName: input.modelName,
    latencyMs: input.latencyMs,
    attempts: input.attempts,
    tokenUsage: input.tokenUsage ?? undefined,
    modelOutput: input.modelOutput ?? undefined,
    error: input.error ?? null,
    completedAt: new Date(),
  };
}

const RUN_LINKS = {
  triageResult: { select: { id: true } },
  draft: { select: { draftId: true } },
  toolActions: {
    select: { actionId: true, toolName: true, status: true },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.AgentRunInclude;

export class AgentRunsRepository {
  constructor(private readonly db: PrismaClient) {}

  start(input: StartRunInput) {
    return this.db.agentRun.create({
      data: {
        runId: input.runId,
        ticketId: input.ticketId,
        runType: input.runType,
        status: 'running',
        actor: input.actor,
        modelProvider: input.modelProvider,
        modelName: input.modelName,
        promptVersion: input.promptVersion,
        evalRunId: input.evalRunId ?? null,
      },
    });
  }

  finish(runId: string, input: FinishRunInput) {
    return this.db.agentRun.update({ where: { runId }, data: finishRunData(input) });
  }

  findById(runId: string) {
    return this.db.agentRun.findUnique({
      where: { runId },
      include: RUN_LINKS,
    });
  }

  async listByTicket(ticketId: string, page: { limit: number; offset: number }) {
    const where = { ticketId };
    const [rows, total] = await this.db.$transaction([
      this.db.agentRun.findMany({
        where,
        include: RUN_LINKS,
        orderBy: [{ createdAt: 'desc' }, { runId: 'asc' }],
        take: page.limit,
        skip: page.offset,
      }),
      this.db.agentRun.count({ where }),
    ]);
    return { rows, total };
  }
}

export type AgentRunWithLinks = NonNullable<Awaited<ReturnType<AgentRunsRepository['findById']>>>;
