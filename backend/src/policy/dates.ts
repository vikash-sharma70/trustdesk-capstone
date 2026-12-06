/**
 * Calendar-date helpers operating on `YYYY-MM-DD` strings in UTC, so arithmetic is never
 * affected by the server's local time zone or DST.
 */

const DAY_MS = 86_400_000;

function parse(date: string): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d));
}

function format(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Calendar date of an instant as observed in `timeZone` (e.g. a ticket's `created_at`). */
export function toZonedDate(instant: Date, timeZone: string): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
}

/** `@db.Date` values arrive as UTC-midnight Dates. */
export function fromDbDate(value: Date): string {
  return format(value);
}

export function diffDays(from: string, to: string): number {
  return Math.round((parse(to).getTime() - parse(from).getTime()) / DAY_MS);
}

export function addDays(date: string, days: number): string {
  return format(new Date(parse(date).getTime() + days * DAY_MS));
}

/** Add calendar months, clamping to the last day of the target month (Jan 31 + 1m = Feb 28/29). */
export function addMonths(date: string, months: number): string {
  const source = parse(date);
  const targetMonthIndex = source.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(source.getUTCFullYear(), targetMonthIndex + 1, 0)).getUTCDate();
  const day = Math.min(source.getUTCDate(), lastDay);
  return format(new Date(Date.UTC(source.getUTCFullYear(), targetMonthIndex, day)));
}

/** Whole months between two dates (floor), e.g. 2025-06-05 -> 2026-07-01 = 12. */
export function diffMonths(from: string, to: string): number {
  const a = parse(from);
  const b = parse(to);
  let months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  if (b.getUTCDate() < a.getUTCDate()) months -= 1;
  return months;
}
