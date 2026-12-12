// The app server's log (concept/measurement.md#errors-logs-and-traces): one JSON object per line
// on the container's output, so `docker compose logs` shows every error, log, and warning. A
// backend that keeps them elsewhere joins as one more sink (addLogSink).
// Each line carries the ID of the request it was written in, which the request's trace carries
// too. A line names what happened and names fields, never their values: no addresses, inputs,
// results, or error messages, which may quote a person's data.
import { AsyncLocalStorage } from "node:async_hooks";

type Level = "info" | "warn" | "error";

/** Facts about the event that hold no one's data, such as a status or an error's class. */
type Fields = Readonly<Record<string, string | number | boolean>>;

/** One line: the event's name, and its fields with the request's ID among them. */
export interface LogLine {
  readonly level: Level;
  readonly event: string;
  readonly fields: Fields;
}

const requests = new AsyncLocalStorage<string>();

/** Runs `run`, and everything it starts, as the request with this ID. */
export function withRequestId<T>(id: string, run: () => T): T {
  return requests.run(id, run);
}

/** Writes the line to the container's output: errors and warnings to stderr, the rest to stdout. */
function writeLine(line: LogLine): void {
  const text = JSON.stringify({
    time: new Date().toISOString(),
    level: line.level,
    event: line.event,
    ...line.fields,
  });
  (line.level === "info" ? process.stdout : process.stderr).write(`${text}\n`);
}

/** Every destination receives the same structured line. No exception object leaves the caller. */
export type LogSink = (line: LogLine) => void;

/** Where lines go. The container's output is always first. */
const sinks: LogSink[] = [writeLine];

/** Also sends every later line to `sink`. Returns how to stop. */
export function addLogSink(sink: LogSink): () => void {
  const entry: LogSink = (line) => {
    sink(line);
  };
  sinks.push(entry);
  return () => {
    const index = sinks.indexOf(entry);
    if (index !== -1) {
      sinks.splice(index, 1);
    }
  };
}

/** Logs that `event` happened, with fields that hold no one's data. */
export function log(level: Level, event: string, fields: Fields = {}): void {
  const id = requests.getStore();
  const line = {
    level,
    event,
    fields: { ...(id === undefined ? {} : { request_id: id }), ...fields },
  };
  for (const sink of sinks) {
    sink(line);
  }
}

/** Report the error class alone. Messages, stack traces, causes and request bodies stay out. */
export function reportError(
  event: string,
  error: unknown,
  level: Exclude<Level, "info"> = "error",
): void {
  log(level, event, { error: errorName(error) });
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
