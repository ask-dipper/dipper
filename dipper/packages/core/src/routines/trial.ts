// The run of a function that shows what it would change, before a routine may make those changes
// (concept/routines.md#a-routine-without-ai). It can take as long as the routine's own runs do, so
// it is work of the kernel's with their limits and places. The question about the routine and the
// command that then makes it share one trial.
import { randomUUID } from "node:crypto";
import { setTimeout as after } from "node:timers/promises";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { bundleOf, findFunction } from "../apps/functions.ts";
import type { Commands, Context } from "../command.ts";
import { proposedNow, type ApplyInput } from "../connections/apply.ts";
import { CommandError, type ErrorCode } from "../errors.ts";
import { checkCode } from "../functions/code.ts";
import { FunctionRunInput, Proposed } from "../functions/schema.ts";
import { canonical } from "../json.ts";
import { runId, start, stop } from "../kernel/runs.ts";
import { isOver, type Run } from "../kernel/schema.ts";
import { claim, perform } from "../kernel/steps.ts";
import type { WorkStore } from "../kernel/store.ts";
import { defineTask, Later, type Kernel, type Task } from "../kernel/types.ts";
import { routineRoom } from "../sandbox/turns.ts";
import { linkWork } from "../tasks/activity.ts";
import { callerOf, openWork, refusing } from "../tasks/open.ts";

const TRIAL_TASK = "command:routine.trial";

/** How old a trial may be and still say what the function would do now. */
const FRESH_MS = 10 * 60_000;
/** How long a caller outside chat waits at once. Some proxies cut a request off after 100 seconds. */
const PATIENCE_MS = 50_000;
/** How often a wait looks at how the trial stands. */
const LOOK_MS = 500;

const Shown = Type.Object({ changes: Proposed });
const CannotRun = Type.Object({
  code: Type.Unsafe<ErrorCode>(Type.String()),
  error: Type.String(),
});
const Tried = Type.Union([Shown, CannotRun]);
type Tried = Static<typeof Tried>;

/** Fires once nobody wants the run any more: it was stopped, or what it came from was deleted. */
function whenStopped(work: WorkStore | undefined, id: string) {
  const stopped = new AbortController();
  const looking = setInterval(() => {
    work?.read(id).then(
      (run) => {
        if (run?.state !== "running") {
          stopped.abort();
        }
      },
      () => undefined, // The next look tries again.
    );
  }, LOOK_MS).unref();
  return {
    signal: stopped.signal,
    close: () => {
      clearInterval(looking);
    },
  };
}

/** Runs the function, which sends nothing, and keeps what it would change or why it can't run. */
export const trialTask = (
  commands: Pick<Commands, "run">,
  contextOf: (person: string, id: string) => Promise<Context>,
): Task =>
  defineTask({
    name: TRIAL_TASK,
    room: routineRoom,
    input: FunctionRunInput,
    output: Tried,
    changes: () => false,
    barred: async () => Promise.resolve(undefined),
    look: async ({ name }) => Promise.resolve({ words: `Check what ${name} would do`, target: "" }),
    run: async (input, { person, id, stopping }): Promise<{ result: Tried }> => {
      const context = await contextOf(person, id);
      const stopped = whenStopped(context.work, id);
      const routineRun = { stopping: AbortSignal.any([stopping, stopped.signal]) };
      try {
        return {
          result: { changes: await proposedNow(commands, { ...context, routineRun }, input) },
        };
      } catch (error) {
        if (stopping.aborted) {
          throw new Later("Dipper stopped while it ran.", 0);
        }
        if (error instanceof CommandError) {
          return { result: { code: error.code, error: error.message } };
        }
        throw error;
      } finally {
        stopped.close();
      }
    },
  });

/** What a trial came from: the chat, whose deletion clears its words, or the person. */
const originOf = ({ origin, person }: Context): string =>
  origin === undefined ? `trial:${person.email}` : `chat:${origin.conversation}`;

const usable = ({ state, result }: Run): boolean =>
  !isOver({ state }) || (state === "done" && Value.Check(Shown, result));

/** The caller's newest trial of this same code with these same inputs that is going or worked. */
async function earlier(
  k: Kernel,
  context: Context,
  input: FunctionRunInput,
): Promise<Run | undefined> {
  const { person } = callerOf(context);
  const same = canonical(input);
  return (await k.store.from(originOf(context))).findLast(
    (run) =>
      run.task === TRIAL_TASK &&
      run.person === person &&
      canonical(run.input) === same &&
      usable(run),
  );
}

const isFresh = ({ ended }: Run, now: Date): boolean =>
  ended === null || Date.parse(ended) > now.getTime() - FRESH_MS;

async function begin(k: Kernel, context: Context, input: FunctionRunInput): Promise<string> {
  const key = `trial:${randomUUID()}`;
  await linkWork(context, runId(key));
  const want = { task: TRIAL_TASK, input, key, origin: originOf(context) } as const;
  return refusing(start(k, callerOf(context), want));
}

const stillChecking = (name: string, id: string): CommandError =>
  new CommandError(
    "still_checking",
    `Dipper is still checking what ${name} would do, and has made no routine yet. That can take 10 minutes, or longer while others wait. Give the same command again to go on from there. It is run ${id}, which run.cancel stops.`,
  );

/** Waits for the trial, and does it here where no server of this process does. */
async function untilEnded(
  k: Kernel,
  id: string,
  { name, context }: { readonly name: string; readonly context: Context },
): Promise<Run | undefined> {
  const { signal, surface } = context;
  // A chat's question waits as Dipper itself does, on no request that a proxy may cut off.
  const held = surface.name !== "chat" && surface.name !== "schedule";
  const giveUp = held ? Date.now() + PATIENCE_MS : Infinity;
  let doing = new Promise<undefined>(() => undefined);
  for (;;) {
    const run = await k.store.read(id);
    if (run === undefined || isOver(run)) {
      return run;
    }
    if (signal?.aborted === true) {
      await refusing(stop(k, callerOf(context), id));
      continue;
    }
    if (Date.now() > giveUp) {
      throw stillChecking(name, id);
    }
    const mine = await claim(k, id);
    if (mine !== undefined) {
      // A claim that breaks runs out, and whoever looks next takes it.
      doing = perform(k, mine).then(
        () => undefined,
        () => undefined,
      );
    }
    await Promise.race([doing, after(LOOK_MS)]);
  }
}

/** What the trial found, or the reason there is nothing to show. */
function changesOf(name: string, run: Run | undefined): Proposed {
  const result: unknown = run?.result;
  if (Value.Check(Shown, result)) {
    return result.changes;
  }
  if (Value.Check(CannotRun, result)) {
    throw new CommandError(result.code, result.error);
  }
  throw new CommandError(
    "upstream",
    run?.error ?? `The check of what ${name} would do was stopped, so nothing was set up.`,
  );
}

/**
 * What the function would change now, by a trial that is work of its own. `now` asks for one that is
 * recent, for a question. Without it, any trial the caller has had of the same code and inputs does.
 */
export async function triedOut(
  commands: Pick<Commands, "run">,
  context: Context,
  { name, tables, params, code }: Pick<ApplyInput, "name" | "tables" | "params" | "code">,
  { now }: { readonly now: boolean },
): Promise<Proposed> {
  // Before it waits for a place, which can take long.
  const { sources } = await bundleOf(context, await findFunction(context, name));
  checkCode(name, code, sources);
  const input = {
    ...{ name, code },
    ...(tables === undefined ? {} : { tables }),
    ...(params === undefined ? {} : { params }),
  };
  if (context.work === undefined) {
    return proposedNow(commands, context, input);
  }
  const { origin: _origin, signal: _signal, ...rest } = context;
  const own: Context = { ...rest, surface: { name: "schedule" } };
  const k = openWork(context, [trialTask(commands, async () => Promise.resolve(own))]);
  const found = await earlier(k, context, input);
  const old = found === undefined || (now && !isFresh(found, context.now()));
  const id = old ? await begin(k, context, input) : found.id;
  return changesOf(name, await untilEnded(k, id, { name, context }));
}
