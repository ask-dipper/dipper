/** Default hint passed to `scale.ticks()` (d3 — approximate tick count). */
export const Y_AXIS_DEFAULT_TICK_COUNT = 5;

/** Minimum valid `numTicks` for `scale.ticks()` — values ≤ 0 yield no ticks. */
export const Y_AXIS_MIN_TICK_COUNT = 1;

/**
 * Upper bound for the tick count hint. D3 may return more "nice" ticks above ~10;
 * keeping the hint in a modest range avoids overcrowded axes.
 */
export const Y_AXIS_MAX_TICK_COUNT = 10;

/** Clamps a user `numTicks` value to a valid d3 tick-count hint. */
export function resolveYAxisTickCount(numTicks?: number): number {
  if (numTicks == null || !Number.isFinite(numTicks)) {
    return Y_AXIS_DEFAULT_TICK_COUNT;
  }
  const rounded = Math.round(numTicks);
  if (rounded < Y_AXIS_MIN_TICK_COUNT) {
    return Y_AXIS_MIN_TICK_COUNT;
  }
  if (rounded > Y_AXIS_MAX_TICK_COUNT) {
    return Y_AXIS_MAX_TICK_COUNT;
  }
  return rounded;
}

/**
 * Local change: tick values for a y axis. Requests fewer ticks until neighbours sit at
 * least `minSpacing` pixels apart and, when `label` is given, until every tick has its own
 * label. Hiding a repeated label instead would leave the visible labels unevenly spaced,
 * so a rounded axis such as $0M, $1M, $2M could mark 0, 0.5M and 1.5M.
 */
export function resolveYAxisTicks(
  scale: { (value: number): number | undefined; ticks(count: number): number[] },
  numTicks: number | undefined,
  minSpacing: number,
  label?: (value: number) => string,
): number[] {
  const start = resolveYAxisTickCount(numTicks);
  let ticks = scale.ticks(start);
  for (let count = start - 1; count >= 1; count--) {
    const [first, second] = ticks;
    const crowded =
      first !== undefined &&
      second !== undefined &&
      Math.abs((scale(second) ?? 0) - (scale(first) ?? 0)) < minSpacing;
    const repeated = label !== undefined && new Set(ticks.map(label)).size < ticks.length;
    if (!crowded && !repeated) break;
    ticks = scale.ticks(count);
  }
  return ticks;
}
