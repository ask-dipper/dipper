// The server's log for tests: the lines it logs while a test listens.
import { addLogSink, type LogLine } from "../../../src/server/telemetry/log.ts";

const stops: (() => void)[] = [];

/** The lines the server logs from now on, until stopLogLines. */
export function logLines(): LogLine[] {
  const lines: LogLine[] = [];
  stops.push(addLogSink((line) => lines.push(line)));
  return lines;
}

/** What the server reports as failures from now on (reportError), until stopLogLines. */
export function reportedErrors(): unknown[] {
  const errors: unknown[] = [];
  stops.push(
    addLogSink((_line, ...error) => {
      errors.push(...error);
    }),
  );
  return errors;
}

/** Stops every logLines from listening. A test file calls it after each test. */
export function stopLogLines(): void {
  for (const stop of stops.splice(0)) {
    stop();
  }
}
