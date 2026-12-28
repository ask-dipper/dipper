// Starts a routine on demand, as the same run of the kernel's that the scheduler starts.
import { Value } from "typebox/value";
import { chatOffNow } from "../ai-calls/chat-off.ts";
import { CHAT_OFF } from "../ai/settings-file.ts";
import type { Commands, Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { kept, needsWebServer } from "../kept.ts";
import { openWork, refusing } from "../tasks/open.ts";
import { linkWork } from "../tasks/activity.ts";
import { runId, start } from "../kernel/runs.ts";
import { isOver, type Run } from "../kernel/schema.ts";
import { advance } from "../kernel/steps.ts";
import type { Kernel } from "../kernel/types.ts";
import { routinesOf } from "./lifecycle.ts";
import { memoOf, originOf } from "./history.ts";
import { settleEarlier } from "./look-again.ts";
import { plainTasks } from "./plain.ts";
import type { RoutineRunner } from "./runner.ts";
import {
  hasRunOnce,
  PLAIN_TASK,
  ROUTINE_TASK,
  RoutineResult,
  type Routine,
  type RoutineRunStarted,
  type RoutineWork,
} from "./schema.ts";
import type { RoutineStore } from "./store.ts";
import { routineTask } from "./task.ts";
import { asRoutine, callerFor, withManagers } from "./workspace.ts";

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

/**
 * Starts the routine's own work, though nothing is due. `key` names a run that something else, such
 * as its check, would start too.
 */
export async function runRoutineNow(
  context: Context,
  commands: Commands,
  routine: Routine,
  key?: string,
): Promise<RoutineRunStarted> {
  const { id } = routine;
  if (hasRunOnce(routine)) {
    throw new CommandError(
      "invalid_input",
      "A completed one-off routine cannot run again. Create a new routine instead.",
    );
  }
  if (routine.task) {
    return { id, conversation: null, status: await runPlain(context, commands, routine, key) };
  }
  const runner = await runnerOf(context);
  const off = await runner.off();
  if (off !== undefined) {
    throw new CommandError("not_set_up", off);
  }
  return { id, conversation: await startNow(context, routine, runner, key), status: "started" };
}

/** Starts the run the scheduler would, though nothing is due. */
async function startManual(kernel: Kernel, context: Context, routine: Routine, named?: string) {
  const { id, task } = routine;
  const at = context.now().toISOString();
  const input: RoutineWork = { routine: id, at, manual: true };
  const key = named ?? `routine:${id}:manual:${at}`;
  await linkWork(context, runId(key));
  return refusing(
    start(kernel, callerFor(context, routine), {
      ...{ task: task ? PLAIN_TASK : ROUTINE_TASK, input, origin: originOf(id) },
      key,
    }),
  );
}

/** The store its runs report through. */
const noticing = (context: Context): RoutineStore =>
  withManagers(routinesOf(context), context.repoDir);

/** Runs it to its end, unless another process has it and takes long. */
async function runPlain(
  context: Context,
  commands: Commands,
  routine: Routine,
  key?: string,
): Promise<RoutineRunStarted["status"]> {
  // As the scheduler runs it: with the routine's permissions, and as nobody's chat.
  const { origin: _origin, ...rest } = await asRoutine(context, routine);
  const own: Context = { ...rest, surface: { name: "schedule" } };
  const kernel = openWork(
    context,
    plainTasks(noticing(context), commands, async () => Promise.resolve(own)),
  );
  const id = await startManual(kernel, context, routine, key);
  await advance(kernel, id);
  for (const child of await kernel.store.children(id)) {
    await advance(kernel, child.id);
  }
  const run = await advance(kernel, id);
  return run !== undefined && isOver(run) ? "finished" : "started";
}

/** Starts its turn, and gives the conversation that is in. */
async function startNow(
  context: Context,
  routine: Routine,
  runner: RoutineRunner,
  key?: string,
): Promise<string> {
  const store = noticing(context);
  const kernel = openWork(context, [
    routineTask({
      store,
      work: kept(context.work, "Work that waits is"),
      runner: async () => Promise.resolve(runner),
    }),
  ]);
  await settleEarlier(kernel, store, routine);
  return startedIn(await advance(kernel, await startManual(kernel, context, routine, key)));
}
