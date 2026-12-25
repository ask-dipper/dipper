// What function.apply takes, for the command, the question in chat, and a routine that runs it
// (concept/connections.md#making-changes).
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import type { Commands, Context } from "../command.ts";
import { resultOf } from "../calls/command.ts";
import { CommandError } from "../errors.ts";
import { FunctionResult, FunctionRunInput, type Proposed } from "../functions/schema.ts";
import { strict } from "../strict.ts";
import { changeLines, checkAllowed } from "./propose.ts";

/** The one command that changes other tools. */
export const APPLY = "function.apply";

const LIMIT = 25;
const DATA_HOURS = 48;

const { name, tables, params } = FunctionRunInput.properties;

export const ApplyInput = Type.Object(
  {
    ...{ name, tables, params },
    code: Type.String({
      description: "changes.code from function.run, for the code that was seen.",
    }),
    seen: Type.Optional(
      Type.String({
        description:
          "changes.seen from function.run, for the list that was seen. Needed anywhere but in a routine, which leaves it out since each run has its own list.",
      }),
    ),
    limit: Type.Optional(
      Type.Integer({
        minimum: 1,
        maximum: 50,
        description: `The most changes to make. A run that asks for more makes none. ${String(LIMIT)} unless you say.`,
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

/** Runs the function to see what it would change now. Refuses when that isn't what was allowed. */
export async function proposedNow(
  { run }: Pick<Commands, "run">,
  context: Context,
  { name: called, tables: given, params: arguments_, code, seen }: ApplyInput,
): Promise<Proposed> {
  const input = { name: called, tables: given, params: arguments_ };
  const result = resultOf(await run("function.run", input, context));
  if (!Value.Check(FunctionResult, result) || result.changes === undefined) {
    throw new CommandError(
      "invalid_input",
      `${called} makes no changes in other tools, so run it with function.run.`,
    );
  }
  checkAllowed({ name: called, code, seen }, result.changes);
  return result.changes;
}

/** What it would change now, for the question that asks about it. */
export const nowWords = ({ requests }: Proposed): string =>
  requests.length === 0
    ? "If it ran now, it would change nothing."
    : `If it ran now, it would make ${requests.length === 1 ? "this change" : `these ${String(requests.length)} changes`}:\n${changeLines(requests)}`;
