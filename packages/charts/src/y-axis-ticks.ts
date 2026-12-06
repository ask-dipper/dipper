/** Default hint passed to `scale.ticks()` (d3 — approximate tick count). */
export const Y_AXIS_DEFAULT_TICK_COUNT = 5;

const Y_AXIS_MIN_TICK_COUNT = 1;
const Y_AXIS_MAX_TICK_COUNT = 10;

function resolveYAxisTickCount(numTicks?: number): number {
  if (numTicks === undefined || !Number.isFinite(numTicks)) {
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
 * Tick values for a y axis. Requests fewer ticks until neighbours sit at
 * least `minSpacing` pixels apart and, when `label` is given, until every tick has its own
 * label.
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
    if (!crowded && !repeated) {
      break;
    }
    ticks = scale.ticks(count);
  }
  return ticks;
}
