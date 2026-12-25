// The kernel's task that runs a routine (concept/routines.md). It starts the turn in the routine's
// conversation and lets go. When a turn there ends, it looks at how that went: the run is over, or
// it waits for its owner's answer or for a run the agent follows.
import { nextTrigger, type InboxTrigger } from "../inbox/triggers.ts";
import { keyOf, wake } from "../kernel/runs.ts";
import type { WorkStore } from "../kernel/store.ts";
import { defineTask, Refused, type Answer, type Call, type Task } from "../kernel/types.ts";
import { isLimit } from "./decide.ts";
import { finishRun, lastSummaryOf } from "./finish.ts";
import { memoOf } from "./history.ts";
import { routineNotice } from "./notice.ts";
import type { RoutineEnd, RoutineRunner, RoutineStart } from "./runner.ts";
import {
  ROUTINE_TASK,
  RoutineResult,
  RoutineWork,
  type RoutineMemo,
  type StoredRoutine,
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
interface Turn {
  readonly store: RoutineStore;
  readonly runner: RoutineRunner;
  readonly routine: StoredRoutine;
  readonly work: RoutineWork;
  readonly call: Call;
  readonly requestId: string;
  readonly at: Date;
}

const later = ({ now }: Call, memo?: RoutineMemo, ms = LOOK_MS): Answer => ({
  wait: { until: new Date(now.getTime() + ms), runs: true },
  ...(memo === undefined ? {} : { memo }),
});

/** What the run is to keep. The message that started it has had its run. */
async function over({ store, work }: Turn, result: RoutineResult): Promise<Answer> {
  if (work.message !== undefined) {
    await store.inbox?.consumed(work.routine, work.message);
  }
  return { result, outcome: result.outcome };
}

const finish = async (turn: Turn, routine: StoredRoutine, end: RoutineEnd): Promise<Answer> =>
  over(turn, await finishRun(turn.store, routine, { ...turn, end }));

/** Why it never starts, though it was due: its message is gone, or its owner paused it since. */
function overtaken({ routine, work }: Turn, trigger: InboxTrigger | undefined): string | undefined {
  if (work.message !== undefined && trigger?.message !== work.message) {
    return "Skipped because its message was removed.";
  }
  return work.manual !== true && routine.state !== "active"
    ? "Skipped because it was paused."
    : undefined;
}

/** A message waits its turn while the conversation is busy. A time is skipped. */
const waitsItsTurn = ({ work }: Turn, start: RoutineStart): boolean =>
  work.message !== undefined &&
  "outcome" in start &&
  start.outcome === "skipped" &&
  !isLimit(start.reason);

async function begin(turn: Turn): Promise<Answer> {
  const { store, runner, routine, work, call, requestId, at } = turn;
  const trigger =
    work.message === undefined || store.inbox === undefined
      ? undefined
      : await nextTrigger(store.inbox, routine);
  const error = overtaken(turn, trigger);
  if (error !== undefined) {
    const { conversation } = routine;
    return over(turn, {
      ...{ at: work.at, outcome: "skipped", summary: null, error, conversation, costUsd: null },
    });
  }
  const previousRun = await lastSummaryOf(store, routine);
  const start = await runner.start(routine, { requestId, at, previousRun, trigger });
  if (routine.conversation === null && start.conversation !== null) {
    await store.setConversation(routine.id, start.conversation);
  }
  if ("turn" in start) {
    const memo = { ...start, waiting: false, questionId: null, costUsd: null };
    return later(call, memo, FIRST_LOOK_MS);
  }
  return start.outcome === "held" || waitsItsTurn(turn, start)
    ? later(call)
    : finish(turn, routine, start);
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
  if (store.inbox !== undefined && (!memo.waiting || questionId !== memo.questionId)) {
    const run = { ...stands, at: at.toISOString() };
    await routineNotice(store.inbox, routine, run, requestId, questionId ?? undefined);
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
    input: RoutineWork,
    output: RoutineResult,
    // The turn asks for itself before each change it makes.
    changes: () => false,
    barred: async ({ routine }, person) => {
      const found = await store.get(routine);
      return found === undefined || found.owner === person
        ? undefined
        : "A routine runs only as its owner.";
    },
    look: async ({ routine }) => Promise.resolve({ words: "Run a routine", target: routine }),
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
        return begin(turn);
      }
      const answer = await look(turn, memo);
      if ("wait" in answer) {
        watch(turn, memo.conversation);
      }
      return answer;
    },
  });
}
