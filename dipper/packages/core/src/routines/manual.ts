// Starts a routine on demand, as the same run of the kernel's that the scheduler starts.
import { callerOf } from "../tasks/open.ts";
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
import { workOf } from "./begin.ts";
import { routinesOf } from "./lifecycle.ts";
import { routineEmail } from "./mailing.ts";
import { memoOf, originOf } from "./history.ts";
import { settleEarlier } from "./look-again.ts";
import { plainTasks } from "./plain.ts";
import type { RoutineRunner } from "./runner.ts";
import type { RoutineStore } from "./store.ts";
import {
  hasRunOnce,
  PLAIN_TASK,
  ROUTINE_TASK,
  RoutineResult,
  usesAi,
  type Routine,
  type RoutineRunStarted,
  type RoutineWork,
} from "./schema.ts";
import { routineTask } from "./task.ts";

/**
 * The conversation the run is in, or the refusal that says why it never started. Null while its
 * task still runs, since its turn comes after that.
 */
function startedIn(run: Run | undefined, going: boolean): string | null {
  const memo = run === undefined ? undefined : memoOf(run);
  if (memo !== undefined) {
    return memo.conversation;
  }
  if (going) {
    return null;
  }
  const result: unknown = run?.result;
  if (Value.Check(RoutineResult, result) && result.refused !== undefined) {
    throw new CommandError(result.refused, result.error ?? "The routine didn't run.");
  }
  throw new CommandError("upstream", "The routine couldn't start. Try again in a minute.");
}

/** The routines, sending by email too, as the scheduler's do. */
const mailedRoutines = (context: Context): RoutineStore => ({
  ...routinesOf(context),
  email: routineEmail(context.inboxMail, {
    repoDir: context.repoDir,
    pagesUrl: context.pagesUrl,
  }),
});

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
  if (routine.task && !usesAi(routine)) {
    return { id, conversation: null, status: await runPlain(context, commands, routine, key) };
  }
  const runner = await runnerOf(context);
  const off = await runner.off();
  if (off !== undefined) {
    throw new CommandError("not_set_up", off);
  }
  return {
    id,
    conversation: await startNow(context, commands, routine, runner, key),
    status: "started",
  };
}

/** Starts the run the scheduler would, though nothing is due. */
async function startManual(kernel: Kernel, context: Context, routine: Routine, named?: string) {
  const { id } = routine;
  const input: RoutineWork = { ...workOf(routine, context.now()), manual: true };
  const key = named ?? `routine:${id}:manual:${input.at}`;
  await linkWork(context, runId(key));
  return refusing(
    start(kernel, callerOf(context), {
      ...{ task: usesAi(routine) ? ROUTINE_TASK : PLAIN_TASK, input, origin: originOf(id) },
      key,
    }),
  );
}

/** Runs it to its end, unless another process has it and takes long. */
async function runPlain(
  context: Context,
  commands: Commands,
  routine: Routine,
  key?: string,
): Promise<RoutineRunStarted["status"]> {
  // As the scheduler runs it: as nobody's chat.
  const { origin: _origin, ...rest } = context;
  const own: Context = { ...rest, surface: { name: "schedule" } };
  const kernel = openWork(
    context,
    plainTasks(mailedRoutines(context), commands, async () => Promise.resolve(own)),
  );
  const id = await startManual(kernel, context, routine, key);
  await advance(kernel, id);
  for (const child of await kernel.store.children(id)) {
    await advance(kernel, child.id);
  }
  const run = await advance(kernel, id);
  return run !== undefined && isOver(run) ? "finished" : "started";
}

/** Starts its turn, running any chained task step first, and gives the conversation that is in. */
async function startNow(
  context: Context,
  commands: Commands,
  routine: Routine,
  runner: RoutineRunner,
  key?: string,
): Promise<string | null> {
  const store = mailedRoutines(context);
  const { origin: _origin, ...rest } = context;
  const own: Context = { ...rest, surface: { name: "schedule" } };
  const kernel = openWork(context, [
    ...(routine.task ? plainTasks(store, commands, async () => Promise.resolve(own)) : []),
    routineTask({
      store,
      work: kept(context.work, "Work that waits is"),
      runner: async () => Promise.resolve(runner),
    }),
  ]);
  await settleEarlier(kernel, store, routine);
  const id = await startManual(kernel, context, routine, key);
  let run = await advance(kernel, id);
  let going = false;
  if (routine.task) {
    for (const child of await kernel.store.children(id)) {
      const ended = await advance(kernel, child.id);
      going ||= ended !== undefined && !isOver(ended);
    }
    run = await advance(kernel, id);
  }
  return startedIn(run, going);
}
