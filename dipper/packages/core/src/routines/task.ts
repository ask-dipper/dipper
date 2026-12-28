// The kernel's task that runs a routine (concept/routines.md). It starts the turn in the routine's
// conversation and lets go. When a turn there ends, it looks at how that went: the run is over, or
// it waits for its owner's answer or for a run the agent follows.
import { Value } from "typebox/value";
import { keyOf, wake } from "../kernel/runs.ts";
import { isOver } from "../kernel/schema.ts";
import type { WorkStore } from "../kernel/store.ts";
import { defineTask, Refused, type Answer, type Call, type Task } from "../kernel/types.ts";
import { ONE_TASK, OneResult } from "../tasks/one.ts";
import { over, routineParts, tooLate, type Turn as Began } from "./begin.ts";
import { routineAction } from "./calls.ts";
import { finishRun, lastSummaryOf } from "./finish.ts";
import { memoOf } from "./history.ts";
import { routineNotice } from "./notice.ts";
import type { RoutineEnd, RoutineRunner, RoutineTaskOutput } from "./runner.ts";
import {
  callOf,
  ROUTINE_TASK,
  type RoutineMemo,
  type StoredRoutine,
  type TaskCall,
} from "./schema.ts";
import type { RoutineStore } from "./store.ts";

/** How often a run looks again without being woken, as after a restart. */
const LOOK_MS = 60_000;
/** How soon it looks at a turn that has just started. */
const FIRST_LOOK_MS = 1000;

export interface RoutineTaskParts {
  readonly store: RoutineStore;
  readonly work: WorkStore;
  /** What runs a turn, or undefined while chat has no AI model. */
  readonly runner: () => Promise<RoutineRunner | undefined>;
}

/** One look at a run, and what it needs. */
interface Turn extends Began {
  readonly runner: RoutineRunner;
  readonly call: Call;
  readonly requestId: string;
  readonly at: Date;
}

const later = ({ now }: Call, memo?: RoutineMemo, ms = LOOK_MS): Answer => ({
  wait: { until: new Date(now.getTime() + ms), runs: true },
  ...(memo === undefined ? {} : { memo }),
});

const finish = async (turn: Turn, routine: StoredRoutine, end: RoutineEnd): Promise<Answer> =>
  over(await finishRun(turn.store, routine, { ...turn, end }));

async function begin(turn: Turn, taskResult?: RoutineTaskOutput): Promise<Answer> {
  const { store, runner, routine, call, requestId, at } = turn;
  const late = tooLate(turn);
  if (late !== undefined) {
    return late;
  }
  const previousRun = await lastSummaryOf(store, routine);
  const start = await runner.start(routine, {
    requestId,
    at,
    previousRun,
    ...(taskResult === undefined ? {} : { taskResult }),
    manual: turn.work.manual,
  });
  if (routine.conversation === null && start.conversation !== null) {
    await store.setConversation(routine.id, start.conversation);
  }
  if ("turn" in start) {
    const memo = { ...start, waiting: false, questionId: null, costUsd: null };
    return later(call, memo, FIRST_LOOK_MS);
  }
  return start.outcome === "held" ? later(call) : finish(turn, routine, start);
}

/** Runs a chained task step first, then hands its output to the AI turn as data. */
async function runTaskThenBegin(turn: Turn, task: TaskCall): Promise<Answer> {
  const child = turn.call.runs[0];
  if (child === undefined) {
    const late = tooLate(turn);
    if (late !== undefined) {
      return late;
    }
    const action = routineAction(task);
    const allowed = action === undefined ? undefined : `Its owner set it up to do this: ${action}.`;
    return {
      wait: { runs: true },
      start: [{ step: "task", task: ONE_TASK, input: callOf(task), allowed }],
    };
  }
  if (!isOver(child)) {
    return { wait: { runs: true } };
  }
  const { result, state, error } = child;
  if (!Value.Check(OneResult, result)) {
    return finish(turn, turn.routine, {
      outcome: "failed",
      conversation: turn.routine.conversation,
      error: error ?? "It was stopped.",
      fatal: state === "unknown",
    });
  }
  if ("error" in result) {
    return finish(turn, turn.routine, {
      outcome: "failed",
      conversation: turn.routine.conversation,
      error: result.error,
      fatal: result.fatal,
    });
  }
  return begin(turn, { name: task.name, text: result.text });
}

async function look(turn: Turn, memo: RoutineMemo): Promise<Answer> {
  const { store, runner, call, requestId, at } = turn;
  const { delivery, updatedAt } = memo.turn;
  const { conversation } = memo;
  // As it was when the turn started, so an edit made since isn't taken for this run's.
  const routine = { ...turn.routine, conversation, delivery, updatedAt };
  const stands = await runner.look(routine, { requestId, at, ...memo });
  if (stands === undefined) {
    return later(call, memo);
  }
  if (stands.outcome !== "waiting") {
    return finish(turn, routine, stands);
  }
  const { questionId = null, costUsd } = stands;
  if (!memo.waiting || questionId !== memo.questionId) {
    const run = { ...stands, at: at.toISOString() };
    await routineNotice(store, routine, run, requestId, questionId ?? undefined);
  }
  return later(call, { ...memo, waiting: true, questionId, costUsd });
}

/** Has a run look again as soon as a turn ends in its conversation. Each run is watched once. */
function watcher(work: WorkStore): (turn: Turn, conversation: string) => void {
  const watched = new Set<string>();
  return ({ runner, call: { id } }, conversation) => {
    if (watched.has(id)) {
      return;
    }
    watched.add(id);
    runner
      .turnEnds(conversation)
      .then(async () => wake(work, [id], new Date().toISOString()))
      .catch(() => undefined) // It looks again by itself within a minute.
      .finally(() => {
        watched.delete(id);
      });
  };
}

export function routineTask({ store, work: kept, runner }: RoutineTaskParts): Task {
  const watch = watcher(kept);
  return defineTask({
    name: ROUTINE_TASK,
    ...routineParts(store),
    run: async (work, call) => {
      const [routine, running] = await Promise.all([store.get(work.routine), runner()]);
      if (routine === undefined) {
        throw new Refused("The routine was removed.");
      }
      if (running === undefined) {
        return later(call);
      }
      const turn = {
        ...{ store, runner: running, routine, work, call },
        ...{ requestId: keyOf(call.id), at: new Date(work.at) },
      };
      const memo = memoOf(call);
      if (memo === undefined) {
        return routine.task ? runTaskThenBegin(turn, routine.task) : begin(turn);
      }
      const answer = await look(turn, memo);
      if ("wait" in answer) {
        watch(turn, memo.conversation);
      }
      return answer;
    },
  });
}
