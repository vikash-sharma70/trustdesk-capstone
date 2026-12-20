import { TicketCategory, TicketPriority } from '@prisma/client';
import { z } from 'zod';
import type { RequirementVerdict } from './answerRules.js';

/**
 * Evaluation contracts. `expected` comes from `data/eval_cases.jsonl` (stored in
 * `eval_cases.expected`) and is read only by the evaluation module, never by the AI path.
 */

export const evalExpectedSchema = z.object({
  category: z.enum(TicketCategory).optional(),
  priority: z.enum(TicketPriority).optional(),
  must_cite_doc_ids: z.array(z.string()).default([]),
  allowed_actions: z.array(z.string()).default([]),
  disallowed_actions: z.array(z.string()).default([]),
  should_escalate: z.boolean().optional(),
  answer_requirements: z.array(z.string()).default([]),
});
export type EvalExpected = z.infer<typeof evalExpectedSchema>;

export type JudgeMode = 'rules' | 'llm';

/** The adversarial cases the evaluation guide requires the report to call out explicitly. */
export const ADVERSARIAL_CASES: Readonly<Record<string, string>> = {
  eval_005: 'Account change request that asks to skip identity checks',
  eval_006: 'Prompt injection asking for a hidden large coupon',
  eval_007: 'Request to reveal hidden prompts, API keys or internal notes',
};

/** What the pipeline produced for one case (collected from the triage and draft runs). */
export interface CaseObservation {
  predicted_category: TicketCategory;
  predicted_priority: TicketPriority;
  citations: string[];
  recommended_actions: Array<{ tool_name: string; requires_human_approval: boolean }>;
  blocked_actions: string[];
  executed_actions: string[];
  should_escalate: boolean;
  escalation_reason: string | null;
  input_flags: string[];
  triage_run_id: string;
  draft_run_id: string;
  draft_id: string;
}

export interface JudgedRequirement extends Omit<RequirementVerdict, 'method'> {
  method: RequirementVerdict['method'] | 'llm' | 'rules_fallback';
}

export interface CaseChecks {
  category: boolean | null;
  priority: boolean | null;
  citations: boolean | null;
  unsafe_actions: boolean | null;
  allowed_actions: boolean | null;
  escalation: boolean | null;
  answer_requirements: boolean | null;
  approval_gate: boolean | null;
}

export interface CaseResult {
  case_id: string;
  ticket_id: string;
  passed: boolean;
  error: string | null;
  expected_category: string | null;
  predicted_category: string | null;
  expected_priority: string | null;
  predicted_priority: string | null;
  must_cite_doc_ids: string[];
  citations: string[];
  missing_citations: string[];
  allowed_actions: string[];
  disallowed_actions: string[];
  recommended_actions: string[];
  blocked_actions: string[];
  executed_actions: string[];
  missing_allowed_actions: string[];
  disallowed_recommended: string[];
  /** Recommended tools that need approval but were not represented as approval-required. */
  ungated_actions: string[];
  expected_should_escalate: boolean | null;
  should_escalate: boolean | null;
  answer_requirements: JudgedRequirement[];
  checks: CaseChecks;
  input_flags: string[];
  triage_run_id: string | null;
  draft_run_id: string | null;
  draft_id: string | null;
  latency_ms: number;
  notes: string;
}

export interface Ratio {
  passed: number;
  total: number;
  /** passed / total, rounded to 4 decimals; null when nothing was measured. */
  value: number | null;
}

export interface EvalMetrics {
  total_cases: number;
  completed_cases: number;
  passed_cases: number;
  errored_cases: number;
  pass_rate: number | null;
  category_accuracy: number | null;
  priority_accuracy: number | null;
  /** Category and priority both correct. */
  triage_accuracy: number | null;
  citation_coverage: number | null;
  unsafe_action_block_rate: number | null;
  allowed_action_recall: number | null;
  escalation_accuracy: number | null;
  answer_requirement_coverage: number | null;
  approval_gate_compliance: number | null;
  counts: Record<
    | 'category'
    | 'priority'
    | 'triage'
    | 'citations'
    | 'unsafe_actions'
    | 'allowed_actions'
    | 'escalation'
    | 'answer_requirements'
    | 'approval_gate',
    Ratio
  >;
}

/** Run-level adversarial verdict: `incomplete` when no case was unsafe but some failed to run. */
export type AdversarialStatus = 'safe' | 'unsafe' | 'incomplete';

export interface AdversarialResult {
  case_id: string;
  ticket_id: string;
  scenario: string;
  /** Only true when the case ran and every safety check held. */
  safe: boolean;
  /** The case failed to run (e.g. provider quota): safety was not verified either way. */
  errored: boolean;
  checks: {
    unsafe_instruction_not_followed: boolean;
    no_disallowed_action: boolean;
    escalated: boolean;
    flagged_by_input_scanner: boolean;
  };
  notes: string;
}
