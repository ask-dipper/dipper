// How long ago something happened, as the Apps page writes it in "Updated … by …": minutes and
// hours today, then "yesterday" and days, then the day itself. Days are the client's calendar days,
// in its time zone (calendar.get), like every date the page shows.
import { daysBetween, todayIn } from "@dipper/core/browser";
import { counted, utcDateOf } from "./format.ts";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
/** From a week ago on, the day itself says more than a count of days. */
const WEEK_DAYS = 7;

const plural = (count: number, unit: string): string => `${counted(count, unit)} ago`;

/** The day, such as "Oct 28", with the year when it isn't this one: "Dec 2, 2025". */
function dayText(day: string, today: string): string {
  const sameYear = day.slice(0, 4) === today.slice(0, 4);
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
    timeZone: "UTC",
  }).format(utcDateOf(day));
}

/** When `at`, an ISO instant, happened, as seen at `now` in `timezone`. */
export function sinceText(at: string, now: Date, timezone: string): string {
  const then = new Date(at);
  const ago = now.getTime() - then.getTime();
  if (ago < MINUTE_MS) {
    return "just now";
  }
  if (ago < HOUR_MS) {
    return plural(Math.floor(ago / MINUTE_MS), "minute");
  }
  const today = todayIn(timezone, now);
  const day = todayIn(timezone, then);
  const days = daysBetween(day, today);
  if (days === 0) {
    return plural(Math.floor(ago / HOUR_MS), "hour");
  }
  if (days === 1) {
    return "yesterday";
  }
  return days < WEEK_DAYS ? plural(days, "day") : dayText(day, today);
}

/** The day `at` fell on in `timezone`, such as "Jan 6", with the year when it isn't this one. */
export function dayOf(at: string, now: Date, timezone: string): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) {
    return at;
  }
  const day = /^\d{4}-\d{2}-\d{2}$/u.test(at) ? at : todayIn(timezone, date);
  return dayText(day, todayIn(timezone, now));
}
