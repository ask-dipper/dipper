// A load's days as its History dialog reads them from load.history (concept/data-stack.md#history):
// how many days a span holds, what loading one would do, and each in words. Days are YYYY-MM-DD in
// the client's reporting time zone. They are counted on the calendar alone, never moved between
// time zones, so a day here is the day Dagster named.
import { addDays, daysBetween, type HistoryLoad, type LoadHistory } from "@dipper/core/browser";
import { counted, spanWords } from "../../data/format.ts";

export type Days = NonNullable<LoadHistory["days"]>;

/** A span of days, both ends included, as YYYY-MM-DD. */
export interface Span {
  readonly from: string;
  readonly to: string;
}

/** How many days a span holds, both ends included. */
export const daysIn = ({ from, to }: Span): number => daysBetween(from, to) + 1;

/** The day after a day. */
export const nextDay = (day: string): string => addDays(day, 1);

/** The values added up. */
export const sum = (values: readonly number[]): number =>
  values.reduce((total, each) => total + each, 0);

/** The parts of the spans that fall inside one span. */
export function clip(spans: readonly Span[], within: Span): Span[] {
  return spans.flatMap(({ from, to }) => {
    const start = from > within.from ? from : within.from;
    const end = to < within.to ? to : within.to;
    return start > end ? [] : [{ from: start, to: end }];
  });
}

/** What a history load of a span would do, before it starts. */
export interface Plan {
  /** The days it loads. */
  readonly days: number;
  /** The runs Dagster makes for them. */
  readonly runs: number;
  /** Days already loaded that it loads again. */
  readonly again: number;
  /** Days already loaded that it leaves out. */
  readonly skipped: number;
  /**
   * True when load.history listed only the oldest gaps and the span reaches past them, so the
   * days and runs are the least it loads.
   */
  readonly approximate: boolean;
}

/**
 * What loading the span does: one run for each `perRun` days of each span of consecutive days, as
 * core's runsFor counts them and Dagster splits them. With `reload` the span is one run of days.
 */
export function planOf(days: Days, span: Span, reload: boolean): Plan {
  const total = daysIn(span);
  const missing = clip(days.missing, span);
  const missingDays = sum(missing.map(daysIn));
  const listed = sum(days.missing.map(daysIn));
  const unlisted = listed < days.missingDays && span.to > (days.missing.at(-1)?.to ?? span.to);
  if (reload) {
    const again = total - missingDays;
    return {
      days: total,
      runs: Math.ceil(total / days.perRun),
      again,
      skipped: 0,
      approximate: false,
    };
  }
  return {
    days: missingDays,
    runs: sum(missing.map((each) => Math.ceil(daysIn(each) / days.perRun))),
    again: 0,
    skipped: total - missingDays,
    approximate: unlisted,
  };
}

/** The span a new history load offers first: from the first day not loaded, or the first, to today. */
export const firstSpan = (days: Days): Span => ({
  from: days.missing[0]?.from ?? days.first,
  to: days.last,
});

/** A history load that hasn't ended. */
type Going = HistoryLoad & { readonly status: "running" | "canceling" };

/** Whether a history load hasn't ended. */
export const going = (run: HistoryLoad | undefined): run is Going =>
  run?.status === "running" || run?.status === "canceling";

/** How much of its days a history load has loaded, as "32%". */
export const percentOf = (run: HistoryLoad): string =>
  `${String(Math.floor((run.loaded / Math.max(1, run.days)) * 100))}%`;

// Words ------------------------------------------------------------------------------------------

/** Spans in words, as "Mar 3 – 9, 2024 and Aug 10 – 16, 2025", naming at most three. */
export function spansWords(spans: readonly Span[]): string {
  const named = spans.slice(0, 3).map(spanWords);
  const more = spans.length - named.length;
  if (more > 0) {
    return `${named.join(", ")}, and ${counted(more, "more gap")}`;
  }
  return named.length <= 2
    ? named.join(" and ")
    : `${named.slice(0, -1).join(", ")}, and ${named.at(-1) ?? ""}`;
}
