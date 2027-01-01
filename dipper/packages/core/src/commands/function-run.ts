// Runs a function for function.run and function.apply: which connections it may use, the commands
// that answer its reads, and what becomes of a change it asks another tool for. function.run only
// lists it, and function.apply makes it (concept/connections.md#making-changes).
import type { Context } from "../command.ts";
import { finder } from "../apps/functions.ts";
import type { Envelope } from "../calls/command.ts";
import { changesNothing } from "../connections/apply.ts";
import { proposed, type Reached } from "../connections/propose.ts";
import { checkPublished, reachOf } from "../connections/reach.ts";
import type { OnChange } from "../connections/wanted.ts";
import { tooLongToShow } from "../connections/words.ts";
import { CommandError } from "../errors.ts";
import { runFunction } from "../functions/run.ts";
import type { FunctionResult, FunctionRunInput } from "../functions/schema.ts";
import type { Bundle } from "../functions/shared.ts";
import type { Talk } from "../sandbox/converse.ts";
import { callsMcp } from "./mcp-access.ts";

export type RunCommand = (name: string, input: unknown, context: Context) => Promise<Envelope>;

/** Runs the reads a function makes, as the person, and hands on the changes it asks for. */
function readerFor(
  run: RunCommand,
  context: Context,
  { name, bundle, change }: RunOf & { readonly change: OnChange },
): Talk["call"] {
  const within = context.surface;
  const { connections, servers } = bundle;
  // Its run would wait for a place the script itself holds.
  if (within.name === "sandbox") {
    throw new CommandError(
      "invalid_input",
      connections.length > 0 || servers.length > 0
        ? `${name} reaches an outside service, so run it by itself with function.run, not from a script.`
        : `${name} reads through commands, so a script calls it directly: dipper.function("${name}")(...).`,
    );
  }
  if (servers.length > 0 && !callsMcp(within)) {
    throw new CommandError(
      "forbidden",
      `${name} uses an MCP server, so run it in Dipper's chat, in a routine, or on a CLI that may make changes.`,
    );
  }
  const surface = { name: "sandbox", within, readOnly: true, connections, servers } as const;
  return async (command, input, { signal }) => {
    const onChange: OnChange = async (wanted) => {
      // A line the function wrote before the run was stopped can still be read after.
      signal.throwIfAborted();
      return change(wanted);
    };
    // What it calls has limits of its own.
    const called = { ...context, surface, signal, onChange, functionRun: undefined };
    return run(command, input, called);
  };
}

interface RunOf {
  readonly name: string;
  readonly bundle: Bundle;
}

export interface Live {
  /** Makes one change and gives the tool's answer. */
  readonly change: OnChange;
  /** Refuses a run that shouldn't change anything, before the function's code starts. */
  readonly before: (tablesAsOf: string | null) => void;
}

type Ran = Awaited<ReturnType<typeof runFunction>>;

async function runWith(
  run: RunCommand,
  context: Context,
  input: FunctionRunInput,
  {
    change,
    before,
    whole,
  }: { readonly change: OnChange; readonly whole?: true | undefined } & Partial<Live>,
): Promise<{ readonly ran: Ran; readonly reach: Reached }> {
  let reach: Reached = { changing: [], all: [], asYou: false };
  const ran = await runFunction(context, input, {
    whole,
    find: finder(context, input.draft ?? false),
    readsFor: async (name, bundle) => {
      checkPublished(context, name, bundle);
      reach = await reachOf(context, name, bundle);
      return readerFor(run, context, { name, bundle, change });
    },
    beforeChanges:
      before === undefined
        ? undefined
        : (tablesAsOf) => {
            if (reach.changing.length === 0) {
              throw changesNothing(input.name);
            }
            before(tablesAsOf);
          },
  });
  return { ran, reach };
}

/** Runs the function and gives its result, with what it would change in other tools. Sends none. */
export async function runDry(
  run: RunCommand,
  context: Context,
  input: FunctionRunInput,
  { whole }: { readonly whole?: true } = {},
): Promise<{ readonly result: FunctionResult; readonly asOf: string | null }> {
  const held: { readonly words: string }[] = [];
  let refused: CommandError | undefined;
  const change: OnChange = async ({ refusal, words }) => {
    // A routine without a chat asks nobody at each run: its owner allowed the code and a limit.
    const unseen = context.surface.name === "schedule" ? undefined : tooLongToShow(words);
    refused ??= refusal ?? unseen;
    if (refused !== undefined) {
      throw refused;
    }
    held.push({ words });
    return Promise.resolve({ held: true });
  };
  const { ran, reach } = await runWith(run, context, input, { change, whole }).catch(
    (error: unknown) => {
      throw refused ?? error;
    },
  );
  // Also when the function went on after it, so nobody allows a run that would stop there.
  if (refused !== undefined) {
    throw refused;
  }
  const { result, asOf, sources, waits } = ran;
  return {
    result:
      reach.changing.length > 0
        ? { ...result, changes: proposed({ held, reach, sources, waits }) }
        : result,
    asOf,
  };
}

/** Runs the function and makes each change as it asks for it. */
export const runLive = async (
  run: RunCommand,
  context: Context,
  input: FunctionRunInput,
  live: Live,
): Promise<FunctionResult> => (await runWith(run, context, input, live)).ran.result;
