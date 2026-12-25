// Weekly and daily times in a place's own clock, across daylight saving.
export interface Weekly {
  /** 0 is Sunday. Left out, it is every day. */
  readonly weekday?: number;
  readonly hour: number;
  readonly minute: number;
  readonly timezone: string;
}
interface Local { year: number; month: number; day: number; hour: number; minute: number }

function localOf(at: Date, timezone: string): Local {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone, hourCycle: "h23",
    year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric",
  }).formatToParts(at);
  const read = (type: string): number => Number(parts.find((part) => part.type === type)?.value);
  return { year: read("year"), month: read("month"), day: read("day"), hour: read("hour"), minute: read("minute") };
}

const asUtc = ({ year, month, day, hour, minute }: Local): number => Date.UTC(year, month - 1, day, hour, minute);

/** The moment a local clock shows this. A time the clock skips in spring is the moment it jumps past it. */
export function momentOf(local: Local, timezone: string): Date {
  const want = asUtc(local);
  let at = want;
  for (let round = 0; round < 2; round += 1) {
    at += want - asUtc(localOf(new Date(at), timezone));
  }
  return new Date(at);
}

/** Midnight that began the day this moment is in, so many days earlier or later. */
export function midnight(at: Date, timezone: string, days = 0): Date {
  const { year, month, day } = localOf(at, timezone);
  return momentOf({ year, month, day: day + days, hour: 0, minute: 0 }, timezone);
}

/** The first of these times after a moment. */
export function nextWeekly(after: Date, { weekday, hour, minute, timezone }: Weekly): Date {
  const { year, month, day } = localOf(after, timezone);
  const today = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const days = weekday === undefined ? 0 : (weekday - today + 7) % 7;
  const at = momentOf({ year, month, day: day + days, hour, minute }, timezone);
  return at > after ? at : momentOf({ year, month, day: day + days + (weekday === undefined ? 1 : 7), hour, minute }, timezone);
}
