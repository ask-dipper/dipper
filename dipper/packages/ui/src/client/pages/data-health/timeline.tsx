// The Runs card: every run of the last hours or days on one timeline, a lane for each job, each
// run a bar as long as it took and colored by how it went, with what is running and waiting now
// said in words above it (concept/interface.md#data-health-page). Selecting a run opens its details.
import { loadTitle, type LoadList, type RunHistory } from "@dipper/core/browser";
import { useEffect, useState, type ReactNode } from "react";
import { Popover, PopoverAnchor, PopoverContent } from "../../../vendor/shadcn/popover.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { Segmented } from "../../components/segmented.tsx";
import type { Load } from "../../data/load.ts";
import type { Clock } from "../../data/clock.ts";
import { HealthCard, NOT_SET_UP, Quiet, Ready } from "./parts.tsx";
import { RunDetails, type RunActions } from "./run-details.tsx";
import { InFlight } from "./timeline-in-flight.tsx";
import { LaneRow } from "./timeline-lane.tsx";
import {
  lanesOf,
  placeOf,
  RANGES,
  ticksOf,
  windowOf,
  type PastRun,
  type Range,
  type Tick,
  type Window,
} from "./timeline-model.ts";

interface RunsCardProps {
  readonly history: Load<RunHistory>;
  /** The loads, for their names and next runs. Empty until they load. */
  readonly loads: LoadList["loads"];
  readonly clock: Clock | undefined;
  readonly range: Range;
  readonly setRange: (range: Range) => void;
  readonly actions: RunActions;
}

/** How far back to look, as a row of choices. */
function RangeChoice({ range, setRange }: Pick<RunsCardProps, "range" | "setRange">): ReactNode {
  return (
    <Segmented
      look="range"
      label="How far back the timeline looks"
      choices={RANGES.map((each) => ({ value: each.key, label: each.word }))}
      value={range.key}
      onChange={(key) => {
        const next = RANGES.find((each) => each.key === key);
        if (next !== undefined) {
          setRange(next);
        }
      }}
    />
  );
}

const LEGEND: readonly (readonly [string, string])[] = [
  ["Succeeded", "bg-good"],
  ["Failed", "bg-bad"],
  ["Running", "bg-info"],
  ["Canceled", "bg-neutral"],
  ["Building models", "border border-fg-3 bg-fg-3/30"],
  ["Waiting its turn", "border border-dashed border-line-strong bg-neutral-bg"],
  ["Next scheduled run", "w-1.5 border-[1.5px] border-dashed border-fg-3"],
];

function Legend(): ReactNode {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-caption text-fg-3">
      {LEGEND.map(([word, look]) => (
        <li key={word} className="flex items-center gap-1.5">
          <span aria-hidden="true" className={cn("h-2.5 w-3.5 rounded-mark", look)} />
          {word}
        </li>
      ))}
    </ul>
  );
}

/** The run whose details are open, and the control they open beside. */
interface Selected {
  readonly run: PastRun;
  readonly key: string;
  readonly title: string;
  readonly anchor: HTMLElement;
}

/** How near now, across the window, a tick's label would run into "Now". */
const TOO_NEAR_NOW = 4;

/** The hours along the top of the timeline, and where now is. */
function Axis({ ticks, window }: { readonly ticks: readonly Tick[]; readonly window: Window }) {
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

interface DetailsProps {
  readonly selected: Selected;
  /** The newest reading of the selected run, so its details follow it as it ends. */
  readonly run: PastRun | undefined;
  readonly clock: Clock;
  readonly actions: RunActions;
}

/** The selected run's details, opened beside its bar. */
function Details({ selected, run, clock, actions }: DetailsProps): ReactNode {
  return (
    <>
      <PopoverAnchor virtualRef={{ current: selected.anchor }} />
      <PopoverContent
        align="start"
        className="max-h-(--radix-popover-content-available-height) w-80 overflow-y-auto"
        aria-label={`${selected.title} run`}
        onCloseAutoFocus={(event) => {
          if (
            selected.anchor.isConnected &&
            selected.anchor.ownerDocument.activeElement === selected.anchor.ownerDocument.body
          ) {
            event.preventDefault();
            selected.anchor.focus({ preventScroll: true });
          }
        }}
      >
        <RunDetails
          title={selected.title}
          run={run ?? selected.run}
          clock={clock}
          actions={actions}
        />
      </PopoverContent>
    </>
  );
}

interface TimelineProps extends Pick<RunsCardProps, "loads" | "range" | "actions"> {
  readonly runs: readonly PastRun[];
  readonly clock: Clock;
}

function useSelection() {
  const [selected, setSelected] = useState<Selected>();
  useEffect(() => {
    if (selected === undefined) {
      return;
    }
    const { anchor } = selected;
    const isGone = () => {
      if (!anchor.isConnected) {
        setSelected((current) => (current === selected ? undefined : current));
      }
    };
    const observer = new MutationObserver(isGone);
    observer.observe(anchor.ownerDocument.body, { childList: true, subtree: true });
    queueMicrotask(isGone);
    return () => {
      observer.disconnect();
    };
  }, [selected]);
  return [selected, setSelected] as const;
}

function Timeline({ runs, loads, clock, range, actions }: TimelineProps): ReactNode {
  const [selected, setSelected] = useSelection();
  const window = windowOf(range, clock.now.getTime());
  const lanes = lanesOf(runs, loads, window);
  const ticks = ticksOf(window, range, clock.timezone);
  if (lanes.length === 0) {
    return <Quiet>Nothing ran in the last {range.word}.</Quiet>;
  }
  const titleOf = (job: string) => loads.find(({ name }) => name === job)?.title ?? loadTitle(job);
  const current = runs.find(({ id }) => id === selected?.run.id);
  return (
    <Popover
      open={selected !== undefined}
      onOpenChange={(open) => {
        if (!open) {
          setSelected(undefined);
        }
      }}
    >
      <InFlight
        runs={runs}
        titleOf={titleOf}
        now={window.now}
        select={(run, anchor) => {
          setSelected({ run, key: run.id, title: titleOf(run.job), anchor });
        }}
      />
      <div className="overflow-x-auto">
        <div
          role="table"
          aria-label="Runs by job"
          className="grid min-w-[680px] grid-cols-[minmax(140px,220px)_1fr] text-body"
        >
          <div role="presentation" />
          <Axis ticks={ticks} window={window} />
          {lanes.map((lane) => (
            <div key={lane.job} role="row" className="contents">
              <LaneRow
                lane={lane}
                window={window}
                ticks={ticks}
                clock={clock}
                selected={selected?.key}
                select={(bar, of, anchor) => {
                  setSelected({ run: bar.run, key: bar.key, title: of.title, anchor });
                }}
              />
            </div>
          ))}
        </div>
      </div>
      {selected === undefined ? null : (
        <Details selected={selected} run={current} clock={clock} actions={actions} />
      )}
    </Popover>
  );
}

export function RunsCard(props: RunsCardProps): ReactNode {
  const { history, loads, clock, range, setRange } = props;
  if (history.state === "failed" && history.code === NOT_SET_UP) {
    return null;
  }
  return (
    <HealthCard
      title="Runs"
      about={`Every run of the last ${range.word}, as long as it took. Select a run for its details.`}
      aside={<RangeChoice range={range} setRange={setRange} />}
    >
      <Ready load={history} clock={clock} what="the runs">
        {({ runs, truncated }, zone) => (
          <>
            <Timeline
              key={range.key}
              runs={runs}
              loads={loads}
              clock={zone}
              range={range}
              actions={props.actions}
            />
            <Legend />
            {truncated ? (
              <p className="text-caption text-fg-3">
                Only the newest 500 runs are shown. Pick a shorter time to see them all.
              </p>
            ) : null}
          </>
        )}
      </Ready>
    </HealthCard>
  );
}
