import { describe, expect, it } from "bun:test";
import { chmod, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { findPerson } from "../access/access.ts";
import { ACCESS, clientRepo } from "../commands/client-repo.ts";
import { failure } from "../test/command-error.ts";
import { applyRepoChanges, type FileChange } from "./change.ts";
import { git } from "./git.ts";

const MAYA = findPerson(ACCESS, "maya@acme.com");
const APP = "apps/sales/app.yaml";

async function repo() {
  const repoDir = await clientRepo(true);
  return {
    repoDir,
    status: async () => git(repoDir, ["status", "--porcelain", "--untracked-files=all"]),
    text: async (file: string) => readFile(join(repoDir, file), "utf8"),
    apply: async (changes: readonly FileChange[]) =>
      applyRepoChanges({ repoDir, person: MAYA }, changes, "Change it", true, false),
  };
}

describe("a removal git refuses to commit", () => {
  it.each([
    ["alone", []],
    ["with a new file", [{ file: "hubs/new.yaml", before: undefined, text: "id: new\n" }]],
  ])("leaves nothing staged, %s", async (_, others) => {
    const { repoDir, status, text, apply } = await repo();
    const hook = join(repoDir, ".git", "hooks", "pre-commit");
    await writeFile(hook, "#!/bin/sh\nexit 1\n");
    await chmod(hook, 0o755);
    const before = await text(APP);
    const changes = [{ file: APP, before, text: undefined }, ...others];

    expect((await failure(apply(changes))).message).toContain("so Dipper undid it");
    expect(await text(APP)).toBe(before);
    expect(await status()).toBe("");

    await unlink(hook);
    await apply(changes);
    expect(await status()).toBe("");
    expect(await git(repoDir, ["ls-files", APP])).toBe("");
  });
});
