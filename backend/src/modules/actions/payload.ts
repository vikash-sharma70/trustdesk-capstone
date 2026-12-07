import { createHash } from 'node:crypto';
import { z } from 'zod';
import { resourceId, storableText } from '../../lib/schemas.js';

/**
 * Tool payload rules. The catalog (`tool_actions.json`) names the required fields of each
 * tool; this module defines what a valid value for each field looks like. Payloads are
 * strict: unknown fields are rejected so nothing can be smuggled to a connector.
 */

export const ESCALATION_QUEUES = [
  'general',
  'billing',
  'shipping',
  'refunds',
  'warranty',
  'product_safety',
  'account_security',
  'security',
] as const;
export type EscalationQueue = (typeof ESCALATION_QUEUES)[number];

export const IDEMPOTENCY_KEY = z
  .string()
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/,
    'must be 8-128 characters: letters, digits, ".", "_", ":" or "-"',
  );

const money = z
  .number()
  .positive()
  .max(10_000_000)
  .refine(
    (value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6,
    'at most 2 decimal places',
  );

const FIELD_SCHEMAS: Record<string, z.ZodType> = {
  idempotency_key: IDEMPOTENCY_KEY,
  ticket_id: resourceId,
  order_id: resourceId,
  customer_id: resourceId,
  sku: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9._-]+$/, 'must be a SKU'),
  tracking_number: z
    .string()
    .min(3)
    .max(64)
    .regex(/^[A-Za-z0-9-]+$/, 'must be a tracking number'),
  reason: storableText(1000).refine(
    (value) => value.trim().length >= 5,
    'must be at least 5 characters',
  ),
  amount: money,
  queue: z.enum(ESCALATION_QUEUES),
};

/** Fallback for catalog fields without a dedicated rule. */
const GENERIC_FIELD = storableText(500);

export function payloadSchema(requiredFields: string[]) {
  const shape: Record<string, z.ZodType> = {};
  for (const field of requiredFields) shape[field] = FIELD_SCHEMAS[field] ?? GENERIC_FIELD;
  if (!shape.idempotency_key) shape.idempotency_key = IDEMPOTENCY_KEY;
  return z.object(shape).strict();
}

/** Deterministic JSON (sorted keys) so equal requests always hash equally. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** Fingerprint of what an idempotency key stands for: ticket, tool and payload. */
export function requestHash(input: {
  ticket_id: string;
  tool_name: string;
  payload: unknown;
}): string {
  return createHash('sha256')
    .update(
      canonicalJson({
        ticket_id: input.ticket_id,
        tool_name: input.tool_name,
        payload: input.payload,
      }),
    )
    .digest('hex');
}
