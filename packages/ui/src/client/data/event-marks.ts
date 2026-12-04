// Places events on a chart over time. Each bucket covers its own stretch of time, from its start
// to the next one of its size, and an event goes on the first bucket that holds one of its days in
// the chart's dates. An event that no bucket holds, such as one after the last bucket, before the
// first, or on days with no row, isn't marked.
import { lastDay, minutesOf, type DatasetResult, type Event } from "@dipper/core/browser";

type Dates = DatasetResult["current"]["dates"];

/** The events on one bucket, with the bucket's own date and label. */
export interface EventMark {
  readonly date: Date;
  readonly label: string;
  readonly events: readonly Event[];
}

/** A chart row's bucket: when it starts and ends here, and its label. */
interface Bucket {
  readonly date: Date;
  readonly end: Date;
  readonly label: string;
}

/**
 * The marks for a chart's rows, whose `date` is each bucket's first moment in local time, as
 * series.ts makes them. `granularity` is the buckets' size, such as week or hour; a day when
 * unknown. `dates` are the days the chart's dataset shows, when it says.
 */
export function eventMarks(
  events: readonly Event[],
  rows: readonly Record<string, unknown>[],
  dates: Dates,
  granularity?: string,
): EventMark[] {
  const buckets = rows.flatMap((row) => bucketOf(row, granularity));
  const shown = shownDays(dates);
  const placed = new Map<number, Event[]>();
  for (const event of events) {
    const index = bucketIndex(buckets, daysOf(event, shown));
    if (index !== undefined) {
      placed.set(index, [...(placed.get(index) ?? []), event]);
    }
  }
  return [...placed]
    .toSorted(([a], [b]) => a - b)
    .flatMap(([index, onBucket]) => {
      const bucket = buckets[index];
      return bucket === undefined
        ? []
        : [{ date: bucket.date, label: bucket.label, events: onBucket }];
    });
}

interface DaySpan {
  readonly first?: string | undefined;
  readonly last?: string | undefined;
}

/** The event's days within the chart's dates, or undefined when it has none there. */
function daysOf(event: Event, shown: DaySpan): { first: string; last: string } | undefined {
  const { start } = event.dates;
  const end = lastDay(event);
  const first = shown.first !== undefined && shown.first > start ? shown.first : start;
  const last = shown.last !== undefined && shown.last < end ? shown.last : end;
  return first <= last ? { first, last } : undefined;
}

/** The first bucket that holds part of the days, from the first day's midnight to the last's end. */
function bucketIndex(
  buckets: readonly Bucket[],
  days: { first: string; last: string } | undefined,
): number | undefined {
  if (days === undefined) {
    return undefined;
  }
  const from = midnight(days.first, 0);
  const until = midnight(days.last, 1);
  const index = buckets.findIndex((bucket) => bucket.date < until && bucket.end > from);
  return index === -1 ? undefined : index;
}

function bucketOf(row: Readonly<Record<string, unknown>>, granularity?: string): Bucket[] {
  const { date, label } = row;
  return date instanceof Date && typeof label === "string"
    ? [{ date, end: after(date, granularity), label }]
    : [];
}

/** How to move a local time one bucket on, by the bucket's size. */
const STEPS: Readonly<Record<string, (date: Date) => void>> = {
  second: (date) => {
    date.setSeconds(date.getSeconds() + 1);
  },
  day: (date) => {
    date.setDate(date.getDate() + 1);
  },
  week: (date) => {
    date.setDate(date.getDate() + 7);
  },
  month: (date) => {
    date.setMonth(date.getMonth() + 1);
  },
  quarter: (date) => {
    date.setMonth(date.getMonth() + 3);
  },
  year: (date) => {
    date.setFullYear(date.getFullYear() + 1);
  },
};

/** The start of the next bucket of this size, in local time. A custom week, such as week_sunday, is a week. */
function after(date: Date, granularity = "day"): Date {
  const next = new Date(date);
  const minutes = minutesOf(granularity);
  if (minutes !== undefined) {
    // A bucket of minutes, such as minute_30.
    next.setMinutes(next.getMinutes() + minutes);
    return next;
  }
  const unit = granularity.startsWith("week") ? "week" : granularity;
  (STEPS[unit] ?? STEPS["day"])?.(next);
  return next;
}

/** Local midnight of the day, or of a day that many days after it. */
function midnight(day: string, plusDays: number): Date {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  return new Date(year, month - 1, date + plusDays);
}

/** The days the chart's dataset shows, when it says. A side it leaves open stays open. */
function shownDays(dates: Dates): DaySpan {
  const periods = dates?.match === "in" ? dates.periods : [];
  if (periods.length === 0) {
    return {};
  }
  const firsts = periods.map((period) => period.first);
  const lasts = periods.map((period) => period.last);
  const sorted = (days: readonly (string | null)[]) =>
    days.flatMap((day) => day ?? []).toSorted((a, b) => a.localeCompare(b));
  return {
    first: firsts.includes(null) ? undefined : sorted(firsts)[0],
    last: lasts.includes(null) ? undefined : sorted(lasts).at(-1),
  };
}
