// The Loads card, from one reading of load.list: each load Dagster offers by the name people read,
// with a row for each schedule that starts it (concept/data-stack.md#loading). A developer changes
// how often a schedule runs and starts a row's run here, and loads a load's past days from its
// History dialog; the agent and the CLI do too. Anyone reads why a row's last run failed, and opens
// or closes a connector's group, which stays as they left it while the page is open.
import { ApiError } from "../../api.ts";
import { Problem } from "../../states/problem.tsx";
import { runsAt, type ListedDraft, type LoadList } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { errorMessage, type Load } from "../../data/load.ts";
import { HistoryDialog, type HistoryChanges } from "./history-dialog.tsx";
import { useOpenHistory, type HistoryReads } from "./open-history.ts";
import { startsOpen } from "./load-groups.ts";
import { LoadsTable, type GroupToggles } from "./loads-table.tsx";
import type { ScheduleEdit } from "./how-often.tsx";
import { rowKey, type LoadEdits } from "./way-cells.tsx";
import type { HealthCommands } from "../../stack-api.ts";
import type { Clock } from "../../data/clock.ts";
import { HealthCard, Quiet, Ready } from "./parts.tsx";
import { PipeDraftRow, usePipeDrafts, type PipeDraftApi } from "./pipe-draft-row.tsx";
import type { RunActions } from "./run-details.tsx";

type OneLoad = LoadList["loads"][number];

let loadOrder = 0;

/** Orders poll starts and completed schedule changes, even within the same clock tick. */
export function loadStamp(): number {
  return ++loadOrder;
}

/** The commands available on the Loads card when the person can make changes. */
export type LoadCommands = HistoryChanges["api"] &
  Pick<HealthCommands, "listLoads" | "switchSchedule" | "setCadence" | "startLoad"> &
  PipeDraftApi;

interface LoadChanges extends HistoryChanges {
  readonly api: LoadCommands;
}

/** The code load.list fails with where the stack has no Dagster. */
const NOT_SET_UP = "not_set_up";

interface LoadsCardProps {
  readonly load: Load<LoadList & { readonly beganAt: number }>;
  /** Unset until the client's time zone is known. */
  readonly clock: Clock | undefined;
  /** Unset for someone who may not change schedules or start loads. */
  readonly changes?: LoadChanges | undefined;
  /** What the loads' History buttons and dialogs read, which anyone who sees loads may. */
  readonly history: HistoryReads;
  /** Reads one run, for why a failed last run failed. */
  readonly getRun: RunActions["getRun"];
}

export function LoadsCard(props: LoadsCardProps): ReactNode {
  const { load, clock, changes, history, getRun } = props;
  const beganAt = load.state === "loaded" ? load.value.beganAt : 0;
  const { edits, problem, shown } = useChanged(changes, beganAt);
  const { open, setOpen, opened, reads } = useHistoryOpen(history);
  const drafts = usePipeDrafts(changes?.api);
  const listed = drafts.state === "loaded" ? drafts.value : [];
  const [said, say] = useState<string>();
  const groups = useGroupToggles();
  const draftsFor = (zone: Clock) =>
    changes === undefined
      ? undefined
      : (span: number) => (
          <DraftRows
            {...{ listed, span, notify: say, api: changes.api, clock: zone, ticks: history.ticks }}
          />
        );
  return (
    <HealthCard
      title="Loads"
      about="What brings data in, and each way it runs. Averages are over the last 20 runs."
    >
      <Notes
        problem={problem ?? (drafts.state === "failed" ? draftsFailed(drafts.message) : undefined)}
        said={said}
      />
      <Ready load={load} clock={clock} what="the loads" instead={notConnected}>
        {({ loads }, zone) =>
          loads.length === 0 && listed.length === 0 ? (
            <Quiet>No loads can be started here yet.</Quiet>
          ) : (
            <LoadsTable
              loads={shown(loads)}
              clock={zone}
              edits={edits}
              history={{ reads, open: setOpen }}
              getRun={getRun}
              groups={groups}
              hasDrafts={listed.length > 0}
              drafts={draftsFor(zone)}
            />
          )
        }
      </Ready>
      {open === undefined || opened === undefined || clock === undefined ? null : (
        <HistoryDialog
          load={open}
          reading={opened}
          changes={changes}
          clock={clock}
          close={() => {
            setOpen(undefined);
          }}
        />
      )}
    </HealthCard>
  );
}

/** The load whose History dialog is open, read here for the dialog and its load's button both. */
function useHistoryOpen(history: HistoryReads) {
  const [open, setOpen] = useState<OneLoad>();
  const opened = useOpenHistory(open?.name, history);
  const reads: HistoryReads = { ...history, open: opened };
  return { open, setOpen, opened, reads };
}

const draftsFailed = (message: string): string => `Couldn’t read the pipes’ drafts: ${message}`;

/** A change that failed, and a short line on one that worked. */
function Notes({ problem, said }: { problem: string | undefined; said: string | undefined }) {
  return (
    <>
      <Problem text={problem} className="text-[13px] text-bad" />
      {said === undefined ? null : (
        <p role="status" className="text-[13px] text-fg-2">
          {said}
        </p>
      )}
    </>
  );
}

interface DraftRowsProps {
  readonly listed: readonly ListedDraft[];
  readonly api: PipeDraftApi;
  readonly clock: Clock;
  readonly span: number;
  readonly ticks: number;
  readonly notify: (text: string) => void;
}

function DraftRows({ listed, ...rest }: DraftRowsProps): ReactNode {
  return listed.map((draft) => <PipeDraftRow key={draft.name} draft={draft} {...rest} />);
}

/** Groups open where one of their loads last failed, until the person opens or closes them. */
function useGroupToggles(): GroupToggles {
  const [chosen, setChosen] = useState<ReadonlyMap<string, boolean>>(new Map());
  const isOpen: GroupToggles["isOpen"] = (group) => chosen.get(group.id) ?? startsOpen(group);
  return {
    isOpen,
    toggle: (group) => {
      setChosen((now) => new Map([...now, [group.id, !isOpen(group)]]));
    },
  };
}

/** Where the stack has no Dagster, one quiet line stands in for the error. */
const notConnected = (code: string | undefined): ReactNode =>
  code === NOT_SET_UP ? <Quiet>Loads aren’t connected on this Dipper.</Quiet> : undefined;

interface ChangedLoad {
  readonly load: OneLoad;
  readonly changedAt: number;
}

type Schedule = OneLoad["schedules"][number];

async function verifyWrite(api: LoadCommands, name: string, error: unknown): Promise<OneLoad> {
  let list: LoadList;
  try {
    list = await api.listLoads();
  } catch (readError) {
    throw new ApiError(
      `${errorMessage(error)} Couldn’t verify the schedule: ${errorMessage(readError)}`,
      { cause: readError },
    );
  }
  const load = list.loads.find((each) => each.name === name);
  if (load === undefined) {
    throw error;
  }
  return load;
}

function active(schedule: Schedule, cadence: string) {
  return schedule.cadence?.current === cadence && runsAt(cadence, schedule.cron);
}

function switched(load: OneLoad, schedule: Schedule, on: boolean) {
  return (
    schedule.on === on &&
    (schedule.role === undefined ||
      load.schedules.every((each) => each.role === undefined || each.on === on))
  );
}

/** A lost response doesn't tell us whether Dagster applied the change. */
async function writeSchedule(
  api: LoadCommands,
  name: string,
  schedule: Schedule,
  edit: ScheduleEdit,
  keep: (load: OneLoad) => void,
): Promise<void> {
  let load: OneLoad;
  let failure: ApiError | undefined;
  try {
    load =
      "on" in edit
        ? await api.switchSchedule(name, schedule.name, edit.on)
        : await api.setCadence(name, schedule.name, edit.cadence);
  } catch (error) {
    failure =
      error instanceof ApiError ? error : new ApiError(errorMessage(error), { cause: error });
    load = await verifyWrite(api, name, error);
  }
  keep(load);
  const result = load.schedules.find((each) => each.name === schedule.name);
  if (result === undefined) {
    throw new ApiError("The schedule is no longer available.");
  }
  const saved = "on" in edit ? switched(load, result, edit.on) : active(result, edit.cadence);
  if (!saved) {
    throw failure ?? new ApiError("The schedule didn’t change. Please try again.");
  }
}

function clearSchedule(key: string) {
  return (now: LoadEdits["schedules"]) => {
    const next = new Map(now);
    next.delete(key);
    return next;
  };
}

/** Keep a successful write until a read that started after it comes back. */
function useChanged(changes: LoadChanges | undefined, beganAt: number) {
  const [changed, setChanged] = useState<ReadonlyMap<string, ChangedLoad>>(new Map());
  const [problem, setProblem] = useState<string>();
  const [starting, setStarting] = useState<string>();
  const [schedules, setSchedules] = useState<LoadEdits["schedules"]>(new Map());
  const keep = (load: OneLoad) => {
    const changedAt = loadStamp();
    setChanged((now) => new Map([...now, [load.name, { load, changedAt }]]));
  };
  const edits: LoadEdits | undefined =
    changes === undefined
      ? undefined
      : {
          schedules,
          changeSchedule: async (name, schedule, edit) => {
            const key = rowKey(name, schedule.name);
            setSchedules((now) => new Map(now).set(key, { edit }));
            let step = edit;
            try {
              if ("cadence" in edit) {
                if (!active(schedule, edit.cadence)) {
                  await writeSchedule(changes.api, name, schedule, edit, keep);
                }
                if (!schedule.on) {
                  step = { on: true };
                }
              }
              if ("on" in step) {
                await writeSchedule(changes.api, name, schedule, step, keep);
              }
              setSchedules(clearSchedule(key));
            } catch (error) {
              setSchedules((now) =>
                new Map(now).set(key, { edit: step, error: errorMessage(error) }),
              );
            }
          },
          start: async (name, schedule) => {
            setProblem(undefined);
            setStarting(rowKey(name, schedule));
            try {
              await changes.api.startLoad(name, schedule);
              changes.started();
            } catch (error) {
              setProblem(errorMessage(error));
            } finally {
              setStarting(undefined);
            }
          },
          starting,
        };
  const shown = (loads: readonly OneLoad[]) =>
    loads.map((each) => {
      const saved = changed.get(each.name);
      return saved !== undefined && saved.changedAt >= beganAt ? saved.load : each;
    });
  return { edits, problem, shown };
}
