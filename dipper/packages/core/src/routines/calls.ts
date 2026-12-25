// What a routine without a chat runs (concept/routines.md#a-routine-without-ai): the command its
// task names, whether it may, and what it still needs its owner's permission for.
import Type from "typebox";
import { Value } from "typebox/value";
import { personOf } from "../access/person.ts";
import { asksFirst } from "../asks.ts";
import type { Command, Commands, Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { checkedCall } from "../calls/command.ts";
import { offers, unknownCommand } from "../surface.ts";
import { callOf, runsAlone, workflowIn, type TaskCall } from "../tasks/call.ts";
import type { OneCall } from "../tasks/one.ts";
import { grantMatches, grantTargetOf } from "./grants.ts";
import type { StoredRoutine } from "./schema.ts";
import { givenOn } from "../workflows/due.ts";
import { aroundOf } from "../workflows/files.ts";
import { Given } from "../workflows/schema.ts";
import { workFor } from "../workflows/start.ts";

const GivenByName = Type.Record(Type.String(), Given);

/** What the call would change, in words, when only a grant lets a routine make it. */
const askedFor = ({ command, input }: OneCall): string | undefined =>
  grantTargetOf(command, input)?.label;

/** The grant that lets the routine make the call, in the words its owner was shown. */
export const grantFor = (
  { grants }: Pick<StoredRoutine, "grants">,
  { command, input }: OneCall,
): string | undefined => grants.find((grant) => grantMatches(grant, command, input))?.label;

/** What the routine still needs its owner's permission to do, or undefined when it may run. */
export function needsOf({
  task,
  grants,
}: Pick<StoredRoutine, "task" | "grants">): string | undefined {
  const call = task ? callOf(task) : undefined;
  return call === undefined || grantFor({ grants }, call) !== undefined
    ? undefined
    : askedFor(call);
}

export const needsWords = (needs: string): string => `It needs your permission first: ${needs}.`;

/** Refuses a routine that still needs its owner's permission. */
export function refuseUnpermitted(routine: Pick<StoredRoutine, "task" | "grants">): void {
  const needs = needsOf(routine);
  if (needs !== undefined) {
    throw new CommandError("forbidden", needsWords(needs));
  }
}

function refuseUngrantable(command: Command, call: OneCall, keepsGrants: boolean): void {
  const { command: name, input } = call;
  const asked = askedFor(call);
  if (asked === undefined && asksFirst(command, input)) {
    throw new CommandError("forbidden", `A routine can't run ${name}, which asks each time.`);
  }
  if (asked !== undefined && !keepsGrants) {
    throw new CommandError(
      "forbidden",
      `Only a recurring routine on a schedule can hold the permission ${name} needs.`,
    );
  }
}

/**
 * Refuses a task the person couldn't run themselves from here, one that must ask each time, and one
 * that changes something where no permission can be kept, which only a timed recurring routine has.
 */
export async function checkTask(
  context: Context,
  commands: Commands,
  task: TaskCall,
  { keepsGrants }: { readonly keepsGrants: boolean },
): Promise<void> {
  const call = callOf(task);
  const { command: name, input } = call;
  const command = commands.find(name);
  if (command === undefined || !offers(context.surface, command)) {
    const { message } = unknownCommand(name, context.surface).error;
    throw new CommandError("not_found", message);
  }
  if (!runsAlone(command)) {
    throw new CommandError("forbidden", `A routine can't run ${name} by itself.`);
  }
  const refused = await checkedCall(command, { input, context }, async () =>
    Promise.resolve(undefined),
  );
  if (refused !== undefined) {
    throw new CommandError(refused.error.code, `${name} can't run so. ${refused.error.message}`);
  }
  refuseUngrantable(command, call, keepsGrants);
  const workflow = workflowIn(task.name);
  if (workflow !== undefined && Value.Check(GivenByName, task.input)) {
    // The day stands for whichever it is due on.
    const given = givenOn(task.input, {
      ...{ timezone: context.timezone, at: context.now() },
    });
    const owner = personOf(context);
    const around = aroundOf(context.repoDir, commands);
    await workFor(around, { name: workflow, given, owner, tells: false });
  }
  if (name === "function.run") {
    const found = await commands.run("function.get", { name: input["name"] }, context);
    if (!found.ok) {
      throw new CommandError(found.error.code, found.error.message);
    }
  }
}
