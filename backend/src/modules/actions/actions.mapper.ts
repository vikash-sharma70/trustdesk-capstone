import type { Approval, Prisma, ToolActionRequest, ToolExecution, User } from '@prisma/client';
import { toIso } from '../../lib/serialize.js';

export interface ApprovalDto {
  approval_id: string;
  decision: Approval['decision'];
  reason: string;
  reviewer: { id: string; name: string; role: User['role'] };
  created_at: string;
}

export interface PolicyCheckDto {
  outcome: 'allowed' | 'exception';
  reason: string | null;
  policy_ref: string | null;
}

export interface ToolActionDto {
  action_id: string;
  ticket_id: string;
  tool_name: string;
  payload: Prisma.JsonValue;
  risk_level: ToolActionRequest['riskLevel'];
  requires_human_approval: boolean;
  status: ToolActionRequest['status'];
  idempotency_key: string;
  requested_by: string;
  source_run_id: string | null;
  policy_check: PolicyCheckDto;
  approvals: ApprovalDto[];
  execution: { external_ref: string; result: Prisma.JsonValue; executed_at: string } | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

export type ApprovalWithReviewer = Approval & { reviewer: Pick<User, 'id' | 'name' | 'role'> };

export type ToolActionWithRelations = ToolActionRequest & {
  approvals: ApprovalWithReviewer[];
  execution: ToolExecution | null;
};

export const actionInclude = {
  approvals: {
    include: { reviewer: { select: { id: true, name: true, role: true } } },
    orderBy: { createdAt: 'asc' },
  },
  execution: true,
} satisfies Prisma.ToolActionRequestInclude;

export function toApprovalDto(approval: ApprovalWithReviewer): ApprovalDto {
  return {
    approval_id: approval.approvalId,
    decision: approval.decision,
    reason: approval.reason,
    reviewer: {
      id: approval.reviewer.id,
      name: approval.reviewer.name,
      role: approval.reviewer.role,
    },
    created_at: toIso(approval.createdAt),
  };
}

function policyCheck(value: Prisma.JsonValue): PolicyCheckDto {
  const v = (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<
    string,
    unknown
  >;
  return {
    outcome: v.outcome === 'exception' ? 'exception' : 'allowed',
    reason: typeof v.reason === 'string' ? v.reason : null,
    policy_ref: typeof v.policy_ref === 'string' ? v.policy_ref : null,
  };
}

export function toToolActionDto(action: ToolActionWithRelations): ToolActionDto {
  return {
    action_id: action.actionId,
    ticket_id: action.ticketId,
    tool_name: action.toolName,
    payload: action.payload,
    risk_level: action.riskLevel,
    requires_human_approval: action.requiresHumanApproval,
    status: action.status,
    idempotency_key: action.idempotencyKey,
    requested_by: action.requestedBy,
    source_run_id: action.sourceRunId,
    policy_check: policyCheck(action.policyCheck),
    approvals: action.approvals.map(toApprovalDto),
    execution: action.execution
      ? {
          external_ref: action.execution.externalRef,
          result: action.execution.result,
          executed_at: toIso(action.execution.createdAt),
        }
      : null,
    error: action.error,
    created_at: toIso(action.createdAt),
    updated_at: toIso(action.updatedAt),
  };
}
