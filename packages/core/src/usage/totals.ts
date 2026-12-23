// The daily totals usage.totals reads (concept/measurement.md#usage-events). The nightly rollup
// writes them. They count people and name nobody.
import Type, { type Static } from "typebox";

/** One day's calls of one command, from one surface, on one app. */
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
