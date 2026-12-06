import { z } from 'zod';

/** Identifiers from the seed pack and those we generate: `cus_1001`, `tkt_9f2c...`. */
export const resourceId = z
  .string()
  .min(3)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, 'must contain only letters, digits, "_" or "-"');

export const paginationQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

/** Boolean flags in query strings (`?include_untrusted=false`). */
export const queryBoolean = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

/** Free text that Postgres can store: rejects NUL bytes, requires visible content. */
export function storableText(max: number) {
  return z
    .string()
    .max(max)
    .refine((value) => !value.includes('\u0000'), 'must not contain NUL characters')
    .refine((value) => value.trim().length > 0, 'must not be blank');
}

export interface Paginated<T> {
  data: T[];
  pagination: { limit: number; offset: number; total: number };
}
