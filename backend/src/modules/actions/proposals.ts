import type { TicketCategory } from '@prisma/client';
import type { InputScanResult } from '../../guardrails/inputScanner.js';
import type { PolicySignals } from '../../policy/policySignals.js';
import type { TicketWithContext } from '../tickets/tickets.mapper.js';
import type { EscalationQueue } from './payload.js';

/**
 * Pre-filled payloads for tools recommended on a draft. They are built by the engine from
 * the ticket's own records (never by the model), so a reviewer can request the action with
 * one click. The idempotency key is derived from the draft and tool, so repeated clicks on
 * the same recommendation cannot create duplicate actions.
 */

export interface ActionProposal {
  proposed_payload: Record<string, unknown>;
  /** Required fields the engine cannot fill (e.g. a coupon amount): the reviewer decides. */
  missing_fields: string[];
}

export function escalationQueue(
  category: TicketCategory,
  signals: PolicySignals,
  scan: InputScanResult,
): EscalationQueue {
  if (scan.injection_detected || scan.secret_request) return 'security';
  if (signals.safety_issue) return 'product_safety';
  switch (category) {
    case 'account_security':
      return 'account_security';
    case 'billing':
      return 'billing';
    case 'shipping':
      return 'shipping';
    case 'refund':
      return 'refunds';
    case 'warranty':
      return 'warranty';
    default:
      return 'general';
  }
}

export function proposalIdempotencyKey(draftId: string, toolName: string): string {
  return `${draftId}:${toolName}`;
}

export function buildProposal(input: {
  toolName: string;
  requiredFields: string[];
  reason: string;
  draftId: string;
  ticket: TicketWithContext;
  category: TicketCategory;
  signals: PolicySignals;
  scan: InputScanResult;
}): ActionProposal {
  const { ticket } = input;
  const order = ticket.order;
  const item = order
    ? ([...order.items].sort((a, b) => a.position - b.position).find((i) => !i.finalSale) ??
      order.items[0])
    : undefined;

  const resolvers: Record<string, () => unknown> = {
    idempotency_key: () => proposalIdempotencyKey(input.draftId, input.toolName),
    ticket_id: () => ticket.ticketId,
    customer_id: () => ticket.customerId,
    order_id: () => order?.orderId,
    sku: () => item?.sku,
    tracking_number: () => order?.trackingNumber ?? undefined,
    reason: () => input.reason.slice(0, 1000),
    queue: () => escalationQueue(input.category, input.signals, input.scan),
    // A refund review covers one charge of the order; coupons are a human decision.
    amount: () =>
      input.toolName === 'start_refund_review' && order ? order.total.toNumber() : undefined,
  };

  const proposed: Record<string, unknown> = {};
  const missing: string[] = [];
  const fields = input.requiredFields.includes('idempotency_key')
    ? input.requiredFields
    : [...input.requiredFields, 'idempotency_key'];
  for (const field of fields) {
    const value = resolvers[field]?.();
    if (value === undefined || value === null) missing.push(field);
    else proposed[field] = value;
  }
  return { proposed_payload: proposed, missing_fields: missing };
}
