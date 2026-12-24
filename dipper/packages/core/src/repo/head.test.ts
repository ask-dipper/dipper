import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { git } from "./git.ts";
import { headAt } from "./head.ts";

const SETUP = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];

async function emptyRepo(): Promise<string> {
  const repoDir = await mkdtemp(join(tmpdir(), "dipper-head-"));
  await init(repoDir);
  return repoDir;
}

async function init(repoDir: string): Promise<void> {
  await git(repoDir, ["init", "--quiet", "--initial-branch=main"]);
  await git(repoDir, ["config", "--local", "maintenance.auto", "false"]);
}

async function commit(repoDir: string, message = "Change"): Promise<void> {
  await git(repoDir, [...SETUP, "commit", "--quiet", "--allow-empty", `--message=${message}`]);
}

/** A repo with one commit, already asked for its HEAD, so later answers can come from its files. */
async function askedRepo(): Promise<string> {
  const repoDir = await emptyRepo();
  await commit(repoDir);
  await expectSameAsGit(repoDir);
  return repoDir;
}

async function byGit(repoDir: string): Promise<string> {
  return (await git(repoDir, ["rev-parse", "HEAD"])).trim();
}

async function expectSameAsGit(repoDir: string): Promise<void> {
  const head = await byGit(repoDir);
  // Twice: the first may ask git, and the second reads the files when it can.
  expect([await headAt(repoDir), await headAt(repoDir)]).toEqual([head, head]);
}

/** Leaves the repo so that any git command in it fails, while the files that name HEAD are fine. */
async function breakGit(repoDir: string): Promise<void> {
  await writeFile(join(repoDir, ".git", "config"), "[not a config");
}

it("asks git once, then reads HEAD without it", async () => {
  const repoDir = await askedRepo();
  const head = await byGit(repoDir);
  await breakGit(repoDir);
  expect(await headAt(repoDir)).toBe(head);
});

it("sees a new commit on the next call", async () => {
  const repoDir = await askedRepo();
  const before = await headAt(repoDir);
  await commit(repoDir);
  expect(await headAt(repoDir)).not.toBe(before);
  await expectSameAsGit(repoDir);
});

it("follows a switch to another branch, one with a slash in its name too", async () => {
  const repoDir = await askedRepo();
  await git(repoDir, ["switch", "--quiet", "--create", "feature/new-page"]);
  await commit(repoDir);
  await expectSameAsGit(repoDir);
  const head = await byGit(repoDir);
  await git(repoDir, ["switch", "--quiet", "main"]);
  await expectSameAsGit(repoDir);
  expect(await headAt(repoDir)).not.toBe(head);
});

it("reads a detached HEAD without git", async () => {
  const repoDir = await askedRepo();
  await git(repoDir, ["checkout", "--quiet", "--detach"]);
  const head = await byGit(repoDir);
  await breakGit(repoDir);
  expect(await headAt(repoDir)).toBe(head);
});

it("asks git when the branch is packed", async () => {
  const repoDir = await askedRepo();
  const head = await byGit(repoDir);
  await git(repoDir, ["pack-refs", "--all"]);
  expect(await headAt(repoDir)).toBe(head);
  await commit(repoDir);
  await expectSameAsGit(repoDir);
});

it("asks git in a linked worktree, whose .git is a file", async () => {
  const repoDir = await askedRepo();
  const linked = join(await mkdtemp(join(tmpdir(), "dipper-linked-")), "linked");
  await git(repoDir, ["worktree", "add", "--quiet", "-b", "side", linked]);
  await commit(linked);
  await expectSameAsGit(linked);
  expect(await headAt(linked)).not.toBe(await headAt(repoDir));
});

it("names no commit before the first, then the first", async () => {
  const repoDir = await emptyRepo();
  expect([await headAt(repoDir), await headAt(repoDir)]).toEqual([undefined, undefined]);
  await commit(repoDir);
  await expectSameAsGit(repoDir);
});

it("names no commit for a folder inside another repo, or outside any", async () => {
  const inside = join(await askedRepo(), "client");
  await mkdir(inside);
  expect([await headAt(inside), await headAt(inside)]).toEqual([undefined, undefined]);
  expect(await headAt(await mkdtemp(join(tmpdir(), "dipper-head-")))).toBeUndefined();
  expect(await headAt(join(inside, "missing"))).toBeUndefined();
});

it("asks git again when .git is removed, and when another takes its place", async () => {
  const repoDir = await askedRepo();
  const other = await askedRepo();
  await commit(other, "Elsewhere");
  await rm(join(repoDir, ".git"), { recursive: true });
  expect(await headAt(repoDir)).toBeUndefined();
  await init(repoDir);
  await commit(repoDir, "Again");
  await expectSameAsGit(repoDir);
  // A folder git has not vouched for, though its files name a commit.
  await rm(join(repoDir, ".git"), { recursive: true });
  await breakGit(other);
  await rename(join(other, ".git"), join(repoDir, ".git"));
  expect(await headAt(repoDir)).toBeUndefined();
});

it("refuses a branch name that would leave the refs folder", async () => {
  const repoDir = await askedRepo();
  await writeFile(join(repoDir, ".git", "elsewhere"), `${"a".repeat(40)}\n`);
  await writeFile(join(repoDir, ".git", "HEAD"), "ref: refs/heads/../../elsewhere\n");
  expect(await headAt(repoDir)).toBeUndefined();
});
