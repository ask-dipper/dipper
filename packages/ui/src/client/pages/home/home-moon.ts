/** The mean days from one new moon to the next. */
const LUNAR_MONTH_DAYS = 29.530588853;

/** A new moon to count from: January 6, 2000, 18:14 UTC. */
const NEW_MOON_MS = Date.UTC(2000, 0, 6, 18, 14);

const DAY_MS = 86_400_000;

/**
 * How far the moon is through its cycle: 0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter.
 * Counts mean months, so it can run about half a day off the real moon.
 */
export function moonPhase(now: Date): number {
  const months = (now.getTime() - NEW_MOON_MS) / DAY_MS / LUNAR_MONTH_DAYS;
  return months - Math.floor(months);
}

/**
 * The lit part of the moon as seen from the northern hemisphere, as an SVG path on a disc of
 * radius 10 around the origin: the lit edge, then the line between light and shadow.
 */
export function moonPath(phase: number): string {
  const waxing = phase < 0.5;
  const bulge = Math.cos(2 * Math.PI * phase);
  const width = Number((Math.abs(bulge) * 10).toFixed(2));
  const edge = waxing ? 1 : 0;
  const terminator = bulge < 0 === waxing ? 1 : 0;
  return `M0-10A10 10 0 0 ${String(edge)} 0 10A${String(width)} 10 0 0 ${String(terminator)} 0-10Z`;
}
