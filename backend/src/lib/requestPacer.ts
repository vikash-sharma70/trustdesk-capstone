import { setTimeout as delay } from 'node:timers/promises';

/**
 * Spaces out calls evenly so that no more than `perMinute` start in any minute
 * (process-wide). Used to stay under a provider's requests-per-minute quota, such as the
 * Gemini free tier, instead of bursting into 429s. Spacing, rather than allowing a burst
 * and then waiting, also fits providers that count over a rolling window.
 *
 * Slots are reserved synchronously, so concurrent callers queue in call order.
 */
export class RequestPacer {
  /** Interval between call starts, with a small safety margin over 60 s / perMinute. */
  readonly intervalMs: number;
  private nextSlot = 0;

  constructor(
    perMinute: number,
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<unknown> = (ms) => delay(ms),
  ) {
    if (!Number.isInteger(perMinute) || perMinute < 1) {
      throw new Error('RequestPacer needs a positive integer number of requests per minute');
    }
    this.intervalMs = Math.ceil(61_000 / perMinute);
  }

  /** Resolves when the caller may start its request. */
  async acquire(): Promise<void> {
    const now = this.now();
    const slot = Math.max(now, this.nextSlot);
    this.nextSlot = slot + this.intervalMs;
    if (slot > now) await this.sleep(slot - now);
  }
}
