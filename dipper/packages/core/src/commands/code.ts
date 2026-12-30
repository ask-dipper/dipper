// code.run and code.read (concept/sandbox.md): run a Python script once in a fresh sandbox. The
// script reads through commands, as the person who asked, with their role and groups, and computes
// what it likes over the rows. code.run's may also edit drafts. A change that would ask the person
// first isn't run inside the run. In the chat the run lists it, and after the run Dipper asks once for
// all of them, or makes them in Auto when the person already asked. Over MCP the call is refused, since no one could say yes to it by name.
// What a script works out isn't governed. Rows it shows from a query stay governed.
import { CUSTOM_CALCULATION } from "@dipper/contracts";
import Type from "typebox";
import { asksFirst } from "../asks.ts";
import { runsAlone } from "../chat-steps.ts";
import { unreadVersion } from "./approvals.ts";
import { defineCommand, type Command, type Commands, type Context } from "../command.ts";
import { checkedCall, failure, type Envelope } from "../calls/command.ts";
import { QueryResult } from "../cube/schema.ts";
import { CommandError } from "../errors.ts";
import { functionsUsedBy } from "../apps/functions.ts";
import { sandboxUnavailableError } from "../sandbox/unavailable.ts";
import type { Finished, Talk } from "../sandbox/converse.ts";
import { CodeResult, type RunAsk, type ShownQuery } from "../sandbox/protocol.ts";
import type { Sandbox } from "../sandbox/sandbox.ts";
import { LIMITS, LONGER } from "../sandbox/limits.ts";
import { longTurn, scriptTurn } from "../sandbox/turns.ts";
import { acceptedIn, pastLimit, pastLimitMs, withPastLimit } from "../past-limit.ts";
import { strict } from "../strict.ts";
import { offers } from "../surface.ts";
import { Value } from "typebox/value";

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

const ASKS_FOR_ITSELF =
  "A script can't go past a usual limit by itself. Run the whole script with pastLimit: true, once the person accepts it.";

/** The most queries one run may show, and the most rows of each: the AI model reads them all. */
const SHOWN_QUERIES = 20;
const SHOWN_ROWS = 200;

/** Keeps Dipper's own copy of a query's rows, which the script never touches. */
function keepShown(envelope: Envelope, shown: ShownQuery[]): Envelope {
  if (!envelope.ok || !Value.Check(QueryResult, envelope.result)) {
    return envelope;
  }
  if (shown.length === SHOWN_QUERIES) {
    return failure(
      "invalid_input",
      `A script shows at most ${String(SHOWN_QUERIES)} queries. Leave show out for the rest.`,
    );
  }
  const { rows, truncated } = envelope.result;
  shown.push({
    result: {
      ...envelope.result,
      rows: rows.slice(0, SHOWN_ROWS),
      truncated: truncated || rows.length > SHOWN_ROWS,
    },
    asOf: envelope.asOf ?? null,
  });
  return envelope;
}

/** What a run keeps outside the script, for its result. */
interface Kept {
  readonly asks: RunAsk[];
  readonly shown: ShownQuery[];
}

/**
 * What a chat script gets in place of running a command: a refusal for one that shows the person
 * something, which only a call of its own can, and a note for a change kept until they answer.
 * Nothing for a command that runs now.
 */
async function insteadInChat(
  command: Command,
  input: unknown,
  context: Context,
  asks: RunAsk[],
): Promise<Envelope | undefined> {
  const { name } = command;
  if (runsAlone(name)) {
    return failure(
      "forbidden",
      `A script in the chat can't run ${name}, since the person wouldn't see it. Run ${name} as a call of its own.`,
    );
  }
  return asksFirst(command, input) ? kept(command, input, context, asks) : undefined;
}

/**
 * Runs one call a script makes: a read or a draft edit now. A change that asks is kept for later in
 * the chat, and refused by the surface's own rules anywhere else.
 */
function caller(
  { run, find }: Commands,
  context: Context,
  readOnly: boolean,
  { asks, shown }: Kept,
): Talk["call"] {
  const within = context.surface;
  // Neither command is offered inside a run, so a run never starts another.
  if (within.name === "sandbox") {
    throw new CommandError("forbidden", "A script can't start another code run.");
  }
  const surface = { name: "sandbox", within, ...(readOnly ? { readOnly } : {}) } as const;
  const call: Talk["call"] = async (name, input, { signal, show }) => {
    const as = { ...context, surface, signal };
    const command = find(name);
    if (within.name === "chat" && command !== undefined && offers(surface, command)) {
      const instead = await insteadInChat(command, input, as, asks);
      if (instead !== undefined) {
        return instead;
      }
    }
    const envelope = await run(name, input, as);
    if (envelope.ok) {
      await context.onScriptCall?.({ command: name, input, result: envelope.result });
    }
    return show && name === "query.run" ? keepShown(envelope, shown) : envelope;
  };
  return async (name, input, asked) =>
    !acceptedIn(context) && pastLimitMs(name, input) !== undefined
      ? failure("forbidden", ASKS_FOR_ITSELF)
      : call(name, input, asked);
}

/** The most of a failed run's prints that the error repeats. */
const PRINTED_IN_ERROR = 2000;

function sandboxOf(context: Context): Sandbox {
  if (context.sandbox === undefined) {
    throw sandboxUnavailableError(context, "Code runs");
  }
  return context.sandbox;
}

function resultOf({ done, calls, ms }: Finished, { asks, shown }: Kept): CodeResult {
  if (done.error !== undefined) {
    const printed = done.printed.slice(-PRINTED_IN_ERROR);
    const before = printed === "" ? "" : `\nIt printed, before that:\n${printed}`;
    const none = asks.length === 0 ? "" : "\nNone of the changes it asked for were run.";
    const worked = calls.filter(({ ok }) => ok).map(({ command }) => command);
    // Draft edits stay, so the next script has to know which were made.
    const ran = worked.length === 0 ? "" : `\nCalls that worked before that: ${worked.join(", ")}.`;
    throw new CommandError(
      "invalid_input",
      `The script stopped with an error:\n${done.error}${before}${ran}${none}`,
    );
  }
  const { printed, answer, table } = done;
  return {
    label: CUSTOM_CALCULATION,
    printed,
    ...(answer === undefined ? {} : { answer }),
    ...(table === undefined ? {} : { table }),
    ...(calls.some(({ command, ok }) => ok && command === "ai.ask") ? { ai: true } : {}),
    ...(shown.length === 0 ? {} : { shown }),
    calls: [...calls],
    ...(asks.length === 0 ? {} : { asks: [...asks] }),
    ms,
  };
}

const CodeInput = Type.Object(
  {
    code: Type.String({ minLength: 1, maxLength: 100_000, description: "Python source." }),
    pastLimit: pastLimit(
      "60 seconds, 100 calls and 10 MB of results, and 2 minutes for a query it runs or 30 seconds for its sql. The script may then take up to 10 minutes, 1,000 calls and 100 MB",
    ),
  },
  strict,
);

/** What every script may use, however it was started. */
const MODULE =
  "`import dipper`: dipper.query(cube_query) returns every row of a query.run query as a list of dicts, and fails past 200,000 rows, or 10,000 from its sql, unless you set a limit. dipper.call(command, input) runs any other command as you and returns its result, dipper.note(markdown, run=...) appends a short markdown note to a run's log, and dipper.answer(text, table=rows_or_dataframe) sets the answer. dipper.query(cube_query, show=True) also puts the rows in the result under shown, unchanged and governed: use it for numbers you'll quote. Nothing else is governed. dipper.function(\"builtins.stats.trend\") returns a saved function to call on DataFrames in the same run: write its name out, from function.list. A failed command raises dipper.CommandFailedError. pandas, NumPy, SciPy, statsmodels, scikit-learn, and DuckDB are installed.";
const RUN_LIMITS =
  "Limits: 60 seconds, not counting up to 60 more while commands it calls wait their turn or for an AI answer, 100 command calls, 10 MB of results in, 1 MB out, and 20 queries shown of 200 rows each.";

async function runScript(
  commands: Commands,
  code: string,
  context: Context,
  readOnly: boolean,
): Promise<CodeResult> {
  const keep: Kept = { asks: [], shown: [] };
  const sandbox = sandboxOf(context);
  const { sources } = await functionsUsedBy(context, code);
  const accepted = acceptedIn(context);
  const finished = await (accepted ? longTurn : scriptTurn)(sandbox, context.person.email, {
    code,
    limits: accepted ? LONGER : LIMITS,
    functions: sources,
    signal: context.signal,
    call: caller(commands, context, readOnly, keep),
  });
  return resultOf(finished, keep);
}

/** The commands that run scripts, which run each command a script calls through `run`. */
export function codeCommands(commands: Commands): Command[] {
  return [
    defineCommand({
      name: "code.run",
      description: `Runs a Python script once in a sandbox with no network, which may chain any reads and draft edits, and returns what it printed and its answer. ${MODULE} A change that asks the person first, such as a publish, doesn't run in a script. In Dipper's chat the call returns {asked: true} and the result lists it under asks, and every change listed must qualify for batched approval or the list is refused. After the run, Dipper asks the person once or makes them itself, and says which. Elsewhere the call fails: make that change with a call of its own. In the chat, a command that shows the person something, such as draft.preview or view.open, fails too: call it by name. Read each set's rules first. Use web.read outside scripts. ${RUN_LIMITS}`,
      input: CodeInput,
      output: CodeResult,
      // A run never replays: one interrupted is reported as possibly done. It asks nobody, since a
      // run only reads and edits drafts, and lists what would ask.
      effects: "write",
      mcp: "analyst",
      unasked: true,
      role: "viewer",
      agentsOnly: true,
      run: async ({ code, pastLimit: accepted }, context) => {
        const readOnly = context.origin?.fromMessage === true;
        const result = await withPastLimit(context, accepted, async (as) =>
          runScript(commands, code, as, readOnly),
        );
        if (result.asks !== undefined) {
          context.onCodeAsks?.(result.asks);
        }
        return { result };
      },
    }),
    defineCommand({
      name: "code.read",
      description: `Runs a Python script once in a sandbox with no network, which may chain any reads and changes nothing, and returns what it printed and its answer. ${MODULE} ${RUN_LIMITS}`,
      input: CodeInput,
      output: CodeResult,
      effects: "read",
      mcp: "analyst",
      role: "viewer",
      // The chat has code.run, which reads too.
      agent: false,
      agentsOnly: true,
      run: async ({ code, pastLimit: accepted }, context) => ({
        result: await withPastLimit(context, accepted, async (as) =>
          runScript(commands, code, as, true),
        ),
      }),
    }),
  ];
}
