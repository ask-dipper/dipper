// The Loads card, from one reading of load.list: each load Dagster offers by the name people read,
// with a row for each schedule that starts it (concept/data-stack.md#loading). A developer changes
// how often a schedule runs and starts a row's run here, and loads a load's past days from its
// History dialog; the agent and the CLI do too. Anyone reads why a row's last run failed, and opens
// or closes a connector's group, which stays as they left it while the page is open.
import { MessageCircleIcon } from "lucide-react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { usePageChat } from "../../page-chat.ts";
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
import { errorMessage, listOf, type HeldLoad } from "../../data/load.ts";
import { HistoryDialog, type HistoryChanges } from "./history-dialog.tsx";
import { useOpenHistory, type HistoryReads } from "./open-history.ts";
import { entryId, startsOpen } from "./load-groups.ts";
import { LoadsTable, type GroupToggles } from "./loads-table.tsx";
import { useChecks } from "./dagster-checks.ts";
import type { ScheduleEdit } from "./how-often.tsx";
import { rowKey, type LoadEdits } from "./way-cells.tsx";
import type { HealthCommands } from "../../stack-api.ts";
import type { Clock } from "../../data/clock.ts";
import { HealthCard, NOT_SET_UP, Quiet, Ready, RowsSkeleton } from "./parts.tsx";
import { draftRows, usePipeDrafts, type PipeDraftApi } from "./pipe-draft-row.tsx";
import type { RunActions } from "./run-details.tsx";
import { useWording } from "../../wording/level.tsx";
import { DATA_HEALTH } from "../../wording/data-health.ts";

/** The commands available on the Loads card when the person can make changes. */
export type LoadCommands = HistoryChanges["api"] &
  Pick<
    HealthCommands,
    | "listLoads"
    | "switchSchedule"
    | "addSchedule"
    | "startLoad"
    | "checkProject"
    | "publishProject"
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

function CustomSchedule({ loads }: { readonly loads: readonly OneLoad[] }): ReactNode {
  const askAbout = usePageChat()?.askAbout;
  if (
    !askAbout ||
    !loads.some((load) =>
      load.schedules.some((row) => row.calendar !== undefined && row.switchable !== false),
    )
  ) {
    return null;
  }
  return (
    <Button
      size="sm"
      variant="outline"
      title="Open chat to customize load schedules"
      onClick={() => {
        askAbout({ draft: "Help me customize my load schedules: " });
      }}
    >
      <MessageCircleIcon aria-hidden /> Custom schedule
    </Button>
  );
}

export function LoadsCard(props: LoadsCardProps): ReactNode {
  const words = useWording(DATA_HEALTH);
  const { load, clock, hasDagster, changes, history, getRun } = props;
  const { ticks } = history;
  const [said, say] = useState<string>();
  const { edits, problem } = useChanged(changes, load.change, say);
  const { open, setOpen, opened, refused, reads } = useHistoryOpen(history, changes);
  const drafts = usePipeDrafts(changes?.api);
  const listed = listOf(drafts);
  const groups = useGroupToggles();
  const everyday =
    load.state === "loaded"
      ? load.value.loads.filter((each) => placeOfLoad(each) !== undefined)
      : [];
  const instead = notSetUp(hasDagster, changes !== undefined);
  return (
    <HealthCard
      title="Loads"
      aside={edits ? <CustomSchedule loads={everyday} /> : null}
      about="What brings data in, and each way it runs. Averages are over the last 20 runs."
    >
      <Failures load={load} refused={refused} />
      <Notes
        problem={
          problem ??
          (drafts.state === "failed" ? words("draftsFailed", { why: drafts.message }) : undefined)
        }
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
              edits={edits}
              history={{ reads, open: setOpen }}
              getRun={getRun}
              groups={groups}
              drafts={draftRows(listed, { api: changes?.api, clock: zone, ticks, notify: say })}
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
function useHistoryOpen(history: HistoryReads, changes: LoadChanges | undefined) {
  const [open, setOpen] = useState<OneLoad>();
  const { opened, refused } = useOpenHistory(open, history, changes?.api.extendHistory);
  const reads: HistoryReads = { ...history, open: opened };
  return { open, setOpen, opened, refused, reads };
}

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

/** Groups open where one of their loads last failed, and sources start closed, until the person opens or closes them. */
function useGroupToggles(): GroupToggles {
  const [chosen, setChosen] = useState<ReadonlyMap<string, boolean>>(new Map());
  const isOpen: GroupToggles["isOpen"] = (entry) => chosen.get(entryId(entry)) ?? startsOpen(entry);
  return {
    isOpen,
    toggle: (entry) => {
      setChosen((now) => new Map([...now, [entryId(entry), !isOpen(entry)]]));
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
  keep(load);
  const result = load.schedules.find((each) => each.name === schedule.name);
  if (result === undefined) {
    throw new ApiError("The schedule is no longer available.");
  }
  const saved = "on" in edit ? result.on === edit.on : active(result, edit.cadence);
  if (!saved) {
    throw failure ?? new ApiError("The schedule didn’t change. Please try again.");
  }
}

type Keep = (load: OneLoad) => void;

/** The changes to schedules, each shown on its rows while Dagster checks it. */
function useScheduleChanges(
  changes: LoadChanges | undefined,
  change: LoadsCardProps["load"]["change"],
  say: (text: string) => void,
) {
  const { checks, check } = useChecks<ScheduleEdit>();
  if (changes === undefined) {
    return undefined;
  }
  const { api, started } = changes;
  const keep: Keep = (saved) => {
    change((list) => ({
      ...list,
      loads: list.loads.map((each) => (each.name === saved.name ? saved : each)),
    }));
  };
  const changeSchedule: LoadEdits["changeSchedule"] = async (name, schedule, edit) => {
    const write = async (step: ScheduleEdit) =>
      check(rowKey(name, schedule.name), step, async () =>
        writeSchedule(api, name, schedule, step, keep),
      );
    if ("on" in edit) {
      await write(edit);
    } else if ((active(schedule, edit.cadence) || (await write(edit))) && !schedule.on) {
      await write({ on: true });
    }
  };
  const addSchedule: LoadEdits["addSchedule"] = (name, first) => {
    void check(rowKey(name, undefined), { cadence: first.cadence }, async () => {
      const { load, next } = await api.addSchedule(first);
      if (load !== undefined) {
        keep(load);
      }
      say(`Schedule added. ${next}`);
      started();
    });
  };
  return { schedules: checks, changeSchedule, addSchedule };
}

function useChanged(
  changes: LoadChanges | undefined,
  change: LoadsCardProps["load"]["change"],
  say: (text: string) => void,
) {
  const words = useWording(DATA_HEALTH);
  const schedules = useScheduleChanges(changes, change, say);
  const { busy, problem, run } = useAction({ again: true });
  const [starting, setStarting] = useState<string>();
  const edits: LoadEdits | undefined =
    changes === undefined || schedules === undefined
      ? undefined
      : {
          ...schedules,
          checkProject: async (commit) => {
            await changes.api.checkProject(commit);
            say(words("checkRequested", { commit: commit.slice(0, 12) }));
            changes.started();
          },
          publishProject: async (commit, check) => {
            const { buildProblem } = await changes.api.publishProject(commit, check);
            say(
              `${words("projectLive", { commit: commit.slice(0, 12) })} ${buildProblem ?? words("buildRequested")}`,
            );
            changes.started();
          },
          start: (name, schedule) => {
            setStarting(rowKey(name, schedule));
            run(async () => {
              await changes.api.startLoad(name, schedule);
              changes.started();
            });
          },
          starting: busy ? starting : undefined,
        };
  return { edits, problem };
}
