/** The low and high values an axis needs to cover, before padding or rounding. */
export interface Extent {
  readonly min: number;
  readonly max: number;
}

type Rows = readonly Readonly<Record<string, unknown>>[];

/** The starting range of a line or scatter plot with no values, before padding. */
export const EMPTY_PLOT: Extent = { min: 0, max: 100 };

/** The values alone, or the chart's empty range when none are present. */
export function rangeOf(
  rows: Rows,
  keys: readonly string[],
  empty: Extent = { min: 0, max: 0 },
): Extent {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const row of rows) {
    for (const key of keys) {
      const value = row[key];
      if (typeof value === "number" && !Number.isNaN(value)) {
        min = Math.min(min, value);
        max = Math.max(max, value);
      }
    }
  }
  return min > max ? empty : { min, max };
}

/** Bars and charts sharing a zero baseline need room for zero as well as their values. */
export function extentOf(rows: Rows, keys: readonly string[]): Extent {
  const { min, max } = rangeOf(rows, keys);
  return { min: Math.min(0, min), max: Math.max(0, max) };
}

/** Each stack grows in both directions from zero, one running total per side. */
export function stackExtent(rows: Rows, keys: readonly string[]): Extent {
  let min = 0;
  let max = 0;
  for (const row of rows) {
    let up = 0;
    let down = 0;
    for (const key of keys) {
      const value = row[key];
      if (typeof value !== "number") {
        continue;
      }
      if (value < 0) {
        down += value;
      } else if (value > 0) {
        up += value;
      }
    }
    min = Math.min(min, down);
    max = Math.max(max, up);
  }
  return { min, max };
}
