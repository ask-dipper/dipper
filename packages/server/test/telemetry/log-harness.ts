// The server's log for tests: the lines it logs while a test listens.
import { addLogSink, type LogLine } from "../../src/telemetry/log.ts";

const stops: (() => void)[] = [];

/** The lines the server logs from now on, until stopLogLines. */
export function logLines(): LogLine[] {
  const lines: LogLine[] = [];
  stops.push(addLogSink((line) => lines.push(line)));
  return lines;
}

/** Detect any extra payload, such as a raw thrown error, sent alongside the line. */
export function extraLogArguments(): unknown[] {
  const values: unknown[] = [];
  stops.push(
    addLogSink((_line, ...extra: unknown[]) => {
      values.push(...extra);
    }),
  );
  return values;
}

/** Stops every logLines from listening. A test file calls it after each test. */
export function stopLogLines(): void {
  for (const stop of stops.splice(0)) {
    stop();
  }
}
