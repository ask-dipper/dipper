// Runs one Dipper command the way a person at a terminal does: `dipper --as <email> <command>
// <input>`, as its own process, with the stack's settings this process was started with
// (stack/client.sh). Nothing here imports a command, so the check sees what a person sees.
import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { at, textAt } from "./read.ts";

const CLI = resolve(import.meta.dirname, "../../packages/cli/src/main.ts");

/** A command's envelope, as the CLI printed it. */
export type Reply =
  | { readonly ok: true; readonly result: unknown }
  | { readonly ok: false; readonly code: string; readonly message: string };

/** One call: who runs it, the command, and its input. */
export interface Call {
  readonly as: string;
  readonly command: string;
  readonly input?: unknown;
}

export type Dipper = (call: Call) => Promise<Reply>;

/** The envelope in what the CLI printed, or a failure that quotes what it printed instead. */
export function replyOf(stdout: string, stderr: string): Reply {
  let envelope: unknown;
  try {
    envelope = JSON.parse(stdout);
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }
    const said = `${stderr}\n${stdout}`.trim().slice(0, 2000);
    return { ok: false, code: "no_envelope", message: said === "" ? "It printed nothing." : said };
  }
  if (at(envelope, "ok") === true) {
    return { ok: true, result: at(envelope, "result") };
  }
  return {
    ok: false,
    code: textAt(envelope, "error", "code") ?? "no_envelope",
    message: textAt(envelope, "error", "message") ?? stdout.slice(0, 2000),
  };
}

/** Runs the command through the CLI and reads its envelope. A failed command isn't an error here. */
export const dipper: Dipper = async ({ as, command, input }) =>
  new Promise((done) => {
    const args = [CLI, "--as", as, command, JSON.stringify(input ?? {})];
    execFile(process.execPath, args, { maxBuffer: 64 * 1024 * 1024 }, (_error, stdout, stderr) => {
      // A command that fails exits 1 with its envelope printed, which replyOf reads.
      done(replyOf(stdout, stderr));
    });
  });
