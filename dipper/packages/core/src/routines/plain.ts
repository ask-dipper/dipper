// The kernel's task that runs a routine without a chat or an AI model (concept/routines.md
// #a-routine-without-ai). The command is a run of its own, so a change that is cut off is never
// made again, and this says how it went.
import Type from "typebox";
import { Value } from "typebox/value";
import type { Commands, Context } from "../command.ts";
import { oneTask, ONE_TASK, OneResult } from "../tasks/one.ts";
import { isOver } from "../kernel/schema.ts";
import { defineTask, Refused, type Answer, type Call, type Task } from "../kernel/types.ts";
import { over, routineParts, triggerOf, type Turn } from "./begin.ts";
import { grantFor, needsOf, needsWords } from "./calls.ts";
import { finishRun, lastSummaryOf } from "./finish.ts";
import { reportOf } from "./report.ts";
import type { PlainEnd } from "./runner.ts";
import { callOf, PLAIN_TASK, type TaskCall } from "./schema.ts";
import type { RoutineStore } from "./store.ts";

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
  return over(turn, await finishRun(turn.store, turn.routine, { requestId, at, end }));
}

async function begin(turn: Turn, task: TaskCall, requestId: string): Promise<Answer> {
  const { routine } = turn;
  const start = await triggerOf(turn);
  if ("late" in start) {
    return start.late;
  }
  const needs = needsOf(routine);
  if (needs !== undefined) {
    return finish(turn, requestId, failed(needsWords(needs), true));
  }
  const input = callOf(task);
  return {
    wait: { runs: true },
    start: [{ step: "task", task: ONE_TASK, input, allowed: grantFor(routine, input) }],
    memo: { updatedAt: routine.updatedAt },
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
        return begin({ store, routine, work }, routine.task, id);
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

/** What it takes to run a routine's task: the routine's own run, and the one that does the task. */
export const plainTasks = (
  store: RoutineStore,
  commands: Commands,
  contextOf: (person: string) => Promise<Context>,
): Task[] => [plainTask(store), oneTask({ commands, contextOf, report: reportOf })];
