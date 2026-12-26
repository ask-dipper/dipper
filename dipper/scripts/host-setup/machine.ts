// The Linux machine `dipper host setup` changes: programs to run, as root or as the client's own
// account, and files to write.
import { spawn, type ChildProcess } from "node:child_process";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname } from "node:path";
import type { Readable } from "node:stream";

export interface RunOptions {
  /** Text for the program's input, where a secret goes: never in its arguments. */
  readonly input?: string;
  /** Give it a session of its own, so it can't reach the terminal this runs in. */
  readonly apart?: boolean;
  /** Show what it prints instead of returning it. */
  readonly show?: boolean;
}

export interface Machine {
  /** Runs a program and gives what it prints. Rejects when it fails. */
  readonly run: (program: string, args: readonly string[], options?: RunOptions) => Promise<string>;
  readonly exists: (path: string) => boolean;
  readonly read: (path: string) => Promise<string>;
  /**
   * Writes a file of root's whole, with its folder. Never use it in a folder the client's account
   * can change, where a link could send it elsewhere: Account writes those.
   */
  readonly write: (path: string, text: string, mode: number) => Promise<void>;
  readonly say: (text: string) => void;
}

/** A program that ended with something other than 0. */
export class Failure extends Error {
  readonly code: number | null;
  constructor(program: string, code: number | null, said: string) {
    super(`${program} failed (${String(code)})${said === "" ? "." : `: ${said}`}`);
    this.code = code;
  }
}

/** What a program has printed so far, or nothing when the terminal shows it. */
function textOf(stream: Readable | null): () => string {
  const chunks: Buffer[] = [];
  stream?.on("data", (chunk: Buffer) => chunks.push(chunk));
  return () => Buffer.concat(chunks).toString().trim();
}

const endOf = async (child: ChildProcess): Promise<number | null> =>
  new Promise((done, failed) => {
    child.once("error", failed);
    child.once("close", done);
  });

/** The terminal's Ctrl-C doesn't reach another session, so it is passed on. */
async function endOfApart(child: ChildProcess): Promise<number | null> {
  const stop = (signal: NodeJS.Signals) => {
    if (child.pid !== undefined) {
      process.kill(-child.pid, signal);
    }
  };
  process.on("SIGINT", stop).on("SIGTERM", stop);
  try {
    return await endOf(child);
  } finally {
    process.off("SIGINT", stop).off("SIGTERM", stop);
  }
}

async function run(
  program: string,
  args: readonly string[],
  { input = "", show = false, apart = false }: RunOptions = {},
): Promise<string> {
  const output = show ? "inherit" : "pipe";
  const child = spawn(program, args, { stdio: ["pipe", output, output], detached: apart });
  const out = textOf(child.stdout);
  const err = textOf(child.stderr);
  // A program that ends without reading its input is judged by its exit code.
  child.stdin?.on("error", () => undefined);
  child.stdin?.end(input);
  const code = await (apart ? endOfApart(child) : endOf(child));
  if (code !== 0) {
    throw new Failure(program, code, err());
  }
  return out();
}

async function write(path: string, text: string, mode: number): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const next = `${path}.new`;
  await writeFile(next, text, { mode });
  // An existing file keeps its mode, and umask narrows a new one's.
  await chmod(next, mode);
  await rename(next, path);
}

export const thisMachine: Machine = {
  run,
  exists: existsSync,
  read: async (path) => readFile(path, "utf8"),
  write,
  say: (text) => {
    console.log(text);
  },
};
