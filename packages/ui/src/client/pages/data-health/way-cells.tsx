// One way a load runs, as a row's cells in the Loads table after the source's name: how often (with
// the schedule's name when a load has more than one), how its last run went, when it next runs, how
// long the last run took and runs usually take, and for a developer, Run now
// (concept/data-stack.md#loading). A developer changes how often on the row.
import type { LoadList } from "@dipper/core/browser";
import { PlayIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { inFlight } from "../../data/run-status.ts";
import type { Clock } from "../../data/clock.ts";
import { HowOften, HowOftenWord, type ScheduleEdit } from "./how-often.tsx";
import { LastRun, type Run } from "./last-run.tsx";
import { CELL, NESTED_CELL, NESTED_NUMBER, NUMBER } from "./load-columns.ts";
import { When } from "./parts.tsx";
import type { RunActions } from "./run-details.tsx";

type OneLoad = LoadList["loads"][number];
type OneSchedule = OneLoad["schedules"][number];

/** What a developer does from a row, once they have asked to. */
export interface LoadEdits {
  readonly schedules: ReadonlyMap<string, { readonly edit: ScheduleEdit; readonly error?: string }>;
  readonly changeSchedule: (
    load: string,
    schedule: OneSchedule,
    edit: ScheduleEdit,
  ) => Promise<void>;
  /** Starts the row's run: its schedule's, or the load's own where it has none. */
  readonly start: (load: string, schedule: string | undefined) => Promise<void>;
  /** The row whose run is being started, as rowKey names it. */
  readonly starting: string | undefined;
}

/** One way a load runs: one of its schedules, or the load itself where it has none. */
export interface Way {
  readonly title: string;
  readonly schedule: OneSchedule | undefined;
  readonly lastRun: Run | undefined;
  readonly usualSeconds: number | undefined;
}

export const rowKey = (load: string, schedule: string | undefined): string =>
  `${load} ${schedule ?? ""}`;

/** What starts a load that has no schedule, in words. */
function unscheduled(load: OneLoad): string {
  const on = (load.sensors ?? []).filter((sensor) => sensor.on).map(({ title }) => title);
  return on.length === 0 ? "Not scheduled" : on.join(", ");
}

export function waysOf(load: OneLoad): readonly Way[] {
  if (load.schedules.length === 0) {
    return [
      {
        title: unscheduled(load),
        schedule: undefined,
        lastRun: load.lastRun,
        usualSeconds: load.usualSeconds,
      },
    ];
  }
  return load.schedules.map((schedule) => ({
    title: schedule.title,
    schedule,
    lastRun: schedule.lastRun,
    usualSeconds: schedule.usualSeconds,
  }));
}

/** Compact tabular duration for the Loads card: "18s", "1m 38s", "17m", "1h 12m". */
export function compactDuration(ms: number): string {
  const seconds = Math.round(Math.max(0, ms) / 1000);
  if (seconds < 1) {
    return "< 1s";
  }
  if (seconds < 60) {
    return `${String(seconds)}s`;
  }
  const minutes = Math.floor(seconds / 60);
  const restSeconds = seconds % 60;
  if (minutes < 60) {
    return restSeconds === 0
      ? `${String(minutes)}m`
      : `${String(minutes)}m ${String(restSeconds)}s`;
  }
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  return restMinutes === 0 ? `${String(hours)}h` : `${String(hours)}h ${String(restMinutes)}m`;
}

/** How long a run that has ended took, in milliseconds. */
export function tookMs(run: Run | undefined): number | undefined {
  if (run?.startedAt === undefined || run.endedAt === undefined) {
    return undefined;
  }
  return Date.parse(run.endedAt) - Date.parse(run.startedAt);
}

const Dash = (): ReactNode => (
  <span aria-label="None" className="text-fg-3">
    –
  </span>
);

interface WayCellsProps {
  readonly load: OneLoad;
  readonly way: Way;
  readonly showSchedule: boolean;
  readonly nested: boolean;
  readonly clock: Clock;
  readonly edits: LoadEdits | undefined;
  readonly getRun: RunActions["getRun"];
}

function DurationText({ ms }: { readonly ms: number | undefined }): ReactNode {
  return ms === undefined ? <Dash /> : compactDuration(ms);
}

function LastRunCell({
  run,
  clock,
  getRun,
}: {
  readonly run: Run | undefined;
  readonly clock: Clock;
  readonly getRun: RunActions["getRun"];
}): ReactNode {
  return run === undefined ? (
    <span className="text-fg-3">Not run yet</span>
  ) : (
    <LastRun run={run} clock={clock} getRun={getRun} />
  );
}

function ScheduleLabel({ show, way }: { readonly show: boolean; readonly way: Way }): ReactNode {
  return show && way.schedule !== undefined ? (
    <span className="text-[12px] leading-5 text-fg-3">{way.title}</span>
  ) : null;
}

function visibleScheduleDescription(show: boolean, schedule: OneSchedule | undefined): boolean {
  return (
    show &&
    schedule?.role !== undefined &&
    schedule.description !== undefined &&
    schedule.description.trim() !== ""
  );
}

function ScheduleCell({
  load,
  way,
  showSchedule,
  cellClass,
  edits,
}: {
  readonly load: OneLoad;
  readonly way: Way;
  readonly showSchedule: boolean;
  readonly cellClass: string;
  readonly edits: LoadEdits | undefined;
}): ReactNode {
  const { schedule } = way;
  return (
    <td className={cn(cellClass, "whitespace-normal")}>
      <div className="flex min-w-0 flex-col gap-0.5" title={schedule?.description}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <Often load={load} way={way} edits={edits} />
          <ScheduleLabel show={showSchedule} way={way} />
        </div>
        {visibleScheduleDescription(showSchedule, schedule) ? (
          <p className="text-[12px] leading-snug text-fg-3">{schedule?.description}</p>
        ) : null}
      </div>
    </td>
  );
}

export function WayCells(props: WayCellsProps): ReactNode {
  const { load, way, showSchedule, nested, clock, edits, getRun } = props;
  const { schedule, lastRun } = way;
  const next = schedule?.on === true ? schedule.nextRunAt : undefined;
  const cell = nested ? NESTED_CELL : CELL;
  const number = nested ? NESTED_NUMBER : NUMBER;
  const usualMs = way.usualSeconds === undefined ? undefined : way.usualSeconds * 1000;
  return (
    <>
      <ScheduleCell
        load={load}
        way={way}
        showSchedule={showSchedule}
        cellClass={cell}
        edits={edits}
      />
      <td className={cell}>
        <LastRunCell run={lastRun} clock={clock} getRun={getRun} />
      </td>
      <td className={cn(cell, "text-foreground")}>
        {next === undefined ? <Dash /> : <When at={next} clock={clock} />}
      </td>
      <td className={cn(number, "text-foreground")}>
        <DurationText ms={tookMs(lastRun)} />
      </td>
      <td className={cn(number, "text-fg-2")}>
        <DurationText ms={usualMs} />
      </td>
      {edits === undefined ? null : (
        <td className={cn(nested ? "py-2" : "py-2.5", "text-right align-top leading-7")}>
          <RunNow load={load} way={way} edits={edits} />
        </td>
      )}
    </>
  );
}

interface OftenProps {
  readonly load: OneLoad;
  readonly way: Way;
  readonly edits: LoadEdits | undefined;
}

function AuditStatus({
  load,
  schedule,
  refreshOn,
  edits,
}: {
  readonly load: OneLoad;
  readonly schedule: OneSchedule;
  readonly refreshOn: boolean;
  readonly edits: LoadEdits | undefined;
}): ReactNode {
  const saving = edits?.schedules.get(rowKey(load.name, schedule.name));
  const status = (
    <span className={schedule.on ? "text-foreground" : "text-fg-3"}>
      {schedule.on ? schedule.when : "Off"}
    </span>
  );
  if (schedule.on === refreshOn || edits === undefined) {
    return status;
  }
  return (
    <span className="inline-flex items-center gap-2">
      {status}
      <button
        type="button"
        disabled={saving !== undefined && saving.error === undefined}
        aria-label={`Sync ${load.title} ${schedule.title}`}
        onClick={() => {
          void edits.changeSchedule(load.name, schedule, { on: refreshOn });
        }}
        className={cn(
          "rounded border border-border-strong px-1.5 py-0.5 text-[12.5px] font-medium text-fg-2 transition-colors hover:bg-hover hover:text-foreground",
          "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
        )}
      >
        Sync
      </button>
    </span>
  );
}

function Often({ load, way, edits }: OftenProps): ReactNode {
  const { schedule } = way;
  if (schedule === undefined) {
    return <span className="text-fg-2">{way.title}</span>;
  }
  const pairedRefresh =
    schedule.role === "daily_audit" || schedule.role === "weekly_audit"
      ? load.schedules.find((each) => each.role === "refresh")
      : undefined;
  const state = edits?.schedules.get(rowKey(load.name, schedule.name));
  const picker = () => {
    if (pairedRefresh !== undefined) {
      return (
        <AuditStatus load={load} schedule={schedule} refreshOn={pairedRefresh.on} edits={edits} />
      );
    }
    if (edits === undefined) {
      return <HowOftenWord schedule={schedule} />;
    }
    return (
      <HowOften
        label={`How often ${load.title} ${schedule.title} runs`}
        schedule={schedule}
        advise={load.origin === "library"}
        pending={state?.error === undefined ? state?.edit : undefined}
        change={async (edit) => edits.changeSchedule(load.name, schedule, edit)}
      />
    );
  };
  return (
    <>
      {picker()}
      {state?.error === undefined || edits === undefined ? null : (
        <div className="whitespace-normal wrap-anywhere text-[13px] leading-5">
          <span role="alert" className="text-bad">
            {state.error}
          </span>{" "}
          <button
            type="button"
            className="font-medium underline underline-offset-2"
            onClick={() => void edits.changeSchedule(load.name, schedule, state.edit)}
          >
            Retry
          </button>
        </div>
      )}
    </>
  );
}

interface RunNowProps {
  readonly load: OneLoad;
  readonly way: Way;
  readonly edits: LoadEdits;
}

/** Starts this row's run. It waits while one of the row's runs is queued or running. */
export function RunNow({ load, way, edits }: RunNowProps): ReactNode {
  const key = rowKey(load.name, way.schedule?.name);
  const starting = edits.starting === key;
  const what = way.schedule === undefined ? load.title : `${load.title} ${way.schedule.title}`;
  return (
    <button
      type="button"
      aria-label={`Run ${what} now`}
      disabled={edits.starting !== undefined || inFlight(way.lastRun?.status)}
      onClick={() => {
        void edits.start(load.name, way.schedule?.name);
      }}
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-md px-2 align-top text-[12.5px] font-medium whitespace-nowrap",
        "text-fg-2 transition-colors hover:bg-hover hover:text-foreground disabled:text-fg-3 disabled:hover:bg-transparent",
        "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
      )}
    >
      <PlayIcon aria-hidden className="size-3.5 shrink-0" />
      {starting ? "Starting…" : "Run now"}
    </button>
  );
}
