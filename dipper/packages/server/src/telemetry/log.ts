// The app server's log (concept/measurement.md#errors-logs-and-traces): one JSON object per line
// on the container's output, so `docker compose logs` shows every error, log, and warning.
// Each line carries the ID of the request it was written in, which the request's trace carries
// too. A line names what happened and names fields, never their values: no addresses, inputs,
// results, or error messages, which may quote a person's data.
import { AsyncLocalStorage } from "node:async_hooks";
import { crashSite, version } from "@dipper/core";

type Level = "info" | "warn" | "error";

/** Facts about the event that hold no one's data, such as a status or an error's class. */
type Fields = Readonly<Record<string, string | number | boolean>>;

const requests = new AsyncLocalStorage<string>();

/** Runs `run`, and everything it starts, as the request with this ID. */
export function withRequestId<T>(id: string, run: () => T): T {
  return requests.run(id, run);
}

/** The ID of the request this runs in, if any. */
export function currentRequestId(): string | undefined {
  return requests.getStore();
}

/**
 * Logs that `event` happened, with fields that hold no one's data. Errors and warnings go to
 * stderr, the rest to stdout.
 */
export function log(level: Level, event: string, fields: Fields = {}): void {
  const id = requests.getStore();
  const line = JSON.stringify({
    time: new Date().toISOString(),
    level,
    event,
    ...(id === undefined ? {} : { request_id: id }),
    ...fields,
  });
  (level === "info" ? process.stdout : process.stderr).write(`${line}\n`);
}

/** What a line says of an error: no one's data, only the kind of error and where Dipper broke. */
export interface ErrorFields {
  /** The error's class. */
  readonly error: string;
  /** The release the lines in `at` are from, since a host may have updated since. */
  readonly release: string;
  readonly command?: string;
  readonly reference?: string;
  readonly at?: string;
}

export function errorFields(error: unknown): ErrorFields {
  return { error: errorName(error), release: version, ...crashSite(error) };
}

/**
 * Reports the error's class, and the command and lines of Dipper's own source it broke in.
 * Messages, the rest of the stack and request bodies stay out.
 */
export function reportError(
  event: string,
  error: unknown,
  level: Exclude<Level, "info"> = "error",
): void {
  log(level, event, { ...errorFields(error) });
}

const CLASSES = [
  TypeError,
  RangeError,
  ReferenceError,
  SyntaxError,
  URIError,
  EvalError,
  AggregateError,
];

/** Error.name can hold arbitrary text. Only use the names of known constructors. */
export function errorName(error: unknown): string {
  if (!(error instanceof Error)) {
    return typeof error;
  }
  return CLASSES.find((type) => error instanceof type)?.name ?? "Error";
}
