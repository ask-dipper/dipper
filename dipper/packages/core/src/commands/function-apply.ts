// function.apply (concept/connections.md#making-changes): runs a function that changes something in
// another tool, and makes each change as the function asks for it. A yes covers the function's code
// and a limit. In chat the person gives it once (function.approval.list), and a routine without AI
// has its owner's from when it was set up (concept/routines.md#a-routine-without-ai).
import Type from "typebox";
import { bundleOf, findFunction } from "../apps/functions.ts";
import { defineCommand, type Command, type Commands, type Context } from "../command.ts";
import {
  APPLY,
  ApplyInput,
  approvalOf,
  covers,
  dataHoursOf,
  limitOf,
  runOf,
  runsAllowed,
} from "../connections/apply.ts";
import { AppliedResult } from "../connections/schema.ts";
import { checkMade, liveChanges, stoppedPartway } from "../connections/make.ts";
import { CommandError, required } from "../errors.ts";
import { checkCode, codeName } from "../functions/code.ts";
import { runApart, runsApart } from "./run-apart.ts";
import { StartedFunction } from "../functions/schema.ts";
import { auditOf } from "../usage/audit.ts";
import { personKey } from "../access/person.ts";
import { runLive, type Live, type RunCommand } from "./function-run.ts";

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
    const approvals = await context.functionApprovals?.list(personKey(context.person.email));
    if (approvals?.some((each) => covers(each, input, now)) === true) {
      return now;
    }
  }
  checkCode(name, code, sources);
  return now;
}

/** Checks the code, and keeps the person's yes when it lasts. */
async function allowed(context: Context, input: ApplyInput): Promise<string> {
  const code = await allowedCode(context, input);
  if (context.lastingYes === true) {
    const approvals = required(context.functionApprovals, "Nothing here keeps approvals.");
    await approvals.set(personKey(context.person.email), approvalOf(input, context.now()));
  }
  return code;
}

async function apply(run: RunCommand, context: Context, input: ApplyInput) {
  const { name } = input;
  const { person, surface, now, signal, functionRun } = context;
  const code = await allowed(context, input);
  const unseen = surface.name === "schedule" || (await runsAllowed(context, { ...input, code }));
  const changes = liveChanges({
    ...{ store: auditOf(context), now, signal, limit: limitOf(input), unseen },
    by: {
      ...{ person: person.email, function: name, surface: surface.name },
      get partOf() {
        return context.auditOperation?.();
      },
    },
  });
  const live: Live = {
    change: async (change) => {
      if (functionRun !== undefined) {
        // Once it was told to end, it may be starting over, so nothing more is sent.
        functionRun.signal.throwIfAborted();
        functionRun.changing = true;
      }
      // Recorded only now, since a run that has changed nothing may start over.
      await context.beforeEffect?.();
      return changes.make(change);
    },
    before: (asOf: string | null) => {
      checkCurrent(context, asOf, dataHoursOf(input));
    },
  };
  const result = await runLive(run, context, runOf({ ...input, code }), live).catch(
    (error: unknown) => {
      throw error instanceof CommandError ? stoppedPartway(name, changes, error) : error;
    },
  );
  checkMade(name, changes);
  return {
    function: name,
    ...(result.summary === undefined ? {} : { summary: result.summary }),
    warnings: result.warnings,
    changes: [...changes.made],
  };
}

export const functionApply = (commands: Commands): Command =>
  defineCommand({
    name: APPLY,
    description:
      "Runs a function that changes something in another tool, and makes each change as it goes, once. Run it with function.run first, which lists the changes and makes none, and give the code from there. Nothing is sent when the code is other by then, or rests on old data. It stops at its limit, once the tool asks to slow down, and when it can't tell whether a change happened, and says what it had changed by then. Returns each change and what the tool answered, or its run when it takes longer than 20 seconds, which goes on by itself for up to 10 minutes.",
    guidance:
      "Use when the person wants a function's changes made in another tool, such as pausing ads or sending an order, after function.run showed what they are. The person can allow a function once, and it then runs without asking until its code changes. When it gives a run, never start it again: in Dipper's chat say it is running and end your turn, and elsewhere wait with run.wait. After a run that stopped partway, never run it again before the person has looked in the other tool: it starts from the beginning. For one that should do it on a schedule, make a routine whose task is command:function.apply.",
    input: ApplyInput,
    output: Type.Union([AppliedResult, StartedFunction]),
    starts: "run",
    effects: "external",
    role: "viewer",
    mcp: false,
    run: async (input, context) => {
      if (runsApart(context)) {
        await allowed(context, input);
        return runApart(context, commands, { command: APPLY, input }, AppliedResult);
      }
      return { result: await apply(commands.run, context, input) };
    },
  });
