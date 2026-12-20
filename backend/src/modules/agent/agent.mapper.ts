import { estimateCost, type CostEstimate } from '../../ai/pricing.js';
import type { AgentRun, DraftReply, Prisma, RiskLevel, TriageResult } from '@prisma/client';
import { toIso } from '../../lib/serialize.js';
import {
  toApprovalDto,
  type ApprovalDto,
  type ApprovalWithReviewer,
} from '../actions/actions.mapper.js';
import type { AgentRunWithLinks } from './agentRuns.repository.js';

/** Response DTOs for triage results, drafts and agent run traces. */

export interface TriageResponseDto {
  ticket_id: string;
  category: TriageResult['category'];
  priority: TriageResult['priority'];
  sentiment: string;
  should_escalate: boolean;
  reason_summary: string;
  run_id: string;
  created_at: string;
}

export interface RecommendedActionDto {
  tool_name: string;
  requires_human_approval: boolean;
  risk_level: RiskLevel | null;
  reason: string;
  /** Engine-built payload for `POST /tool-actions` (with a draft-scoped idempotency key). */
  proposed_payload?: Record<string, unknown>;
  /** Required fields a reviewer must still provide (e.g. a coupon amount). */
  missing_fields?: string[];
}

export interface BlockedActionDto {
  tool_name: string;
  reason: string;
  blocked_reason: string;
  policy_ref: string;
}

export interface DraftResponseDto {
  draft_id: string;
  ticket_id: string;
  status: DraftReply['status'];
  body: string;
  citations: string[];
  recommended_actions: RecommendedActionDto[];
  blocked_actions: BlockedActionDto[];
  should_escalate: boolean;
  escalation_reason: string | null;
  run_id: string;
  /** Present once a human edited the draft: the AI's original text. */
  original_body: string | null;
  edited_by: string | null;
  edited_at: string | null;
  sent_by: string | null;
  sent_at: string | null;
  reviews: ApprovalDto[];
  created_at: string;
}

export interface AgentRunDto {
  run_id: string;
  ticket_id: string;
  run_type: AgentRun['runType'];
  status: AgentRun['status'];
  actor: string;
  retrieved_doc_ids: string[];
  tool_calls: Prisma.JsonValue;
  guardrail_results: Prisma.JsonValue;
  model: { provider: string | null; name: string | null; prompt_version: string | null };
  model_output: Prisma.JsonValue | null;
  attempts: number;
  latency_ms: number | null;
  token_usage: Prisma.JsonValue | null;
  /** Estimated USD cost at the model's paid list price (`null` if unknown). */
  cost_estimate: CostEstimate | null;
  error: string | null;
  draft_id: string | null;
  /** Tool actions requested from this run's recommendations (Phase 3 audit link). */
  requested_actions: Array<{ action_id: string; tool_name: string; status: string }>;
  eval_run_id: string | null;
  created_at: string;
  completed_at: string | null;
}

export function toTriageResponseDto(result: TriageResult): TriageResponseDto {
  return {
    ticket_id: result.ticketId,
    category: result.category,
    priority: result.priority,
    sentiment: result.sentiment,
    should_escalate: result.shouldEscalate,
    reason_summary: result.reasonSummary,
    run_id: result.runId,
    created_at: toIso(result.createdAt),
  };
}

function asArray<T>(value: Prisma.JsonValue | null | undefined): T[] {
  return Array.isArray(value) ? (value as unknown as T[]) : [];
}

/** Blocked tool suggestions live on the run trace (`tool_calls` with status `blocked`). */
export function blockedFromToolCalls(
  toolCalls: Prisma.JsonValue | null | undefined,
): BlockedActionDto[] {
  return asArray<{
    tool_name: string;
    reason: string;
    status: string;
    blocked_reason?: string;
    policy_ref?: string;
  }>(toolCalls)
    .filter((call) => call.status === 'blocked')
    .map((call) => ({
      tool_name: call.tool_name,
      reason: call.reason,
      blocked_reason: call.blocked_reason ?? 'blocked by policy',
      policy_ref: call.policy_ref ?? '',
    }));
}

export function toDraftResponseDto(
  draft: DraftReply,
  toolCalls: Prisma.JsonValue | null | undefined,
  approvals: ApprovalWithReviewer[] = [],
): DraftResponseDto {
  return {
    draft_id: draft.draftId,
    ticket_id: draft.ticketId,
    status: draft.status,
    body: draft.body,
    citations: draft.citations,
    recommended_actions: asArray<RecommendedActionDto>(draft.recommendedActions),
    blocked_actions: blockedFromToolCalls(toolCalls),
    should_escalate: draft.shouldEscalate,
    escalation_reason: draft.escalationReason,
    run_id: draft.runId,
    original_body: draft.originalBody,
    edited_by: draft.editedBy,
    edited_at: draft.editedAt ? toIso(draft.editedAt) : null,
    sent_by: draft.sentBy,
    sent_at: draft.sentAt ? toIso(draft.sentAt) : null,
    reviews: approvals.map(toApprovalDto),
    created_at: toIso(draft.createdAt),
  };
}

export function toAgentRunDto(run: AgentRunWithLinks): AgentRunDto {
  return {
    run_id: run.runId,
    ticket_id: run.ticketId,
    run_type: run.runType,
    status: run.status,
    actor: run.actor,
    retrieved_doc_ids: run.retrievedDocIds,
    tool_calls: run.toolCalls,
    guardrail_results: run.guardrailResults,
    model: { provider: run.modelProvider, name: run.modelName, prompt_version: run.promptVersion },
    model_output: run.modelOutput,
    attempts: run.attempts,
    latency_ms: run.latencyMs,
    token_usage: run.tokenUsage,
    cost_estimate: estimateCost(run.modelProvider, run.modelName, run.tokenUsage),
    error: run.error,
    draft_id: run.draft?.draftId ?? null,
    requested_actions: run.toolActions.map((a) => ({
      action_id: a.actionId,
      tool_name: a.toolName,
      status: a.status,
    })),
    eval_run_id: run.evalRunId,
    created_at: toIso(run.createdAt),
    completed_at: run.completedAt ? toIso(run.completedAt) : null,
  };
}
