// What a routine's job is, whether it runs in a chat (task.ts) or not (plain.ts): who may run it,
// when it is too late to, the command it runs first, and what it leaves behind.
import type { Commands, Context } from "../command.ts";
import {
  FUNCTIONS,
  QUICK_MS,
  runCommandOnce,
  runFunction,
  type CommandParts,
  type Finished,
} from "../functions/background.ts";
import { effectId, forWork } from "../jobs/activity.ts";
import {
  inputOf,
  Refused,
  type Again,
  type JobAnswer,
  type JobCall,
  type Want,
} from "../jobs/run.ts";
import { routineAction } from "./calls.ts";
import { originOf } from "./history.ts";
import { reportOf } from "./report.ts";
import {
  callOf,
  PLAIN_JOB,
  ROUTINE_JOB,
  RoutineWork,
  usesAi,
  type Routine,
  type RoutineResult,
  type StoredRoutine,
  type TaskCall,
} from "./schema.ts";
import type { RoutineStore } from "./store.ts";

/** What a run of the routine's own work that starts now is told. */
export const workOf = (
  { id, runAt }: Pick<StoredRoutine, "id" | "runAt">,
  at: Date,
): RoutineWork => ({
  ...{ routine: id, at: at.toISOString() },
  ...(runAt === null ? {} : { runAt }),
});

/** The job that does the routine's own work. */
export function wantOf(routine: Routine, input: RoutineWork): Want {
  const { id, task } = routine;
  const action = task ? routineAction(task) : undefined;
  return {
    ...{ kind: usesAi(routine) ? ROUTINE_JOB : PLAIN_JOB, input, origin: originOf(id) },
    // One that runs a saved function needs a place to run it in.
    slow: Boolean(task) && FUNCTIONS.has(callOf(task).command),
    // Setting the routine up was its owner's yes to exactly this call, each time it runs.
    because: action === undefined ? undefined : `Its owner set it up to do this: ${action}.`,
  };
}

/** One look at a routine's job. */
export interface Turn {
  readonly store: RoutineStore;
  readonly routine: StoredRoutine;
  readonly work: RoutineWork;
}

/** The routine a job is for, which runs only as its owner. */
export async function turnOf<S extends Pick<RoutineStore, "get">>(
  store: S,
  input: unknown,
  { person }: Pick<JobCall, "person">,
): Promise<{ readonly store: S; readonly routine: StoredRoutine; readonly work: RoutineWork }> {
  const work = inputOf(RoutineWork, input);
  const routine = await store.get(work.routine);
  if (routine === undefined) {
    throw new Refused("The routine was removed.");
  }
  if (routine.owner !== person) {
    throw new Refused("A routine runs only as its owner.");
  }
  return { store, routine, work };
}

export const over = (result: RoutineResult): JobAnswer => ({ result, outcome: result.outcome });

/** Whether it may start by itself: it is on, or its check just ended it by turning true. */
export const canStart = ({ state, check }: StoredRoutine): boolean =>
  state === "active" || (state === "completed" && Boolean(check));

/** The answer of a run that never starts, as its owner paused the routine since it was due. */
export function tooLate({ routine, work }: Turn): JobAnswer | undefined {
  if (work.manual === true || canStart(routine)) {
    return undefined;
  }
  const { conversation } = routine;
  const error = "Skipped because it was paused.";
  return over({
    ...{ at: work.at, outcome: "skipped", summary: null, error, conversation, costUsd: null },
  });
}

/** What running a routine's task needs. Only tests set how long a function may be quick. */
export function taskParts(
  commands: Commands,
  contextOf: (person: string) => Promise<Context>,
  quickMs = QUICK_MS,
): CommandParts {
  return {
    ...{ commands, quickMs, report: reportOf },
    contextOf: async (person, id) => {
      const context = await contextOf(person);
      const activity = await forWork(context, id);
      return { ...context, activity, operationId: effectId(id), partOf: id };
    },
  };
}

/** Runs the routine's command or function, as its owner. */
export async function runTask(
  parts: CommandParts,
  task: TaskCall,
  call: JobCall,
): Promise<Finished | Again> {
  const asked = callOf(task);
  return FUNCTIONS.has(asked.command)
    ? runFunction(parts, asked, call)
    : runCommandOnce(parts, asked, call, await parts.contextOf(call.person, call.id));
}
