import { randomBytes } from 'node:crypto';

/**
 * Prefixed, URL-safe identifiers (e.g. `tkt_9f2c1a...`) matching the style of the seed
 * pack IDs. 96 bits of randomness makes collisions practically impossible.
 */
export type IdPrefix = 'tkt' | 'run' | 'draft' | 'act' | 'apr' | 'exec' | 'eval_run' | 'fb';

export function newId(prefix: IdPrefix): string {
  return `${prefix}_${randomBytes(12).toString('hex')}`;
}
