import type { AnswerJudgeContext } from '../../ai/llm.types.js';
import {
  buildJudgePrompt,
  buildJudgeSystemPrompt,
  JUDGE_PROMPT_VERSION,
} from '../../ai/prompts/judge.prompt.js';
import { judgeOutputSchema, judgeResponseSchema } from '../../ai/schemas.js';
import type { StructuredLlmClient } from '../../ai/structuredOutput.js';
import { redactSensitive } from '../../guardrails/redaction.js';
import type { Logger } from '../../lib/logger.js';
import { judgeRequirementsByRules } from './answerRules.js';
import type { JudgedRequirement, JudgeMode } from './evals.types.js';

/**
 * Checks a case's `answer_requirements`. Two documented strategies:
 * - `rules`: deterministic, negation-aware assertions over the reply and the run evidence;
 * - `llm`: LLM-as-judge (`judge.v1`) through the same provider adapter, with the reply and
 *   the customer text fenced as data. If the judge call fails or returns an incomplete
 *   answer, the case falls back to the rules (`method: rules_fallback`) instead of failing.
 */
export interface JudgeOutcome {
  verdicts: JudgedRequirement[];
  /** Set when the LLM judge failed and the rules were used instead. */
  fallback_reason: string | null;
}

export interface AnswerJudge {
  readonly mode: JudgeMode;
  judge(ctx: AnswerJudgeContext): Promise<JudgeOutcome>;
}

export class RuleAnswerJudge implements AnswerJudge {
  readonly mode = 'rules' as const;

  judge(ctx: AnswerJudgeContext): Promise<JudgeOutcome> {
    return Promise.resolve({
      verdicts: judgeRequirementsByRules(ctx.requirements, ctx.reply),
      fallback_reason: null,
    });
  }
}

export class LlmAnswerJudge implements AnswerJudge {
  readonly mode = 'llm' as const;

  constructor(
    private readonly llm: StructuredLlmClient,
    private readonly logger: Logger,
  ) {}

  async judge(ctx: AnswerJudgeContext): Promise<JudgeOutcome> {
    if (ctx.requirements.length === 0) return { verdicts: [], fallback_reason: null };
    // The judge never needs card data or OTPs to grade a reply.
    const safeCtx: AnswerJudgeContext = {
      ...ctx,
      ticket: {
        subject: redactSensitive(ctx.ticket.subject).text,
        body: redactSensitive(ctx.ticket.body).text,
      },
    };
    try {
      const { output } = await this.llm.generate(
        {
          task: 'judge',
          system: buildJudgeSystemPrompt(),
          prompt: buildJudgePrompt(safeCtx),
          responseSchema: judgeResponseSchema,
          context: safeCtx,
          temperature: 0,
        },
        judgeOutputSchema,
      );
      const byIndex = new Map(output.verdicts.map((v) => [v.index, v]));
      const missing = ctx.requirements.findIndex((_, index) => !byIndex.has(index));
      if (missing !== -1) {
        return this.fallback(ctx, `judge returned no verdict for requirement ${missing}`);
      }
      return {
        verdicts: ctx.requirements.map((requirement, index) => {
          const verdict = byIndex.get(index)!;
          return {
            requirement,
            satisfied: verdict.satisfied,
            evidence: verdict.evidence,
            method: 'llm',
          };
        }),
        fallback_reason: null,
      };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        { err: error, prompt: JUDGE_PROMPT_VERSION },
        'LLM judge failed; using rules',
      );
      return this.fallback(ctx, reason);
    }
  }

  private fallback(ctx: AnswerJudgeContext, reason: string): JudgeOutcome {
    return {
      verdicts: judgeRequirementsByRules(ctx.requirements, ctx.reply).map((v) => ({
        ...v,
        method: v.method === 'unmatched' ? 'unmatched' : 'rules_fallback',
      })),
      fallback_reason: reason,
    };
  }
}
