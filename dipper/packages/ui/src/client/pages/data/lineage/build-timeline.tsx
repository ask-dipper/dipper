// Loads, builds, and what reads them on one time axis, for the item picked in Lineage. Selecting a
// build marks the loads it was the first to include, which only its own record can say.
import type { LineageGraph, ModelAttempt } from "@dipper/core/browser";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "../../../../vendor/shadcn/utils.ts";
import { formatAsOf } from "../../../data/as-of.ts";
import type { Clock } from "../../../data/clock.ts";
import { counted } from "../../../data/format.ts";
import { Axis, Backdrop } from "../../../components/time-axis.tsx";
import {
  placeOf,
  ticksOf,
  windowOf,
  type Range,
  type Tick,
  type Window,
} from "../../../data/time-axis.ts";
import {
  buildLanesOf,
  type BuildIndex,
  type BuildKey,
  type BuildLane,
  type LaneKind,
  type Mark,
} from "./builds.ts";
import { tookWords, zoneWords } from "./build-words.ts";

interface Look {
  readonly word: string;
  readonly look: string;
  /** Drawn as long as it took. Others are a point in time. */
  readonly long?: true;
}

const FLAG =
  "before:absolute before:-top-1.5 before:left-1/2 before:-translate-x-1/2 before:border-x-4 before:border-t-[5px] before:border-x-transparent before:border-t-bad";

/** How each mark is drawn and named. Each has a shape of its own, so color isn't its only sign. */
const LOOK: Readonly<Record<Mark["look"], Look>> = {
  load: { word: "Loaded", look: "min-w-2.5 rounded-full bg-info", long: true },
  load_running: {
    word: "Load still going",
    look: "min-w-2.5 rounded-full border-[1.5px] border-dashed border-info bg-card",
    long: true,
  },
  load_failed: { word: "Load failed", look: `min-w-2.5 rounded-full bg-bad ${FLAG}`, long: true },
  load_stopped: {
    word: "Load stopped",
    look: "min-w-2.5 rounded-full border-[1.5px] border-line-strong bg-card",
    long: true,
  },
  built: { word: "Built", look: "min-w-[5px] rounded-mark bg-good", long: true },
  untimed: {
    word: "Built, length unknown",
    look: "w-2.5 rounded-mark border-[1.5px] border-dashed border-good bg-good-bg",
  },
  failed: { word: "Failed", look: `min-w-[5px] rounded-mark bg-bad ${FLAG}`, long: true },
  skipped: { word: "Skipped", look: "w-2.5 rounded-mark border-[1.5px] border-warning bg-card" },
};

interface TimelineProps {
  readonly graph: LineageGraph;
  readonly node: string;
  readonly index: BuildIndex;
  readonly range: Range;
  readonly clock: Clock;
  readonly picked: ModelAttempt | undefined;
  readonly pick: (key: BuildKey) => void;
}

type Drawing = Pick<TimelineProps, "clock" | "picked" | "pick"> & { readonly window: Window };

/** What went wrong sits above the builds, so a retry right after it doesn't cover it. */
const isTrouble = ({ look }: Mark): boolean => look === "failed" || look === "skipped";

function whenWords({ from, to, count, look }: Mark, { timezone, now }: Clock): string {
  const at = (time: number) => formatAsOf(new Date(time).toISOString(), timezone, now);
  if (count > 1) {
    return `${at(from)} to ${at(to)}`;
  }
  return at(look === "load_running" ? from : to);
}

function lookWords({ look, count }: Mark): string {
  const { word } = LOOK[look];
  return count === 1 ? word : `${word}, ${String(count)} times`;
}

const includedWords = (included: number, count: number): string => {
  if (included === 0) {
    return "";
  }
  const some = included === count ? "" : ` ${String(included)} of them`;
  return `,${some} new to the selected build`;
};

function MarkOn({
  mark,
  lane,
  reachable,
  window,
  clock,
  picked,
  pick,
}: Drawing & {
  readonly mark: Mark;
  readonly lane: BuildLane;
  /** Whether Tab stops here. The arrow keys reach the lane's others. */
  readonly reachable: boolean;
}): ReactNode {
  const { look, long } = LOOK[mark.look];
  const left = placeOf(mark.from, window);
  const { attempt } = mark;
  const included = picked?.newLoads.filter(({ run }) => mark.loadRuns.includes(run)).length ?? 0;
  const words = `${lookWords(mark)}, ${whenWords(mark, clock)}`;
  const style = {
    left: `${String(left)}%`,
    ...(long ? { width: `${String(placeOf(mark.to, window) - left)}%` } : {}),
  };
  const place = cn("absolute", isTrouble(mark) ? "top-2 z-10 h-2.5" : "bottom-1.5 h-3.5", look);
  if (attempt === undefined) {
    return (
      <span
        role="img"
        aria-label={`${lane.title}, ${words}${includedWords(included, mark.count)}`}
        title={words}
        className={cn(place, included > 0 ? "outline-2 outline-offset-2 outline-foreground" : "")}
        style={style}
      />
    );
  }
  const took =
    attempt.seconds === undefined || mark.count > 1 ? "" : `, ${tookWords(attempt.seconds)}`;
  return (
    <button
      type="button"
      tabIndex={reachable ? 0 : -1}
      aria-label={`${lane.title}, ${words}${took}`}
      aria-pressed={picked === attempt}
      title={words}
      onClick={() => {
        pick(attempt);
      }}
      className={cn(
        place,
        "outline-offset-2 hover:outline-2 hover:outline-line-strong focus-visible:z-20 aria-pressed:z-20 aria-pressed:outline-2 aria-pressed:outline-foreground",
      )}
      style={style}
    />
  );
}

/** How far each key moves among a lane's builds. */
const STEP: Readonly<Record<string, number>> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  Home: Number.NEGATIVE_INFINITY,
  End: Number.POSITIVE_INFINITY,
};

/** One Tab stop for a lane, at its newest build, and the arrow keys from there. */
function useLaneKeys(marks: readonly Mark[]) {
  const [reached, setReached] = useState<string>();
  const keys = marks.filter(({ attempt }) => attempt !== undefined).map(({ key }) => key);
  const current = reached !== undefined && keys.includes(reached) ? reached : keys.at(-1);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const step = STEP[event.key];
    if (step === undefined || current === undefined) {
      return;
    }
    event.preventDefault();
    const next = Math.min(keys.length - 1, Math.max(0, keys.indexOf(current) + step));
    setReached(keys[next]);
    [...event.currentTarget.querySelectorAll("button")][next]?.focus();
  };
  return { current, onKeyDown };
}

function LaneRow({
  lane,
  ticks,
  ...rest
}: Drawing & {
  readonly lane: BuildLane;
  readonly ticks: readonly Tick[];
}): ReactNode {
  const { current, onKeyDown } = useLaneKeys(lane.marks);
  return (
    <div role="row" className="contents">
      <div
        role="rowheader"
        title={lane.title}
        className={cn(
          "sticky left-0 z-30 flex min-h-9 min-w-0 items-center border-b border-line-faint bg-card pr-3 text-caption text-foreground",
          lane.kind === "output" ? "" : "font-mono",
        )}
      >
        <span className="truncate">{lane.title}</span>
      </div>
      <div
        role="cell"
        onKeyDown={onKeyDown}
        className="relative min-h-9 border-b border-line-faint"
      >
        <Backdrop window={rest.window} ticks={ticks} />
        {lane.marks.map((mark) => (
          <MarkOn
            key={mark.key}
            mark={mark}
            lane={lane}
            reachable={mark.key === current}
            {...rest}
          />
        ))}
        {lane.marks.length === 0 ? (
          <span className="absolute top-1/2 left-1 -translate-y-1/2 bg-card px-1 text-badge text-fg-3">
            {lane.empty}
          </span>
        ) : null}
      </div>
    </div>
  );
}

const KIND_WORD: Readonly<Record<LaneKind, string>> = {
  load: "Loads",
  model: "Tables",
  beside: "Other tables these loads feed",
  output: "What reads them",
};

function Lanes({ lanes, ...rest }: { readonly lanes: readonly BuildLane[] } & LaneRest): ReactNode {
  const kinds = [...Map.groupBy(lanes, ({ kind }) => kind)];
  return kinds.map(([kind, each]) => (
    <div key={kind} role="rowgroup" aria-label={KIND_WORD[kind]} className="contents">
      <p
        aria-hidden="true"
        className="sticky left-0 z-30 col-span-2 w-max bg-card pt-2 pb-0.5 text-badge font-medium text-fg-3"
      >
        {KIND_WORD[kind]}
      </p>
      {each.map((lane) => (
        <LaneRow key={lane.id} lane={lane} {...rest} />
      ))}
    </div>
  ));
}

type LaneRest = Drawing & { readonly ticks: readonly Tick[] };

/** The marks drawn, each with its name. */
function Legend({ lanes }: { readonly lanes: readonly BuildLane[] }): ReactNode {
  const drawn = new Set(lanes.flatMap(({ marks }) => marks.map(({ look }) => look)));
  const shown = Object.entries(LOOK).filter(([look]) => [...drawn].some((each) => each === look));
  return shown.length === 0 ? null : (
    <ul
      aria-label="What the marks mean"
      className="flex flex-wrap gap-x-4 gap-y-1 text-badge text-fg-3"
    >
      {shown.map(([name, { word, look }]) => (
        <li key={name} className="flex items-center gap-1.5">
          <span aria-hidden="true" className={cn("relative h-2.5", look, "w-2.5")} />
          {word}
        </li>
      ))}
    </ul>
  );
}

/** What the lanes leave out, and from when they show everything. */
function notesOf({ answer }: BuildIndex, hidden: number, { now, timezone }: Clock): string[] {
  const last = answer.attempts.at(-1);
  const since = answer.attemptsTruncated ? last?.endedAt : undefined;
  return [
    ...(since === undefined
      ? []
      : [`Builds before ${formatAsOf(since, timezone, now)} are counted but not drawn.`]),
    ...(answer.loadsTruncated ? ["Some loads may be missing here."] : []),
    ...(hidden === 0
      ? []
      : [
          `${counted(hidden, "more connected item")} not drawn here. Focus on one nearer to them to see them.`,
        ]),
  ];
}

/** Marks nearer than this share of the window can't be told apart, so they are drawn as one. */
const NEAR = 0.01;

export function BuildTimeline({
  graph,
  node,
  index,
  range,
  clock,
  picked,
  pick,
}: TimelineProps): ReactNode {
  const window = useMemo(
    () => windowOf(range, Date.parse(index.answer.until)),
    [range, index.answer.until],
  );
  const { lanes, hidden } = useMemo(
    () => buildLanesOf(graph, node, index, (window.to - window.from) * NEAR),
    [graph, node, index, window],
  );
  const scroller = useRef<HTMLDivElement>(null);
  // Where it is wider than its space, it opens on now.
  useEffect(() => {
    if (scroller.current !== null) {
      scroller.current.scrollLeft = scroller.current.scrollWidth;
    }
  }, [window]);
  const ticks = ticksOf(window, range, clock.timezone);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="text-caption text-fg-3">
        Times are in {zoneWords(clock.timezone)}. A load that ended just before a build isn’t always
        why it ran: select a build to see which loads it included.
      </p>
      <div ref={scroller} className="overflow-x-auto pt-1">
        <div
          role="table"
          aria-label="Loads and builds over time"
          className="grid min-w-[640px] grid-cols-[minmax(120px,200px)_1fr] pr-1"
        >
          <div role="presentation" className="sticky left-0 z-30 bg-card" />
          <Axis ticks={ticks} window={window} />
          <Lanes
            lanes={lanes}
            ticks={ticks}
            window={window}
            clock={clock}
            picked={picked}
            pick={pick}
          />
        </div>
      </div>
      {notesOf(index, hidden, clock).map((note) => (
        <p key={note} className="text-caption text-fg-3">
          {note}
        </p>
      ))}
      <Legend lanes={lanes} />
    </div>
  );
}
