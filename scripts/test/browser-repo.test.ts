import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "bun:test";
import { copyRepoSnapshot, shouldCopyRepoPath } from "./browser-repo.ts";

const REPO = "/tmp/acme-repo";

test("shouldCopyRepoPath keeps root, normal files, and non-git lockfiles", () => {
  expect(shouldCopyRepoPath(REPO, REPO)).toBe(true);
  expect(shouldCopyRepoPath(REPO, join(REPO, "apps/weekly-sales/app.yaml"))).toBe(true);
  expect(shouldCopyRepoPath(REPO, join(REPO, "uv.lock"))).toBe(true);
  expect(shouldCopyRepoPath(REPO, join(REPO, "uv.lock"), { includeGit: true })).toBe(true);
});

test("shouldCopyRepoPath excludes .git by default and when includeGit is false", () => {
  expect(shouldCopyRepoPath(REPO, join(REPO, ".git"))).toBe(false);
  expect(shouldCopyRepoPath(REPO, join(REPO, ".git/HEAD"))).toBe(false);
  expect(shouldCopyRepoPath(REPO, join(REPO, ".git"), { includeGit: false })).toBe(false);
  expect(shouldCopyRepoPath(REPO, join(REPO, ".git/HEAD"), { includeGit: false })).toBe(false);
});

test("shouldCopyRepoPath keeps .git entries except lock files when includeGit is true", () => {
  expect(shouldCopyRepoPath(REPO, join(REPO, ".git"), { includeGit: true })).toBe(true);
  expect(shouldCopyRepoPath(REPO, join(REPO, ".git/HEAD"), { includeGit: true })).toBe(true);
  const locks = [
    ".git/dipper-write.lock",
    ".git/dipper-write.lock.1234.new",
    ".git/dipper-write.lock.breaking",
    ".git/index.lock",
    ".git/refs/heads/main.lock",
  ];
  for (const lock of locks) {
    expect(shouldCopyRepoPath(REPO, join(REPO, lock), { includeGit: true })).toBe(false);
  }
});

async function makeSourceRepo(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "browser-repo-test-"));
  onTestFinished(async () => rm(root, { recursive: true, force: true }));
  const source = join(root, "source");
  await mkdir(join(source, "apps/weekly-sales"), { recursive: true });
  await mkdir(join(source, ".git"), { recursive: true });
  await writeFile(join(source, "apps/weekly-sales/app.yaml"), "id: weekly-sales\n");
  await writeFile(join(source, "uv.lock"), "version = 1\n");
  await writeFile(join(source, ".git/HEAD"), "ref: refs/heads/main\n");
  await writeFile(join(source, ".git/dipper-write.lock"), "{}");
  await writeFile(join(source, ".git/dipper-write.lock.abc.new"), "{}");
  return source;
}

test("copyRepoSnapshot copies .git without lock files when includeGit is true", async () => {
  const source = await makeSourceRepo();
  const target = join(source, "..", "target-with-git");
  await copyRepoSnapshot(source, target, { includeGit: true });

  expect(existsSync(join(target, "apps/weekly-sales/app.yaml"))).toBe(true);
  expect(existsSync(join(target, "uv.lock"))).toBe(true);
  expect(existsSync(join(target, ".git/HEAD"))).toBe(true);
  expect(existsSync(join(target, ".git/dipper-write.lock"))).toBe(false);
  expect(existsSync(join(target, ".git/dipper-write.lock.abc.new"))).toBe(false);
});

test("copyRepoSnapshot omits .git completely by default", async () => {
  const source = await makeSourceRepo();
  const target = join(source, "..", "target-no-git");
  await copyRepoSnapshot(source, target);

  expect(existsSync(join(target, "apps/weekly-sales/app.yaml"))).toBe(true);
  expect(existsSync(join(target, "uv.lock"))).toBe(true);
  expect(existsSync(join(target, ".git"))).toBe(false);
});
