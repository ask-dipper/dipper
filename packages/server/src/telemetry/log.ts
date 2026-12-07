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

/**
 * Where a line goes. With a line that reports a failure (reportError), a sink also gets what was
 * thrown, such as for a backend that keeps its stack trace. The container's output writes only
 * the line, never what was thrown, whose message may quote a person's data.
 */
export type LogSink = (line: LogLine, error?: unknown) => void;

/** Where lines go. The container's output is always first. */
const sinks: LogSink[] = [writeLine];

/** Also sends every later line to `sink`. Returns how to stop. */
export function addLogSink(sink: LogSink): () => void {
  const entry: LogSink = (...args) => {
    sink(...args);
  };
  sinks.push(entry);
  return () => {
    const index = sinks.indexOf(entry);
    if (index !== -1) {
      sinks.splice(index, 1);
    }
  };
}

/** Hands the line to every sink, with what was thrown when it reports a failure. */
function emit(level: Level, event: string, fields: Fields, ...error: [] | [unknown]): void {
  const id = requests.getStore();
  const line = {
    level,
    event,
    fields: { ...(id === undefined ? {} : { request_id: id }), ...fields },
  };
  for (const sink of sinks) {
    sink(line, ...error);
  }
}

/** Logs that `event` happened, such as web_server_started, with fields that hold no one's data. */
export function log(level: Level, event: string, fields: Fields = {}): void {
  emit(level, event, fields);
}

/**
 * Reports a failure, such as request_crashed: logged by the error's class, never its message, and
 * handed whole to the sinks that keep errors. At warn for a failure the caller caused.
 */
export function reportError(
  event: string,
  error: unknown,
  level: Exclude<Level, "info"> = "error",
): void {
  emit(level, event, { error: errorName(error) }, error);
}

/** An error's class, such as TypeError, which says what went wrong without quoting any data. */
export function errorName(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}
