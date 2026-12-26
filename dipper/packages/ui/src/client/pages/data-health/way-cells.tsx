// One way a load runs, as a row's cells in the Loads table after the source's name: how often (with
// the schedule's name when a load has more than one), how its last run went, when it next runs, how
// long the last run took and runs usually take, and for a developer, Run now
// (concept/data-stack.md#loading). A developer changes how often on the row.
import { startsLoad, type LoadSchedule, type OneLoad } from "@dipper/core/browser";
import { PlayIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { inFlight } from "../../data/run-status.ts";
import type { Clock } from "../../data/clock.ts";
import { isChecking, type Checks } from "./dagster-checks.ts";
import { FirstSchedule, type FirstCadence } from "./first-schedule.tsx";
import { HowOften, HowOftenWord, type PendingEdit, type ScheduleEdit } from "./how-often.tsx";
import { LastRun, type Run } from "./last-run.tsx";
import { CELL, NESTED_CELL, NESTED_NUMBER, NUMBER } from "./load-columns.ts";
import { When } from "../../components/as-of-time.tsx";
import type { RunActions } from "./run-details.tsx";
import { Problem } from "../../states/problem.tsx";

/** What a developer does from a row, once they have asked to. */
export interface LoadEdits {
  /** Gives a load its first schedule. Its row shows how that goes. */
  readonly addSchedule: (load: string, first: FirstCadence) => void;
  readonly manage?: ((key: string) => void) | undefined;
  /** The edits Dagster is checking, or refused, by rowKey. */
  readonly schedules: Checks<PendingEdit>;
  readonly changeSchedule: (
    load: string,
    schedule: LoadSchedule,
    edit: ScheduleEdit,
  ) => Promise<void>;
  /** Starts the row's run: its schedule's, or the load's own where it has none. */
  readonly start: (load: string, schedule: string | undefined) => void;
  /** The row whose run is being started, as rowKey names it. */
  readonly starting: string | undefined;
}

/** One way a load runs: one of its schedules, or the load itself where it has none. */
export interface Way {
  readonly title: string;
  readonly schedule: LoadSchedule | undefined;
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

function ScheduleLabel({ show, way }: { readonly show: boolean; readonly way: Way }): ReactNode {
  return show && way.schedule !== undefined ? (
    <span className="text-caption leading-5 text-fg-3">{way.title}</span>
  ) : null;
}

function visibleScheduleDescription(show: boolean, schedule: LoadSchedule | undefined): boolean {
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
        {schedule?.on === true && !startsLoad(schedule, load.schedules) ? (
          <p className="text-caption text-fg-3">Waiting for the refresh to be switched on.</p>
        ) : null}
        {visibleScheduleDescription(showSchedule, schedule) ? (
          <p className="text-caption leading-snug text-fg-3">{schedule?.description}</p>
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
        <LastRun run={lastRun} clock={clock} getRun={getRun} />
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

function Unscheduled({ load, way, edits }: OftenProps): ReactNode {
  const check = edits?.schedules.get(rowKey(load.name, undefined));
  return load.firstSchedule && edits ? (
    <FirstSchedule
      title={load.title}
      target={load.firstSchedule}
      adding={isChecking(check)}
      refused={check?.refused}
      add={(first) => {
        edits.addSchedule(load.name, first);
      }}
    />
  ) : (
    <span className="text-fg-2">{way.title}</span>
  );
}

function Often(props: OftenProps): ReactNode {
  const { load, way, edits } = props;
  const { schedule } = way;
  if (schedule === undefined) {
    return <Unscheduled {...props} />;
  }
  return edits === undefined || schedule.switchable === false ? (
    <HowOftenWord schedule={schedule} />
  ) : (
    <ChangeOften load={load} schedule={schedule} edits={edits} />
  );
}

interface ChangeOftenProps {
  readonly load: OneLoad;
  readonly schedule: LoadSchedule;
  readonly edits: LoadEdits;
}

function ChangeOften({ load, schedule, edits }: ChangeOftenProps): ReactNode {
  const key = rowKey(load.name, schedule.name);
  const { manage } = edits;
  const state = edits.schedules.get(key);
  // The card says why new timing from Manage schedules was refused, once for all its rows.
  const failed =
    state?.refused === undefined || "after" in state.edit
      ? undefined
      : { edit: state.edit, why: state.refused };
  return (
    <>
      <HowOften
        label={`How often ${load.title} ${schedule.title} runs`}
        schedule={schedule}
        advise={load.origin === "library"}
        pending={isChecking(state) ? state?.edit : undefined}
        advanced={
          schedule.calendar && manage
            ? () => {
                manage(key);
              }
            : undefined
        }
        change={async (edit) => edits.changeSchedule(load.name, schedule, edit)}
      />
      {failed === undefined ? null : (
        <div className="whitespace-normal wrap-anywhere text-label leading-5">
          <Problem inline text={failed.why} />{" "}
          <button
            type="button"
            className="font-medium underline underline-offset-2"
            onClick={() => void edits.changeSchedule(load.name, schedule, failed.edit)}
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
        edits.start(load.name, way.schedule?.name);
      }}
      className={cn(
        "-outline-offset-3 inline-flex h-7 items-center gap-1.5 rounded-md px-2 align-top text-caption font-medium whitespace-nowrap",
        "text-fg-2 transition-colors hover:bg-hover hover:text-foreground disabled:text-fg-3 disabled:hover:bg-transparent",
        "",
      )}
    >
      <PlayIcon aria-hidden className="size-3.5 shrink-0" />
      {starting ? "Starting…" : "Run now"}
    </button>
  );
}
