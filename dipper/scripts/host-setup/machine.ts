// The Linux machine `dipper host setup` changes: programs to run, as root or as the client's own
// account, and files to write.
import { spawn } from "node:child_process";
import { chmod, chown, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname } from "node:path";

export interface RunOptions {
  /** Text for the program's input, where a secret goes: never in its arguments. */
  readonly input?: string;
  /** Show what it prints instead of returning it. */
  readonly show?: boolean;
}

export interface Machine {
  /** Runs a program and gives what it prints. Rejects when it fails. */
  readonly run: (program: string, args: readonly string[], options?: RunOptions) => Promise<string>;
  readonly exists: (path: string) => boolean;
  readonly read: (path: string) => Promise<string>;
  /** Writes a file whole, with its folder. */
  readonly write: (
    path: string,
    text: string,
    options: { readonly mode: number; readonly uid?: number },
  ) => Promise<void>;
  readonly say: (text: string) => void;
}

const failure = (program: string, code: number | null, said: string): Error =>
  new Error(`${program} failed (${String(code)})${said === "" ? "." : `: ${said}`}`);

async function run(
  program: string,
  args: readonly string[],
  { input = "", show = false }: RunOptions = {},
): Promise<string> {
  const output = show ? "inherit" : "pipe";
  const child = spawn(program, args, { stdio: ["pipe", output, output] });
  const out: Buffer[] = [];
  const err: Buffer[] = [];
  child.stdout?.on("data", (chunk: Buffer) => out.push(chunk));
  child.stderr?.on("data", (chunk: Buffer) => err.push(chunk));
  // A program that ends without reading its input is judged by its exit code.
  child.stdin?.on("error", () => undefined);
  child.stdin?.end(input);
  const code = await new Promise<number | null>((done, failed) => {
    child.once("error", failed);
    child.once("close", done);
  });
  if (code !== 0) {
    throw failure(program, code, Buffer.concat(err).toString().trim());
  }
  return Buffer.concat(out).toString().trim();
}

async function write(
  path: string,
  text: string,
  { mode, uid }: { readonly mode: number; readonly uid?: number },
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const next = `${path}.new`;
  await writeFile(next, text, { mode });
  // An existing file keeps its mode, and umask narrows a new one's.
  await chmod(next, mode);
  if (uid !== undefined) {
    await chown(next, uid, uid);
  }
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
