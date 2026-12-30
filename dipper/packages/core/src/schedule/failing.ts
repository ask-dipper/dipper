// The failures in a row that work Dipper repeats by itself is in, such as an alert's check or a
// dynamic summary (concept/alerts.md#failed-runs, concept/apps.md#dynamic-summaries).
import Type, { type Static } from "typebox";

/** When the first failure was, and how many there have been. */
export const Failing = Type.Object({ since: Type.String(), count: Type.Integer() });
export type Failing = Static<typeof Failing>;

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const FIRST_RETRY_MS = 5 * MINUTE_MS;

/** The row of failures with one more. */
export const failedAgain = (before: Failing | null | undefined, at: string): Failing => ({
  since: before?.since ?? at,
  count: (before?.count ?? 0) + 1,
});

/** Whether it has failed for that many days. */
export const failedForDays = ({ since }: Failing, now: Date, days: number): boolean =>
  now.getTime() - new Date(since).getTime() >= days * DAY_MS;

/** How long to leave it after its last failure: 5 minutes, twice as long each time, at most a day. */
export const retryAfterMs = (count: number): number =>
  Math.min(FIRST_RETRY_MS * 2 ** Math.max(0, count - 1), DAY_MS);
