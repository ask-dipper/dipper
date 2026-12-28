// What follows once a routine's run is over: a one-off is done, a recurring one that keeps failing
// pauses, and its owner hears of it (concept/routines.md#schedule-and-guardrails).
import { isIntraday, readableCron } from "../schedule/cron.ts";
import { decideRoutinePause, isLimit, skipMessage } from "./decide.ts";
import { routineNotice } from "./notice.ts";
import type { PlainEnd, PreviousRoutineRun, RoutineEnd, RoutineRunner } from "./runner.ts";
import type { RoutineResult, StoredRoutine } from "./schema.ts";
import type { RoutineStore } from "./store.ts";

const RECENT_SUMMARIES = 20;
const PAUSE_HISTORY_LIMIT = 250;

/** Its check's runs come between those of its work, and say nothing of how that went. */
const ownWork = ({ check }: StoredRoutine, limit: number) =>
  ({ limit, workOnly: Boolean(check) }) as const;

/** The newest non-empty summary from this recurring routine's earlier runs. */
export async function lastSummaryOf(
  store: RoutineStore,
  routine: StoredRoutine,
): Promise<PreviousRoutineRun | undefined> {
  if (routine.kind !== "recurring") {
    return undefined;
  }
  for (const run of await store.runs(routine.id, ownWork(routine, RECENT_SUMMARIES))) {
    const summary = run.summary?.trim() ?? "";
    if ((run.outcome === "ran" || run.outcome === "quiet") && summary !== "") {
      return { at: run.at, outcome: run.outcome, summary };
    }
  }
  return undefined;
}

/** What went wrong with a run that never started, as its owner is answered when they asked. */
function refusalOf(end: Finished["end"]): Pick<RoutineResult, "refused"> {
  if (end.outcome === "skipped") {
    return { refused: isLimit(end.reason) ? "forbidden" : "conflict" };
  }
  if ("fatal" in end) {
    return { refused: end.fatal ? "not_found" : "upstream" };
  }
  return {};
}

function resultOf({ at, end }: Finished): RoutineResult {
  return {
    at: at.toISOString(),
    outcome: end.outcome,
    summary: "summary" in end ? end.summary : null,
    error: end.outcome === "skipped" ? (end.error ?? skipMessage(end.reason)) : end.error,
    conversation: end.conversation,
    costUsd: "costUsd" in end ? end.costUsd : null,
    ...refusalOf(end),
  };
}

async function finishOneOff(
  store: RoutineStore,
  routine: StoredRoutine,
  { at, outcome, error }: RoutineResult,
): Promise<void> {
  const change =
    outcome === "ran"
      ? { state: "completed" as const, pausedReason: null }
      : { state: "paused" as const, pausedReason: error ?? "The routine couldn't run." };
  await store.setState(routine.id, { ...change, updatedAt: at }, routine.updatedAt);
}

interface Finished {
  readonly requestId: string;
  readonly at: Date;
  readonly end: RoutineEnd | PlainEnd;
  /** What its chat is reached through, for a routine that has one. */
  readonly runner?: RoutineRunner;
}

/** Gives why it is paused, if it now is. */
async function finishRecurring(
  store: RoutineStore,
  routine: StoredRoutine,
  { requestId, at, end, runner }: Finished,
  run: RoutineResult,
): Promise<string | undefined> {
  const cron = readableCron(routine.schedule ?? "");
  const pause = decideRoutinePause({
    ...{ routine, run, at },
    history: await store.runs(routine.id, ownWork(routine, PAUSE_HISTORY_LIMIT)),
    intraday: cron !== undefined && isIntraday(cron),
    fatal: "fatal" in end && end.fatal,
  });
  if (pause === undefined) {
    return undefined;
  }
  const { reason, postNote } = pause;
  const change = { state: "paused", pausedReason: reason, updatedAt: run.at } as const;
  if (!(await store.setState(routine.id, change, routine.updatedAt))) {
    return undefined;
  }
  if (postNote) {
    const target = { ...routine, conversation: routine.conversation ?? run.conversation };
    await runner?.postNote?.(target, { at, requestId: `${requestId}:paused`, reason });
  }
  return reason;
}

const pausedWords = (error: string | null, reason = ""): string =>
  [error ?? "", `Dipper paused this routine. ${error === reason ? "" : reason}`.trim()]
    .filter((each) => each !== "")
    .join("\n\n");

/** Does what follows from how a run ended, and gives what the run is to keep. */
export async function finishRun(
  store: RoutineStore,
  routine: StoredRoutine,
  finished: Finished,
): Promise<RoutineResult> {
  const run = resultOf(finished);
  let paused: string | undefined;
  try {
    if (routine.kind === "one_off") {
      await finishOneOff(store, routine, run);
    } else {
      paused = await finishRecurring(store, routine, finished, run);
    }
  } finally {
    if (store.inbox !== undefined || store.mail !== undefined) {
      // One without a chat has only Inbox or email to say so in.
      const alone = finished.runner === undefined && paused !== undefined;
      const error = alone ? pausedWords(run.error, paused) : run.error;
      await routineNotice(store, routine, { ...run, error }, finished.requestId);
    }
  }
  return run;
}
