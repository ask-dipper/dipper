// How far back run.history reads (concept/data-stack.md#runs). The page that draws the runs asks
// for a window by its start, worked out on its own clock a moment before the command checks it,
// so the limit allows for that moment and for a clock a little off.

const DAY_MS = 24 * 60 * 60 * 1000;

/** The longest window run.history reads, in days. */
export const HISTORY_DAYS = 7;

/** How much older than the limit a start may be: the trip here, and a clock a few minutes off. */
const SLACK_MS = 5 * 60 * 1000;

/** Whether a window that starts at `since` is one run.history reads, both in epoch milliseconds. */
export const withinHistory = (since: number, now: number): boolean =>
  now - since <= HISTORY_DAYS * DAY_MS + SLACK_MS;
