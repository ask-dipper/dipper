// Going past a usual limit once a person accepts what it costs (concept/commands.md#past-a-usual-limit).
// The usual limits keep one job from slowing Dipper for everyone. They stop a job with over_limit, and
// the same call with pastLimit: true gets the longer ones here. The chat asks the person first, and
// the page asks before a download.
import Type, { type TLiteral, type TOptional } from "typebox";
import type { CallContext } from "./calls/caller.ts";
import { duration } from "./duration.ts";
import { CommandError } from "./errors.ts";
import { fieldsOf } from "./json.ts";

/** What a job may take once the person accepted it. */
export const ACCEPTED = {
  /** A query: Cube's answer, reading its rows, and SQL over them, each. */
  queryMs: 10 * 60_000,
  scriptMs: 10 * 60_000,
  functionMs: 60 * 60_000,
} as const;

/** How long each command that takes pastLimit may run with it. */
const LONGEST: ReadonlyMap<string, number> = new Map([
  ["query.run", ACCEPTED.queryMs],
  ["dataset.run", ACCEPTED.queryMs],
  ["code.run", ACCEPTED.scriptMs],
  ["code.read", ACCEPTED.scriptMs],
  ["function.run", ACCEPTED.functionMs],
]);

/** The input that says the person accepts going past the usual limit, which `usual` states. */
export const pastLimit = (usual: string): TOptional<TLiteral<true>> =>
  Type.Optional(
    Type.Literal(true, {
      description: `Goes past the usual limit: ${usual}. Give it only once the usual limit stopped this same call, or when the person said it may take longer. In Dipper's chat the person is asked first. Anywhere else, ask them before you give it.`,
    }),
  );

/** How long the call may run past its usual limit, or undefined when it doesn't ask to. */
export function pastLimitMs(command: string, input: unknown): number | undefined {
  return fieldsOf(input).get("pastLimit") === true ? LONGEST.get(command) : undefined;
}

/** Whether a command can be given pastLimit in the chat. */
export const takesPastLimit = (command: string): boolean => LONGEST.has(command);

/** What a routine may be allowed to go past the limit with: the function or dataset it names, or its queries. */
export function pastLimitTarget(
  command: string,
  input: unknown,
): { readonly target: string; readonly label: string } | undefined {
  const most = pastLimitMs(command, input);
  if (most === undefined) {
    return undefined;
  }
  const fields = fieldsOf(input);
  const parts = ["name", "app", "dataset"].flatMap((key) => {
    const value = fields.get(key);
    return typeof value === "string" ? [value] : [];
  });
  const what =
    parts.length > 0
      ? parts.join(" ")
      : command === "query.run"
        ? "any query"
        : "any script it writes";
  return {
    target: `limit:${parts.length > 0 ? parts.join(":") : "*"}`,
    label: `Run ${what} for up to ${duration(most)}`,
  };
}

/** A job stopped at a usual limit, which the person may accept going past. */
export const overLimit = (message: string, options?: ErrorOptions): CommandError =>
  new CommandError("over_limit", message, options);

/** Whether the person accepted that this call goes past the usual limits. */
export const acceptedIn = ({ pastLimit: accepted }: Pick<CallContext, "pastLimit">): boolean =>
  accepted === true;

const TO_GO_PAST = "To go past that,";

function howOn({ surface }: Pick<CallContext, "surface">): string {
  if (surface.name === "sandbox") {
    return `${TO_GO_PAST} run the whole script again with pastLimit: true, once the person accepts it.`;
  }
  return surface.name === "chat"
    ? `${TO_GO_PAST} run it again with pastLimit: true. Dipper asks the person first.`
    : `${TO_GO_PAST} give pastLimit: true, once whoever it is for accepts that it takes longer.`;
}

/** The error, and how to go on where a usual limit stopped the job. The page asks in its own words. */
function explained(error: unknown, context: CallContext): unknown {
  if (
    !(error instanceof CommandError) ||
    error.code !== "over_limit" ||
    context.surface.name === "web" ||
    // A function's own run has said it already.
    error.message.includes(TO_GO_PAST)
  ) {
    return error;
  }
  const { message, plain } = error;
  const why = `${message} ${howOn(context)}`;
  return new CommandError("over_limit", plain === undefined ? why : { message: why, plain }, {
    cause: error,
  });
}

/** Runs a command that takes pastLimit, with the longer limits when the call accepts them. */
export async function withPastLimit<C extends CallContext, T>(
  context: C,
  accepted: true | undefined,
  run: (context: C) => Promise<T>,
): Promise<T> {
  if (accepted === true || acceptedIn(context)) {
    return run({ ...context, pastLimit: true });
  }
  try {
    return await run(context);
  } catch (error) {
    throw explained(error, context);
  }
}

/** The same for what comes in pieces, after the command answered. */
export async function* explainedPieces<T>(
  context: CallContext,
  pieces: AsyncIterable<T>,
): AsyncGenerator<T> {
  try {
    yield* pieces;
  } catch (error) {
    throw acceptedIn(context) ? error : explained(error, context);
  }
}
