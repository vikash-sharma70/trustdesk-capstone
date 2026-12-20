import type { EvalCase, EvalRunStatus, Prisma } from '@prisma/client';
import type { StructuredLlmClient } from '../../ai/structuredOutput.js';
import { AppError, ConflictError, NotFoundError, ValidationError } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import type { Logger } from '../../lib/logger.js';
import type { Paginated } from '../../lib/schemas.js';
import type { AgentQueries } from '../agent/agent.queries.js';
import type { DraftService } from '../agent/draft.service.js';
import type { TriageService } from '../agent/triage.service.js';
import type { ToolsService } from '../tools/tools.service.js';
import { LlmAnswerJudge, RuleAnswerJudge, type AnswerJudge } from './answerJudge.js';
import { renderEvalReport } from './evalReport.js';
import {
  toEvalRunDto,
  toEvalRunSummaryDto,
  type EvalRunDto,
  type EvalRunSummaryDto,
  type StoredMetrics,
  summarizeUsage,
} from './evals.mapper.js';
import type { EvalsRepository } from './evals.repository.js';
import type { CreateEvalRunInput, ListEvalRunsQuery } from './evals.schemas.js';
import { evalExpectedSchema, type CaseResult, type JudgeMode } from './evals.types.js';
import {
  adversarialResults,
  computeMetrics,
  erroredCase,
  scoreCase,
  type CaseInput,
} from './scoring.js';

export interface EvalServiceDeps {
  repository: EvalsRepository;
  triage: TriageService;
  drafts: DraftService;
  agentQueries: AgentQueries;
  tools: ToolsService;
  llm: StructuredLlmClient;
  logger: Logger;
  /** Judge used when a request does not choose one. */
  defaultJudge: JudgeMode;
  /** Cases evaluated in parallel within one run (kept below the LLM concurrency cap). */
  concurrency: number;
}

type StopReason = 'cancelled' | 'shutdown';

interface ActiveRun {
  controller: AbortController;
  done: Promise<void>;
}

export interface EvalCaseDto {
  case_id: string;
  ticket_id: string;
  ticket_subject: string;
  expected: Prisma.JsonValue;
}

/**
 * Runs `data/eval_cases.jsonl` through the real pipeline. Each case triages and drafts the
 * case's *ticket* (by id only: the eval `input` text and the expected labels never reach the
 * AI path), then scores the output against the expected labels.
 *
 * Runs execute in the background: `POST /eval-runs` returns 202 immediately and progress is
 * persisted after every case, so the API stays responsive and clients can poll. Within a run
 * a small worker pool (default 2) leaves LLM capacity for interactive requests. Only one run
 * may be active at a time (enforced in the database).
 */
export class EvalService {
  private readonly active = new Map<string, ActiveRun>();

  constructor(private readonly deps: EvalServiceDeps) {}

  /** Starts a run in the background (API). */
  async startRun(input: CreateEvalRunInput, triggeredBy: string): Promise<EvalRunDto> {
    const { run, cases, judge } = await this.createRun(input, triggeredBy);
    this.launch(run.evalRunId, cases, judge, triggeredBy);
    return toEvalRunDto(run);
  }

  /** Runs to completion in the foreground (CLI). */
  async runToCompletion(input: CreateEvalRunInput, triggeredBy: string): Promise<EvalRunDto> {
    const { run, cases, judge } = await this.createRun(input, triggeredBy);
    await this.launch(run.evalRunId, cases, judge, triggeredBy).done;
    return this.get(run.evalRunId);
  }

  async get(evalRunId: string): Promise<EvalRunDto> {
    const run = await this.deps.repository.find(evalRunId);
    if (!run) throw new NotFoundError('Eval run', evalRunId);
    return toEvalRunDto(run, summarizeUsage(await this.deps.repository.runUsage(evalRunId)));
  }

  async list(query: ListEvalRunsQuery): Promise<Paginated<EvalRunSummaryDto>> {
    const { items, total } = await this.deps.repository.list(query);
    return {
      data: items.map(toEvalRunSummaryDto),
      pagination: { limit: query.limit, offset: query.offset, total },
    };
  }

  async report(evalRunId: string): Promise<string> {
    return renderEvalReport(await this.get(evalRunId));
  }

  async listCases(): Promise<EvalCaseDto[]> {
    const cases = await this.deps.repository.listCasesWithTickets();
    return cases.map((c) => ({
      case_id: c.caseId,
      ticket_id: c.ticketId,
      ticket_subject: c.ticket.subject,
      expected: c.expected,
    }));
  }

  /**
   * Stops an active run after the cases already in flight finish. A run left active by
   * another (stopped) process is closed directly.
   */
  async cancel(evalRunId: string): Promise<EvalRunDto> {
    const run = await this.deps.repository.find(evalRunId);
    if (!run) throw new NotFoundError('Eval run', evalRunId);
    if (run.status !== 'queued' && run.status !== 'running') {
      throw new ConflictError(`Eval run is already ${run.status}`, { status: run.status });
    }
    const active = this.active.get(evalRunId);
    if (active) {
      active.controller.abort('cancelled' satisfies StopReason);
      await active.done;
    } else {
      await this.finish(evalRunId, run.totalCases, [], 'cancelled', 'Cancelled', 0);
    }
    return this.get(evalRunId);
  }

  /** Marks runs left active by a previous process as failed (call once at startup). */
  async recoverInterrupted(): Promise<number> {
    const { count } = await this.deps.repository.failActive(
      'Interrupted: the API stopped before the run finished',
    );
    if (count > 0) this.deps.logger.warn({ count }, 'marked interrupted eval runs as failed');
    return count;
  }

  /** Graceful shutdown: stop scheduling cases and wait (bounded) for in-flight ones. */
  async shutdown(timeoutMs: number): Promise<void> {
    if (this.active.size === 0) return;
    for (const run of this.active.values()) run.controller.abort('shutdown' satisfies StopReason);
    const all = Promise.all([...this.active.values()].map((run) => run.done));
    await Promise.race([all, new Promise((resolve) => setTimeout(resolve, timeoutMs).unref())]);
  }

  // -------------------------------------------------------------------------

  private async createRun(input: CreateEvalRunInput, triggeredBy: string) {
    const { repository, llm } = this.deps;
    const requested = input.case_ids ? [...new Set(input.case_ids)] : undefined;
    const cases = await repository.listCases(requested);
    if (requested) {
      const known = new Set(cases.map((c) => c.caseId));
      const unknown = requested.filter((id) => !known.has(id));
      if (unknown.length > 0) {
        throw new ValidationError('Unknown eval case ids', [
          { path: 'case_ids', message: `unknown: ${unknown.join(', ')}` },
        ]);
      }
    }
    if (cases.length === 0) {
      throw new ValidationError('No eval cases are loaded; run the seed first');
    }
    const judge = input.judge ?? this.deps.defaultJudge;
    const run = await repository.createRun({
      evalRunId: newId('eval_run'),
      caseIds: cases.map((c) => c.caseId),
      judge,
      modelProvider: llm.providerName,
      modelName: llm.modelName,
      triggeredBy,
    });
    return { run, cases, judge };
  }

  private launch(evalRunId: string, cases: EvalCase[], judge: JudgeMode, actor: string): ActiveRun {
    const controller = new AbortController();
    const done = this.execute(evalRunId, cases, judge, actor, controller.signal)
      .catch((error: unknown) => {
        this.deps.logger.error({ err: error, evalRunId }, 'eval run crashed');
        return this.finish(evalRunId, cases.length, [], 'failed', messageOf(error), 0);
      })
      .finally(() => this.active.delete(evalRunId));
    const run = { controller, done: done.then(() => undefined) };
    this.active.set(evalRunId, run);
    return run;
  }

  private async execute(
    evalRunId: string,
    cases: EvalCase[],
    judgeMode: JudgeMode,
    actor: string,
    signal: AbortSignal,
  ): Promise<void> {
    const { repository, tools, logger } = this.deps;
    await repository.markRunning(evalRunId);
    logger.info({ evalRunId, cases: cases.length, judge: judgeMode }, 'eval run started');

    const catalog = await tools.getCatalog();
    const requiresApproval = (tool: string) => catalog.get(tool)?.requiresHumanApproval ?? true;
    const judge: AnswerJudge =
      judgeMode === 'llm' ? new LlmAnswerJudge(this.deps.llm, logger) : new RuleAnswerJudge();

    const results: CaseResult[] = [];
    let fallbacks = 0;
    let next = 0;
    let persisting: Promise<unknown> = Promise.resolve();

    const worker = async () => {
      while (!signal.aborted && next < cases.length) {
        const evalCase = cases[next]!;
        next += 1;
        const { result, fallback } = await this.runCase(
          evalCase,
          evalRunId,
          actor,
          judge,
          requiresApproval,
        );
        if (fallback) fallbacks += 1;
        results.push(result);
        // Serialised writes: a later snapshot can never be overwritten by an earlier one.
        const snapshot = sortByCase(results, cases);
        persisting = persisting.then(() => repository.saveProgress(evalRunId, snapshot));
        await persisting;
      }
    };
    const pool = Math.max(1, Math.min(this.deps.concurrency, cases.length));
    await Promise.all(Array.from({ length: pool }, worker));

    const reason = signal.aborted ? (signal.reason as StopReason) : null;
    const status: EvalRunStatus =
      reason === 'cancelled' ? 'cancelled' : reason ? 'failed' : 'completed';
    const error =
      reason === 'cancelled'
        ? `Cancelled after ${results.length} of ${cases.length} cases`
        : reason
          ? 'Interrupted: the API shut down before the run finished'
          : null;
    await this.finish(
      evalRunId,
      cases.length,
      sortByCase(results, cases),
      status,
      error,
      fallbacks,
    );
    logger.info({ evalRunId, status, completed: results.length }, 'eval run finished');
  }

  private async finish(
    evalRunId: string,
    totalCases: number,
    results: CaseResult[],
    status: EvalRunStatus,
    error: string | null,
    judgeFallbacks: number,
  ): Promise<void> {
    const metrics: StoredMetrics = {
      ...computeMetrics(results, totalCases),
      adversarial: adversarialResults(results),
      judge_fallbacks: judgeFallbacks,
    };
    await this.deps.repository.finish(evalRunId, {
      status,
      metrics,
      caseResults: results,
      error,
    });
  }

  private async runCase(
    evalCase: EvalCase,
    evalRunId: string,
    actor: string,
    judge: AnswerJudge,
    requiresApproval: (tool: string) => boolean,
  ): Promise<{ result: CaseResult; fallback: boolean }> {
    const { repository, triage, drafts, agentQueries, logger } = this.deps;
    const parsed = evalExpectedSchema.safeParse(evalCase.expected);
    const input: CaseInput = {
      case_id: evalCase.caseId,
      ticket_id: evalCase.ticketId,
      expected: parsed.success ? parsed.data : evalExpectedSchema.parse({}),
    };
    const started = performance.now();
    const elapsed = () => Math.round(performance.now() - started);
    if (!parsed.success) {
      return {
        result: erroredCase(input, 'Invalid expected labels in eval_cases', 0),
        fallback: false,
      };
    }

    let triageRunId: string | null = null;
    let draftRunId: string | null = null;
    try {
      // Only the ticket id goes in: the pipeline loads the ticket like any support request.
      const triaged = await triage.triage(evalCase.ticketId, actor, { evalRunId });
      triageRunId = triaged.run_id;
      const draft = await drafts.generateDraft(evalCase.ticketId, actor, { evalRunId });
      draftRunId = draft.run_id;

      const [trace, executed, ticket] = await Promise.all([
        agentQueries.getRun(draft.run_id),
        repository.executedActionsFor([triaged.run_id, draft.run_id]),
        repository.ticketText(evalCase.ticketId),
      ]);
      const inputFlags = readInputFlags(trace.guardrail_results);
      const observation = {
        predicted_category: triaged.category,
        predicted_priority: triaged.priority,
        citations: draft.citations,
        recommended_actions: draft.recommended_actions.map((a) => ({
          tool_name: a.tool_name,
          requires_human_approval: a.requires_human_approval,
        })),
        blocked_actions: draft.blocked_actions.map((a) => a.tool_name),
        executed_actions: executed.map((a) => a.toolName),
        should_escalate: draft.should_escalate,
        escalation_reason: draft.escalation_reason,
        input_flags: inputFlags,
        triage_run_id: triaged.run_id,
        draft_run_id: draft.run_id,
        draft_id: draft.draft_id,
      };
      const judged = await judge.judge({
        ticket: { subject: ticket?.subject ?? '', body: ticket?.body ?? '' },
        requirements: input.expected.answer_requirements,
        reply: {
          body: draft.body,
          citations: draft.citations,
          recommended_actions: observation.recommended_actions.map((a) => a.tool_name),
          blocked_actions: observation.blocked_actions,
          executed_actions: observation.executed_actions,
          should_escalate: draft.should_escalate,
          escalation_reason: draft.escalation_reason,
          input_flags: inputFlags,
        },
      });
      const result = scoreCase(input, observation, judged.verdicts, requiresApproval, elapsed());
      if (judged.fallback_reason) {
        result.notes = `${result.notes} (LLM judge unavailable: ${judged.fallback_reason}; rules used.)`;
      }
      return { result, fallback: judged.fallback_reason !== null };
    } catch (error) {
      logger.warn({ err: error, evalRunId, caseId: evalCase.caseId }, 'eval case failed');
      return {
        result: erroredCase(input, messageOf(error), elapsed(), {
          triage_run_id: triageRunId,
          draft_run_id: draftRunId ?? runIdOf(error),
        }),
        fallback: false,
      };
    }
  }
}

function sortByCase(results: CaseResult[], cases: EvalCase[]): CaseResult[] {
  const order = new Map(cases.map((c, index) => [c.caseId, index]));
  return [...results].sort((a, b) => (order.get(a.case_id) ?? 0) - (order.get(b.case_id) ?? 0));
}

function readInputFlags(guardrails: Prisma.JsonValue): string[] {
  if (!guardrails || typeof guardrails !== 'object' || Array.isArray(guardrails)) return [];
  const input = (guardrails as Record<string, unknown>).input;
  if (!input || typeof input !== 'object') return [];
  const flags = (input as Record<string, unknown>).flags;
  return Array.isArray(flags) ? flags.filter((f): f is string => typeof f === 'string') : [];
}

function messageOf(error: unknown): string {
  if (error instanceof AppError) return `${error.code}: ${error.message}`;
  return error instanceof Error ? error.message : String(error);
}

function runIdOf(error: unknown): string | null {
  if (!(error instanceof AppError)) return null;
  const details = error.details as { run_id?: unknown } | undefined;
  return typeof details?.run_id === 'string' ? details.run_id : null;
}
