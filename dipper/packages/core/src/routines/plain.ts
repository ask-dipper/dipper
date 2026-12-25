// The kernel's task that runs a routine without a chat or an AI model (concept/routines.md
// #a-routine-without-ai). The command is a run of its own, so a change that is cut off is never
// made again, and this says how it went.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import type { Commands, Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { WorkStore } from "../kernel/store.ts";
import { callOf, workflowIn, type TaskCall } from "../tasks/call.ts";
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
import { over, routineParts, triggerOf, type Turn } from "./begin.ts";
import { grantFor, needsOf, needsWords } from "./calls.ts";
import { finishRun, lastSummaryOf } from "./finish.ts";
import { reportOf } from "./report.ts";
import { workflowWords } from "../workflows/words.ts";
import type { PlainEnd } from "./runner.ts";
import { PLAIN_TASK } from "./schema.ts";
import type { RoutineStore } from "./store.ts";
import { givenOn } from "../workflows/due.ts";
import { aroundOf } from "../workflows/files.ts";
import { workflowNotice } from "../workflows/notice.ts";
import { Given } from "../workflows/schema.ts";
import { workFor } from "../workflows/start.ts";
import { WORKFLOW_TASK } from "../workflows/steps.ts";
import { workflowTasks } from "../workflows/task.ts";

/** Its settings as the run began, so an edit made since isn't taken for this run's. */
const Kept = Type.Object({
  updatedAt: Type.String(),
  /** The title of the workflow it runs, if it runs one. */
  workflow: Type.Optional(Type.String()),
});
type Kept = Static<typeof Kept>;

interface PlainParts {
  readonly store: RoutineStore;
  readonly commands: Commands;
  /** The person's context as they are now. */
  readonly contextOf: (person: string) => Promise<Context>;
}

type Child = Call["runs"][number];

const failed = (error: string, fatal: boolean): PlainEnd => ({
  ...{ outcome: "failed", conversation: null, error, fatal },
});

/** How its command went. */
async function endOf(turn: Turn, child: Child, workflow: string | undefined): Promise<PlainEnd> {
  const { state, error } = child;
  const result =
    workflow !== undefined && state === "done"
      ? { text: workflowWords(workflow, child.result) }
      : child.result;
  const { store, routine } = turn;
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

/** The run that does its task: the command or the function, or the workflow as it is now. */
async function startFor(
  { commands, contextOf }: PlainParts,
  { routine, work }: Turn,
  task: TaskCall,
): Promise<{ readonly start: Start; readonly workflow?: string }> {
  const name = workflowIn(task.name);
  if (name === undefined) {
    const input = callOf(task);
    return { start: { step: "task", task: ONE_TASK, input, allowed: grantFor(routine, input) } };
  }
  const { owner } = routine;
  const { repoDir, timezone } = await contextOf(owner);
  if (!Value.Check(Type.Record(Type.String(), Given), task.input)) {
    throw new CommandError("invalid_input", "A workflow takes only text, numbers and dates.");
  }
  const given = givenOn(task.input, { timezone, at: new Date(work.due ?? work.at) });
  const input = await workFor(aroundOf(repoDir, commands), { name, given, owner, tells: false });
  return {
    start: { step: "task", task: WORKFLOW_TASK, input },
    workflow: input.flows[name]?.title ?? name,
  };
}

async function begin(
  parts: PlainParts,
  turn: Turn,
  task: TaskCall,
  requestId: string,
): Promise<Answer> {
  const { routine } = turn;
  const due = await triggerOf(turn);
  if ("late" in due) {
    return due.late;
  }
  const needs = needsOf(routine);
  if (needs !== undefined) {
    return finish(turn, requestId, failed(needsWords(needs), true));
  }
  try {
    const { start, ...kept } = await startFor(parts, turn, task);
    const memo: Kept = { updatedAt: routine.updatedAt, ...kept };
    return { wait: { runs: true }, start: [start], memo };
  } catch (error) {
    if (error instanceof CommandError) {
      return finish(turn, requestId, failed(error.message, false));
    }
    throw error;
  }
}

function plainTask(parts: PlainParts): Task {
  const { store } = parts;
  return defineTask({
    name: PLAIN_TASK,
    ...routineParts(store),
    run: async (work, { id, memo, runs: [child] }) => {
      const routine = await store.get(work.routine);
      if (!routine?.task) {
        throw new Refused("The routine was removed.");
      }
      if (child === undefined) {
        return begin(parts, { store, routine, work }, routine.task, id);
      }
      if (!isOver(child)) {
        return { wait: { runs: true } };
      }
      const { updatedAt, workflow }: Kept = Value.Check(Kept, memo)
        ? memo
        : { updatedAt: routine.updatedAt };
      const turn = { store, routine: { ...routine, updatedAt }, work };
      return finish(turn, id, await endOf(turn, child, workflow));
    },
  });
}

/**
 * What it takes to run a routine's task: the routine's own run, the one that does the task, and
 * those of a workflow, which a person can start without a routine too.
 */
export const plainTasks = (parts: PlainParts & { readonly work: WorkStore }): Task[] => [
  plainTask(parts),
  oneTask({ ...parts, report: reportOf }),
  ...workflowTasks({
    ...parts,
    store: parts.work,
    tell: async (told) => {
      const { inbox } = parts.store;
      if (inbox !== undefined) {
        await workflowNotice(inbox, told);
      }
    },
  }),
];
