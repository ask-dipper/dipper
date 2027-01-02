// One job's row of the run timeline: its name, then its runs as bars as long as they took, over
// the hours' lines, with the time ahead of now set apart (concept/interface.md#data-health-page).
import type { ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { formatAsOf } from "../../data/as-of.ts";
import type { Clock } from "../../data/clock.ts";
import { STATUS } from "./run-details.tsx";
import {
  durationInWords,
  placeOf,
  type Bar,
  type Lane,
  type Tick,
  type Window,
} from "./timeline-model.ts";

/** How each kind of bar is drawn. Failed has a mark above it, so color isn't its only sign. */
const LOOK: Readonly<Record<Bar["kind"], string>> = {
  succeeded: "bg-good",
  failed:
    "bg-bad before:absolute before:-top-2 before:left-1/2 before:-translate-x-1/2 before:border-x-4 before:border-t-[5px] before:border-x-transparent before:border-t-bad",
  running: "bg-info",
  canceled: "bg-neutral",
  waiting: "border border-dashed border-line-strong bg-neutral-bg",
};

/** The same colors, outlined: the data has loaded, and the run's models build on it. */
const BUILDING: Readonly<Partial<Record<Bar["kind"], string>>> = {
  succeeded: "border border-good bg-good/30",
  failed: cn(LOOK.failed, "border border-bad bg-bad/30"),
  running: "border border-info bg-info/30",
  canceled: "border border-neutral bg-neutral/30",
};

const lookOf = ({ kind, building }: Bar) => (building && BUILDING[kind]) ?? LOOK[kind];

/** A bar as a screen reader hears it: "Shopify orders, Failed, 1:50 PM, 1 min 48 sec". */
function nameOf(bar: Bar, title: string, clock: Clock): string {
  const how = bar.kind === "waiting" ? "Waiting its turn" : STATUS[bar.kind].word;
  const word = bar.building === true ? `${how}, building models` : how;
  const at = formatAsOf(new Date(bar.from).toISOString(), clock.timezone, clock.now);
  return `${title}, ${word}, ${at}, ${durationInWords(bar.to - bar.from)}`;
}

/** The hours' lines, the time ahead of now, and now itself, behind a lane's bars. */
function Backdrop({ window, ticks }: { readonly window: Window; readonly ticks: readonly Tick[] }) {
  const now = placeOf(window.now, window);
  return (
    <div aria-hidden="true" className="absolute inset-0">
      {ticks.map(({ at }) => (
        <span
          key={at}
          className="absolute inset-y-0 border-l border-line-faint"
          style={{ left: `${String(placeOf(at, window))}%` }}
        />
      ))}
      <span
        className="absolute inset-y-0 right-0 bg-sunken/60"
        style={{ left: `${String(now)}%` }}
      />
      <span
        className="absolute inset-y-0 border-l-[1.5px] border-foreground"
        style={{ left: `${String(now)}%` }}
      />
    </div>
  );
}

export interface LaneRowProps {
  readonly lane: Lane;
  readonly window: Window;
  readonly ticks: readonly Tick[];
  readonly clock: Clock;
  /** The bar whose details are open. */
  readonly selected: string | undefined;
  readonly select: (bar: Bar, lane: Lane, anchor: HTMLElement) => void;
}

export function LaneRow({ lane, window, ticks, clock, selected, select }: LaneRowProps): ReactNode {
  return (
    <>
      <div
        role="rowheader"
        className="flex min-h-12 items-center border-b border-line-faint pr-4 font-medium text-foreground"
        title={lane.job}
      >
        {lane.title}
      </div>
      <div role="cell" className="relative min-h-12 border-b border-line-faint">
        <Backdrop window={window} ticks={ticks} />
        {lane.bars.map((bar) => {
          const left = placeOf(bar.from, window);
          return (
            <button
              key={bar.key}
              type="button"
              aria-label={nameOf(bar, lane.title, clock)}
              aria-pressed={selected === bar.key}
              onClick={(event) => {
                select(bar, lane, event.currentTarget);
              }}
              className={cn(
                "absolute top-1/2 h-5 min-w-[5px] -translate-y-1/2 rounded-mark outline-offset-2",
                "hover:outline-2 hover:outline-line-strong",
                "aria-pressed:outline-2 aria-pressed:outline-foreground",
                lookOf(bar),
              )}
              style={{
                left: `${String(left)}%`,
                width: `${String(placeOf(bar.to, window) - left)}%`,
              }}
            />
          );
        })}
        {lane.next === undefined ? null : (
          <span
            role="img"
            aria-label={`${lane.title}, next run ${formatAsOf(new Date(lane.next).toISOString(), clock.timezone, clock.now)}`}
            className="absolute top-1/2 h-5 w-1.5 -translate-y-1/2 rounded-mark border-[1.5px] border-dashed border-fg-3"
            style={{ left: `${String(placeOf(lane.next, window))}%` }}
          />
        )}
      </div>
    </>
  );
}
