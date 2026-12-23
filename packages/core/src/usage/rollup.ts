// The nightly rollup (concept/measurement.md#usage-events): daily totals by command, surface, and
// app, with how many people but not who, and the end of events older than 90 days. Days are UTC
// days, so every stack's totals line up and a client changing its time zone moves nothing. Only
// Postgres keeps totals (sql.ts): a server with no database has nothing that reads them, so its
// rollup only forgets (memory.ts).
import Type, { type Static } from "typebox";
import { addDays } from "../dates/calendar.ts";
import { NAMED_DAYS } from "./events.ts";

/** One day's calls of one command, from one surface, on one app. It names nobody. */
export const DailyTotal = Type.Object({
  /** The UTC day, such as 2026-11-18. */
  day: Type.String(),
  command: Type.String(),
  surface: Type.String(),
  /** The app, or "" for calls that touched none. */
  app: Type.String(),
  calls: Type.Integer(),
  /** How many of the calls failed. */
  failures: Type.Integer(),
  /** How many different people called. */
  people: Type.Integer(),
});
export type DailyTotal = Static<typeof DailyTotal>;

/** The UTC day of an instant. */
export function dayOf(at: string | Date): string {
  return new Date(at).toISOString().slice(0, 10);
}

/** The instant a UTC day starts. */
export function startOf(day: string): string {
  return `${day}T00:00:00.000Z`;
}

/** The first UTC day whose events a rollup run on `today` keeps. It forgets the days before it. */
export function firstNamedDay(today: string): string {
  return addDays(today, -NAMED_DAYS);
}
