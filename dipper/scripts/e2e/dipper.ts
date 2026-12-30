// Runs one Dipper command the way a person at a terminal does: `dipper --as <email> <command>
// <input>`, as its own process, with the stack's settings this process was started with
// (stack/client.sh). Only the web form can submit a key, so that step signs in locally.
import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { parsedJson, postgresStores, readConfig } from "@dipper/core";
import { isLocalRun } from "./config.ts";
import { at, textAt } from "./read.ts";

const CLI = resolve(import.meta.dirname, "../../packages/cli/src/main.ts");

/** A command's envelope, as the CLI printed it. */
type Reply =
  | { readonly ok: true; readonly result: unknown }
  | { readonly ok: false; readonly code: string; readonly message: string };

/** The scratch client's developer (access.yaml), who runs every command. */
export const DEVELOPER = "dev@e2e.test";

export interface Call {
  readonly command: string;
  readonly input?: unknown;
}

export type Dipper = (call: Call) => Promise<Reply>;

/** The envelope in what the CLI printed, or a failure that quotes what it printed instead. */
function replyOf(stdout: string, stderr: string): Reply {
  const envelope = parsedJson(stdout);
  if (envelope === undefined) {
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
async function fixtureKey(input: unknown): Promise<Reply> {
  const config = readConfig();
  if (!isLocalRun(config) || config.databaseUrl === undefined) {
    return {
      ok: false,
      code: "fixture_only",
      message: "Source keys require the scratch developer and local test services.",
    };
  }
  const { submitFixtureKey } = await import("@dipper/server/testing");
  const stores = await postgresStores(config.databaseUrl, (error) => {
    throw error;
  });
  try {
    return replyOf(await submitFixtureKey(config, stores, { email: DEVELOPER, input }), "");
  } finally {
    await stores.close();
  }
}

/** A failed command isn't an error here. Return the envelope from the person's surface. */
export const dipper: Dipper = async ({ command, input }) => {
  if (command === "source.key.set") {
    return fixtureKey(input);
  }
  return new Promise((done) => {
    const args = [CLI, "--as", DEVELOPER, command, JSON.stringify(input ?? {})];
    execFile(process.execPath, args, { maxBuffer: 64 * 1024 * 1024 }, (_error, stdout, stderr) => {
      // A command that fails exits 1 with its envelope printed, which replyOf reads.
      done(replyOf(stdout, stderr));
    });
  });
};
