// Places the dates a layer marks on a chart over time (concept/apps.md#chart-layers). Each bucket
// covers its own stretch of time, from its start to the next one of its size, and a date goes on the
// bucket that holds it. A date outside the chart's own dates, or that no bucket holds, such as one
// with no row, isn't marked.
import { minutesOf, type DatasetResult } from "@dipper/core/browser";

type Dates = DatasetResult["current"]["dates"];

/** Something on one of a chart's days, as YYYY-MM-DD. */
export interface Dated {
  readonly day: string;
}

/** The items on one bucket, with its date and its row in the plot. */
interface DateMark<D extends Dated> {
  readonly index: number;
  readonly date: Date;
  readonly items: readonly D[];
}

/** Collects items on their buckets in row order. */
interface Bucket<D extends Dated> extends DateMark<D> {
  readonly end: Date;
  readonly items: D[];
}

/**
 * The marks for a chart's rows, whose `date` is each bucket's first moment in local time, as
 * series.ts makes them. `granularity` is the buckets' size, such as week or hour; a day when
 * unknown. `dates` are the days the chart's dataset shows, when it says.
 */
export function dateMarks<D extends Dated>(
  items: readonly D[],
  rows: readonly Record<string, unknown>[],
  dates: Dates,
  granularity?: string,
): DateMark<D>[] {
  const buckets: Bucket<D>[] = [];
  for (const [index, { date, label }] of rows.entries()) {
    if (date instanceof Date && typeof label === "string") {
      buckets.push({ index, date, end: after(date, granularity), items: [] });
    }
  }
  for (const item of items) {
    if (isShown(item.day, dates)) {
      bucketOf(buckets, item.day)?.items.push(item);
    }
  }
  return buckets.filter((bucket) => bucket.items.length > 0);
}

/** Whether the day is between the first and the last the chart shows. An open end stays open. */
function isShown(day: string, dates: Dates): boolean {
  const periods = dates?.match === "in" ? dates.periods : [];
  return (
    periods.length === 0 ||
    (periods.some(({ first }) => first === null || first <= day) &&
      periods.some(({ last }) => last === null || last >= day))
  );
}

/** The first bucket that holds part of the day. */
function bucketOf<D extends Dated>(
  buckets: readonly Bucket<D>[],
  day: string,
): Bucket<D> | undefined {
  const from = midnight(day, 0);
  const until = midnight(day, 1);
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
