// Computes what a history load would do from a summary of its days. Calendar dates are the
// reporting days Dagster named, independent of the clock changes between them.
import { daysBetween } from "@dipper/contracts";
import type { HistoryDays, HistorySpan } from "./history.ts";

/** Calendar days in a range with inclusive ends. */
export const historyDaysIn = ({ from, to }: HistorySpan): number => daysBetween(from, to) + 1;

/** The parts of the spans that fall inside one span. */
export function intersectHistorySpans(
  spans: readonly HistorySpan[],
  within: HistorySpan,
): HistorySpan[] {
  return spans.flatMap(({ from, to }) => {
    const start = from > within.from ? from : within.from;
    const end = to < within.to ? to : within.to;
    return start > end ? [] : [{ from: start, to: end }];
  });
}

/** How many backfill runs a consecutive span takes under Dagster's policy. */
export const historyRunsFor = (days: number, perRun: number): number => Math.ceil(days / perRun);

/** What a history load would do before it starts. */
export interface HistoryPlan {
  readonly days: number;
  readonly runs: number;
  /** How many already-loaded days are loaded again or skipped, when the count is known. */
  readonly again: number | undefined;
  readonly skipped: number | undefined;
  /** Days and runs are lower bounds because gaps in the span may be missing from the summary. */
  readonly approximate: boolean;
}

const daysAcross = (spans: readonly HistorySpan[]): number =>
  spans.reduce((total, span) => total + historyDaysIn(span), 0);

function loadedIn(
  days: HistoryDays,
  span: HistorySpan,
  total: number,
  missing: number,
  unlisted: boolean,
): number | undefined {
  if (span.from === days.first && span.to === days.last) {
    return days.loaded;
  }
  return unlisted ? undefined : total - missing;
}

export function historyPlan(days: HistoryDays, span: HistorySpan, reload: boolean): HistoryPlan {
  const total = historyDaysIn(span);
  const missing = intersectHistorySpans(days.missing, span);
  const missingDays = daysAcross(missing);
  const unlisted =
    daysAcross(days.missing) < days.missingDays && span.to > (days.missing.at(-1)?.to ?? "");
  const loaded = loadedIn(days, span, total, missingDays, unlisted);
  if (reload) {
    return {
      days: total,
      runs: historyRunsFor(total, days.perRun),
      again: loaded,
      skipped: 0,
      approximate: false,
    };
  }
  return {
    days: missingDays,
    runs: missing.reduce((runs, gap) => runs + historyRunsFor(historyDaysIn(gap), days.perRun), 0),
    again: 0,
    skipped: loaded,
    approximate: unlisted,
  };
}

/** The default range begins at the first gap, or the oldest day when there are no gaps. */
export const firstHistorySpan = (days: HistoryDays): HistorySpan => ({
  from: days.missing[0]?.from ?? days.first,
  to: days.last,
});
