import type { z } from 'zod';
import { ValidationError } from './errors.js';

/**
 * Parse untrusted input (body, query, params) against a schema. Returns typed data or
 * throws a ValidationError carrying field-level details.
 */
export function parseInput<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ValidationError(
      'Request validation failed',
      result.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    );
  }
  return result.data;
}
