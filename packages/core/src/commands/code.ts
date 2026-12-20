// code.run (concept/sandbox.md): runs a Python script once in a fresh sandbox. The script reads
// through commands, as the person who asked, with their role and groups, and computes what it
// likes over the rows. It may edit drafts. A change that would ask the person first isn't run
// inside the run: the run lists it, and the agent asks once for all of them after the run. Its
// answer is Analysis, never governed.
import Type from "typebox";
import { asksFirst } from "../asks.ts";
import { unreadVersion } from "./approvals.ts";
import {
  checkedCall,
  defineCommand,
  failure,
  type Command,
  type Context,
  type Envelope,
  type Surface,
} from "../command.ts";
import { CommandError } from "../errors.ts";
import { sandboxUnavailableError } from "../sandbox/unavailable.ts";
import { converse, type Finished } from "../sandbox/converse.ts";
import { CodeResult, type RunAsk } from "../sandbox/protocol.ts";
import type { Sandbox } from "../sandbox/sandbox.ts";
import { strict } from "../strict.ts";
import { offers } from "../surface.ts";

/** Runs a command by name with unchecked input, as every surface does. */
type RunCommand = (name: string, input: unknown, context: Context) => Promise<Envelope>;

/** What code.run calls on: the registry's commands, and how it runs one. */
export interface Commands {
  readonly run: RunCommand;
  readonly find: (name: string) => Command | undefined;
}

const SANDBOX: Surface = { name: "sandbox" };

/** What a script gets back for a change kept for the person's answer. */
const ASKED =
  "Not run yet. Dipper checks the list after the script ends and runs changes only if the person allows them.";

/**
 * Keeps a call that would ask the person first, once its checks pass, so the agent asks about it
 * after the run. A publish or a discard of an app's draft has to name the draft's version, as when
 * the agent asks about one.
 */
async function kept(
  command: Command,
  input: unknown,
  context: Context,
  asks: RunAsk[],
): Promise<Envelope> {
  const unread = unreadVersion(command.name, input);
  if (unread !== undefined) {
    return failure("invalid_input", unread);
  }
  return checkedCall(command, { input, context }, async (checked: unknown) => {
    asks.push({ command: command.name, input: checked });
    return Promise.resolve({ ok: true as const, result: { asked: true, note: ASKED } });
  });
}

/** Runs one call a script makes: a read or a draft edit now, a change that asks kept for later. */
function caller({ run, find }: Commands, context: Context, asks: RunAsk[]) {
  return async (name: string, input: unknown, signal: AbortSignal): Promise<Envelope> => {
    const as = { ...context, surface: SANDBOX, signal };
    const command = find(name);
    return command !== undefined && offers(SANDBOX, command) && asksFirst(command, input)
      ? kept(command, input, as, asks)
      : run(name, input, as);
  };
}

/** The most of a failed run's prints that the error repeats. */
const PRINTED_IN_ERROR = 2000;

function sandboxOf(context: Context): Sandbox {
  if (context.sandbox === undefined) {
    throw sandboxUnavailableError(context, "Code runs");
  }
  return context.sandbox;
}

function resultOf({ done, calls, ms }: Finished, asks: readonly RunAsk[]): CodeResult {
  if (done.error !== undefined) {
    const printed = done.printed.slice(-PRINTED_IN_ERROR);
    const before = printed === "" ? "" : `\nIt printed, before that:\n${printed}`;
    const none = asks.length === 0 ? "" : "\nNone of the changes it asked for were run.";
    throw new CommandError(
      "invalid_input",
      `The script stopped with an error:\n${done.error}${before}${none}`,
    );
  }
  const { printed, answer, table } = done;
  return {
    label: "Analysis",
    printed,
    ...(answer === undefined ? {} : { answer }),
    ...(table === undefined ? {} : { table }),
    calls: [...calls],
    ...(asks.length === 0 ? {} : { asks: [...asks] }),
    ms,
  };
}

/** code.run, which runs each command a script calls through `run`, on the sandbox surface. */
export function codeRun(commands: Commands): Command {
  return defineCommand({
    name: "code.run",
    description:
      "Runs a Python script once in a sandbox with no network, and returns what it printed and its answer, labeled Analysis. `import dipper`: dipper.query(cube_query) returns query.run's rows as a list of dicts, dipper.call(command, input) runs a read or draft-edit command as you, and dipper.answer(text, table=rows_or_dataframe) sets the answer. pandas, NumPy, SciPy, statsmodels, scikit-learn, and DuckDB are installed. A change that asks the person first, such as a publish, isn't run in the script: the call returns {asked: true}, and the result lists it under asks. Read each set's rules first. Multiple changes must qualify for ask_together or the list is refused. Use web.read outside scripts. Limits: 60 seconds, 100 command calls, 10 MB of results in, and 1 MB out.",
    input: Type.Object(
      { code: Type.String({ minLength: 1, maxLength: 100_000, description: "Python source." }) },
      strict,
    ),
    output: CodeResult,
    // A run never replays: one interrupted is reported as possibly done. It asks nobody, since a
    // run only reads and edits drafts, and lists what would ask.
    effects: "write",
    unasked: true,
    role: "viewer",
    mcp: false,
    chatOnly: true,
    run: async ({ code }, context) => {
      const asks: RunAsk[] = [];
      const finished = await converse(sandboxOf(context), {
        code,
        signal: context.signal,
        call: caller(commands, context, asks),
      });
      const result = resultOf(finished, asks);
      if (result.asks !== undefined) {
        context.onCodeAsks?.(result.asks);
      }
      return { result };
    },
  });
}
