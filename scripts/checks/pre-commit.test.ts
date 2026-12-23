import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { ROOT } from "./files.ts";

const THEIR_HOOK = "pipelines/.githooks/pre-commit";
let work: string;
let repo: string;

function git(cwd: string, ...args: string[]) {
  return spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { HOME: work, PATH: `${work}/bin:/usr/bin:/bin` },
    timeout: 10_000,
  });
}

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, { mode: 0o755 });
}

/** Stages the files and commits them through the hook. */
function commit(cwd: string, ...files: string[]) {
  files.forEach((file) => {
    write(join(cwd, file), "changed\n");
  });
  git(cwd, "add", ".");
  return git(cwd, "commit", "--quiet", "--message", "Change");
}

/** What a stub wrote down, one line per run. */
function recorded(name: string): string {
  const path = join(work, name);
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "dipper-commit-"));
  repo = join(work, "repo");
  write(join(work, ".gitconfig"), "[user]\nname = Dipper Test\nemail = test@example.com\n");
  for (const tool of ["gitleaks", "node", "uv"]) {
    write(join(work, "bin", tool), "#!/bin/sh\n");
  }
  write(join(work, "bin/pnpm"), '#!/bin/sh\necho "$*" >> "$HOME/formatted"\n');
  mkdirSync(repo);
  git(repo, "init", "--quiet", "--initial-branch=main");
  write(join(repo, THEIR_HOOK), '#!/bin/sh\ngit rev-parse --show-toplevel >> "$HOME/theirs"\n');
  cpSync(resolve(ROOT, ".githooks/pre-commit"), join(repo, ".githooks/pre-commit"));
  git(repo, "add", ".");
  git(repo, "commit", "--quiet", "--message", "Start");
  git(repo, "config", "core.hooksPath", ".githooks");
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

test("Pipelines' files go through its hook, and stay out of ours", () => {
  const { status, stderr } = commit(repo, "pipelines/a.py", "b.ts");
  expect([status, stderr]).toEqual([0, ""]);
  expect(recorded("theirs")).toBe(`${repo}\n`);
  expect(recorded("formatted")).toContain("b.ts");
  expect(recorded("formatted")).not.toContain("a.py");
});

test("a commit without Pipelines' files leaves its hook alone", () => {
  expect(commit(repo, "b.ts").status).toBe(0);
  expect(recorded("theirs")).toBe("");
});

test("a file Pipelines' hook refuses is not committed", () => {
  write(join(repo, THEIR_HOOK), "#!/bin/sh\nexit 1\n");
  expect(commit(repo, "pipelines/a.py").status).toBe(1);
  expect(git(repo, "log", "-1", "--format=%s").stdout).toBe("Start\n");
});

test("works in a linked worktree, where Git names its folder to the hook", () => {
  const linked = join(work, "linked");
  git(repo, "worktree", "add", "--quiet", linked);
  expect(commit(linked, "pipelines/a.py").status).toBe(0);
  expect(recorded("theirs")).toBe(`${linked}\n`);
});
