// Scrubbing an app KPI's sparkline (concept/apps.md#components): as the pointer moves across the
// line, the nearest day with a value is marked and a callout under the pointer names its date and
// value, in the line chart's tooltip style. Home's tiles don't scrub.
import { useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { TooltipContent } from "@dipper/charts";
import type { SparklineDrawing, Spot } from "./sparkline.tsx";

/** What a callout says about one day: its date and its value, both already written. */
interface SparkPoint {
  readonly date: string;
  readonly value: string;
}

export interface Inspect {
  /** The metric's name, beside the value. */
  readonly label: string;
  /** Each day of the current period, in the same order as its values. */
  readonly points: readonly SparkPoint[];
}

interface ScrubProps extends SparklineDrawing {
  readonly inspect: Inspect;
}

export function scrubWith(
  inspect: Inspect | undefined,
): ((drawing: SparklineDrawing) => ReactNode) | undefined {
  return inspect === undefined
    ? undefined
    : (drawing: SparklineDrawing) => <SparklineScrub {...drawing} inspect={inspect} />;
}

interface Pointer {
  readonly index: number;
  readonly clientX: number;
  readonly clientY: number;
}

/** The index of the day with a value nearest to a fraction of the width, if any has one. */
export function nearestSpot(spots: readonly Spot[], fraction: number): number | undefined {
  let best: number | undefined;
  let distance = Infinity;
  spots.forEach((spot, index) => {
    const away = spot === null ? Infinity : Math.abs(spot.x - fraction);
    if (away < distance) {
      best = index;
      distance = away;
    }
  });
  return best;
}

function SparklineScrub({ spots, inspect, className, children }: ScrubProps): ReactNode {
  const [pointer, setPointer] = useState<Pointer | null>(null);
  const move = (event: PointerEvent<HTMLDivElement>): void => {
    const box = event.currentTarget.getBoundingClientRect();
    const fraction = box.width === 0 ? 0 : (event.clientX - box.left) / box.width;
    const index = nearestSpot(spots, fraction);
    setPointer(
      index === undefined ? null : { index, clientX: event.clientX, clientY: event.clientY },
    );
  };
  const spot = pointer === null ? null : (spots[pointer.index] ?? null);
  const point = pointer === null ? undefined : inspect.points[pointer.index];
  return (
    <div
      data-slot="sparkline-scrub"
      className={`relative w-full touch-pan-y ${className}`}
      onPointerMove={move}
      onPointerDown={move}
      onPointerLeave={() => {
        setPointer(null);
      }}
    >
      {children}
      {spot === null ? null : (
        <span
          data-slot="sparkline-dot"
          className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-(--chart-background) bg-(--chart-1)"
          style={{ left: `${String(spot.x * 100)}%`, top: `${String(spot.y * 100)}%` }}
        />
      )}
      {pointer === null || point === undefined ? null : (
        <Callout pointer={pointer} label={inspect.label} point={point} />
      )}
    </div>
  );
}

/** The space between the pointer and the callout, and between the callout and the window's edge. */
const GAP = 12;
const EDGE = 8;

interface CalloutProps {
  readonly pointer: Pointer;
  readonly label: string;
  readonly point: SparkPoint;
}

/**
 * The callout, fixed to the window so the card's edge doesn't cut it off. It sits centered under
 * the pointer, clear of the marked day, and moves inside the window near its edges: above the
 * pointer when there is no room below.
 */
function Callout({ pointer, label, point }: CalloutProps): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (element !== null) {
      const { offsetWidth: width, offsetHeight: height } = element;
      setSize((was) => (was.width === width && was.height === height ? was : { width, height }));
    }
  }, [label, point.date, point.value]);
  const { left, top } = calloutPlace(pointer, size, {
    width: window.innerWidth,
    height: window.innerHeight,
  });
  // On the page's body: a card clips what overflows it, and a container query can make a fixed
  // box sit against the container instead of the window.
  return createPortal(
    <div
      ref={ref}
      role="tooltip"
      data-slot="sparkline-callout"
      className="pointer-events-none fixed z-50 min-w-[140px] overflow-hidden rounded-lg border border-chart-tooltip-border bg-chart-tooltip-background text-chart-tooltip-foreground shadow-chart-tooltip backdrop-blur-md"
      style={{ left, top }}
    >
      <TooltipContent
        title={point.date}
        rows={[{ label, color: "var(--chart-1)", value: point.value }]}
      />
    </div>,
    document.body,
  );
}

interface Size {
  readonly width: number;
  readonly height: number;
}

/** Where the callout goes in the window: under the pointer, kept inside the window's edges. */
export function calloutPlace(
  { clientX, clientY }: Pick<Pointer, "clientX" | "clientY">,
  callout: Size,
  view: Size,
): { left: number; top: number } {
  const widest = Math.max(EDGE, view.width - callout.width - EDGE);
  const left = Math.min(Math.max(clientX - callout.width / 2, EDGE), widest);
  const below = clientY + GAP;
  const top =
    below + callout.height <= view.height - EDGE
      ? below
      : Math.max(EDGE, clientY - GAP - callout.height);
  return { left, top };
}
