// function.apply (concept/connections.md#making-changes): runs a function that changes something in
// another tool, and makes each change as the function asks for it. A yes covers the function's code
// and a limit. In chat the person gives it once (function.approval.list), and a routine without AI
// has its owner's from when it was set up (concept/routines.md#a-routine-without-ai).
import { bundleOf, findFunction } from "../apps/functions.ts";
import { defineCommand, type Command, type Context } from "../command.ts";
import {
  APPLY,
  ApplyInput,
  approvalOf,
  covers,
  dataHoursOf,
  limitOf,
} from "../connections/apply.ts";
import { AppliedResult } from "../connections/schema.ts";
import { checkMade, liveChanges, stoppedPartway } from "../connections/make.ts";
import { CommandError, required } from "../errors.ts";
import { checkCode, codeName } from "../functions/code.ts";
import { auditOf } from "../usage/audit.ts";
import { personKey } from "../access/person.ts";
import { runLive, type RunCommand } from "./function-run.ts";

const HOUR_MS = 3_600_000;

/** Refuses changes decided on data that hasn't been brought up to date. */
function checkCurrent({ now }: Context, asOf: string | null, hours: number): void {
  if (asOf !== null && now().getTime() - new Date(asOf).getTime() > hours * HOUR_MS) {
    throw new CommandError(
      "upstream",
      `The data it decides on is complete only up to ${asOf}, more than ${String(hours)} hours ago.`,
    );
  }
}

/**
 * The code this run may use: what the call names, while that is still the function's code. A routine
 * set up for earlier code goes on once its owner has allowed the new code in chat.
 */
async function allowedCode(context: Context, input: ApplyInput): Promise<string> {
  const { name, code } = input;
  const { sources } = await bundleOf(context, await findFunction(context, name));
  const now = codeName(sources);
  if (now !== code && context.surface.name === "schedule") {
    const allowed = await context.functionApprovals?.list(personKey(context.person.email));
    if (allowed?.some((each) => covers(each, input, now)) === true) {
      return now;
    }
  }
  checkCode(name, code, sources);
  return now;
}

async function apply(run: RunCommand, context: Context, input: ApplyInput) {
  const { name, tables, params } = input;
  const connections = required(context.connections, "Nothing here reaches outside APIs.");
  const { person, surface, now, signal } = context;
  const code = await allowedCode(context, input);
  if (context.lastingYes === true) {
    const approvals = required(context.functionApprovals, "Nothing here keeps approvals.");
    await approvals.set(personKey(person.email), approvalOf(input, now()));
  }
  const changes = liveChanges({
    ...{ connections, store: auditOf(context), now, signal, limit: limitOf(input) },
    by: {
      ...{ person: person.email, function: name, surface: surface.name },
      partOf: context.auditOperation?.(),
    },
  });
  const wanted = {
    ...{ name, code },
    ...(tables === undefined ? {} : { tables }),
    ...(params === undefined ? {} : { params }),
  };
  const live = {
    change: changes.make,
    before: (asOf: string | null) => {
      checkCurrent(context, asOf, dataHoursOf(input));
    },
  };
  const result = await runLive(run, context, wanted, live).catch((error: unknown) => {
    throw error instanceof CommandError ? stoppedPartway(name, changes, error) : error;
  });
  checkMade(name, changes);
  return {
    function: name,
    ...(result.summary === undefined ? {} : { summary: result.summary }),
    warnings: result.warnings,
    changes: [...changes.made],
  };
}

export const functionApply = (run: RunCommand): Command =>
  defineCommand({
    name: APPLY,
    description:
      "Runs a function that changes something in another tool, and makes each change as it goes, once. Run it with function.run first, which lists the changes and makes none, and give the code from there. Nothing is sent when the code is other by then, or rests on old data. It stops at its limit, once the tool asks to slow down, and when it can't tell whether a change happened, and says what it had changed by then. Returns each change and what the tool answered.",
    guidance:
      "Use when the person wants a function's changes made in another tool, such as pausing ads or sending an order, after function.run showed what they are. The person can allow a function once, and it then runs without asking until its code changes. After a run that stopped partway, never run it again before the person has looked in the other tool: it starts from the beginning. For one that should do it on a schedule, make a routine whose task is command:function.apply.",
    input: ApplyInput,
    output: AppliedResult,
    effects: "external",
    role: "viewer",
    mcp: false,
    run: async (input, context) => ({ result: await apply(run, context, input) }),
  });
