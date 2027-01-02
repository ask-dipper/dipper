// Runs one Python job: a JSON line in, log lines and one result line out.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

/** Python ended without an answer, so trying again is right. */
export class Lost extends Error {}

/** Python answered that it failed. `final` means a retry would only fail again. */
export class Failed extends Error {
  readonly final: boolean;
  /** Words written for people. Anything else may quote a source, so Python withholds it. */
  readonly words: string | undefined;
  constructor(said: Said) {
    super(`${said.error ?? "Error"}${said.at?.length ? ` at ${said.at.join(", ")}` : ""}`);
    this.final = said.final === true;
    this.words = said.message;
  }
}

interface Said {
  readonly result?: unknown;
  readonly error?: string;
  readonly message?: string;
  readonly final?: boolean;
  readonly at?: readonly string[];
  readonly log?: string;
}

export interface Ask {
  readonly op: "describe" | "claim" | "read" | "publish" | "revoke" | "cleanup" | "loaded";
  /** Every operation but `describe`, which takes several. */
  readonly source?: string;
  readonly [key: string]: unknown;
}

// Python stops itself three seconds after its input closes. This is for one that can't.
const KILL_AFTER_MS = 5000;
const COMMAND = (process.env.LOAD_JOB ?? "python /worker/job.py").split(" ");

/**
 * Closing the job's input stops it, and the promise settles only once it is gone: whatever runs
 * next never shares the warehouse or the local state with it.
 */
export async function python<T>(
  ask: Ask,
  signal: AbortSignal,
  heard: (line: string) => void = () => undefined,
): Promise<T> {
  signal.throwIfAborted();
  const [command = "python", ...args] = COMMAND;
  const job = spawn(command, args, { detached: true, stdio: ["pipe", "pipe", "ignore"] });
  const kill = () => {
    try {
      process.kill(-(job.pid ?? NaN), "SIGKILL");
    } catch {
      // The whole group is gone already.
    }
  };
  let timer: NodeJS.Timeout | undefined;
  const stop = () => {
    job.stdin.end();
    timer = setTimeout(kill, KILL_AFTER_MS);
  };
  let said: Said | undefined;
  const ended = new Promise<void>((resolve, reject) => {
    job.once("error", reject);
    job.once("close", () => resolve());
  });
  createInterface({ input: job.stdout }).on("line", (line) => {
    const next = JSON.parse(line) as Said;
    if (next.log !== undefined) heard(next.log);
    else said = next;
  });
  // A job that died before reading its request closes this pipe first.
  job.stdin.on("error", () => undefined);
  signal.addEventListener("abort", stop, { once: true });
  try {
    job.stdin.write(`${JSON.stringify(ask)}\n`);
    await ended;
  } finally {
    signal.removeEventListener("abort", stop);
    clearTimeout(timer);
    kill();
  }
  signal.throwIfAborted();
  if (said === undefined) throw new Lost("Python ended without an answer");
  if (said.error !== undefined) throw new Failed(said);
  return said.result as T;
}
