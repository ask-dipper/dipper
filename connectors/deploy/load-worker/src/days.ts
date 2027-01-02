// Days as YYYY-MM-DD text, which sorts and compares as dates do.
import { CronExpressionParser } from "cron-parser";

const DAY_MS = 86_400_000;

export function plus(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

export function between(first: string, last: string): string[] {
  const days: string[] = [];
  for (let day = first; day <= last; day = plus(day, 1)) days.push(day);
  return days;
}

export function today(zone: string, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: zone, dateStyle: "short" }).format(now);
}

export interface Span {
  from: string;
  to: string;
}

/** Runs of days with no gap, each of at most `most` days. `days` is in order. */
export function spans(days: readonly string[], most = Infinity): Span[] {
  const found: Span[] = [];
  let length = 0;
  for (const day of days) {
    const open = found.at(-1);
    if (open !== undefined && plus(open.to, 1) === day && length < most) {
      open.to = day;
      length += 1;
    } else {
      found.push({ from: day, to: day });
      length = 1;
    }
  }
  return found;
}

/** A real day written YYYY-MM-DD, or undefined. */
export function asDay(text: unknown): string | undefined {
  if (typeof text !== "string" || !/^\d{4}-\d\d-\d\d$/.test(text)) return undefined;
  const at = Date.parse(`${text}T00:00:00Z`);
  return !Number.isNaN(at) && new Date(at).toISOString().startsWith(text) ? text : undefined;
}

/** The first start after `now`. */
export function following(cron: string, zone: string, now = new Date()): Date {
  return CronExpressionParser.parse(cron, { tz: zone, currentDate: now }).next().toDate();
}
