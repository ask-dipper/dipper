// How Home names the days its number tiles cover (concept/interface.md#home): the last 7 completed
// days, or the weeks or months the person chose. A current week or month is named as in progress,
// with its own days and the days it is compared with, so it can't pass for a whole one.
import type { HomeMetrics } from "@dipper/core/browser";
import { periodLabel } from "../../data/periods.ts";

type Days = Pick<HomeMetrics, "period" | "range" | "inProgress">;

/** "Last 4 completed weeks", or "Last 4 weeks and this week so far" while this week counts. */
export function rangeTitle({ range, inProgress }: Pick<Days, "range" | "inProgress">): string {
  if (range === undefined) {
    return "Last 7 completed days";
  }
  const { unit, count } = range;
  const many = count === 1 ? "" : `${String(count)} `;
  const units = count === 1 ? unit : `${unit}s`;
  return inProgress === undefined
    ? `Last ${many}completed ${units}`
    : `Last ${many}${units} and this ${unit} so far`;
}

/** The days the tiles are compared with, such as "vs. previous period, Nov 4 – 10, 2026". */
export function comparedLabel({ period }: Pick<Days, "period">): string {
  return `vs. previous period, ${periodLabel(period.previous)}`;
}

/** What marks the current week or month wherever its numbers show, or undefined without one. */
export function progressNote({ inProgress }: Pick<Days, "inProgress">): string | undefined {
  if (inProgress === undefined) {
    return undefined;
  }
  const { unit, days, compared } = inProgress;
  return `This ${unit} is in progress: ${periodLabel(days)} so far, compared with ${periodLabel(compared)}.`;
}
