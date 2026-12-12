// Runs one Dipper command the way a person at a terminal does: `dipper --as <email> <command>
// <input>`, as its own process, with the stack's settings this process was started with
// (stack/client.sh). Only the web form can submit a key, so that step signs in locally.
import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { readConfig } from "@dipper/core";
import { isLocalRun } from "./config.ts";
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

/** The fixture's developer signs in only on the isolated local stack. */
async function fixtureKey(as: string, input: unknown): Promise<Reply> {
  const refused = {
    ok: false,
    code: "fixture_only",
    message: "Source keys require the scratch developer and local test services.",
  } satisfies Reply;
  if (as !== "dev@e2e.test") {
    return refused;
  }
  const config = readConfig();
  if (!isLocalRun(config)) {
    return refused;
  }
  const { submitFixtureKey } = await import("@dipper/server/testing");
  return replyOf(await submitFixtureKey(config, as, input), "");
}

/** A failed command isn't an error here. Return the envelope from the person's surface. */
export const dipper: Dipper = async ({ as, command, input }) => {
  if (command === "source.key.set") {
    return fixtureKey(as, input);
  }
  return new Promise((done) => {
    const args = [CLI, "--as", as, command, JSON.stringify(input ?? {})];
    execFile(process.execPath, args, { maxBuffer: 64 * 1024 * 1024 }, (_error, stdout, stderr) => {
      // A command that fails exits 1 with its envelope printed, which replyOf reads.
      done(replyOf(stdout, stderr));
    });
  });
};
