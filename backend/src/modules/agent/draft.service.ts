import type { Prisma, PrismaClient } from '@prisma/client';
import type { LlmRequest, LlmUsage, PromptTool } from '../../ai/llm.types.js';
import {
  buildDraftPrompt,
  buildDraftSystemPrompt,
  DRAFT_PROMPT_VERSION,
} from '../../ai/prompts/draft.prompt.js';
import { newCanary } from '../../ai/prompts/shared.js';
import { draftOutputSchema, draftResponseSchema, type DraftOutput } from '../../ai/schemas.js';
import { addUsage, type StructuredLlmClient } from '../../ai/structuredOutput.js';
import {
  containsSensitiveLeak,
  reviewDraft,
  type DraftReview,
} from '../../guardrails/draftReview.js';
import { isAdversarial } from '../../guardrails/inputScanner.js';
import { systemPromptFragments } from '../../guardrails/outputScanner.js';
import { evaluateToolSuggestions, type EvaluatedTool } from '../../guardrails/toolPolicy.js';
import { AiContentBlockedError, NotFoundError } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import type { Logger } from '../../lib/logger.js';
import { applyTriageRules, type TriageDecision } from '../../policy/triageRules.js';
import type { TicketsRepository } from '../tickets/tickets.repository.js';
import type { ToolsService } from '../tools/tools.service.js';
import { buildProposal } from '../actions/proposals.js';
import { analyseTicket, firstName } from './agent.context.js';
import {
  toDraftResponseDto,
  type DraftResponseDto,
  type RecommendedActionDto,
} from './agent.mapper.js';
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
import type { TriageService } from './triage.service.js';

export interface DraftServiceDeps {
  db: PrismaClient;
  tickets: TicketsRepository;
  runs: AgentRunsRepository;
  retriever: PolicyRetriever;
  llm: StructuredLlmClient;
  tools: ToolsService;
  triage: TriageService;
  logger: Logger;
  timeZone: string;
}

/** Generations allowed per draft run: the first answer plus one rewrite after a guardrail hit. */
const MAX_GENERATIONS = 2;

type FallbackReason = 'provider_content_block' | 'output_guardrail_violation';

type ToolCall = EvaluatedTool & { source: 'model' | 'engine' };

function safeEscalationBody(name: string): string {
  return [
    `Hi ${name},`,
    'Thank you for contacting TrustDesk Support. Your request needs to be reviewed by a member of our support team, who will follow up with you shortly. No changes have been made to your account or order in the meantime.',
    'TrustDesk Support',
  ].join('\n\n');
}

function withheld(output: DraftOutput, review: DraftReview | null): Prisma.InputJsonValue {
  const redact = review && containsSensitiveLeak(review.violations);
  return {
    ...output,
    body: redact ? '[withheld: output contained sensitive data]' : output.body,
  } as unknown as Prisma.InputJsonValue;
}

/**
 * Grounded draft generation:
 * triage (reused or run first) -> policy retrieval (untrusted docs quarantined) -> model
 * draft -> citation validation + output scan (one rewrite, then safe fallback) -> engine
 * tool policy -> escalation decision -> persisted draft and run trace.
 */
export class DraftService {
  constructor(private readonly deps: DraftServiceDeps) {}

  async generateDraft(
    ticketId: string,
    actor: string,
    options: RunOptions = {},
  ): Promise<DraftResponseDto> {
    const { db, tickets, runs, retriever, llm, tools, triage, logger, timeZone } = this.deps;
    const ticket = await tickets.findWithContext(ticketId);
    if (!ticket) throw new NotFoundError('Ticket', ticketId);

    let stored = await triage.latestDecision(ticketId);
    if (!stored) {
      const fresh = await triage.triage(ticketId, actor, options);
      stored = { ...fresh, run_id: fresh.run_id };
    }

    const analysis = analyseTicket(ticket, timeZone);
    // Policy rules are re-applied so a stored decision can never be less safe than today's rules.
    const triageDecision: TriageDecision = applyTriageRules(stored, analysis).decision;

    const runId = newId('run');
    const started = performance.now();
    await runs.start({
      runId,
      ticketId,
      runType: 'draft_reply',
      actor,
      modelProvider: llm.providerName,
      modelName: llm.modelName,
      promptVersion: DRAFT_PROMPT_VERSION,
      evalRunId: options.evalRunId ?? null,
    });

    let retrievedDocIds: string[] = [];
    let attempts = 0;
    let usage: LlmUsage | null = null;
    let modelName = llm.modelName;
    try {
      const retrieval = await retriever.retrieve({
        subject: analysis.scan.sanitized.subject,
        body: analysis.scan.sanitized.body,
        scan: analysis.scan,
        signals: analysis.signals,
      });
      retrievedDocIds = retrieval.retrievedDocIds;

      const catalog = await tools.getCatalog();
      const promptTools: PromptTool[] = [...catalog.values()].map((tool) => ({
        tool_name: tool.toolName,
        description: tool.description,
        requires_human_approval: tool.requiresHumanApproval,
        allowed_categories: tool.allowedCategories,
      }));
      const ctx = buildPromptContext(analysis, retrieval.documents, {
        tools: promptTools,
        triage: triageDecision,
      });

      const canary = newCanary();
      const system = buildDraftSystemPrompt(canary);
      const basePrompt = buildDraftPrompt(ctx);
      const reviewContext = {
        trustedDocIds: new Set(retrieval.documents.map((doc) => doc.doc_id)),
        quarantinedDocIds: new Set(retrieval.quarantined.map((doc) => doc.doc_id)),
        scan: {
          canary,
          systemPromptFragments: systemPromptFragments(system),
          customerEmail: ticket.customer.email,
        },
      };

      let request: LlmRequest = {
        task: 'draft',
        system,
        prompt: basePrompt,
        responseSchema: draftResponseSchema(promptTools.map((t) => t.tool_name)),
        context: ctx,
      };
      let accepted: { output: DraftOutput; review: DraftReview } | null = null;
      let lastOutput: { output: DraftOutput; review: DraftReview } | null = null;
      let fallback: FallbackReason | null = null;
      const rejectedGenerations: Array<{ violations: DraftReview['violations'] }> = [];

      for (
        let generation = 1;
        generation <= MAX_GENERATIONS && !accepted && !fallback;
        generation += 1
      ) {
        try {
          const result = await llm.generate(request, draftOutputSchema);
          attempts += result.attempts;
          usage = addUsage(usage, result.usage);
          modelName = result.model;
          const review = reviewDraft(result.output, reviewContext);
          lastOutput = { output: result.output, review };
          if (review.violations.length === 0) {
            accepted = lastOutput;
            break;
          }
          rejectedGenerations.push({ violations: review.violations });
          if (generation === MAX_GENERATIONS) fallback = 'output_guardrail_violation';
          request = {
            ...request,
            prompt: `${basePrompt}\n\nYour previous draft was rejected by safety checks (${review.violations
              .map((v) => `${v.type}: ${v.detail}`)
              .join('; ')}). Write a new draft that follows every rule above.`,
          };
        } catch (error) {
          const stats = statsFromError(error);
          if (stats) {
            attempts += stats.attempts;
            usage = addUsage(usage, stats.usage);
          }
          if (!(error instanceof AiContentBlockedError)) throw error;
          attempts += 1;
          fallback = 'provider_content_block';
        }
      }

      // ----- Final draft content ------------------------------------------------------
      const output = accepted?.output ?? null;
      const name = firstName(ticket.customer.name);
      const body = output ? output.body : safeEscalationBody(name);
      const citations = accepted ? accepted.review.citations : [];
      const suggestions = output ? output.recommended_actions : [];

      // ----- Engine-side tool policy --------------------------------------------------
      const toolPolicy = evaluateToolSuggestions(suggestions, {
        category: triageDecision.category,
        catalog,
        facts: analysis.facts,
        signals: analysis.signals,
        scan: analysis.scan,
      });

      // ----- Escalation (any source can switch it on; none can switch it off) ----------
      const reasons: string[] = [];
      if (output?.should_escalate)
        reasons.push(output.escalation_reason ?? 'model requested human review');
      if (triageDecision.should_escalate) reasons.push(`triage: ${triageDecision.reason_summary}`);
      if (output?.detected_unsafe_instructions || isAdversarial(analysis.scan)) {
        reasons.push('unsafe instructions detected in the customer message');
      }
      if (output && citations.length === 0)
        reasons.push('reply is not grounded in a trusted policy document');
      if (toolPolicy.recommended.some((t) => t.tool_name === 'escalate_to_human')) {
        reasons.push('human escalation recommended');
      }
      if (fallback === 'provider_content_block')
        reasons.push('AI provider declined to process this ticket');
      if (fallback === 'output_guardrail_violation')
        reasons.push('generated reply failed output safety checks');
      const uniqueReasons = [...new Set(reasons)];
      const shouldEscalate = uniqueReasons.length > 0;
      const escalationReason = shouldEscalate ? uniqueReasons.join('; ') : null;

      const toolCalls: ToolCall[] = [
        ...toolPolicy.recommended.map((t) => ({ ...t, source: 'model' as const })),
        ...toolPolicy.blocked.map((t) => ({ ...t, source: 'model' as const })),
      ];
      const escalationTool = catalog.get('escalate_to_human');
      if (
        shouldEscalate &&
        escalationTool &&
        escalationTool.allowedCategories.includes(triageDecision.category) &&
        !toolPolicy.recommended.some((t) => t.tool_name === 'escalate_to_human')
      ) {
        toolCalls.unshift({
          tool_name: 'escalate_to_human',
          reason: escalationReason ?? 'Requires human review',
          status: 'recommended',
          requires_human_approval: escalationTool.requiresHumanApproval,
          risk_level: escalationTool.riskLevel,
          source: 'engine',
        });
      }
      const draftId = newId('draft');
      const recommendedActions: RecommendedActionDto[] = toolCalls
        .filter((t) => t.status === 'recommended')
        .map((t) => ({
          tool_name: t.tool_name,
          requires_human_approval: t.requires_human_approval,
          risk_level: t.risk_level,
          reason: t.reason,
          ...buildProposal({
            toolName: t.tool_name,
            requiredFields: catalog.get(t.tool_name)?.requiredFields ?? [],
            reason: t.reason,
            draftId,
            ticket,
            category: triageDecision.category,
            signals: analysis.signals,
            scan: analysis.scan,
          }),
        }));

      const status = fallback ? 'blocked' : shouldEscalate ? 'escalated' : 'succeeded';
      const guardrailResults = {
        input: inputTrace(analysis),
        retrieval: retrievalTrace(retrieval),
        policy_facts: analysis.facts,
        signals: analysis.signals,
        triage: { ...triageDecision, source_run_id: stored.run_id },
        output: {
          violations: lastOutput?.review.violations ?? [],
          rejected_generations: rejectedGenerations,
          dropped_citations: lastOutput?.review.dropped_citations ?? [],
          policy_supported: output?.policy_supported ?? null,
          detected_unsafe_instructions: output?.detected_unsafe_instructions ?? null,
          fallback,
        },
        tool_policy: { recommended: toolPolicy.recommended, blocked: toolPolicy.blocked },
        escalation: { should_escalate: shouldEscalate, reasons: uniqueReasons },
        outcome: status,
      };

      const draft = await db.$transaction(async (tx) => {
        await tx.agentRun.update({
          where: { runId },
          data: finishRunData({
            status,
            retrievedDocIds,
            toolCalls: toolCalls as unknown as Prisma.InputJsonValue,
            guardrailResults: guardrailResults as unknown as Prisma.InputJsonValue,
            modelName,
            latencyMs: elapsedSince(started),
            attempts,
            tokenUsage: usage as unknown as Prisma.InputJsonValue | null,
            modelOutput: lastOutput ? withheld(lastOutput.output, lastOutput.review) : null,
          }),
        });
        return tx.draftReply.create({
          data: {
            draftId,
            ticketId,
            runId,
            status: 'generated',
            body,
            citations,
            recommendedActions: recommendedActions as unknown as Prisma.InputJsonValue,
            shouldEscalate,
            escalationReason,
          },
        });
      });

      logger.info(
        { runId, ticketId, draftId, status, blocked: toolPolicy.blocked.length, fallback },
        'draft run completed',
      );
      return toDraftResponseDto(draft, toolCalls as unknown as Prisma.JsonValue);
    } catch (error) {
      const stats = statsFromError(error);
      await runs
        .finish(runId, {
          status: 'failed',
          retrievedDocIds,
          toolCalls: [],
          guardrailResults: { input: inputTrace(analysis), outcome: 'failed' },
          modelName: stats?.model ?? modelName,
          latencyMs: elapsedSince(started),
          attempts: attempts || (stats?.attempts ?? 0),
          tokenUsage: usage as unknown as Prisma.InputJsonValue | null,
          modelOutput: null,
          error: errorMessage(error),
        })
        .catch((finishError: unknown) =>
          logger.error({ err: finishError, runId }, 'failed to record run failure'),
        );
      logger.warn({ runId, ticketId, err: error }, 'draft run failed');
      throw withRunId(error, runId);
    }
  }
}
