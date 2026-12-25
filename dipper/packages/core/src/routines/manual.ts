// Starts a routine on demand, as the same run of the kernel's that the scheduler starts.
import { Value } from "typebox/value";
import { chatOffNow } from "../ai-calls/chat-off.ts";
import { CHAT_OFF } from "../ai/settings-file.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { kept, needsWebServer } from "../kept.ts";
import { callerOf, openWork, refusing } from "../tasks/open.ts";
import { start } from "../work/runs.ts";
import type { Run } from "../work/schema.ts";
import { advance } from "../work/steps.ts";
import { ownedRoutine, routinesOf } from "./lifecycle.ts";
import { memoOf, originOf } from "./history.ts";
import { settleEarlier } from "./look-again.ts";
import type { RoutineRunner } from "./runner.ts";
import {
  ROUTINE_TASK,
  RoutineResult,
  type Routine,
  type RoutineRunStarted,
  type RoutineWork,
} from "./schema.ts";
import { routineTask } from "./task.ts";

/** The conversation the run is in, or the refusal that says why it never started. */
function startedIn(run: Run | undefined): string {
  const memo = run === undefined ? undefined : memoOf(run);
  if (memo !== undefined) {
    return memo.conversation;
  }
  const result: unknown = run?.result;
  if (Value.Check(RoutineResult, result) && result.refused !== undefined) {
    throw new CommandError(result.refused, result.error ?? "The routine didn't run.");
  }
  throw new CommandError("upstream", "The routine couldn't start. Try again in a minute.");
}

/** What runs a routine, or the refusal that says why nothing does. */
async function runnerOf(context: Context): Promise<RoutineRunner> {
  const off = context.routineRunner === undefined ? await chatOffNow(context) : undefined;
  if (off !== undefined) {
    throw new CommandError("not_set_up", CHAT_OFF[off]);
  }
  if (context.routineRunner === undefined) {
    throw needsWebServer(
      context,
      "Running a routine now",
      "This Dipper has no AI model to run a routine with. An admin chooses one with ai.models.set, or in Settings under AI and API keys.",
    );
  }
  return context.routineRunner;
}

export async function runRoutineNow(context: Context, id: string): Promise<RoutineRunStarted> {
  const routine = await ownedRoutine(context, id, "run it");
  if (routine.state === "completed") {
    throw new CommandError(
      "invalid_input",
      "A completed one-off routine cannot run again. Create a new routine instead.",
    );
  }
  const runner = await runnerOf(context);
  const off = await runner.off();
  if (off !== undefined) {
    throw new CommandError("not_set_up", off);
  }
  return { id, conversation: await startNow(context, routine, runner), status: "started" };
}

/** Starts the run the scheduler would, and moves it as far as its turn starting. */
async function startNow(
  context: Context,
  routine: Routine,
  runner: RoutineRunner,
): Promise<string> {
  const { id } = routine;
  const store = routinesOf(context);
  const at = context.now().toISOString();
  const kernel = openWork(context, [
    routineTask({
      store,
      work: kept(context.work, "Work that waits is"),
      runner: async () => Promise.resolve(runner),
    }),
  ]);
  await settleEarlier(kernel, store, routine);
  const input: RoutineWork = { routine: id, at, manual: true };
  const run = await refusing(
    start(kernel, callerOf(context), {
      ...{ task: ROUTINE_TASK, input, origin: originOf(id) },
      key: `routine:${id}:manual:${at}`,
    }),
  );
  return startedIn(await advance(kernel, run));
}
