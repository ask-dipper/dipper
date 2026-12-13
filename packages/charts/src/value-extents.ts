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

/**
 * Stack one row up and down from zero. Bars need each segment's base, areas need both edges,
 * and the axis needs the two totals. A missing value adds nothing to the positive side.
 */
export function stackRow(
  row: Readonly<Record<string, unknown>>,
  keys: readonly string[],
  place?: (key: string, base: number, top: number) => void,
): Extent {
  let min = 0;
  let max = 0;
  for (const key of keys) {
    const value = row[key];
    const amount = typeof value === "number" && !Number.isNaN(value) ? value : 0;
    const base = amount < 0 ? min : max;
    const top = base + amount;
    if (amount < 0) {
      min = top;
    } else {
      max = top;
    }
    place?.(key, base, top);
  }
  return { min, max };
}

/** The range covering all stacks. */
export function stackExtent(rows: Rows, keys: readonly string[]): Extent {
  let min = 0;
  let max = 0;
  for (const row of rows) {
    const stack = stackRow(row, keys);
    min = Math.min(min, stack.min);
    max = Math.max(max, stack.max);
  }
  return { min, max };
}
