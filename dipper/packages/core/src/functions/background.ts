// A saved function's run as Dipper's own work (concept/functions.md#where-it-runs), with the same
// limits and places whoever starts it: a chat, the CLI and an AI app through commands/run-apart.ts, or a
// routine on its schedule, whose job runs it as one step (routines/step.ts).
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { asksFirst } from "../asks.ts";
import type { Surface } from "../calls/caller.ts";
import type { Commands, Context } from "../command.ts";
import { CommandError, type ErrorCode } from "../errors.ts";
import { inputOf, type Again, type JobCall, type JobWork } from "../jobs/run.ts";
import { FUNCTION_KIND, isOver } from "../jobs/schema.ts";
import { longRoom } from "../sandbox/turns.ts";
import { strict } from "../strict.ts";
import type { FunctionRun } from "./schema.ts";

/** The commands that run a saved function. */
export const FUNCTIONS: ReadonlySet<string> = new Set([
  "function.run",
  "function.apply",
  "function.write",
]);

/** How long a function may keep one of the places quick ones start in. */
export const QUICK_MS = 60_000;
/** How soon one that waits for a long place looks for it again. */
const LONG_AGAIN_MS = 5_000;
const LOOK_MS = 1000;

/** A call of a command by name, which a routine or a function's run is asked to make. */
export const OneCall = Type.Object(
  { command: Type.String(), input: Type.Record(Type.String(), Type.Unknown()) },
  strict,
);
export type OneCall = Static<typeof OneCall>;

export const Asked = Type.Object(
  {
    ...OneCall.properties,
    /** Where it was asked for, whose rules hold for what it reads. A routine's has none. */
    surface: Type.Optional(Type.Unsafe<Surface>(Type.Object({ name: Type.String() }))),
    /** The chat it was asked in, since a shared one may read less. */
    origin: Type.Optional(
      Type.Unsafe<NonNullable<Context["origin"]>>(Type.Object({ conversation: Type.String() })),
    ),
  },
  strict,
);

/** What it leaves: the command's own answer, and words for a routine's report. */
export const Finished = Type.Union([
  Type.Object({
    text: Type.String(),
    result: Type.Unknown(),
    asOf: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  }),
  Type.Object({
    error: Type.String(),
    code: Type.Unsafe<ErrorCode>(Type.String()),
    fatal: Type.Boolean({ description: "Whether it shouldn't run again before someone looks." }),
  }),
]);
export type Finished = Static<typeof Finished>;
type Asked = Static<typeof Asked>;

/** What is wrong is who asks or what they ask for, not how things are now, unless one says why. */
const FATAL: ReadonlySet<string> = new Set([
  "unknown_command",
  "forbidden",
  "not_found",
  // Doing it again would make the same changes twice.
  "partway",
]);

export interface CommandParts {
  readonly commands: Commands;
  /** The person's context as they are now. */
  readonly contextOf: (person: string, id: string) => Promise<Context>;
  /** The result in words, for the person it ran as. */
  readonly report: (call: OneCall, result: unknown) => string;
  /** In place of QUICK_MS. Only tests set it, so they needn't wait out a minute. */
  readonly quickMs?: number;
}

/** What a function keeps as it lets go of a job, to go on in a long place. */
const Long = Type.Object({ long: Type.Literal(true) }, strict);
const needsLong = (progress: unknown): boolean => Value.Check(Long, progress);

/** Runs a command as the job's person, and notes first that it may change something. */
export async function runCommandOnce(
  { commands, report }: CommandParts,
  { command, input }: OneCall,
  call: JobCall,
  context: Context,
): Promise<Finished> {
  const found = commands.find(command);
  if (found === undefined || asksFirst({ ...found, name: command }, input)) {
    await call.change();
  }
  const reply = await commands.run(command, input, context);
  if (reply.ok) {
    const { result, asOf } = reply;
    return {
      ...{ text: report({ command, input }, result), result },
      ...(asOf === undefined ? {} : { asOf }),
    };
  }
  const { code, message } = reply.error;
  if (code === "unsure") {
    // The job then ends as unknown, so nobody repeats it.
    throw new Error(message);
  }
  return { error: message, code, fatal: FATAL.has(code) };
}

/** Watches one run: ends it once it was stopped, and has a slow one leave the quick places. */
function watched({ id, progress, moveTo, stopping }: JobCall, { work }: Context, quickMs: number) {
  const end = new AbortController();
  const run: FunctionRun = {
    signal: AbortSignal.any([stopping, end.signal]),
    changing: false,
  };
  const began = Date.now();
  let long = needsLong(progress);
  let line = false;
  const look = async (): Promise<void> => {
    if (!long && Date.now() - began >= quickMs) {
      long = moveTo(longRoom);
      // One that may have changed something can't start over, so it keeps its place and asks again.
      line = !long && !run.changing;
    }
    const now = line ? undefined : await work?.read(id);
    if (line || (now !== undefined && isOver(now))) {
      end.abort(new CommandError("upstream", "The run was stopped."));
    }
  };
  const timer = setInterval(() => {
    look().catch(() => undefined); // It looks again in a second.
  }, LOOK_MS);
  return {
    run,
    done: () => {
      clearInterval(timer);
    },
    /** Whether it is to start over: for a long place, or on the next server. */
    again: (): boolean => !run.changing && (line || stopping.aborted),
    progress: () => (long || line ? { progress: { long: true } } : {}),
  };
}

/**
 * Runs a saved function, which may let go of the job: until there is a long place for it, or until
 * the next server starts. It starts over then, and never once it has changed something.
 */
export async function runFunction(
  parts: CommandParts,
  { surface, origin, ...asked }: Asked,
  call: JobCall,
): Promise<Finished | Again> {
  const { id, person, progress, now, moveTo } = call;
  if (needsLong(progress) && !moveTo(longRoom)) {
    return { again: new Date(now.getTime() + LONG_AGAIN_MS) };
  }
  const context = await parts.contextOf(person, id);
  const watch = watched(call, context, parts.quickMs ?? QUICK_MS);
  const as = { ...context, ...(surface && { surface }), ...(origin && { origin }) };
  const finished = await runCommandOnce(parts, asked, call, {
    ...as,
    functionRun: watch.run,
  }).finally(watch.done);
  return "error" in finished && watch.again() ? { again: now, ...watch.progress() } : finished;
}

/** Runs one function as its person, with the access they have when it starts. */
export const functionWork = (parts: CommandParts): JobWork => ({
  kind: FUNCTION_KIND,
  run: async (input, call) => {
    const ran = await runFunction(parts, inputOf(Asked, input), call);
    return "again" in ran ? ran : { result: ran };
  },
});
