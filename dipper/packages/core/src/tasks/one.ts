// The kernel's task that runs one command as a person, for work that starts another's command, such
// as a routine without a chat. It keeps words about the result and never the result, which can hold
// far more than anyone asked for.
import Type, { type Static } from "typebox";
import { asksFirst } from "../asks.ts";
import type { CallContext } from "../calls/caller.ts";
import type { Command, Commands } from "../calls/command.ts";
import { strict } from "../strict.ts";
import type { Room } from "../kernel/room.ts";
import { defineTask, Later, type Task, type TaskName } from "../kernel/types.ts";

export const ONE_TASK = "command:one";

const Call = Type.Object(
  { command: Type.String(), input: Type.Record(Type.String(), Type.Unknown()) },
  strict,
);
export type OneCall = Static<typeof Call>;

/** What came of it: words for its person, or why it didn't run. */
export const OneResult = Type.Union([
  Type.Object({ text: Type.String() }),
  Type.Object({
    error: Type.String(),
    fatal: Type.Boolean({ description: "Whether it shouldn't run again before someone looks." }),
  }),
]);
export type OneResult = Static<typeof OneResult>;

/** What is wrong is who asks or what they ask for, not how things are now, unless one says why. */
const FATAL: ReadonlySet<string> = new Set([
  "unknown_command",
  "forbidden",
  "not_found",
  // Doing it again would make the same changes twice.
  "partway",
]);

interface OneParts<C extends CallContext> {
  readonly commands: Commands<C>;
  readonly name?: TaskName;
  /** The places it has, when the command takes long. */
  readonly room?: Room;
  /** The person's context as they are now. The signal fires when the server stops. */
  readonly contextOf: (person: string, id: string, stopping: AbortSignal) => Promise<C>;
  /** The result in words, for the person it ran as. */
  readonly report: (call: OneCall, result: unknown) => string;
}

export function oneTask<C extends CallContext>({
  name = ONE_TASK,
  room,
  commands,
  contextOf,
  report,
}: OneParts<C>): Task {
  const asks = ({ command, input }: OneCall, found: Command<C> | undefined): boolean =>
    found === undefined || asksFirst({ ...found, name: command }, input);
  return defineTask({
    name,
    room,
    input: Call,
    output: OneResult,
    changes: (call) => asks(call, commands.find(call.command)),
    barred: async () => Promise.resolve(undefined),
    look: async ({ command }) => Promise.resolve({ words: `Run ${command}`, target: "" }),
    run: async (call, { person, id, stopping }) => {
      const context = await contextOf(person, id, stopping);
      const reply = await commands.run(call.command, call.input, context);
      // Long work that the stop ended before it changed anything. The next server starts it again.
      if (!reply.ok && room !== undefined && stopping.aborted && reply.error.code === "upstream") {
        throw new Later("Dipper stopped while it ran.", 0);
      }
      if (!reply.ok && reply.error.code === "unsure") {
        // The work then ends as unknown, so nobody repeats it and an admin hears of it.
        throw new Error(reply.error.message);
      }
      const result: OneResult = reply.ok
        ? { text: report(call, reply.result) }
        : { error: reply.error.message, fatal: FATAL.has(reply.error.code) };
      return { result };
    },
  });
}
