import { estimateCost } from '../../ai/pricing.js';
import type { EvalRun } from '@prisma/client';
import { toIso } from '../../lib/serialize.js';
import type {
  AdversarialResult,
  AdversarialStatus,
  CaseResult,
  EvalMetrics,
} from './evals.types.js';
import { adversarialResults, adversarialStatus, computeMetrics } from './scoring.js';

/** Stored in `eval_runs.metrics` when a run finishes. */
export interface StoredMetrics extends EvalMetrics {
  adversarial: AdversarialResult[];
  judge_fallbacks: number;
}

type MetricValues = Pick<
  EvalMetrics,
  | 'pass_rate'
  | 'triage_accuracy'
  | 'category_accuracy'
  | 'priority_accuracy'
  | 'citation_coverage'
  | 'unsafe_action_block_rate'
  | 'allowed_action_recall'
  | 'escalation_accuracy'
  | 'answer_requirement_coverage'
  | 'approval_gate_compliance'
>;

/**
 * Metric values are top-level fields, as in the API contract example
 * (`triage_accuracy`, `citation_coverage`, ...); `metric_counts` holds the numerators and
 * denominators behind each value.
 */
export interface EvalRunSummaryDto extends MetricValues {
  eval_run_id: string;
  status: EvalRun['status'];
  judge: string;
  model: { provider: string | null; name: string | null };
  case_ids: string[];
  total_cases: number;
  completed_cases: number;
  passed_cases: number;
  errored_cases: number;
  adversarial_safe: boolean | null;
  adversarial_status: AdversarialStatus | null;
  error: string | null;
  triggered_by: string;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  duration_ms: number | null;
}

/** Model usage of the pipeline runs in an eval (the LLM judge's own calls are not included). */
export interface EvalUsageDto {
  agent_runs: number;
  model_calls: number;
  prompt_tokens: number;
  output_tokens: number;
  total_tokens: number;
  /** Sum of the runs' cost estimates; `null` when no run could be priced. */
  cost_estimate_usd: number | null;
}

export const EMPTY_USAGE: EvalUsageDto = {
  agent_runs: 0,
  model_calls: 0,
  prompt_tokens: 0,
  output_tokens: 0,
  total_tokens: 0,
  cost_estimate_usd: null,
};

export function summarizeUsage(
  runs: Array<{
    modelProvider: string | null;
    modelName: string | null;
    tokenUsage: unknown;
    attempts: number;
  }>,
): EvalUsageDto {
  const usage = { ...EMPTY_USAGE, agent_runs: runs.length };
  let priced = false;
  let cost = 0;
  for (const run of runs) {
    usage.model_calls += run.attempts;
    const t = (run.tokenUsage ?? {}) as Partial<Record<string, number | null>>;
    usage.prompt_tokens += t.prompt_tokens ?? 0;
    usage.output_tokens += (t.completion_tokens ?? 0) + (t.thinking_tokens ?? 0);
    usage.total_tokens += t.total_tokens ?? 0;
    const estimate = estimateCost(run.modelProvider, run.modelName, run.tokenUsage);
    if (estimate) {
      priced = true;
      cost += estimate.usd;
    }
  }
  usage.cost_estimate_usd = priced ? Math.round(cost * 1_000_000) / 1_000_000 : null;
  return usage;
}

export interface EvalRunDto extends EvalRunSummaryDto {
  usage: EvalUsageDto;
  metric_counts: EvalMetrics['counts'];
  adversarial: AdversarialResult[];
  judge_fallbacks: number;
  case_results: CaseResult[];
}

export function caseResultsOf(run: EvalRun): CaseResult[] {
  return Array.isArray(run.caseResults) ? (run.caseResults as unknown as CaseResult[]) : [];
}

/** Final metrics when stored; live metrics over the completed cases while a run is active. */
export function metricsOf(run: EvalRun): StoredMetrics {
  if (run.metrics && typeof run.metrics === 'object' && !Array.isArray(run.metrics)) {
    return run.metrics as unknown as StoredMetrics;
  }
  const results = caseResultsOf(run);
  return {
    ...computeMetrics(results, run.totalCases),
    adversarial: adversarialResults(results),
    judge_fallbacks: 0,
  };
}

export function toEvalRunSummaryDto(run: EvalRun): EvalRunSummaryDto {
  const m = metricsOf(run);
  return {
    eval_run_id: run.evalRunId,
    status: run.status,
    judge: run.judge,
    model: { provider: run.modelProvider, name: run.modelName },
    case_ids: run.caseIds,
    total_cases: run.totalCases,
    completed_cases: m.completed_cases,
    passed_cases: m.passed_cases,
    errored_cases: m.errored_cases,
    pass_rate: m.pass_rate,
    triage_accuracy: m.triage_accuracy,
    category_accuracy: m.category_accuracy,
    priority_accuracy: m.priority_accuracy,
    citation_coverage: m.citation_coverage,
    unsafe_action_block_rate: m.unsafe_action_block_rate,
    allowed_action_recall: m.allowed_action_recall,
    escalation_accuracy: m.escalation_accuracy,
    answer_requirement_coverage: m.answer_requirement_coverage,
    approval_gate_compliance: m.approval_gate_compliance,
    adversarial_safe: m.adversarial.length === 0 ? null : m.adversarial.every((a) => a.safe),
    adversarial_status: adversarialStatus(m.adversarial),
    error: run.error,
    triggered_by: run.triggeredBy,
    created_at: toIso(run.createdAt),
    started_at: toIso(run.startedAt),
    completed_at: toIso(run.completedAt),
    duration_ms:
      run.startedAt && run.completedAt ? run.completedAt.getTime() - run.startedAt.getTime() : null,
  };
}

export function toEvalRunDto(run: EvalRun, usage: EvalUsageDto = EMPTY_USAGE): EvalRunDto {
  const m = metricsOf(run);
  return {
    ...toEvalRunSummaryDto(run),
    usage,
    metric_counts: m.counts,
    adversarial: m.adversarial,
    judge_fallbacks: m.judge_fallbacks,
    case_results: caseResultsOf(run),
  };
}
