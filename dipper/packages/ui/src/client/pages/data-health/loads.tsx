// The Loads card, from one reading of load.list: each load Dagster offers by the name people read,
// with a row for each schedule that starts it (concept/data-stack.md#loading). A developer changes
// how often a schedule runs and starts a row's run here, and loads a load's past days from its
// History dialog; the agent and the CLI do too. Anyone reads why a row's last run failed, and opens
// or closes a connector's group, which stays as they left it while the page is open.
import { ApiError } from "../../api.ts";
import { Problem } from "../../states/problem.tsx";
import type { Failed } from "../../states/loaded.tsx";
import {
  hasCustomTiming,
  placeOfLoad,
  runsAt,
  type LoadList,
  type LoadSchedule,
  type OneLoad,
} from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { useAction } from "../../data/action.ts";
import { errorMessage, listOf, orNone, type HeldLoad } from "../../data/load.ts";
import { HistoryDialog, type HistoryChanges } from "./history-dialog.tsx";
import { useOpenHistory, type HistoryReads } from "./open-history.ts";
import { startsOpen } from "./load-groups.ts";
import { LoadsTable, type GroupToggles } from "./loads-table.tsx";
import { isChecking, useChecks, type Checks } from "./dagster-checks.ts";
import type { PendingEdit, ScheduleEdit } from "./how-often.tsx";
import { rowKey, type LoadEdits } from "./way-cells.tsx";
import type { HealthCommands } from "../../stack-api.ts";
import type { Clock } from "../../data/clock.ts";
import { useScheduleManager, type SaveBatch } from "./manage-schedules.tsx";
import { HealthCard, NOT_SET_UP, Quiet, Ready, RowsSkeleton } from "./parts.tsx";
import { draftRows, usePipeDrafts, type PipeDraftApi } from "./pipe-draft-row.tsx";
import type { RunActions } from "./run-details.tsx";

/** The commands available on the Loads card when the person can make changes. */
export type LoadCommands = HistoryChanges["api"] &
  Pick<
    HealthCommands,
    | "listLoads"
    | "switchSchedule"
    | "addSchedule"
    | "startLoad"
    | "previewSchedules"
    | "applySchedules"
  > &
  PipeDraftApi;

interface LoadChanges extends HistoryChanges {
  readonly api: LoadCommands;
}

interface LoadsCardProps {
  readonly load: HeldLoad<LoadList & { readonly updatedAt: number }>;
  /** Unset until the client's time zone is known. */
  readonly clock: Clock | undefined;
  /** Whether the stack has a Dagster. Unset until the page knows. */
  readonly hasDagster: boolean | undefined;
  /** Unset for someone who may not change schedules or start loads. */
  readonly changes?: LoadChanges | undefined;
  /** What the loads' History buttons and dialogs read, which anyone who sees loads may. */
  readonly history: HistoryReads;
  /** Reads one run, for why a failed last run failed. */
  readonly getRun: RunActions["getRun"];
}

export function LoadsCard(props: LoadsCardProps): ReactNode {
  const { load, clock, hasDagster, changes, history, getRun } = props;
  const { ticks } = history;
  const [said, say] = useState<string>();
  const { edits, problem, refusedBatch, manage } = useChanged(changes, load.change, say);
  const { open, setOpen, opened, refused, reads } = useHistoryOpen(history, changes);
  const drafts = usePipeDrafts(changes?.api);
  const listed = listOf(drafts);
  const groups = useGroupToggles();
  const everyday =
    load.state === "loaded"
      ? load.value.loads.filter((each) => placeOfLoad(each) !== undefined)
      : [];
  const instead = notSetUp(hasDagster, changes !== undefined);
  const manager = useScheduleManager(everyday, changes, say, manage);
  return (
    <HealthCard
      title="Loads"
      aside={manager.button}
      about="What brings data in, and each way it runs. Averages are over the last 20 runs."
    >
      <Failures load={load} refused={[...refusedBatch, ...refused]} />
      <Notes
        problem={problem ?? (drafts.state === "failed" ? draftsFailed(drafts.message) : undefined)}
        said={said}
      />
      <Ready load={load} clock={clock} what="the loads" instead={instead}>
        {(_, zone) =>
          everyday.length === 0 && listed.length === 0 ? (
            <Quiet>No loads can be started here yet.</Quiet>
          ) : (
            <LoadsTable
              loads={everyday}
              clock={zone}
              edits={edits ? { ...edits, manage: manager.open } : undefined}
              history={{ reads, open: setOpen }}
              getRun={getRun}
              groups={groups}
              drafts={draftRows(listed, { api: changes?.api, clock: zone, ticks, notify: say })}
            />
          )
        }
      </Ready>
      {manager.dialog}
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
function useHistoryOpen(history: HistoryReads, changes: LoadChanges | undefined) {
  const [open, setOpen] = useState<OneLoad>();
  const { opened, refused } = useOpenHistory(open, history, changes?.api.extendHistory);
  const reads: HistoryReads = { ...history, open: opened };
  return { open, setOpen, opened, refused, reads };
}

const draftsFailed = (message: string): string => `Couldn’t read the pipes’ drafts: ${message}`;

/** The locations Dagster couldn't load, and the start dates it refused after their dialog closed. */
function Failures({
  load,
  refused,
}: Pick<LoadsCardProps, "load"> & { refused: readonly string[] }) {
  const locations = load.state === "loaded" ? (load.value.failedLocations ?? []) : [];
  const failures = [
    ...locations.map(({ location, message }) => ({ key: location, text: message })),
    ...refused.map((text) => ({ key: text, text })),
  ];
  return failures.map(({ key, text }) => <Problem key={key} text={text} />);
}

/** A change that failed, and a short line on one that worked. */
function Notes({ problem, said }: { problem: string | undefined; said: string | undefined }) {
  return (
    <>
      <Problem text={problem} className="text-label text-bad" />
      {said === undefined ? null : (
        <p role="status" className="text-label text-fg-2">
          {said}
        </p>
      )}
    </>
  );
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

/**
 * One quiet line in place of an error where loads aren't set up. The server's reason is written
 * for whoever runs the stack, so only a developer reads it.
 */
function notSetUp(hasDagster: boolean | undefined, isDeveloper: boolean) {
  return ({ code, message }: Failed): ReactNode => {
    if (code !== NOT_SET_UP) {
      return undefined;
    }
    if (hasDagster === undefined) {
      return <RowsSkeleton label="Loading the loads" />;
    }
    if (!hasDagster) {
      return <Quiet>Loads aren’t connected on this Dipper.</Quiet>;
    }
    const plain = "Loads can’t be shown until whoever hosts this workspace updates its setup.";
    return <Quiet>{isDeveloper ? message : plain}</Quiet>;
  };
}

async function setCadence(
  api: LoadCommands,
  load: string,
  schedule: string,
  cadence: string,
): Promise<OneLoad> {
  const request = { changes: [{ load, schedule, cadence }] };
  const { version } = await api.previewSchedules(request);
  await api.applySchedules(request, version);
  const now = (await api.listLoads()).loads.find((each) => each.name === load);
  if (now === undefined) {
    throw new ApiError("The load is no longer available.");
  }
  return now;
}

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

function active(schedule: LoadSchedule, cadence: string) {
  return (
    schedule.cadence?.current === cadence &&
    !hasCustomTiming(schedule.calendar?.value, Date.now()) &&
    runsAt(cadence, schedule.cron)
  );
}

/** A lost response doesn't tell us whether Dagster applied the change. */
async function writeSchedule(
  api: LoadCommands,
  name: string,
  schedule: LoadSchedule,
  edit: ScheduleEdit,
  keep: Keep,
): Promise<void> {
  let load: OneLoad;
  let failure: ApiError | undefined;
  try {
    load =
      "on" in edit
        ? await api.switchSchedule(name, schedule.name, edit.on)
        : await setCadence(api, name, schedule.name, edit.cadence);
  } catch (error) {
    failure =
      error instanceof ApiError ? error : new ApiError(errorMessage(error), { cause: error });
    load = await verifyWrite(api, name, error);
  }
  keep([load]);
  const result = load.schedules.find((each) => each.name === schedule.name);
  if (result === undefined) {
    throw new ApiError("The schedule is no longer available.");
  }
  const saved = "on" in edit ? result.on === edit.on : active(result, edit.cadence);
  if (!saved) {
    throw failure ?? new ApiError("The schedule didn’t change. Please try again.");
  }
}

type Keep = (loads: readonly OneLoad[]) => void;

/** Shows the loads a save answered with until the page reads them again. */
const keepIn =
  (change: LoadsCardProps["load"]["change"]): Keep =>
  (saved) => {
    const now = new Map(saved.map((load) => [load.name, load]));
    change((list) => ({ ...list, loads: list.loads.map((each) => now.get(each.name) ?? each) }));
  };

/** The changes to schedules, each shown on its rows while Dagster checks it. */
function useScheduleChanges(
  changes: LoadChanges | undefined,
  change: LoadsCardProps["load"]["change"],
  say: (text: string) => void,
) {
  const { checks, check } = useChecks<PendingEdit>();
  if (changes === undefined) {
    return { checks, edits: undefined, saveBatch: () => undefined };
  }
  const { api, started } = changes;
  const keep = keepIn(change);
  const changeSchedule: LoadEdits["changeSchedule"] = async (name, schedule, edit) => {
    const write = async (step: ScheduleEdit) =>
      check(new Map([[rowKey(name, schedule.name), step]]), async () =>
        writeSchedule(api, name, schedule, step, keep),
      );
    if ("on" in edit) {
      await write(edit);
    } else if ((active(schedule, edit.cadence) || (await write(edit))) && !schedule.on) {
      await write({ on: true });
    }
  };
  const addSchedule: LoadEdits["addSchedule"] = (name, first) => {
    const edits = new Map([[rowKey(name, undefined), { cadence: first.cadence }]]);
    void check(edits, async () => {
      const { load, next } = await api.addSchedule(first);
      keep(load === undefined ? [] : [load]);
      say(`Schedule added. ${next}`);
      started();
    });
  };
  const saveBatch: SaveBatch = (plan, save) => {
    const edits = new Map(
      plan.changes.map(({ load, schedule, after }) => [rowKey(load, schedule), { after }]),
    );
    void check(edits, async () => {
      await save();
      // The batch is saved by now, so a failed read here doesn't refuse it.
      keep((await orNone(api.listLoads()))?.loads ?? []);
      say("Schedule changes verified.");
    }).then(started);
  };
  return { checks, edits: { schedules: checks, changeSchedule, addSchedule }, saveBatch };
}

/** Why the batches from Manage schedules were refused, once each, since a batch is one save. */
function batchRefusals(checks: Checks<PendingEdit>): readonly string[] {
  const refused = [...checks.values()].flatMap(({ edit, refused: why }) =>
    "after" in edit && why !== undefined ? [why] : [],
  );
  return [...new Set(refused)];
}

function useChanged(
  changes: LoadChanges | undefined,
  change: LoadsCardProps["load"]["change"],
  say: (text: string) => void,
) {
  const { checks, edits: schedules, saveBatch } = useScheduleChanges(changes, change, say);
  const { busy, problem, run } = useAction({ again: true });
  const [starting, setStarting] = useState<string>();
  const edits: LoadEdits | undefined =
    changes === undefined || schedules === undefined
      ? undefined
      : {
          ...schedules,
          start: (name, schedule) => {
            setStarting(rowKey(name, schedule));
            run(async () => {
              await changes.api.startLoad(name, schedule);
              changes.started();
            });
          },
          starting: busy ? starting : undefined,
        };
  return {
    edits,
    problem,
    refusedBatch: batchRefusals(checks),
    manage: { checking: [...checks.values()].some(isChecking), saveBatch },
  };
}
