// One job's row of the run timeline: its name, then its runs as bars as long as they took, over
// the hours' lines, with the time ahead of now set apart (concept/interface.md#data-health-page).
import type { ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { formatAsOf } from "../../data/as-of.ts";
import type { Clock } from "../../data/clock.ts";
import { Backdrop } from "../../components/time-axis.tsx";
import { durationInWords, placeOf, type Tick, type Window } from "../../data/time-axis.ts";
import { STATUS } from "./run-details.tsx";
import type { Bar, Lane } from "./timeline-model.ts";

/** How each kind of bar is drawn. Failed has a mark above it, so color isn't its only sign. */
const LOOK: Readonly<Record<Bar["kind"], string>> = {
  succeeded: "bg-good",
  failed:
    "bg-bad before:absolute before:-top-2 before:left-1/2 before:-translate-x-1/2 before:border-x-4 before:border-t-[5px] before:border-x-transparent before:border-t-bad",
  running: "bg-info",
  canceled: "bg-neutral",
  waiting: "border border-dashed border-line-strong bg-neutral-bg",
};

/** A bar as a screen reader hears it: "Shopify orders, Failed, 1:50 PM, 1 min 48 sec". */
function nameOf(bar: Bar, title: string, clock: Clock): string {
  const word = bar.kind === "waiting" ? "Waiting in the queue" : STATUS[bar.kind].word;
  const at = formatAsOf(new Date(bar.from).toISOString(), clock.timezone, clock.now);
  return `${title}, ${word}, ${at}, ${durationInWords(bar.to - bar.from)}`;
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
                LOOK[bar.kind],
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
