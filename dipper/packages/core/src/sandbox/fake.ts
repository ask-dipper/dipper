// A stand-in for a code run's container, for tests: a function plays the run's side of the pipe.
import { PassThrough } from "node:stream";
import { linesOf } from "./lines.ts";
import type { Sandbox } from "./sandbox.ts";

/** The run's side of the pipe: Dipper's lines, and a way to write the run's. */
export interface RunSide {
  readonly read: () => Promise<string | undefined>;
  readonly write: (line: string) => void;
  readonly complain: (text: string) => void;
}

/** A sandbox whose every run is `play`, which counts the runs it stopped. */
export function fakeSandbox(play: (run: RunSide) => Promise<void>): Sandbox & { stops: number } {
  const sandbox = {
    stops: 0,
    start: () => {
      const stdin = new PassThrough();
      const stdout = new PassThrough();
      const stderr = new PassThrough();
      const incoming = linesOf(stdin, Number.MAX_SAFE_INTEGER);
      const side: RunSide = {
        read: async () => {
          const next = await incoming.next();
          return next.done === true ? undefined : next.value;
        },
        write: (line) => {
          if (!stdout.writableEnded) {
            stdout.write(line);
          }
        },
        complain: (text) => {
          stderr.write(text);
        },
      };
      let stopped = false;
      void play(side).finally(() => {
        stdout.end();
      });
      return {
        stdin,
        stdout,
        stderr,
        stop: () => {
          if (stopped) {
            return;
          }
          stopped = true;
          sandbox.stops += 1;
          stdin.end();
          stdout.end();
        },
      };
    },
  };
  return sandbox;
}

/** The run's last line, with what it printed and its answer. */
export function doneLine(done: Record<string, unknown>): string {
  return `${JSON.stringify({ done: { printed: "", ...done } })}\n`;
}

/** A call the run makes. */
export function callLine(call: string, input: unknown = {}): string {
  return `${JSON.stringify({ call, input })}\n`;
}
