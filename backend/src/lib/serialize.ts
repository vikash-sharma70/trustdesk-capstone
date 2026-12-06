import type { Prisma } from '@prisma/client';

/** `@db.Date` columns are returned as UTC-midnight Dates; expose them as `YYYY-MM-DD`. */
export function toDateOnly(value: Date): string;
export function toDateOnly(value: Date | null): string | null;
export function toDateOnly(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

export function toIso(value: Date): string;
export function toIso(value: Date | null): string | null;
export function toIso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

export function toMoney(value: Prisma.Decimal): number {
  return value.toNumber();
}
