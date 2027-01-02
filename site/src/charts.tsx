// Small hand-drawn charts for the askdipper.com page. Data is water blue, last year is the
// prior gray, and the accent never appears in them (DESIGN.md).
import { motion } from "motion/react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { cn } from "./cn.ts";
import { EASE, REVEAL_MS, useReducedMotion } from "./motion.ts";
import type { Point } from "./data.ts";

/** A label on the time axis needs about this much room, in pixels. */
const LABEL_ROOM = 64;

/** The element's width in pixels, so text in the chart stays at its real size. */
function useWidth(fallback: number): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(fallback);
  // Measure before the first paint, so the chart never shows at the fallback width.
  useLayoutEffect(() => {
    const measured = Math.round(ref.current?.getBoundingClientRect().width ?? 0);
    if (measured > 0) {
      setWidth(measured);
    }
  }, []);
  useEffect(() => {
    const element = ref.current;
    if (element === null || typeof ResizeObserver === "undefined") {
      return undefined;
    }
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined && entry.contentRect.width > 0) {
        setWidth(Math.round(entry.contentRect.width));
      }
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
  return [ref, width];
}
const PAD = { left: 52, right: 18, top: 18, bottom: 30 };

function niceTicks(min: number, max: number, count: number): number[] {
  const rough = (max - min) / count;
  if (!(rough > 0) || !Number.isFinite(rough)) {
    return [min, min + 1];
  }
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= rough) ?? rough;
  const ticks: number[] = [];
  for (let tick = Math.floor(min / step) * step; ; tick += step) {
    ticks.push(tick);
    if (tick >= max) {
      break;
    }
  }
  return ticks;
}

interface LineChartProps {
  readonly points: readonly Point[];
  readonly format: (value: number) => string;
  readonly label: string;
  readonly height?: number;
  /** Draw the line in, for data that just arrived. */
  readonly reveal?: boolean;
}

/** A line over time, with last year dashed beneath it when the points carry it. */
export function LineChart({
  points,
  format,
  label,
  height = 220,
  reveal = false,
}: LineChartProps): ReactNode {
  const fill = useId();
  const still = useReducedMotion() || !reveal;
  const [box, width] = useWidth(560);
  const every = Math.max(
    1,
    Math.ceil((points.length * LABEL_ROOM) / (width - PAD.left - PAD.right)),
  );
  const shape = points.map((p) => p.value).join(" ");
  const values = points.flatMap((p) => (p.prior === undefined ? [p.value] : [p.value, p.prior]));
  const ticks = niceTicks(Math.min(...values) * 0.96, Math.max(...values) * 1.02, 3);
  const low = ticks[0] ?? 0;
  const high = ticks.at(-1) ?? 1;
  const x = (i: number): number =>
    PAD.left + (i * (width - PAD.left - PAD.right)) / Math.max(points.length - 1, 1);
  const y = (v: number): number =>
    PAD.top + (1 - (v - low) / (high - low)) * (height - PAD.top - PAD.bottom);
  const path = (pick: (p: Point) => number | undefined): string =>
    points
      .flatMap((p, i) => {
        const v = pick(p);
        // A gap ends the line, so the next point starts a new piece of it.
        const fresh = i === 0 || pick(points[i - 1] ?? p) === undefined;
        return v === undefined ? [] : [`${fresh ? "M" : "L"}${String(x(i))} ${String(y(v))}`];
      })
      .join(" ");
  const spokenPoint = (p: Point): string => {
    const now = `${p.label} ${format(p.value)}`;
    return p.prior === undefined ? now : `${now} (last year ${format(p.prior)})`;
  };
  const spoken = `${label}: ${points.map(spokenPoint).join(", ")}`;
  const line = path((p) => p.value);
  const prior = path((p) => p.prior);
  const last = points.at(-1);
  const floor = height - PAD.bottom;
  const draw = { duration: REVEAL_MS / 1000, ease: EASE };
  return (
    <div ref={box} className="w-full">
      <svg
        role="img"
        aria-label={spoken}
        width={width}
        height={height}
        viewBox={`0 0 ${String(width)} ${String(height)}`}
        className="block max-w-full overflow-visible"
      >
        <defs>
          <linearGradient id={fill} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" className="[stop-color:var(--theme-water)] [stop-opacity:0.18]" />
            <stop offset="1" className="[stop-color:var(--theme-water)] [stop-opacity:0]" />
          </linearGradient>
        </defs>
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              x1={PAD.left}
              x2={width - PAD.right}
              y1={y(tick)}
              y2={y(tick)}
              className="stroke-line-faint"
              strokeWidth={1}
            />
            <text
              x={PAD.left - 10}
              y={y(tick) + 4}
              textAnchor="end"
              className="fill-fg-3 text-[12.5px] tabular-nums"
            >
              {format(tick)}
            </text>
          </g>
        ))}
        {points.map((p, i) =>
          (points.length - 1 - i) % every === 0 ? (
            <text
              key={p.label}
              x={x(i)}
              y={height - 8}
              textAnchor="middle"
              className="fill-fg-3 text-[12.5px]"
            >
              {p.label}
            </text>
          ) : null,
        )}
        {prior === "" ? null : (
          <motion.path
            key={`prior-${shape}`}
            d={prior}
            className="fill-none stroke-prior"
            strokeWidth={2}
            strokeDasharray="5 5"
            strokeLinecap="round"
            initial={still ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={draw}
          />
        )}
        <motion.path
          key={`area-${shape}`}
          d={`${line} L${String(x(points.length - 1))} ${String(floor)} L${String(x(0))} ${String(floor)} Z`}
          fill={`url(#${fill})`}
          initial={still ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ ...draw, delay: 0.2 }}
        />
        <motion.path
          key={`line-${shape}`}
          d={line}
          className="fill-none stroke-water"
          strokeWidth={2.75}
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={still ? false : { pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={draw}
        />
        {last === undefined ? null : (
          <circle
            cx={x(points.length - 1)}
            cy={y(last.value)}
            r={4.5}
            className="fill-card stroke-water"
            strokeWidth={2.5}
          />
        )}
      </svg>
    </div>
  );
}

/** A chart's title, with a key for this year and last year when the chart draws both. */
export function ChartHead({
  title,
  legend,
}: {
  readonly title: string;
  readonly legend?: readonly [string, string];
}): ReactNode {
  return (
    <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <span className="text-[13px] font-semibold">{title}</span>
      {legend === undefined ? null : (
        <span className="flex items-center gap-3 text-[12.5px] text-fg-3">
          <span className="flex items-center gap-1.5">
            <span className="h-0.5 w-4 rounded-full bg-water" />
            {legend[0]}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-4 border-t-2 border-dashed border-prior" />
            {legend[1]}
          </span>
        </span>
      )}
    </div>
  );
}

interface BarListProps {
  readonly rows: readonly { readonly name: string; readonly value: number }[];
  readonly format: (value: number) => string;
  readonly label: string;
  /** A dashed line across the bars, such as the store's average. */
  readonly marker?: { readonly value: number; readonly label: string };
  /** Grow the bars in, for data that just arrived. */
  readonly reveal?: boolean;
  /** Room for the names, as CSS. */
  readonly labelWidth?: string;
  /** Shorter bars, for a list with few rows. */
  readonly thin?: boolean;
}

/** Room for each bar's value, so every bar and the marker share one scale. */
const VALUE_WIDTH = "3.75rem";

/** Horizontal bars, longest first, each with its value at the end. */
export function BarList({
  rows,
  format,
  label,
  marker,
  reveal = false,
  labelWidth = "10.5rem",
  thin = false,
}: BarListProps): ReactNode {
  const still = useReducedMotion() || !reveal;
  const top = Math.max(...rows.map((r) => r.value), marker?.value ?? 0, 1);
  const at = (v: number): string => `${String((v / top) * 100)}%`;
  return (
    <figure aria-label={label} className="relative">
      <ul className="flex flex-col gap-3.5">
        {rows.map((row, i) => (
          <li
            key={row.name}
            className="grid items-center gap-3"
            style={{ gridTemplateColumns: `minmax(0, ${labelWidth}) 1fr ${VALUE_WIDTH}` }}
          >
            <span className="truncate text-[13px] text-fg-2">{row.name}</span>
            <span className={cn("flex items-center", thin ? "h-4" : "h-7")}>
              <motion.span
                className={cn("h-full bg-water", thin ? "rounded-[4px]" : "rounded-[6px]")}
                initial={still ? false : { width: 0 }}
                animate={{ width: at(row.value) }}
                transition={{ duration: REVEAL_MS / 1000, ease: EASE, delay: i * 0.05 }}
              />
            </span>
            <span className="text-right text-[13px] font-semibold tabular-nums">
              {format(row.value)}
            </span>
          </li>
        ))}
      </ul>
      {marker === undefined ? null : (
        <div
          className="pointer-events-none absolute inset-y-0"
          style={{ left: `calc(${labelWidth} + 0.75rem)`, right: `calc(${VALUE_WIDTH} + 0.75rem)` }}
        >
          <div
            className="absolute -top-2 -bottom-2 border-l-2 border-dashed border-prior"
            style={{ left: at(marker.value) }}
          >
            <span className="absolute -top-5 left-1.5 text-[12.5px] whitespace-nowrap text-fg-3">
              {marker.label}
            </span>
          </div>
        </div>
      )}
    </figure>
  );
}
