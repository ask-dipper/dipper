// A combo chart's two axes (concept/apps.md#components): the bars' on the left and the lines' on
// the right, each in round steps, with the same number of steps above and below zero. So one grid
// serves both, and every label on the right sits level with one on the left.
import type { AxisEnds } from "@dipper/core/browser";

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

export interface DualBounds {
  readonly left?: AxisEnds | undefined;
  readonly right?: AxisEnds | undefined;
}

/** How many steps an axis may have: enough to read values from, few enough to fit a small card. */
const FEWEST = 3;
const MOST = 5;
const STEP_COUNTS = Array.from({ length: MOST - FEWEST + 1 }, (_, index) => FEWEST + index);

/** Room past the largest value, so a line or a dot at the very top isn't cut by the plot's edge. */
const HEADROOM = 1.02;

/** Cleans floating-point drift such as 0.15000000000000002 or -0. */
const clean = (value: number): number => (value === 0 ? 0 : Number(value.toPrecision(12)));

/** Whether an axis pins either end. */
const hasBounds = (ends: AxisEnds | undefined): boolean =>
  ends?.min !== undefined || ends?.max !== undefined;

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

/**
 * The smallest of 1, 2, 2.5, or 5 times a power of ten that is at least this size. Excludes 2.5
 * at power 1 (steps 1..10) so small integer counts keep whole-number ticks.
 */
function roundStep(size: number): number {
  if (size <= 0) {
    return 1;
  }
  const power = 10 ** Math.floor(Math.log10(size));
  const digit = size / power;
  const candidates = power < 1 || power >= 10 ? [1, 2, 2.5, 5, 10] : [1, 2, 5, 10];
  // Dividing leaves digits such as 2.0000000000000004, which is still 2.
  const round = candidates.find((candidate) => digit <= candidate * (1 + 1e-9)) ?? 10;
  return clean(round * power);
}

/** The next round step strictly larger than `step`, without skipping 2.5. */
const nextRoundStep = (step: number): number => roundStep(step * 1.05);

/** Whether `step` is already one of our round step sizes. */
const isRoundStep = (step: number): boolean =>
  step > 0 && Math.abs(roundStep(step) - step) <= step * 1e-9;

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
  const ticks = Array.from({ length: below + above + 1 }, (_, index) =>
    clean((index - below) * step),
  );
  return { domain: [clean(-below * step), clean(above * step)], ticks };
}

interface ScoredAxis extends Axis {
  readonly empty: number;
  readonly round: number;
}

/** An axis whose ends are both pinned: exact endpoints, evenly divided into `steps` intervals. */
function bothPinned(min: number, max: number, steps: number): ScoredAxis {
  const step = (max - min) / steps;
  const ticks = Array.from({ length: steps + 1 }, (_, index) =>
    index === steps ? max : clean(min + index * step),
  );
  return { domain: [min, max], ticks, empty: 0, round: isRoundStep(step) ? 1 : 0 };
}

/** An axis with only its low end pinned, stepping upward in round increments. */
function minPinned(extent: Extent, min: number, steps: number, headroom: number): ScoredAxis {
  const target = extent.max > min ? extent.max * headroom : min;
  const raw = target > min ? (target - min) / steps : (Math.abs(min) || 1) / steps;
  const step = roundStep(raw);
  const ticks = Array.from({ length: steps + 1 }, (_, index) => clean(min + index * step));
  const top = ticks[steps] ?? clean(min + steps * step);
  return {
    domain: [min, top],
    ticks,
    empty: emptyShare({ min, max: Math.max(min, extent.max) }, step, steps),
    round: 1,
  };
}

/** An axis with only its high end pinned, stepping downward in round increments. */
function maxPinned(extent: Extent, max: number, steps: number, headroom: number): ScoredAxis {
  const low = extent.min < 0 ? extent.min * headroom : extent.min;
  const raw = low < max ? (max - low) / steps : (Math.abs(max) || 1) / steps;
  const step = roundStep(raw);
  const start = clean(max - steps * step);
  const ticks = Array.from({ length: steps + 1 }, (_, index) =>
    index === steps ? max : clean(start + index * step),
  );
  return {
    domain: [start, max],
    ticks,
    empty: emptyShare({ min: Math.min(max, extent.min), max }, step, steps),
    round: 1,
  };
}

/** An unpinned zero-anchored axis fitted to `steps` intervals alongside a pinned sibling. */
function zeroAnchored(extent: Extent, steps: number, zeroIndex?: number): ScoredAxis {
  if (zeroIndex !== undefined && zeroIndex > 0 && zeroIndex < steps) {
    const below = zeroIndex;
    const above = steps - zeroIndex;
    const step = stepOf(extent, below, above);
    return { ...axisOf(step, below, above), empty: emptyShare(extent, step, steps), round: 1 };
  }
  if (extent.min >= 0) {
    const step = stepOf(extent, 0, steps);
    return { ...axisOf(step, 0, steps), empty: emptyShare(extent, step, steps), round: 1 };
  }
  if (extent.max <= 0) {
    const step = stepOf(extent, steps, 0);
    return { ...axisOf(step, steps, 0), empty: emptyShare(extent, step, steps), round: 1 };
  }
  return { ...fitted(extent, steps), round: 1 };
}

/** Fits one axis to `steps` intervals, honoring any pinned ends. */
function boundedAxis(
  extent: Extent,
  steps: number,
  ends: AxisEnds | undefined,
  zeroBased: boolean,
  zeroIndex?: number,
): ScoredAxis {
  const headroom = zeroBased ? HEADROOM : 1;
  if (ends?.min !== undefined && ends.max !== undefined) {
    return bothPinned(ends.min, ends.max, steps);
  }
  if (ends?.min !== undefined) {
    return minPinned(extent, ends.min, steps, headroom);
  }
  if (ends?.max !== undefined) {
    return maxPinned(extent, ends.max, steps, headroom);
  }
  return zeroBased
    ? zeroAnchored(extent, steps, zeroIndex)
    : { ...fitted(extent, steps), round: 1 };
}

/** The interior tick index of zero on a pinned axis, if zero lands on a grid line. */
function interiorZero(ticks: readonly number[], steps: number): number | undefined {
  const index = ticks.indexOf(0);
  return index > 0 && index < steps ? index : undefined;
}

/**
 * Picks one shared step count in `3..5` when at least one axis pins an end: maximizes round steps
 * on pinned axes, then zero-line alignment when a pinned axis crosses zero, then least empty share.
 */
function pinnedDualAxes(
  left: Extent,
  right: Extent,
  bounds: DualBounds,
  zeroBased: boolean,
): { left: Axis; right: Axis } {
  const leftPinned = hasBounds(bounds.left);
  const rightPinned = hasBounds(bounds.right);
  const scored = STEP_COUNTS.map((steps) => {
    const l =
      !leftPinned && rightPinned ? undefined : boundedAxis(left, steps, bounds.left, zeroBased);
    const r = boundedAxis(
      right,
      steps,
      bounds.right,
      zeroBased,
      l === undefined ? undefined : interiorZero(l.ticks, steps),
    );
    const resolvedLeft =
      l ?? boundedAxis(left, steps, undefined, zeroBased, interiorZero(r.ticks, steps));
    const aligned =
      zeroBased &&
      resolvedLeft.ticks.includes(0) &&
      resolvedLeft.ticks.indexOf(0) === r.ticks.indexOf(0)
        ? 1
        : 0;
    return {
      left: resolvedLeft,
      right: r,
      round: resolvedLeft.round + r.round,
      aligned,
      empty: resolvedLeft.empty + r.empty,
    };
  });
  const best = scored.reduce((chosen, next) => {
    if (next.round !== chosen.round) {
      return next.round > chosen.round ? next : chosen;
    }
    if (next.aligned !== chosen.aligned) {
      return next.aligned > chosen.aligned ? next : chosen;
    }
    return next.empty < chosen.empty - 1e-9 ? next : chosen;
  });
  return {
    left: { domain: best.left.domain, ticks: best.left.ticks },
    right: { domain: best.right.domain, ticks: best.right.ticks },
  };
}

/** Both axes with the split of steps that leaves the least of the two empty. */
export function alignedAxes(
  left: Extent,
  right: Extent,
  bounds?: DualBounds,
): { left: Axis; right: Axis } {
  if (hasBounds(bounds?.left) || hasBounds(bounds?.right)) {
    return pinnedDualAxes(left, right, bounds ?? {}, true);
  }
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
  let step = roundStep((max - min || Math.abs(max) || 1) / steps);
  // Dividing leaves digits such as 2.9999999999999996, which is still 3.
  let start = clean(Math.floor(min / step + 1e-9) * step);
  while (clean(start + steps * step) < max) {
    step = nextRoundStep(step);
    start = clean(Math.floor(min / step + 1e-9) * step);
  }
  const ticks = Array.from({ length: steps + 1 }, (_, index) => clean(start + index * step));
  return {
    domain: [start, clean(start + steps * step)],
    ticks,
    empty: emptyShare({ min, max }, step, steps),
  };
}

/**
 * Two lines' axes, each fitted to its own values in round steps, with the same number of steps:
 * the count that leaves the least of the two empty. So one grid serves both.
 */
export function fittedAxes(
  left: Extent,
  right: Extent,
  bounds?: DualBounds,
): { left: Axis; right: Axis } {
  if (hasBounds(bounds?.left) || hasBounds(bounds?.right)) {
    return pinnedDualAxes(left, right, bounds ?? {}, false);
  }
  const scored = STEP_COUNTS.map((steps) => ({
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
