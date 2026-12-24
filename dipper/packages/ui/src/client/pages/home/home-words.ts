// Home's words that depend on the clock: the greeting and the date.
// The greeting and the date follow the client's time zone (calendar.get), not the browser's, so
// everyone at the brand sees the same day.
import { hourIn } from "../../data/clock.ts";

const LOCALE = "en-US";

/** "Good morning" from 5 AM, "Good afternoon" from noon, and "Good evening" from 5 PM. */
export function greeting(now: Date, timeZone: string | undefined, name?: string): string {
  const hour = hourIn(timeZone, now);
  const part =
    hour >= 5 && hour < 12 ? "morning" : hour >= 12 && hour < 17 ? "afternoon" : "evening";
  const first = name?.trim().split(/\s+/)[0] ?? "";
  return first === "" ? `Good ${part}` : `Good ${part}, ${first}`;
}

/** The day, such as "Tuesday, November 10". */
export function dateLine(now: Date, timeZone: string | undefined): string {
  return new Intl.DateTimeFormat(LOCALE, {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone,
  }).format(now);
}
