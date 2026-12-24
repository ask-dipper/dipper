// A scatter plot's trendline (concept/apps.md#trendlines): the line through its points, as the
// places it passes, or why there is none. A straight line is fitted by least squares. A
// logarithmic or exponential curve is the straight line fitted to the logarithm of x or of y.
import { DEFAULT_WINDOW, type Trendline } from "@dipper/contracts";

export interface XY {
  readonly x: number;
  readonly y: number;
}

/** The places the line passes, in x order, or why the points have no such line. */
export type Trend = { readonly points: readonly XY[] } | { readonly reason: string };

/** How many places a curve is drawn through. A straight line on a linear x needs only its ends. */
const STEPS = 48;

const mean = (values: readonly number[]): number =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

/** The least-squares line y = a + b·x. Undefined when the points share one x, or are too few. */
function fit(points: readonly XY[]): { a: number; b: number } | undefined {
  // Averaging equal fractions can round, which would leave a spread that isn't quite zero.
  if (points.every((point) => point.x === points[0]?.x)) {
    return undefined;
  }
  const x = mean(points.map((point) => point.x));
  const y = mean(points.map((point) => point.y));
  const spread = points.reduce((sum, point) => sum + (point.x - x) ** 2, 0);
  if (spread === 0) {
    return undefined;
  }
  const b = points.reduce((sum, point) => sum + (point.x - x) * (point.y - y), 0) / spread;
  return { a: y - b * x, b };
}

/** How a curve is drawn: through how many places, evenly spaced along which kind of x axis. */
interface Drawn {
  readonly steps: number;
  readonly logX: boolean;
}

/** The curve between the points' smallest and largest x. */
function curve(points: readonly XY[], { steps, logX }: Drawn, at: (x: number) => number): XY[] {
  const xs = points.map((point) => point.x);
  const low = Math.min(...xs);
  const high = Math.max(...xs);
  return Array.from({ length: steps + 1 }, (_, step) => {
    const part = step / steps;
    // The ends are the points' own, exactly.
    const between = logX ? low * (high / low) ** part : low + (high - low) * part;
    const x = step === 0 ? low : step === steps ? high : between;
    return { x, y: at(x) };
  });
}

const TOO_FEW = "A trendline needs points at two or more values of x.";

/** A fitted line or curve: the points as the fit reads them, and y at an x from what it finds. */
function fitted(
  points: readonly XY[],
  read: (point: XY) => XY,
  drawn: Drawn,
  at: (line: { a: number; b: number }, x: number) => number,
): Trend {
  const line = fit(points.map(read));
  return line === undefined
    ? { reason: TOO_FEW }
    : { points: curve(points, drawn, (x) => at(line, x)) };
}

function logarithmic(points: readonly XY[], logX: boolean): Trend {
  if (points.some((point) => point.x <= 0)) {
    return { reason: "A logarithmic trendline needs every x above zero." };
  }
  return fitted(
    points,
    ({ x, y }) => ({ x: Math.log(x), y }),
    { steps: STEPS, logX },
    ({ a, b }, x) => a + b * Math.log(x),
  );
}

function exponential(points: readonly XY[], logX: boolean): Trend {
  if (points.some((point) => point.y <= 0)) {
    return { reason: "An exponential trendline needs every y above zero." };
  }
  return fitted(
    points,
    ({ x, y }) => ({ x, y: Math.log(y) }),
    { steps: STEPS, logX },
    ({ a, b }, x) => Math.exp(a + b * x),
  );
}

/** Each run of `window` points in x order, at the average of its x and of its y. */
function movingAverage(points: readonly XY[], window: number): Trend {
  if (points.length < window) {
    return { reason: `A moving average of ${String(window)} points needs at least that many.` };
  }
  const sorted = points.toSorted((a, b) => a.x - b.x);
  return {
    points: Array.from({ length: sorted.length - window + 1 }, (_, start) => {
      const run = sorted.slice(start, start + window);
      return { x: mean(run.map((point) => point.x)), y: mean(run.map((point) => point.y)) };
    }),
  };
}

/** Which of the plot's axes are logarithmic, where every value is above zero. */
export interface LogAxes {
  readonly logX?: boolean | undefined;
  readonly logY?: boolean | undefined;
}

/** On a logarithmic axis a straight line draws as a curve, so it takes as many places as one. */
function linear(points: readonly XY[], logX: boolean, logY: boolean): Trend {
  return fitted(
    points,
    (point) => point,
    { steps: logX || logY ? STEPS : 1, logX },
    ({ a, b }, x) => a + b * x,
  );
}

/** The line through the points, drawn through places evenly spaced across the plot. */
export function trendOf(trendline: Trendline, points: readonly XY[], axes: LogAxes = {}): Trend {
  const logX = axes.logX === true;
  switch (trendline.how) {
    case "linear":
      return linear(points, logX, axes.logY === true);
    case "logarithmic":
      return logarithmic(points, logX);
    case "exponential":
      return exponential(points, logX);
    case "moving_average":
      return movingAverage(points, trendline.window ?? DEFAULT_WINDOW);
  }
}
