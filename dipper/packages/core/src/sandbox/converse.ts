// One code run, from Dipper's side of the pipe (concept/sandbox.md): send the script, answer each
// call the run makes, and read its last line, within the run's limits.
import type { Readable } from "node:stream";
import { Value } from "typebox/value";
import type { Envelope } from "../calls/command.ts";
import { duration } from "../duration.ts";
import { CommandError } from "../errors.ts";
import { hearingWaits } from "../gate.ts";
import { startClock } from "./clock.ts";
import { CONTAINER, LIMITS, LONGER, type Limits } from "./limits.ts";
import { linesOf } from "./lines.ts";
import { RunLine, type RunDone } from "./protocol.ts";
import type { Sandbox, SandboxProcess } from "./sandbox.ts";
import { parsedJson } from "../json.ts";
import { overLimit } from "../past-limit.ts";

/** What one run is asked to do. */
export interface Talk {
  readonly code: string;
  /** The source of each saved function the script uses, by name (concept/functions.md). */
  readonly functions?: Readonly<Record<string, string>> | undefined;
  /** What the script starts with, as JSON, such as a function's tables. */
  readonly given?: unknown;
  /** Runs one command the script calls, as the person. The signal fires when the run stops. */
  readonly call: (
    name: string,
    input: unknown,
    asked: { readonly signal: AbortSignal; readonly show: boolean },
  ) => Promise<Envelope>;
  /** Fires when the caller stops waiting. */
  readonly signal?: AbortSignal | undefined;
  readonly limits?: Limits;
}

/** How a run ended, with each command it called and how long it took. */
export interface Finished {
  readonly done: RunDone;
  readonly calls: readonly { readonly command: string; readonly ok: boolean }[];
  readonly ms: number;
}

const stopped = (why: string) => new CommandError("invalid_input", `The run stopped: ${why}`);
/** Stopped at a limit that a run may have more of (LONGER in limits.ts). */
const atLimit = (why: string) => overLimit(`The run stopped: ${why}`);

/** The last characters the container wrote on stderr, which say why it couldn't start. */
function tailOf(stream: Readable): () => string {
  let tail = "";
  stream.on("data", (chunk: Buffer) => {
    tail = (tail + chunk.toString("utf8")).slice(-2000);
  });
  return () => tail.trim();
}

/** A function's own run already has the most that memory allows, so accepting more can't help it. */
function tooMuchRead({ bytesIn }: Limits): CommandError {
  const over = bytesIn < LONGER.bytesIn ? atLimit : stopped;
  return over(`it read more than ${String(bytesIn / (1024 * 1024))} MB of results.`);
}

/** The run's deadline and the caller's signal, as one signal that stops the process. */
function stopper(child: SandboxProcess, limits: Limits, caller: AbortSignal | undefined) {
  const stop = new AbortController();
  const clock = startClock(limits, () => {
    stop.abort(atLimit(`it took longer than ${duration(limits.ms)}.`));
  });
  const onCaller = () => {
    stop.abort(new CommandError("upstream", "The run was stopped before it finished."));
  };
  caller?.addEventListener("abort", onCaller, { once: true });
  stop.signal.addEventListener("abort", child.stop, { once: true });
  return {
    signal: stop.signal,
    onWait: clock.onWait,
    abort: (reason: CommandError) => {
      stop.abort(reason);
    },
    end: () => {
      clock.end();
      caller?.removeEventListener("abort", onCaller);
      child.stop();
    },
  };
}

function parseLine(line: string): RunLine {
  const parsed = parsedJson(line);
  if (!Value.Check(RunLine, parsed)) {
    throw stopped("it wrote a line Dipper couldn't read. Print with print(), which Dipper keeps.");
  }
  return parsed;
}

/** Runs the code once in a fresh container and returns how it ended. Throws a CommandError. */
export async function converse(sandbox: Sandbox, talk: Talk): Promise<Finished> {
  const limits = talk.limits ?? LIMITS;
  const started = performance.now();
  const child = sandbox.start();
  const stderr = tailOf(child.stderr);
  const stop = stopper(child, limits, talk.signal);
  child.stdin.on("error", () => {
    stop.abort(new CommandError("upstream", `The run ended early. ${stderr()}`.trim()));
  });
  const calls: { command: string; ok: boolean }[] = [];
  let bytesIn = 0;
  try {
    const { code, functions, given } = talk;
    child.stdin.write(`${JSON.stringify({ code, functions, given })}\n`);
    for await (const line of linesOf(child.stdout, limits.bytesOut)) {
      const message = parseLine(line);
      if ("done" in message) {
        return { done: message.done, calls, ms: Math.round(performance.now() - started) };
      }
      if (calls.length >= limits.calls) {
        throw atLimit(`it called more than ${String(limits.calls)} commands.`);
      }
      const asked = { signal: stop.signal, show: message.show === true };
      const envelope = await hearingWaits(stop.onWait, async () =>
        talk.call(message.call, message.input, asked),
      );
      stop.signal.throwIfAborted();
      calls.push({ command: message.call, ok: envelope.ok });
      const reply = `${JSON.stringify({ envelope })}\n`;
      bytesIn += Buffer.byteLength(reply);
      if (bytesIn > limits.bytesIn) {
        throw tooMuchRead(limits);
      }
      child.stdin.write(reply);
    }
    stop.signal.throwIfAborted();
    // Docker says nothing of a container that ran out of memory.
    const why =
      stderr() ||
      `It may have needed more than its ${CONTAINER.memory.replace("g", " GB")} of memory.`;
    throw new CommandError("upstream", `The run ended without finishing. ${why}`);
  } catch (error) {
    // Once the run is stopped, its reason is why everything after failed.
    if (stop.signal.aborted && stop.signal.reason instanceof CommandError) {
      throw stop.signal.reason;
    }
    throw error;
  } finally {
    stop.end();
  }
}
