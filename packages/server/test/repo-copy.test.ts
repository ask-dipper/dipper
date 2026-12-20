import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "bun:test";
import { copyRepoSnapshot, shouldCopyRepoPath } from "./repo-copy.ts";

const REPO = "/tmp/acme-repo";

test("shouldCopyRepoPath keeps root, normal files, non-git lockfiles, and valid .git refs", () => {
  const kept = [
    REPO,
    join(REPO, "apps/weekly-sales/app.yaml"),
    join(REPO, "uv.lock"),
    join(REPO, ".git"),
    join(REPO, ".git/HEAD"),
    join(REPO, ".git/refs/heads/a.lock.b"),
    join(REPO, ".git/refs/tags/x.lock.1"),
    join(REPO, ".git/refs/heads/dipper-foo.lock.v1"),
  ];
  for (const path of kept) {
    expect(shouldCopyRepoPath(REPO, path)).toBe(true);
  }
});

test("shouldCopyRepoPath excludes git lock files and Dipper temp lock files", () => {
  const excluded = [
    ".git/dipper-write.lock",
    ".git/dipper-write.lock.1234.new",
    ".git/dipper-write.lock.breaking",
    ".git/dipper-write.lock.breaking.1234.new",
    ".git/dipper-history-rebuild.lock.abc.new",
    ".git/index.lock",
    ".git/refs/heads/main.lock",
  ];
  for (const path of excluded) {
    expect(shouldCopyRepoPath(REPO, join(REPO, path))).toBe(false);
  }
});

test("copyRepoSnapshot keeps .git and valid refs while omitting ephemeral lock files", async () => {
  const root = await mkdtemp(join(tmpdir(), "repo-copy-test-"));
  onTestFinished(async () => rm(root, { recursive: true, force: true }));
  const source = join(root, "source");
  const target = join(root, "target");
  await mkdir(join(source, "apps/weekly-sales"), { recursive: true });
  await mkdir(join(source, ".git/refs/heads"), { recursive: true });
  await writeFile(join(source, "apps/weekly-sales/app.yaml"), "id: weekly-sales\n");
  await writeFile(join(source, "uv.lock"), "version = 1\n");
  await writeFile(join(source, ".git/HEAD"), "ref: refs/heads/main\n");
  await writeFile(join(source, ".git/refs/heads/a.lock.b"), "abc123\n");
  await writeFile(join(source, ".git/dipper-write.lock"), "{}");
  await writeFile(join(source, ".git/dipper-write.lock.abc.new"), "{}");
  await writeFile(join(source, ".git/index.lock"), "{}");

  await copyRepoSnapshot(source, target);

  expect(existsSync(join(target, "apps/weekly-sales/app.yaml"))).toBe(true);
  expect(existsSync(join(target, "uv.lock"))).toBe(true);
  expect(existsSync(join(target, ".git/HEAD"))).toBe(true);
  expect(existsSync(join(target, ".git/refs/heads/a.lock.b"))).toBe(true);
  expect(existsSync(join(target, ".git/dipper-write.lock"))).toBe(false);
  expect(existsSync(join(target, ".git/dipper-write.lock.abc.new"))).toBe(false);
  expect(existsSync(join(target, ".git/index.lock"))).toBe(false);
});
