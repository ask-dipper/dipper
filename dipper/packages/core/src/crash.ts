// What Dipper says about its own failures (concept/measurement.md#errors-logs-and-traces): the
// command that broke, a reference that finds its log line, and where in Dipper's source it broke.
// An error's message and other stack lines may hold a person's data, so none of those leave here.
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { Person } from "./access/access.ts";
import { failure, type Failure } from "./calls/command.ts";
import { CommandError } from "./errors.ts";
import { version } from "./version.ts";

/** Dipper's folder, which holds packages/, as Node and Bun write it in a stack. */
const root = new URL("../../../", import.meta.url);
const ROOTS = [root.href, fileURLToPath(root)];

/** A line of a stack, after Dipper's folder: a source file and its line number. */
const PLACE = /^(packages\/[\w-]+\/src\/[\w./-]+\.tsx?:\d+)(?::\d+)?\)?$/u;

/** Enough to follow the way there without filling the log. */
const MOST_PLACES = 5;

interface Mark {
  /** The command that broke. */
  readonly command: string;
  /** Finds the failure's line in the log. */
  readonly reference: string;
}

/** What is safe to say about an error. */
interface CrashSite extends Partial<Mark> {
  /** The nearest of Dipper's own source lines first, such as `packages/core/src/a.ts:12`. */
  readonly at?: string;
}

const marks = new WeakMap<Error, Mark>();

/** Notes which command broke. A command that ran it leaves the first mark, and a refusal gets none. */
export function markCrash(command: string, error: unknown): void {
  if (error instanceof Error && !(error instanceof CommandError) && !marks.has(error)) {
    marks.set(error, { command, reference: randomUUID() });
  }
}

/** The error's stack lines without its message, whose text could look like one of them. */
function stackLines({ stack = "", message }: Error): string[] {
  const start = message === "" ? -1 : stack.indexOf(message);
  return (start === -1 ? stack : stack.slice(start + message.length)).split("\n");
}

function placeIn(line: string): string[] {
  const from = ROOTS.find((each) => line.includes(each));
  const place =
    from === undefined ? null : PLACE.exec(line.slice(line.indexOf(from) + from.length));
  return place?.[1] === undefined ? [] : [place[1]];
}

/** Where the error came from, or its cause when the error itself names none of Dipper's code. */
function placesOf(error: Error, seen: readonly Error[] = []): string[] {
  const places = stackLines(error).flatMap(placeIn).slice(0, MOST_PLACES);
  const { cause } = error;
  return places.length > 0 || !(cause instanceof Error) || seen.includes(cause)
    ? places
    : placesOf(cause, [...seen, error]);
}

export function crashSite(error: unknown): CrashSite {
  if (!(error instanceof Error)) {
    return {};
  }
  const places = placesOf(error);
  return { ...marks.get(error), ...(places.length === 0 ? {} : { at: places.join(", ") }) };
}

/**
 * The answer for a command that broke instead of refusing, for an agent: the raw error alone names
 * neither the command nor whose fault it is. Everyone gets the reference to quote, and Dipper's
 * support account also gets where it broke, to look up in the source of that release.
 */
export function brokeReply(
  command: string,
  error: unknown,
  { support }: Pick<Person, "support">,
): Failure {
  const said = error instanceof Error ? error.message : String(error);
  const { reference, at } = crashSite(error);
  return failure(
    "upstream",
    [
      `Dipper itself broke while running ${command}. It didn't refuse the input, so don't guess at changes to it. If the command changes something, check whether it did before you run it again.`,
      ...(reference === undefined ? [] : [`Reference for the Dipper team: ${reference}.`]),
      ...(support && at !== undefined ? [`It broke at ${at} in Dipper ${version}.`] : []),
      `The error, for whoever fixes Dipper: ${said}`,
    ].join(" "),
  );
}
