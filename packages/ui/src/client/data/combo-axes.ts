// A combo chart's two axes (concept/apps.md#components): the bars' on the left and the lines' on
// the right, each in round steps, with the same number of steps above and below zero. So one grid
// serves both, and every label on the right sits level with one on the left.

export interface Extent {
  /** The smallest value, or zero when none is below it. */
  readonly min: number;
  /** The largest value, or zero when none is above it. */
  readonly max: number;
}

export interface Axis {
  readonly domain: [number, number];
  readonly ticks: number[];
}

/** How many steps an axis may have: enough to read values from, few enough to fit a small card. */
const FEWEST = 3;
const MOST = 5;

/** Room past the largest value, so a line or a dot at the very top isn't cut by the plot's edge. */
const HEADROOM = 1.02;

/** Every number the rows hold under these keys. */
function numbersOf(
  rows: readonly Readonly<Record<string, unknown>>[],
  keys: readonly string[],
): number[] {
  return rows.flatMap((row) =>
    keys.flatMap((key) => {
      const value = row[key];
      return typeof value === "number" ? [value] : [];
    }),
  );
}

/** The numbers under these keys span this, and zero, which bars and the lines' scale start from. */
export function extentOf(
  rows: readonly Readonly<Record<string, unknown>>[],
  keys: readonly string[],
): Extent {
  const values = numbersOf(rows, keys);
  return { min: Math.min(0, ...values), max: Math.max(0, ...values) };
}

/** The numbers under these keys span this alone, as lines do, which needn't start from zero. */
export function rangeOf(
  rows: readonly Readonly<Record<string, unknown>>[],
  keys: readonly string[],
): Extent {
  const values = numbersOf(rows, keys);
  return values.length === 0
    ? { min: 0, max: 0 }
    : { min: Math.min(...values), max: Math.max(...values) };
}

/** The smallest of 1, 2, or 5 times a power of ten that is at least this size. */
function roundStep(size: number): number {
  if (size <= 0) {
    return 1;
  }
  const power = 10 ** Math.floor(Math.log10(size));
  const digit = size / power;
  // Dividing leaves digits such as 2.0000000000000004, which is still 2.
  const round = [1, 2, 5, 10].find((candidate) => digit <= candidate * (1 + 1e-9)) ?? 10;
  return round * power;
}

/** The step one side needs to fit its values in this many steps below zero and above it. */
function stepOf({ min, max }: Extent, below: number, above: number): number {
  const size = Math.max(above > 0 ? max / above : 0, below > 0 ? -min / below : 0);
  return roundStep(size * HEADROOM);
}

/** The share of an axis its values leave empty, which a good split keeps small. */
function emptyShare({ min, max }: Extent, step: number, steps: number): number {
  return max === min ? 0 : 1 - (max - min) / (step * steps);
}

/** Every way to split the steps around zero that leaves room on the sides that have values. */
function splits(negative: boolean, positive: boolean): { below: number; above: number }[] {
  const counts = Array.from({ length: MOST + 1 }, (_, count) => count);
  return counts.flatMap((below) =>
    counts
      .filter((above) => below + above >= FEWEST && below + above <= MOST)
      .filter((above) => below > 0 === negative && above > 0 === positive)
      .map((above) => ({ below, above })),
  );
}

function axisOf(step: number, below: number, above: number): Axis {
  // Multiplying leaves digits such as 0.15000000000000002.
  const at = (index: number): number => Number((index * step).toPrecision(12));
  const ticks = Array.from({ length: below + above + 1 }, (_, index) => at(index - below));
  return { domain: [at(-below), at(above)], ticks };
}

/** Both axes with the split of steps that leaves the least of the two empty. */
export function alignedAxes(left: Extent, right: Extent): { left: Axis; right: Axis } {
  const negative = left.min < 0 || right.min < 0;
  const positive = left.max > 0 || right.max > 0 || !negative;
  const scored = splits(negative, positive).map(({ below, above }) => {
    const steps = { left: stepOf(left, below, above), right: stepOf(right, below, above) };
    const empty =
      emptyShare(left, steps.left, below + above) + emptyShare(right, steps.right, below + above);
    return { below, above, steps, empty };
  });
  const best = scored.reduce((least, next) => (next.empty < least.empty - 1e-9 ? next : least));
  return {
    left: axisOf(best.steps.left, best.below, best.above),
    right: axisOf(best.steps.right, best.below, best.above),
  };
}

/** An axis of this many round steps that holds the values, from a round number at or under them. */
function fitted({ min, max }: Extent, steps: number): Axis & { empty: number } {
  const at = (value: number): number => Number(value.toPrecision(12));
  let step = roundStep((max - min || Math.abs(max) || 1) / steps);
  // Dividing leaves digits such as 2.9999999999999996, which is still 3.
  let start = at(Math.floor(min / step + 1e-9) * step);
  while (at(start + steps * step) < max) {
    step = roundStep(step * 1.5);
    start = at(Math.floor(min / step + 1e-9) * step);
  }
  const ticks = Array.from({ length: steps + 1 }, (_, index) => at(start + index * step));
  return {
    domain: [start, at(start + steps * step)],
    ticks,
    empty: emptyShare({ min, max }, step, steps),
  };
}

/**
 * Two lines' axes, each fitted to its own values in round steps, with the same number of steps:
 * the count that leaves the least of the two empty. So one grid serves both.
 */
export function fittedAxes(left: Extent, right: Extent): { left: Axis; right: Axis } {
  const counts = Array.from({ length: MOST - FEWEST + 1 }, (_, index) => FEWEST + index);
  const scored = counts.map((steps) => ({
    left: fitted(left, steps),
    right: fitted(right, steps),
  }));
  const empty = (axes: (typeof scored)[number]): number => axes.left.empty + axes.right.empty;
  const best = scored.reduce((least, next) => (empty(next) < empty(least) - 1e-9 ? next : least));
  return {
    left: { domain: best.left.domain, ticks: best.left.ticks },
    right: { domain: best.right.domain, ticks: best.right.ticks },
  };
}
