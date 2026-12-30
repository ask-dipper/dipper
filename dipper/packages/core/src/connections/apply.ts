// What function.apply takes, for the command, the question in chat, and a routine that runs it
// (concept/connections.md#making-changes).
import { listed } from "@dipper/contracts";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { personKey } from "../access/person.ts";
import type { Commands, Context } from "../command.ts";
import { resultOf } from "../calls/command.ts";
import { CommandError } from "../errors.ts";
import {
  FunctionResult,
  FunctionRunInput,
  LATER_STEPS,
  type Proposed,
} from "../functions/schema.ts";
import { strict } from "../strict.ts";
import type { FunctionApproval } from "./approvals.ts";
import { changeLines } from "./propose.ts";

/** The one command that runs a function which changes other tools. */
export const APPLY = "function.apply";

const LIMIT = 25;
const DATA_HOURS = 48;

const { name, tables, params } = FunctionRunInput.properties;

export const ApplyInput = Type.Object(
  {
    ...{ name, tables, params },
    code: Type.String({
      description:
        "changes.code from function.run, or code from function.get when that takes too long in chat. Nothing is sent once the function, or one it uses, is other code.",
    }),
    limit: Type.Optional(
      Type.Integer({
        minimum: 1,
        maximum: 50,
        description: `The most changes to make. A run that asks for more stops there. ${String(LIMIT)} unless you say.`,
      }),
    ),
    dataWithinHours: Type.Optional(
      Type.Integer({
        minimum: 1,
        maximum: 24 * 31,
        description: `Change nothing when the tables' data is older than this. ${String(DATA_HOURS)} unless you say.`,
      }),
    ),
  },
  strict,
);
export type ApplyInput = Static<typeof ApplyInput>;

export const limitOf = ({ limit = LIMIT }: ApplyInput): number => limit;
export const dataHoursOf = ({ dataWithinHours = DATA_HOURS }: ApplyInput): number =>
  dataWithinHours;

/** What a routine that runs this does each time, in words. */
export const applyWords = (input: ApplyInput): string =>
  `Let ${input.name} make up to ${String(limitOf(input))} changes in other tools`;

export const changesNothing = (called: string): CommandError =>
  new CommandError(
    "invalid_input",
    `${called} makes no changes in other tools, so run it with function.run.`,
  );

/** Runs the function to see what it would change now. Refuses other code than was allowed. */
export async function proposedNow(
  { run }: Pick<Commands, "run">,
  context: Context,
  { name: called, tables: given, params: arguments_, code }: Omit<FunctionRunInput, "draft">,
): Promise<Proposed> {
  const input = { name: called, tables: given, params: arguments_, code };
  const result = resultOf(await run("function.run", input, context));
  if (!Value.Check(FunctionResult, result) || result.changes === undefined) {
    throw changesNothing(called);
  }
  return result.changes;
}

/** Why a run asked for more than its limit goes wrong, or undefined for one within it. */
export const overLimit = ({ requests }: Proposed, limit: number): string | undefined =>
  requests.length > limit
    ? `It would ask for ${String(requests.length)} changes now, and its limit is ${String(limit)}, so it would stop partway.`
    : undefined;

/** Whether an earlier yes covers this run: the same code, and no more than the person saw. */
export const covers = (approval: FunctionApproval, input: ApplyInput, code: string): boolean =>
  approval.function === input.name &&
  approval.code === code &&
  limitOf(input) <= approval.limit &&
  dataHoursOf(input) <= approval.dataWithinHours;

/** Whether the person already lets this run go ahead without asking (connections/approvals.ts). */
export async function runsAllowed(context: Context, input: unknown): Promise<boolean> {
  if (context.functionApprovals === undefined || !Value.Check(ApplyInput, input)) {
    return false;
  }
  const mine = await context.functionApprovals.list(personKey(context.person.email));
  return mine.some((each) => covers(each, input, input.code));
}

/** The person's yes that lasts until the code changes, as this input would have it. */
export const approvalOf = (input: ApplyInput, at: Date): FunctionApproval => ({
  function: input.name,
  code: input.code,
  limit: limitOf(input),
  dataWithinHours: dataHoursOf(input),
  at: at.toISOString(),
});

/** What it would change now, for the question that asks about a routine. */
export function nowWords(now: Proposed, limit: number): string {
  const { passes, requests, tools = [], waits } = now;
  const can = tools.length === 0 ? undefined : `It can make changes in ${listed(tools)}.`;
  const list =
    requests.length === 0
      ? "If it ran now, it would change nothing."
      : `If it ran now, it would make ${requests.length === 1 ? "this change" : `these ${String(requests.length)} changes`}:\n${changeLines(requests)}`;
  return [list, waits === true ? LATER_STEPS : undefined, can, passes, overLimit(now, limit)]
    .filter((each) => each !== undefined)
    .join("\n");
}
