// The small line in a number tile on Home (concept/interface.md#home), and under a KPI with a
// trend (concept/apps.md#components): the metric on each day, week, or month of the period, over
// a dashed line of the period before. It shows the shape of the days, so it has no axes or
// labels, and a screen reader skips it: the number and its change beside it say what it shows.
// Under the current line, its color fades down to the bottom like water (DESIGN.md, "Bird and
// water"). On Home that is all. In an app, the pointer scrubs across it to read each day
// (sparkline-scrub.tsx). Unlike a full chart, its scale fits the values instead of starting at
// zero, so a change of a few percent still shows.
import { useId, type ReactNode } from "react";
import { useDrawIn } from "./draw-in.tsx";

/** The drawing's size in its own units. It stretches to the tile's width. */
const WIDTH = 100;
const HEIGHT = 40;
/** The space kept clear above the highest value and below the lowest: an eighth of the height. */
const CLEAR = HEIGHT / 8;

type Values = readonly (number | null)[];

/** A day as fractions of the drawing's width and height, or null with no value. */
export type Spot = { readonly x: number; readonly y: number } | null;

export interface SparklineDrawing {
  readonly spots: readonly Spot[];
  readonly className: string;
  readonly children: ReactNode;
}

interface SparklineProps {
  /** The line's name on its page, by which the page remembers it has drawn in once. */
  readonly id?: string | undefined;
  /** The metric on each day of the period, in day order. Null on a day it has no value. */
  readonly current: Values;
  /** The same for the days before, drawn dashed beneath. Empty when there are none. */
  readonly previous: Values;
  /** Its height, in place of the 40 pixels a Home tile gives it. */
  readonly className?: string;
  /** Only interactive KPIs bring the pointer handler and chart tooltip. */
  readonly wrap?: ((drawing: SparklineDrawing) => ReactNode) | undefined;
}

export function Sparkline(props: SparklineProps): ReactNode {
  const { id, current, previous, className = "h-10", wrap } = props;
  const water = useId();
  const reveal = useDrawIn(id);
  const draw =
    id !== undefined && reveal > 0
      ? "motion-safe:[&_[data-line]:not([data-line=previous])]:animate-sparkline"
      : "";
  const numbers = [...current, ...previous].filter((value) => value !== null);
  // One day alone has nothing to join it to.
  if (current.filter((value) => value !== null).length < 2) {
    return null;
  }
  const scale = { low: Math.min(...numbers), high: Math.max(...numbers) };
  const before = pathOf(previous, scale);
  const height = wrap === undefined ? className : "h-full";
  const svg = (
    <svg
      viewBox={`0 0 ${String(WIDTH)} ${String(HEIGHT)}`}
      preserveAspectRatio="none"
      className={`pointer-events-none w-full overflow-visible ${height} ${draw}`}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={water} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className="[stop-color:var(--chart-1)] [stop-opacity:0.22]" />
          <stop offset="1" className="[stop-color:var(--chart-1)] [stop-opacity:0]" />
        </linearGradient>
      </defs>
      <path d={pathOf(current, scale, true)} data-line="water" fill={`url(#${water})`} />
      {before === "" ? null : (
        <path
          d={before}
          data-line="previous"
          className="fill-none stroke-prior"
          strokeWidth={1.5}
          strokeDasharray="3 3"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      )}
      <path
        d={pathOf(current, scale)}
        data-line="current"
        className="fill-none stroke-(--chart-1)"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
  return wrap === undefined
    ? svg
    : wrap({ spots: spotsOf(current, scale), className, children: svg });
}

interface Scale {
  readonly low: number;
  readonly high: number;
}

/** A coordinate to two decimals, without trailing zeros. */
const written = (value: number): string => String(Number(value.toFixed(2)));

/**
 * Where each value sits in the drawing's units, or null for a day with no value. Values that
 * never change run across the middle.
 */
function placesOf(values: Values, { low, high }: Scale): ({ x: number; y: number } | null)[] {
  const step = values.length > 1 ? WIDTH / (values.length - 1) : 0;
  const yOf = (value: number): number =>
    high === low
      ? HEIGHT / 2
      : HEIGHT - CLEAR - ((value - low) / (high - low)) * (HEIGHT - 2 * CLEAR);
  return values.map((value, index) => (value === null ? null : { x: index * step, y: yOf(value) }));
}

/** Each day's place as fractions of the drawing's width and height, for scrubbing. */
const spotsOf = (values: Values, scale: Scale): Spot[] =>
  placesOf(values, scale).map((place) =>
    place === null ? null : { x: place.x / WIDTH, y: place.y / HEIGHT },
  );

/** A run of the line closed down to the bottom of the drawing: the water under it. */
function filled(run: readonly string[]): string {
  const [first = "0", last = "0"] = [run[0]?.split(",")[0], run.at(-1)?.split(",")[0]];
  return ` L${last},${String(HEIGHT)} L${first},${String(HEIGHT)} Z`;
}

/**
 * The line through the values, left to right, as an SVG path. A day with no value breaks it, and
 * a day with no neighbor on either side isn't drawn. With `closed`, each run of the line is closed
 * down to the bottom, for the water under it.
 */
function pathOf(values: Values, scale: Scale, closed = false): string {
  const runs: string[][] = [[]];
  placesOf(values, scale).forEach((place) => {
    if (place === null) {
      runs.push([]);
    } else {
      runs.at(-1)?.push(`${written(place.x)},${written(place.y)}`);
    }
  });
  return runs
    .filter((run) => run.length > 1)
    .map((run) => `M${run.join(" L")}${closed ? filled(run) : ""}`)
    .join(" ");
}
