import type { Prisma, PrismaClient, TriageResult } from '@prisma/client';
import {
  buildTriagePrompt,
  buildTriageSystemPrompt,
  TRIAGE_PROMPT_VERSION,
} from '../../ai/prompts/triage.prompt.js';
import { newCanary } from '../../ai/prompts/shared.js';
import { heuristicTriage } from '../../ai/providers/mock.provider.js';
import { triageOutputSchema, triageResponseSchema, type TriageOutput } from '../../ai/schemas.js';
import type { StructuredLlmClient } from '../../ai/structuredOutput.js';
import { AiContentBlockedError, NotFoundError } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import type { Logger } from '../../lib/logger.js';
import { applyTriageRules, type TriageDecision } from '../../policy/triageRules.js';
import type { TicketsRepository } from '../tickets/tickets.repository.js';
import { analyseTicket } from './agent.context.js';
import { toTriageResponseDto, type TriageResponseDto } from './agent.mapper.js';
import {
  buildPromptContext,
  elapsedSince,
  errorMessage,
  inputTrace,
  retrievalTrace,
  statsFromError,
  withRunId,
  type RunOptions,
} from './agent.shared.js';
import { finishRunData, type AgentRunsRepository } from './agentRuns.repository.js';
import type { PolicyRetriever } from './policyRetriever.js';

export interface TriageServiceDeps {
  db: PrismaClient;
  tickets: TicketsRepository;
  runs: AgentRunsRepository;
  retriever: PolicyRetriever;
  llm: StructuredLlmClient;
  logger: Logger;
  timeZone: string;
}

/**
 * Ticket triage: deterministic analysis -> policy retrieval -> model classification ->
 * deterministic policy rules (can only raise priority / switch on escalation) -> persisted
 * result, denormalised ticket columns and a complete run trace.
 */
export class TriageService {
  constructor(private readonly deps: TriageServiceDeps) {}

  async triage(
    ticketId: string,
    actor: string,
    options: RunOptions = {},
  ): Promise<TriageResponseDto> {
    const { tickets, runs, retriever, llm, logger, timeZone } = this.deps;
    const ticket = await tickets.findWithContext(ticketId);
    if (!ticket) throw new NotFoundError('Ticket', ticketId);

    const analysis = analyseTicket(ticket, timeZone);
    const runId = newId('run');
    const started = performance.now();
    await runs.start({
      runId,
      ticketId,
      runType: 'triage',
      actor,
      modelProvider: llm.providerName,
      modelName: llm.modelName,
      promptVersion: TRIAGE_PROMPT_VERSION,
      evalRunId: options.evalRunId ?? null,
    });

    let retrieval: Awaited<ReturnType<PolicyRetriever['retrieve']>> | null = null;
    try {
      retrieval = await retriever.retrieve({
        subject: analysis.scan.sanitized.subject,
        body: analysis.scan.sanitized.body,
        scan: analysis.scan,
        signals: analysis.signals,
      });
      const ctx = buildPromptContext(analysis, retrieval.documents);

      let modelOutput: TriageOutput;
      let stats: { model: string; attempts: number; latencyMs: number; usage: unknown } = {
        model: llm.modelName,
        attempts: 0,
        latencyMs: 0,
        usage: null,
      };
      let providerBlocked: string | null = null;
      try {
        const result = await llm.generate(
          {
            task: 'triage',
            system: buildTriageSystemPrompt(newCanary()),
            prompt: buildTriagePrompt(ctx),
            responseSchema: triageResponseSchema,
            context: ctx,
          },
          triageOutputSchema,
        );
        modelOutput = result.output;
        stats = result;
      } catch (error) {
        if (!(error instanceof AiContentBlockedError)) throw error;
        // The provider refused the content: fall back to deterministic rules and a human.
        providerBlocked = String(
          (error.details as { reason?: string } | undefined)?.reason ?? 'blocked',
        );
        modelOutput = {
          ...heuristicTriage(ctx),
          should_escalate: true,
          reason_summary:
            'The AI provider declined to process this ticket; routed to a human specialist.',
        };
        stats = { ...stats, attempts: 1 };
      }

      const { decision, rules } = applyTriageRules(modelOutput, analysis);
      const status = providerBlocked
        ? 'blocked'
        : decision.should_escalate
          ? 'escalated'
          : 'succeeded';
      const guardrailResults = {
        input: inputTrace(analysis),
        retrieval: retrievalTrace(retrieval),
        policy_facts: analysis.facts,
        signals: analysis.signals,
        model_decision: modelOutput,
        rules_applied: rules,
        provider_block: providerBlocked,
        outcome: status,
      };

      const result = await this.persist(runId, ticketId, decision, {
        status,
        retrievedDocIds: retrieval.retrievedDocIds,
        toolCalls: [],
        guardrailResults: guardrailResults as unknown as Prisma.InputJsonValue,
        modelName: stats.model,
        latencyMs: elapsedSince(started),
        attempts: stats.attempts,
        tokenUsage: (stats.usage ?? null) as Prisma.InputJsonValue | null,
        modelOutput: providerBlocked ? null : (modelOutput as unknown as Prisma.InputJsonValue),
      });
      logger.info({ runId, ticketId, status, rules: rules.length }, 'triage run completed');
      return toTriageResponseDto(result);
    } catch (error) {
      const stats = statsFromError(error);
      await runs
        .finish(runId, {
          status: 'failed',
          retrievedDocIds: retrieval?.retrievedDocIds ?? [],
          toolCalls: [],
          guardrailResults: {
            input: inputTrace(analysis),
            ...(retrieval && { retrieval: retrievalTrace(retrieval) }),
            outcome: 'failed',
          } as unknown as Prisma.InputJsonValue,
          modelName: stats?.model ?? llm.modelName,
          latencyMs: elapsedSince(started),
          attempts: stats?.attempts ?? 0,
          tokenUsage: (stats?.usage ?? null) as Prisma.InputJsonValue | null,
          modelOutput: null,
          error: errorMessage(error),
        })
        .catch((finishError: unknown) =>
          logger.error({ err: finishError, runId }, 'failed to record run failure'),
        );
      logger.warn({ runId, ticketId, err: error }, 'triage run failed');
      throw withRunId(error, runId);
    }
  }

  /** Latest stored triage decision for a ticket, if any. */
  async latestDecision(ticketId: string): Promise<(TriageDecision & { run_id: string }) | null> {
    const latest = await this.deps.db.triageResult.findFirst({
      where: { ticketId },
      orderBy: { createdAt: 'desc' },
    });
    if (!latest) return null;
    return {
      category: latest.category,
      priority: latest.priority,
      sentiment: latest.sentiment,
      should_escalate: latest.shouldEscalate,
      reason_summary: latest.reasonSummary,
      run_id: latest.runId,
    };
  }

  private persist(
    runId: string,
    ticketId: string,
    decision: TriageDecision,
    finish: Parameters<typeof finishRunData>[0],
  ): Promise<TriageResult> {
    const now = new Date();
    return this.deps.db.$transaction(async (tx) => {
      await tx.agentRun.update({ where: { runId }, data: finishRunData(finish) });
      const result = await tx.triageResult.create({
        data: {
          ticketId,
          runId,
          category: decision.category,
          priority: decision.priority,
          sentiment: decision.sentiment,
          shouldEscalate: decision.should_escalate,
          reasonSummary: decision.reason_summary,
          createdAt: now,
        },
      });
      await tx.ticket.update({
        where: { ticketId },
        data: {
          category: decision.category,
          priority: decision.priority,
          sentiment: decision.sentiment,
          shouldEscalate: decision.should_escalate,
          triagedAt: now,
        },
      });
      return result;
    });
  }
}
