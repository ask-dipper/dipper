// The kernel's task that runs a routine without a chat or an AI model (concept/routines.md
// #a-routine-without-ai). The command is a run of its own, so a change that is cut off is never
// made again, and this says how it went.
import Type from "typebox";
import { Value } from "typebox/value";
import type { Commands, Context } from "../command.ts";
import { effectId, forWork } from "../tasks/activity.ts";
import { oneTask, ONE_TASK, OneResult } from "../tasks/one.ts";
import { isOver } from "../kernel/schema.ts";
import {
  defineTask,
  Refused,
  type Answer,
  type Call,
  type Start,
  type Task,
} from "../kernel/types.ts";
import { over, routineParts, tooLate, type Turn } from "./begin.ts";
import { routineAction } from "./calls.ts";
import { finishRun, lastSummaryOf } from "./finish.ts";
import { routineRoom } from "../sandbox/turns.ts";
import { reportOf } from "./report.ts";
import type { PlainEnd } from "./runner.ts";
import { callOf, PLAIN_TASK, type TaskCall } from "./schema.ts";
import type { RoutineStore } from "./store.ts";
import { trialTask } from "./trial.ts";

/** Its settings as the run began, so an edit made since isn't taken for this run's. */
const Kept = Type.Object({ updatedAt: Type.String() });

type Child = Call["runs"][number];

const failed = (error: string, fatal: boolean): PlainEnd => ({
  ...{ outcome: "failed", conversation: null, error, fatal },
});

/** How its command went. */
async function endOf({ store, routine }: Turn, child: Child): Promise<PlainEnd> {
  const { result, state, error } = child;
  if (!Value.Check(OneResult, result)) {
    // A change that may have happened isn't made again until a person has looked.
    return failed(error ?? "It was stopped.", state === "unknown");
  }
  if ("error" in result) {
    return failed(result.error, result.fatal);
  }
  const same =
    routine.delivery === "quiet_when_unchanged" &&
    (await lastSummaryOf(store, routine))?.summary === result.text.trim();
  const outcome = same ? "quiet" : "ran";
  return { outcome, summary: result.text, error: null, conversation: null, costUsd: 0 };
}

async function finish(turn: Turn, requestId: string, end: PlainEnd): Promise<Answer> {
  const at = new Date(turn.work.at);
  return over(await finishRun(turn.store, turn.routine, { requestId, at, work: turn.work, end }));
}

/** A routine's function, which takes longer than anything else it runs (sandbox/turns.ts). */
const FUNCTION_TASK = "command:one.function";
const FUNCTIONS: ReadonlySet<string> = new Set(["function.run", "function.apply"]);

/** The run of its own that does the routine's task. */
export function taskStep(task: TaskCall): Start {
  const input = callOf(task);
  const action = routineAction(task);
  return {
    step: "task",
    task: FUNCTIONS.has(input.command) ? FUNCTION_TASK : ONE_TASK,
    input,
    // Setting the routine up was its owner's yes to exactly this call, each time it runs.
    allowed: action === undefined ? undefined : `Its owner set it up to do this: ${action}.`,
  };
}

function begin(turn: Turn, task: TaskCall): Answer {
  const late = tooLate(turn);
  if (late !== undefined) {
    return late;
  }
  return {
    wait: { runs: true },
    start: [taskStep(task)],
    memo: { updatedAt: turn.routine.updatedAt },
  };
}

function plainTask(store: RoutineStore): Task {
  return defineTask({
    name: PLAIN_TASK,
    ...routineParts(store),
    run: async (work, { id, memo, runs: [child] }) => {
      const routine = await store.get(work.routine);
      if (!routine?.task) {
        throw new Refused("The routine was removed.");
      }
      if (child === undefined) {
        return begin({ store, routine, work }, routine.task);
      }
      if (!isOver(child)) {
        return { wait: { runs: true } };
      }
      const updatedAt = Value.Check(Kept, memo) ? memo.updatedAt : routine.updatedAt;
      const turn = { store, routine: { ...routine, updatedAt }, work };
      return finish(turn, id, await endOf(turn, child));
    },
  });
}

/** What it takes to run a routine's task: its own run, the one that does the task, and its trial. */
export function plainTasks(
  store: RoutineStore,
  commands: Commands,
  contextOf: (person: string) => Promise<Context>,
): Task[] {
  const asWork = async (person: string, id: string): Promise<Context> => {
    const context = await contextOf(person);
    return {
      ...context,
      activity: await forWork(context, id),
      operationId: await effectId(context.work, id),
      partOf: id,
    };
  };
  const parts = { commands, report: reportOf };
  return [
    plainTask(store),
    trialTask(commands, asWork),
    oneTask({ ...parts, contextOf: asWork }),
    oneTask({
      ...{ ...parts, name: FUNCTION_TASK, room: routineRoom },
      contextOf: async (person, id, stopping) => ({
        ...(await asWork(person, id)),
        routineRun: { stopping },
      }),
    }),
  ];
}
