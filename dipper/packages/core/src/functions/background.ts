// A saved function's run as Dipper's own work (concept/functions.md#where-it-runs), with the same
// limits and places whoever starts it: a chat, the CLI and an AI app through commands/run-apart.ts, or a
// routine on its schedule.
import Type, { type Static } from "typebox";
import { asksFirst } from "../asks.ts";
import type { Surface } from "../calls/caller.ts";
import type { Commands, Context } from "../command.ts";
import { CommandError, type ErrorCode } from "../errors.ts";
import { isOver } from "../kernel/schema.ts";
import { defineTask, type Answer, type Call, type Task } from "../kernel/types.ts";
import { longRoom, quickRoom } from "../sandbox/turns.ts";
import { strict } from "../strict.ts";
import { FATAL, type OneCall } from "../tasks/one.ts";
import type { FunctionRun } from "./schema.ts";

export const FUNCTION_TASK = "command:function";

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

export const Asked = Type.Object(
  {
    command: Type.String(),
    input: Type.Record(Type.String(), Type.Unknown()),
    /** Where it was asked for, whose rules hold for what it reads. A routine's has none. */
    surface: Type.Optional(Type.Unsafe<Surface>(Type.Object({ name: Type.String() }))),
    /** The chat it was asked in, since a shared one may read less. */
    origin: Type.Optional(
      Type.Unsafe<NonNullable<Context["origin"]>>(Type.Object({ conversation: Type.String() })),
    ),
  },
  strict,
);

/** What the run leaves: the command's own answer, and words for a routine's report. */
export const Finished = Type.Union([
  Type.Object({
    text: Type.String(),
    result: Type.Unknown(),
    asOf: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  }),
  Type.Object({
    error: Type.String(),
    code: Type.Unsafe<ErrorCode>(Type.String()),
    fatal: Type.Boolean(),
  }),
]);
type Asked = Static<typeof Asked>;

interface Parts {
  readonly commands: Commands;
  readonly contextOf: (person: string, id: string) => Promise<Context>;
  readonly report: (call: OneCall, result: unknown) => string;
  /** In place of QUICK_MS. Only tests set it, so they needn't wait out a minute. */
  readonly quickMs?: number;
}

/** Watches one run: ends it once it was stopped, and has a slow one leave the quick places. */
function watched({ id, memo, moveTo, stopping }: Call, { work }: Context, quickMs: number) {
  const end = new AbortController();
  const run: FunctionRun = {
    signal: AbortSignal.any([stopping, end.signal]),
    changing: false,
  };
  const began = Date.now();
  let long = memo !== null;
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
    memo: () => (long || line ? { memo: { long: true } } : {}),
  };
}

async function runOnce(
  { commands, contextOf, report, quickMs = QUICK_MS }: Parts,
  asked: Asked,
  call: Call,
): Promise<Answer> {
  const { id, person, memo, now, moveTo } = call;
  if (memo !== null && !moveTo(longRoom)) {
    return { wait: { until: new Date(now.getTime() + LONG_AGAIN_MS) } };
  }
  const { command, input } = asked;
  const context = await contextOf(person, id);
  const watch = watched(call, context, quickMs);
  const { surface = context.surface, origin } = asked;
  const as = { ...context, surface, ...(origin && { origin }), functionRun: watch.run };
  const reply = await commands.run(command, input, as).finally(watch.done);
  if (reply.ok) {
    const { result, asOf } = reply;
    return { result: { text: report({ command, input }, result), result, asOf } };
  }
  if (watch.again()) {
    return { wait: { until: now }, ...watch.memo() };
  }
  const { code, message } = reply.error;
  if (code === "unsure") {
    // The work then ends as unknown, so nobody repeats it and an admin hears of it.
    throw new Error(message);
  }
  return { result: { error: message, code, fatal: FATAL.has(code) } };
}

/** Runs one function as its person, with the access they have when it starts. */
export const functionTask = (parts: Parts): Task =>
  defineTask({
    name: FUNCTION_TASK,
    room: quickRoom,
    input: Asked,
    output: Finished,
    changes: ({ command, input }) => {
      const found = parts.commands.find(command);
      return found === undefined || asksFirst(found, input);
    },
    barred: async () => Promise.resolve(undefined),
    look: async ({ command }) => Promise.resolve({ words: `Run ${command}`, target: "" }),
    run: async (asked, call): Promise<Answer> => runOnce(parts, asked, call),
  });
