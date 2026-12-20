import type { EvalCase, EvalRun, EvalRunStatus, Prisma, PrismaClient } from '@prisma/client';
import { ConflictError } from '../../lib/errors.js';

/** Arbitrary constant key for the advisory lock that serialises eval-run creation. */
const EVAL_RUN_LOCK_KEY = 7_311_204;
const ACTIVE: EvalRunStatus[] = ['queued', 'running'];

const json = (value: unknown) => value as Prisma.InputJsonValue;

export interface CreateEvalRunInput {
  evalRunId: string;
  caseIds: string[];
  judge: string;
  modelProvider: string;
  modelName: string;
  triggeredBy: string;
}

export class EvalsRepository {
  constructor(private readonly db: PrismaClient) {}

  listCases(caseIds?: string[]): Promise<EvalCase[]> {
    return this.db.evalCase.findMany({
      where: caseIds ? { caseId: { in: caseIds } } : undefined,
      orderBy: { caseId: 'asc' },
    });
  }

  listCasesWithTickets() {
    return this.db.evalCase.findMany({
      orderBy: { caseId: 'asc' },
      include: { ticket: { select: { subject: true } } },
    });
  }

  /**
   * Creates a queued run unless one is already queued or running. The advisory lock makes
   * the check-and-insert atomic across concurrent requests (and across API instances that
   * share the database).
   */
  async createRun(input: CreateEvalRunInput): Promise<EvalRun> {
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${EVAL_RUN_LOCK_KEY})`;
      const active = await tx.evalRun.findFirst({
        where: { status: { in: ACTIVE } },
        select: { evalRunId: true, status: true },
      });
      if (active) {
        throw new ConflictError('An evaluation run is already in progress', {
          eval_run_id: active.evalRunId,
          status: active.status,
        });
      }
      return tx.evalRun.create({
        data: {
          evalRunId: input.evalRunId,
          status: 'queued',
          caseIds: input.caseIds,
          totalCases: input.caseIds.length,
          judge: input.judge,
          modelProvider: input.modelProvider,
          modelName: input.modelName,
          triggeredBy: input.triggeredBy,
          caseResults: json([]),
        },
      });
    });
  }

  markRunning(evalRunId: string): Promise<Prisma.BatchPayload> {
    return this.db.evalRun.updateMany({
      where: { evalRunId, status: 'queued' },
      data: { status: 'running', startedAt: new Date() },
    });
  }

  saveProgress(evalRunId: string, caseResults: unknown): Promise<Prisma.BatchPayload> {
    return this.db.evalRun.updateMany({
      where: { evalRunId, status: 'running' },
      data: { caseResults: json(caseResults) },
    });
  }

  /** Final transition; only from an active state, so a finished run is never rewritten. */
  finish(
    evalRunId: string,
    data: { status: EvalRunStatus; metrics: unknown; caseResults: unknown; error: string | null },
  ): Promise<Prisma.BatchPayload> {
    return this.db.evalRun.updateMany({
      where: { evalRunId, status: { in: ACTIVE } },
      data: {
        status: data.status,
        metrics: json(data.metrics),
        caseResults: json(data.caseResults),
        error: data.error,
        completedAt: new Date(),
      },
    });
  }

  find(evalRunId: string): Promise<EvalRun | null> {
    return this.db.evalRun.findUnique({ where: { evalRunId } });
  }

  async list(params: {
    limit: number;
    offset: number;
    status?: EvalRunStatus;
  }): Promise<{ items: EvalRun[]; total: number }> {
    const where = params.status ? { status: params.status } : {};
    const [items, total] = await this.db.$transaction([
      this.db.evalRun.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: params.limit,
        skip: params.offset,
      }),
      this.db.evalRun.count({ where }),
    ]);
    return { items, total };
  }

  /** Runs left queued/running by a process that stopped (crash, deploy, restart). */
  failActive(error: string): Promise<Prisma.BatchPayload> {
    return this.db.evalRun.updateMany({
      where: { status: { in: ACTIVE } },
      data: { status: 'failed', error, completedAt: new Date() },
    });
  }

  /** Model usage of the agent runs an eval made (for token and cost totals). */
  runUsage(evalRunId: string) {
    return this.db.agentRun.findMany({
      where: { evalRunId },
      select: { modelProvider: true, modelName: true, tokenUsage: true, attempts: true },
    });
  }

  executedActionsFor(runIds: string[]): Promise<Array<{ toolName: string }>> {
    return this.db.toolActionRequest.findMany({
      where: { sourceRunId: { in: runIds }, status: 'executed' },
      select: { toolName: true },
    });
  }

  ticketText(ticketId: string) {
    return this.db.ticket.findUnique({
      where: { ticketId },
      select: { subject: true, body: true },
    });
  }
}
