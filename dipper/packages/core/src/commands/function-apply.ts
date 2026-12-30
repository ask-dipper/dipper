// function.apply (concept/connections.md#making-changes): runs a function that changes something in
// another tool, and once it has ended makes the changes it asked for, each one once. In chat a
// person has seen the very list. A routine without AI has its owner's yes for the code, the inputs
// and a limit (concept/routines.md#a-routine-without-ai).
import { defineCommand, type Command, type Context } from "../command.ts";
import { APPLY, ApplyInput, dataHoursOf, limitOf } from "../connections/apply.ts";
import { AppliedResult, isToolChange, type HeldChange } from "../connections/schema.ts";
import { checkMade, makeChanges, sendRequest } from "../connections/make.ts";
import { checkAllowed, checkWhole, proposedLines } from "../connections/propose.ts";
import { CommandError, required } from "../errors.ts";
import { auditOf } from "../usage/audit.ts";
import { runHolding, type RunCommand } from "./function-run.ts";
import { sendToolChange } from "./mcp-changes.ts";

const HOUR_MS = 3_600_000;

/** Refuses a change decided on data that hasn't been brought up to date. */
function checkCurrent({ now }: Context, asOf: string | null, hours: number): void {
  if (asOf !== null && now().getTime() - new Date(asOf).getTime() > hours * HOUR_MS) {
    throw new CommandError(
      "upstream",
      `Nothing was sent. The data it decides on is complete only up to ${asOf}, more than ${String(hours)} hours ago.`,
    );
  }
}

/** A list nobody has seen is only for a routine, whose owner allowed the code and a limit. */
function checkSeen({ surface }: Context, { name, seen }: ApplyInput): void {
  if (seen === undefined && surface.name !== "schedule") {
    throw new CommandError(
      "invalid_input",
      `Run ${name} with function.run first, look at its changes, and give changes.code and changes.seen here.`,
    );
  }
}

/** Sends one change, through its connection or its MCP server. */
async function send(context: Context, change: HeldChange) {
  if (isToolChange(change)) {
    return sendToolChange(context, change);
  }
  const connections = required(context.connections, "Nothing here reaches outside APIs.");
  return sendRequest(connections, change, context.signal);
}

async function apply(run: RunCommand, context: Context, input: ApplyInput) {
  const { name, tables, params } = input;
  checkSeen(context, input);
  const store = auditOf(context);
  const { result, held, tablesAsOf } = await runHolding(run, context, {
    name,
    ...(tables === undefined ? {} : { tables }),
    ...(params === undefined ? {} : { params }),
  });
  if (result.changes === undefined) {
    throw new CommandError(
      "invalid_input",
      `${name} makes no changes in other tools, so run it with function.run.`,
    );
  }
  checkAllowed(input, result.changes);
  const limit = limitOf(input);
  if (held.length > limit) {
    throw new CommandError(
      "upstream",
      `Nothing was sent. ${name} asked for ${String(held.length)} changes, and its limit is ${String(limit)}:\n${proposedLines(result.changes)}`,
    );
  }
  checkWhole(held);
  checkCurrent(context, tablesAsOf, dataHoursOf(input));
  const { person, surface, now, signal } = context;
  const partOf = context.auditOperation?.();
  const by = { person: person.email, function: name, surface: surface.name, partOf };
  const sender = async (change: HeldChange) => send(context, change);
  const made = await makeChanges({ send: sender, store, by, now, signal }, held);
  checkMade(made, held.length);
  return {
    function: name,
    ...(result.summary === undefined ? {} : { summary: result.summary }),
    warnings: result.warnings,
    changes: [...made],
    unsent: held.length - made.length,
  };
}

export const functionApply = (run: RunCommand): Command =>
  defineCommand({
    name: APPLY,
    description:
      "Runs a function that changes something in another tool, and then makes its changes, each one once. Run it with function.run first, which lists the changes and makes none, and give the code and seen from there. Nothing is sent when the list differs by then, is over the limit, or rests on old data. Returns each change and what the tool answered.",
    guidance:
      "Use when the person wants a function's changes made in another tool, such as pausing ads or sending scores, after function.run showed what they are. For one that should do it on a schedule, make a routine whose task is command:function.apply, with code and without seen.",
    input: ApplyInput,
    output: AppliedResult,
    effects: "external",
    role: "viewer",
    mcp: false,
    run: async (input, context) => ({ result: await apply(run, context, input) }),
  });
