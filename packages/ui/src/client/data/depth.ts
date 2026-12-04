// Bars shaded by depth (DESIGN.md, "Bird and water"): in a bar chart of one measure across
// categories, each bar is its series' color mixed into the chart's background by how large it is,
// so the largest is the full color and the smallest is the palest. The bars' lengths still say
// how large each is; the shade only repeats it. Bars over time, several series, and a comparison
// period keep one color, where a shade would read as a series of its own.
import type { SeriesType } from "@dipper/core/browser";
import type { ChartData, ChartSeries } from "./series.ts";

/** How much of the series' color the smallest bar keeps. It still has 3:1 contrast on the card. */
const PALEST = 70;

const shade = (color: string, percent: number): string =>
  `color-mix(in oklab, ${color} ${String(percent)}%, var(--chart-background))`;

/** The chart's series, with each bar's fill where the chart shades its bars by depth. */
export function withDepth(kind: SeriesType, data: ChartData): readonly ChartSeries[] {
  const [only, ...others] = data.series;
  if (kind !== "bar" || data.time || only === undefined || others.length > 0) {
    return data.series;
  }
  if (only.comparisonKey !== undefined) {
    return data.series;
  }
  const values = data.rows.map((row) => row[only.key]);
  const numbers = values.filter((value) => typeof value === "number");
  const low = Math.min(...numbers);
  const range = Math.max(...numbers) - low;
  const fills = values.map((value) => {
    if (typeof value !== "number") {
      return only.color;
    }
    const share = range === 0 ? 1 : (value - low) / range;
    return shade(only.color, Math.round(PALEST + (100 - PALEST) * share));
  });
  return [{ ...only, fills }];
}
