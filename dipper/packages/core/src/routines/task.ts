// The job of a routine with a chat (concept/routines.md). It runs the routine's task if it has one,
// starts the turn in its conversation, and lets go. When a turn there ends, it looks at how that
// went: the run is over, or it waits for its owner's answer or for a run the agent follows.
import { setTimeout as pauseFor } from "node:timers/promises";
import type { CommandParts } from "../functions/background.ts";
import { wake, type Again, type JobAnswer, type JobCall, type JobWork } from "../jobs/run.ts";
import { keyOf } from "../jobs/schema.ts";
import type { JobStore } from "../jobs/store.ts";
import { over, runTask, tooLate, turnOf, type Turn as Began } from "./begin.ts";
import { finishRun, lastSummaryOf } from "./finish.ts";
import { turnIn } from "./history.ts";
import { routineNotice } from "./notice.ts";
import type { RoutineEnd, RoutineRunner, RoutineTaskOutput } from "./runner.ts";
import { ROUTINE_JOB, type RoutineMemo, type RoutineResult, type StoredRoutine } from "./schema.ts";
import type { RoutineStore } from "./store.ts";

/** How often a job looks again without being woken, as after a restart. */
const LOOK_MS = 60_000;
/** How soon it looks at a turn that has just started. */
const FIRST_LOOK_MS = 1000;

export interface RoutineWorkParts {
  readonly store: RoutineStore;
  readonly work: JobStore;
  /** What runs a turn, or undefined while chat has no AI model. */
  readonly runner: () => Promise<RoutineRunner | undefined>;
  /** What runs its task before the turn. */
  readonly tasks: CommandParts;
}

/** One look at a job, and what it needs. */
interface Turn extends Began {
  readonly runner: RoutineRunner;
  readonly call: JobCall;
  readonly requestId: string;
  readonly at: Date;
}

/** Lets go until a turn may have moved on. Looking at one takes no slow place. */
const later = ({ now }: JobCall, progress?: RoutineMemo, ms = LOOK_MS): Again => ({
  again: new Date(now.getTime() + ms),
  ...(progress === undefined ? {} : { progress, slow: false }),
});

type Ending = Began & Pick<Turn, "requestId" | "at"> & { readonly runner?: RoutineRunner };

const finish = async (turn: Ending, end: RoutineEnd): Promise<RoutineResult> =>
  finishRun(turn.store, turn.routine, { ...turn, end });

const failedBefore = (
  { conversation }: StoredRoutine,
  error: string,
  fatal: boolean,
): RoutineEnd => ({ outcome: "failed", conversation, error, fatal });

async function begin(turn: Turn, taskResult?: RoutineTaskOutput): Promise<JobAnswer> {
  const { store, runner, routine, call, requestId, at } = turn;
  const previousRun = await lastSummaryOf(store, routine);
  const start = await runner.start(routine, {
    ...{ requestId, at, previousRun, manual: turn.work.manual },
    ...(taskResult === undefined ? {} : { taskResult }),
  });
  if (routine.conversation === null && start.conversation !== null) {
    await store.setConversation(routine.id, start.conversation);
  }
  if ("turn" in start) {
    const memo = { ...start, waiting: false, questionId: null, costUsd: null };
    return later(call, memo, FIRST_LOOK_MS);
  }
  if (start.outcome !== "held") {
    return over(await finish(turn, start));
  }
  // Its task has run, and may have changed something, so it isn't run again for a later turn.
  return taskResult === undefined
    ? later(call)
    : over(await finish(turn, failedBefore(routine, start.error, false)));
}

/** Runs the routine's task if it has one, then hands its output to the AI turn as data. */
async function startWork(turn: Turn, tasks: CommandParts): Promise<JobAnswer> {
  const { routine, runner, call } = turn;
  const late = tooLate(turn);
  if (late !== undefined) {
    return late;
  }
  const { task } = routine;
  if (!task) {
    return begin(turn);
  }
  // Checked first, so nothing is changed for a turn that can't follow.
  if ((await runner.off()) !== undefined) {
    return later(call);
  }
  const ran = await runTask(tasks, task, call);
  if ("again" in ran) {
    return ran;
  }
  return "error" in ran
    ? over(await finish(turn, failedBefore(routine, ran.error, ran.fatal)))
    : begin(turn, { name: task.name, text: ran.text });
}

async function look(turn: Turn, memo: RoutineMemo): Promise<JobAnswer> {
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
    return over(await finish({ ...turn, routine }, stands));
  }
  const { questionId = null, costUsd } = stands;
  if (!memo.waiting || questionId !== memo.questionId) {
    const run = { ...stands, at: at.toISOString() };
    await routineNotice(store, routine, run, requestId, questionId ?? undefined);
  }
  return later(call, { ...memo, waiting: true, questionId, costUsd });
}

/** Has a job look again as soon as a turn ends in its conversation. Each job is watched once. */
function watcher(work: JobStore): (turn: Turn, conversation: string) => void {
  const watched = new Set<string>();
  const again = async (id: string): Promise<boolean> => wake(work, id, new Date().toISOString());
  return ({ runner, call: { id } }, conversation) => {
    if (watched.has(id)) {
      return;
    }
    watched.add(id);
    runner
      .turnEnds(conversation)
      .then(async () => {
        // The turn can end while the job is still being let go of.
        if (!(await again(id))) {
          await pauseFor(FIRST_LOOK_MS);
          await again(id);
        }
      })
      .catch(() => undefined) // It looks again by itself within a minute.
      .finally(() => {
        watched.delete(id);
      });
  };
}

export function routineWork({ store, work: kept, runner, tasks }: RoutineWorkParts): JobWork {
  const watch = watcher(kept);
  const endingOf = async (input: unknown, call: JobCall) => {
    const turn = await turnOf(store, input, call);
    return { ...turn, requestId: keyOf(call.id), at: new Date(turn.work.at) };
  };
  return {
    kind: ROUTINE_JOB,
    run: async (input, call) => {
      const [ending, running] = await Promise.all([endingOf(input, call), runner()]);
      if (running === undefined) {
        return later(call);
      }
      const turn = { ...ending, runner: running, call };
      const memo = turnIn(call);
      if (memo === undefined) {
        return startWork(turn, tasks);
      }
      const answer = await look(turn, memo);
      if ("again" in answer) {
        watch(turn, memo.conversation);
      }
      return answer;
    },
    // Its task may have made its change, so no turn follows, and the routine pauses.
    cutOff: async (input, call, why) => {
      const [turn, running] = await Promise.all([endingOf(input, call), runner()]);
      const end = failedBefore(turn.routine, why, true);
      return finish({ ...turn, ...(running && { runner: running }) }, end);
    },
  };
}
