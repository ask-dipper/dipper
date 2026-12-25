// Places events, and the dates a layer marks, on a chart over time. Each bucket covers its own stretch of time, from its start
// to the next one of its size, and an event goes on the first bucket that holds one of its days in
// the chart's dates. An event that no bucket holds, such as one after the last bucket, before the
// first, or on days with no row, isn't marked.
import { minutesOf, type DatasetResult } from "@dipper/core/browser";
import type { EventRange } from "../api.ts";
import { eventRange } from "./event-range.ts";

type Dates = DatasetResult["current"]["dates"];

/** Something on a chart's dates: its days, YYYY-MM-DD, the last included. */
export interface Dated {
  readonly first: string;
  readonly last: string;
}

/** The events on one bucket, with its date and its row in the plot. */
interface EventMark<E extends Dated> {
  readonly index: number;
  readonly date: Date;
  readonly events: readonly E[];
}

/** Collect events on their buckets in row order. */
interface Bucket<E extends Dated> extends EventMark<E> {
  readonly end: Date;
  readonly events: E[];
}

/**
 * The marks for a chart's rows, whose `date` is each bucket's first moment in local time, as
 * series.ts makes them. `granularity` is the buckets' size, such as week or hour; a day when
 * unknown. `dates` are the days the chart's dataset shows, when it says.
 */
export function eventMarks<E extends Dated>(
  events: readonly E[],
  rows: readonly Record<string, unknown>[],
  dates: Dates,
  granularity?: string,
): EventMark<E>[] {
  if (events.length === 0) {
    return [];
  }
  const buckets: Bucket<E>[] = [];
  for (const [index, { date, label }] of rows.entries()) {
    if (date instanceof Date && typeof label === "string") {
      buckets.push({ index, date, end: after(date, granularity), events: [] });
    }
  }
  const shown = eventRange([dates]) ?? {};
  for (const event of events) {
    firstBucket(buckets, daysOf(event, shown))?.events.push(event);
  }
  return buckets.filter((bucket) => bucket.events.length > 0);
}

/** The event's days within the chart's dates, or undefined when it has none there. */
function daysOf({ first: start, last: end }: Dated, shown: EventRange): Dated | undefined {
  const first = shown.from !== undefined && shown.from > start ? shown.from : start;
  const last = shown.to !== undefined && shown.to < end ? shown.to : end;
  return first <= last ? { first, last } : undefined;
}

/** The first bucket that holds part of the days, from the first day's midnight to the last's end. */
function firstBucket<E extends Dated>(
  buckets: readonly Bucket<E>[],
  days: Dated | undefined,
): Bucket<E> | undefined {
  if (days === undefined) {
    return undefined;
  }
  const from = midnight(days.first, 0);
  const until = midnight(days.last, 1);
  return buckets.find((bucket) => bucket.date < until && bucket.end > from);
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
