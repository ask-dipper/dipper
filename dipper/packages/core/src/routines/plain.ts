// The job of a routine without a chat or an AI model (concept/routines.md#a-routine-without-ai): it
// runs one command and says how that went.
import type { Commands, Context } from "../command.ts";
import { functionWork, type Finished } from "../functions/background.ts";
import { Refused, type JobWork } from "../jobs/run.ts";
import { runTask, over, taskParts, tooLate, turnOf, type Turn } from "./begin.ts";
import { finishRun, lastSummaryOf } from "./finish.ts";
import type { PlainEnd } from "./runner.ts";
import { PLAIN_JOB, type RoutineResult } from "./schema.ts";
import type { RoutineStore } from "./store.ts";

const failed = (error: string, fatal: boolean): PlainEnd => ({
  ...{ outcome: "failed", conversation: null, error, fatal },
});

/** How its command went. */
async function endOf({ store, routine }: Turn, ran: Finished): Promise<PlainEnd> {
  if ("error" in ran) {
    return failed(ran.error, ran.fatal);
  }
  const same =
    routine.delivery === "quiet_when_unchanged" &&
    (await lastSummaryOf(store, routine))?.summary === ran.text.trim();
  const outcome = same ? "quiet" : "ran";
  return { outcome, summary: ran.text, error: null, conversation: null, costUsd: 0 };
}

const finish = async (turn: Turn, requestId: string, end: PlainEnd): Promise<RoutineResult> =>
  finishRun(turn.store, turn.routine, {
    ...{ requestId, at: new Date(turn.work.at), work: turn.work, end },
  });

/**
 * What runs a routine's command, and a saved function that someone runs by itself. Only tests set
 * how long a function may keep a quick place.
 */
export function plainWorks(
  store: RoutineStore,
  commands: Commands,
  contextOf: (person: string) => Promise<Context>,
  quickMs?: number,
): JobWork[] {
  const parts = taskParts(commands, contextOf, quickMs);
  const plain: JobWork = {
    kind: PLAIN_JOB,
    run: async (input, call) => {
      const turn = await turnOf(store, input, call);
      const { task } = turn.routine;
      if (!task) {
        throw new Refused("The routine was removed.");
      }
      const late = tooLate(turn);
      if (late !== undefined) {
        return late;
      }
      const ran = await runTask(parts, task, call);
      return "again" in ran ? ran : over(await finish(turn, call.id, await endOf(turn, ran)));
    },
    // It isn't made again until its owner has looked, so the routine pauses.
    cutOff: async (input, call, why) =>
      finish(await turnOf(store, input, call), call.id, failed(why, true)),
  };
  return [plain, functionWork(parts)];
}
