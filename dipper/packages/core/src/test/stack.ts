// Runs commands on the local stack as its people, and undoes what a test committed to its repo.
import { existsSync } from "node:fs";
import { unlink } from "node:fs/promises";
import { join } from "node:path";
import type { Envelope } from "../calls/command.ts";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { runCommand } from "../registry.ts";
import { commitFiles, git } from "../repo/git.ts";
import { memoryStores } from "../stores.ts";
import { fail } from "./databases.ts";

export const stackConfig = readTestStack();
const { repoDir } = stackConfig;

const stores = memoryStores(fail, { testAudit: true });

/** Runs a command from the CLI as the person with this email. */
export async function runAs(email: string, command: string, input: unknown): Promise<Envelope> {
  return runCommand(
    command,
    input,
    await contextFor(
      stackConfig,
      email,
      { name: "cli", via: "process", scope: "write" },
      { stores },
    ),
  );
}

/** The message of the repo's last commit. */
export async function lastCommit(): Promise<string> {
  return (await git(repoDir, ["log", "-1", "--format=%s"])).trim();
}

/** Removes a file a test committed, where it is still there, and commits that. */
export async function removeCommitted(file: string): Promise<void> {
  if (existsSync(join(repoDir, file))) {
    await unlink(join(repoDir, file));
    await commitFiles(repoDir, [file], {
      author: "setup@acme.com",
      message: "Undo the stack test",
    });
  }
}
