// Home's words that depend on the clock: the greeting and the date.
// The greeting and the date follow the client's time zone (calendar.get), not the browser's, so
// everyone at the brand sees the same day.
const LOCALE = "en-US";

/** The hour, 0 to 23, at `now` in the time zone. Without one, the browser's. */
function hourIn(now: Date, timeZone: string | undefined): number {
  const hour = new Intl.DateTimeFormat(LOCALE, { hour: "numeric", hourCycle: "h23", timeZone });
  return Number(hour.format(now));
}

/** "Good morning" from 5 AM, "Good afternoon" from noon, and "Good evening" from 5 PM. */
export function greeting(now: Date, timeZone: string | undefined, name?: string): string {
  const hour = hourIn(now, timeZone);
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
