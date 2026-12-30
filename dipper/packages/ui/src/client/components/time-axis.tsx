// What every timeline shares: the times along its top, and the lines behind each lane.
import type { ReactNode } from "react";
import { placeOf, type Tick, type Window } from "../data/time-axis.ts";

/** How near now, across the window, a tick's label would run into "Now". */
const TOO_NEAR_NOW = 4;

/** The hours along the top of the timeline, and where now is. */
export function Axis({
  ticks,
  window,
}: {
  readonly ticks: readonly Tick[];
  readonly window: Window;
}): ReactNode {
  const now = placeOf(window.now, window);
  const clear = ticks.filter(({ at }) => Math.abs(placeOf(at, window) - now) > TOO_NEAR_NOW);
  return (
    <div aria-hidden="true" className="relative h-6 border-b">
      {clear.map(({ at, label }) => (
        <span
          key={at}
          className="absolute -translate-x-1/2 text-caption whitespace-nowrap text-fg-3 tabular-nums"
          style={{ left: `${String(placeOf(at, window))}%` }}
        >
          {label}
        </span>
      ))}
      <span
        className="absolute -translate-x-1/2 rounded-chip bg-foreground px-1.5 text-badge leading-[18px] font-semibold text-background"
        style={{ left: `${String(now)}%` }}
      >
        Now
      </span>
    </div>
  );
}

/** The hours' lines, the time ahead of now, and now itself, behind a lane's bars. */
export function Backdrop({
  window,
  ticks,
}: {
  readonly window: Window;
  readonly ticks: readonly Tick[];
}): ReactNode {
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
