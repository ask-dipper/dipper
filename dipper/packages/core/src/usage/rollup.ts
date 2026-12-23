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
  day: Type.String({ description: "The UTC day, such as 2026-11-18." }),
  command: Type.String(),
  surface: Type.String({
    description: "Where the calls came from. schedule is Dipper's own work.",
  }),
  app: Type.String({ description: "The app, or empty for calls that touched none." }),
  calls: Type.Integer(),
  failures: Type.Integer({ description: "How many of the calls failed." }),
  people: Type.Integer({
    description: "How many different people called. Don't add it up: people repeat across rows.",
  }),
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
