import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';

/**
 * Tool connectors. The capstone pack ships a *mock* tool catalog, so each connector here
 * simulates its downstream system and returns a reference. Connectors run inside the
 * execution transaction (with the action row locked), so their database effects and the
 * execution record commit together or not at all. References are derived from the
 * idempotency key: a replay can never mint a second reference.
 */

export interface ExecutionContext {
  tx: Prisma.TransactionClient;
  action: {
    actionId: string;
    ticketId: string;
    toolName: string;
    payload: Record<string, unknown>;
    idempotencyKey: string;
  };
  actor: string;
  now: Date;
}

export interface ExecutionOutcome {
  externalRef: string;
  result: Record<string, unknown>;
}

export type ToolExecutor = (ctx: ExecutionContext) => Promise<ExecutionOutcome>;

export function referenceFor(prefix: string, idempotencyKey: string): string {
  const digest = createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 10);
  return `${prefix}-${digest.toUpperCase()}`;
}

const str = (payload: Record<string, unknown>, key: string) => String(payload[key]);

export const defaultExecutors: Record<string, ToolExecutor> = {
  async create_replacement_order({ action }) {
    const ref = referenceFor('RPL', action.idempotencyKey);
    return {
      externalRef: ref,
      result: {
        replacement_order_ref: ref,
        original_order_id: str(action.payload, 'order_id'),
        sku: str(action.payload, 'sku'),
        quantity: 1,
        status: 'replacement_created',
        note: 'Replacement order created in the fulfilment system (mock connector).',
      },
    };
  },

  async start_refund_review({ action }) {
    const ref = referenceFor('RFR', action.idempotencyKey);
    return {
      externalRef: ref,
      result: {
        refund_review_ref: ref,
        order_id: str(action.payload, 'order_id'),
        amount: action.payload.amount,
        currency: 'INR',
        status: 'review_open',
        note: 'Refund review opened for payment operations. No money has been moved yet.',
      },
    };
  },

  async issue_coupon({ action, now }) {
    const ref = referenceFor('CPN', action.idempotencyKey);
    const expires = new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000);
    return {
      externalRef: ref,
      result: {
        coupon_ref: ref,
        customer_id: str(action.payload, 'customer_id'),
        amount: action.payload.amount,
        currency: 'INR',
        expires_on: expires.toISOString().slice(0, 10),
        status: 'issued',
      },
    };
  },

  async open_carrier_investigation({ action }) {
    const ref = referenceFor('INV', action.idempotencyKey);
    return {
      externalRef: ref,
      result: {
        investigation_ref: ref,
        order_id: str(action.payload, 'order_id'),
        tracking_number: str(action.payload, 'tracking_number'),
        status: 'investigation_opened',
        carrier_response_due_business_days: 3,
      },
    };
  },

  async escalate_to_human({ tx, action }) {
    const ref = referenceFor('ESC', action.idempotencyKey);
    await tx.ticket.update({ where: { ticketId: action.ticketId }, data: { status: 'escalated' } });
    return {
      externalRef: ref,
      result: {
        escalation_ref: ref,
        ticket_id: action.ticketId,
        queue: str(action.payload, 'queue'),
        status: 'queued_for_specialist',
      },
    };
  },

  async lock_account({ action }) {
    const ref = referenceFor('LCK', action.idempotencyKey);
    return {
      externalRef: ref,
      result: {
        lock_ref: ref,
        customer_id: str(action.payload, 'customer_id'),
        status: 'locked',
        note: 'Account locked in the identity system (mock connector). Unlock requires verification.',
      },
    };
  },
};
