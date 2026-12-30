// Loads, builds, and what reads them on one time axis, for the item picked in Lineage. Selecting a
// build marks the loads it was the first to include, which only its own record can say.
import type { ModelAttempt } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { cn } from "../../../../vendor/shadcn/utils.ts";
import { formatAsOf } from "../../../data/as-of.ts";
import type { Clock } from "../../../data/clock.ts";
import { counted } from "../../../data/format.ts";
import { Axis, Backdrop } from "../../../components/time-axis.tsx";
import { placeOf, ticksOf, type Range, type Tick, type Window } from "../../../data/time-axis.ts";
import type { BuildLane, BuildLanes, Mark } from "./builds.ts";
import { tookWords, zoneWords } from "./build-words.ts";

/** How each mark is drawn and named. Each has a shape of its own, so color isn't its only sign. */
const LOOK: Readonly<Record<Mark["look"], { readonly word: string; readonly look: string }>> = {
  load: { word: "Load ended", look: "w-2.5 rounded-full bg-info" },
  built: { word: "Built", look: "min-w-[5px] rounded-mark bg-good" },
  untimed: {
    word: "Built, length unknown",
    look: "w-2.5 rounded-mark border-[1.5px] border-dashed border-good bg-good-bg",
  },
  failed: {
    word: "Failed",
    look: "min-w-[5px] rounded-mark bg-bad before:absolute before:-top-2 before:left-1/2 before:-translate-x-1/2 before:border-x-4 before:border-t-[5px] before:border-x-transparent before:border-t-bad",
  },
  skipped: { word: "Skipped", look: "w-2.5 rounded-mark border-[1.5px] border-warning bg-card" },
};

interface TimelineProps {
  readonly lanes: BuildLanes;
  readonly window: Window;
  readonly range: Range;
  readonly clock: Clock;
  readonly picked: ModelAttempt | undefined;
  readonly pick: (attempt: ModelAttempt) => void;
}

const POSITION = "absolute top-1/2 h-4 -translate-y-1/2";

function MarkOn({
  mark,
  lane,
  window,
  clock,
  picked,
  pick,
}: Omit<TimelineProps, "lanes" | "range"> & {
  readonly mark: Mark;
  readonly lane: BuildLane;
}): ReactNode {
  const { word, look } = LOOK[mark.look];
  const left = placeOf(mark.from, window);
  const { attempt } = mark;
  const at = formatAsOf(new Date(mark.to).toISOString(), clock.timezone, clock.now);
  const included = picked?.newLoads.some(({ run }) => run === mark.loadRun) === true;
  const style = {
    left: `${String(left)}%`,
    ...(mark.look === "built" || mark.look === "failed"
      ? { width: `${String(placeOf(mark.to, window) - left)}%` }
      : {}),
  };
  if (attempt === undefined) {
    return (
      <span
        role="img"
        aria-label={`${lane.title}, ${word}, ${at}${included ? ", new to the selected build" : ""}`}
        title={`${word} ${at}`}
        className={cn(
          POSITION,
          look,
          included ? "outline-2 outline-offset-2 outline-foreground" : "",
        )}
        style={style}
      />
    );
  }
  const took = attempt.seconds === undefined ? "" : `, ${tookWords(attempt.seconds)}`;
  return (
    <button
      type="button"
      aria-label={`${lane.title}, ${word}, ${at}${took}`}
      aria-pressed={picked === attempt}
      onClick={() => {
        pick(attempt);
      }}
      className={cn(
        POSITION,
        look,
        "outline-offset-2 hover:outline-2 hover:outline-line-strong aria-pressed:z-10 aria-pressed:outline-2 aria-pressed:outline-foreground",
      )}
      style={style}
    />
  );
}

function LaneRow({
  lane,
  ticks,
  ...rest
}: Omit<TimelineProps, "lanes" | "range"> & {
  readonly lane: BuildLane;
  readonly ticks: readonly Tick[];
}): ReactNode {
  return (
    <div role="row" className="contents">
      <div
        role="rowheader"
        title={lane.title}
        className={cn(
          "flex min-h-8 min-w-0 items-center border-b border-line-faint pr-3 text-caption text-foreground",
          lane.kind === "model" ? "font-mono" : "",
        )}
      >
        <span className="truncate">{lane.title}</span>
      </div>
      <div role="cell" className="relative min-h-8 border-b border-line-faint">
        <Backdrop window={rest.window} ticks={ticks} />
        {lane.marks.map((mark) => (
          <MarkOn key={mark.key} mark={mark} lane={lane} {...rest} />
        ))}
        {lane.kind === "output" ? (
          <span className="absolute inset-y-0 left-2 flex items-center text-badge text-fg-3">
            No build of its own
          </span>
        ) : null}
      </div>
    </div>
  );
}

function Legend(): ReactNode {
  return (
    <ul
      aria-label="What the marks mean"
      className="flex flex-wrap gap-x-4 gap-y-1 text-badge text-fg-3"
    >
      {Object.values(LOOK).map(({ word, look }) => (
        <li key={word} className="flex items-center gap-1.5">
          <span aria-hidden="true" className={cn("relative h-2.5", look, "w-2.5")} />
          {word}
        </li>
      ))}
    </ul>
  );
}

export function BuildTimeline({ lanes, range, ...rest }: TimelineProps): ReactNode {
  const { window, clock } = rest;
  const ticks = ticksOf(window, range, clock.timezone);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="text-caption text-fg-3">
        Times are in {zoneWords(clock.timezone)}. A load that ended just before a build isn’t always
        why it ran: select a build to see which loads it included.
      </p>
      <div className="overflow-x-auto pt-1">
        <div
          role="table"
          aria-label="Loads and builds over time"
          className="grid min-w-[640px] grid-cols-[minmax(140px,220px)_1fr]"
        >
          <div role="presentation" />
          <Axis ticks={ticks} window={window} />
          {lanes.lanes.map((lane) => (
            <LaneRow key={lane.id} lane={lane} ticks={ticks} {...rest} />
          ))}
        </div>
      </div>
      {lanes.hidden === 0 ? null : (
        <p className="text-caption text-fg-3">
          {counted(lanes.hidden, "more connected item")} not drawn here. Focus on one nearer to them
          to see them.
        </p>
      )}
      <Legend />
    </div>
  );
}
