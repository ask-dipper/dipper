import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { REPO, ROOT } from "./files.ts";

const THEIR_HOOK = "connectors/.githooks/pre-push";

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

/** Commits one file on a new branch, checked out in `cwd`. */
function branchWith(cwd: string, file: string): void {
  git(cwd, "switch", "--quiet", "--create", "change");
  write(join(cwd, file), "changed\n");
  git(cwd, "add", ".");
  git(cwd, "commit", "--quiet", "--message", "Change");
}

/** What a stub wrote down, one line per run. */
function recorded(name: string): string {
  const path = join(work, name);
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

const pushed = (): boolean =>
  git(join(work, "remote"), "rev-parse", "--verify", "--quiet", "refs/heads/change").status === 0;

beforeEach(() => {
  // Compare the physical path Git reports, including on hosts where /var is a symlink.
  work = realpathSync(mkdtempSync(join(tmpdir(), "dipper-push-hook-")));
  repo = join(work, "repo");
  write(join(work, ".gitconfig"), "[user]\nname = Dipper Test\nemail = test@example.com\n");
  // Stands in for pre-push.ts, which has its own test.
  write(join(work, "bin/node"), '#!/bin/sh\ncat >> "$HOME/scanned"\n');
  write(
    join(work, "bin/pnpm"),
    '#!/bin/sh\necho "$* in $(git rev-parse --show-toplevel)" >> "$HOME/checked"\n',
  );
  mkdirSync(repo);
  git(work, "init", "--quiet", "--bare", "remote");
  git(repo, "init", "--quiet", "--initial-branch=main");
  cpSync(resolve(REPO, ".githooks/pre-push"), join(repo, ".githooks/pre-push"));
  cpSync(resolve(ROOT, ".githooks/pre-push"), join(repo, "dipper/.githooks/pre-push"));
  // Dipper Connectors tests its own hook, and the jobs that run this leave its folder out.
  write(join(repo, THEIR_HOOK), '#!/bin/sh\necho theirs >> "$HOME/checked"\n');
  write(join(repo, "dipper/a.ts"), "start\n");
  git(repo, "add", ".");
  git(repo, "commit", "--quiet", "--message", "Start");
  git(repo, "remote", "add", "origin", join(work, "remote"));
  git(repo, "push", "--quiet", "origin", "main");
  git(repo, "config", "core.hooksPath", ".githooks");
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

// Git names its folder to the hook in a linked worktree.
test.each(["repo", "linked"])("runs the quick checks on Dipper's files, in %s", (name) => {
  const cwd = join(work, name);
  if (name === "linked") {
    git(repo, "worktree", "add", "--quiet", "--detach", cwd);
  }
  branchWith(cwd, "dipper/a.ts");
  expect(git(cwd, "push", "--quiet", "origin", "change").status).toBe(0);
  expect(recorded("checked")).toBe(`check-fast in ${cwd}\n`);
  expect(recorded("scanned")).toContain("refs/heads/change");
  expect(pushed()).toBe(true);
});

test("refuses a push whose files fail them", () => {
  write(join(work, "bin/pnpm"), "#!/bin/sh\necho 'Unused exports (3)'\nexit 1\n");
  branchWith(repo, "dipper/a.ts");
  const { status, stderr } = git(repo, "push", "--quiet", "origin", "change");
  expect(status).toBe(1);
  expect(stderr).toContain("Unused exports (3)");
  expect(stderr).toContain("pre-push: Fix what the quick checks of dipper/ found");
  expect(pushed()).toBe(false);
});

test("refuses a push the scan stops before any check runs", () => {
  write(join(work, "bin/node"), "#!/bin/sh\nexit 1\n");
  branchWith(repo, "dipper/a.ts");
  expect(git(repo, "push", "--quiet", "origin", "change").status).toBe(1);
  expect(recorded("checked")).toBe("");
  expect(pushed()).toBe(false);
});

test("runs Dipper Connectors' own hook on its files, and only that", () => {
  branchWith(repo, "connectors/a.py");
  expect(git(repo, "push", "--quiet", "origin", "change").status).toBe(0);
  expect(recorded("checked")).toBe("theirs\n");
  expect(pushed()).toBe(true);
});

test("refuses a push that hook fails", () => {
  branchWith(repo, "connectors/a.py");
  write(join(repo, THEIR_HOOK), "#!/bin/sh\necho '3 excess lines'\nexit 1\n");
  const { status, stderr } = git(repo, "push", "--quiet", "origin", "change");
  expect(status).toBe(1);
  expect(stderr).toContain("3 excess lines");
  expect(stderr).toContain("pre-push: Fix what the quick checks of connectors/ found");
  expect(pushed()).toBe(false);
});

test("refuses a push whose contract Dipper can't read", () => {
  write(
    join(work, "bin/node"),
    '#!/bin/sh\ncase $1 in *contract.ts) echo "no logo in $2"; exit 1 ;; esac\n',
  );
  branchWith(repo, "connectors/a.py");
  const { status, stderr } = git(repo, "push", "--quiet", "origin", "change");
  expect(status).toBe(1);
  expect(stderr).toContain("no logo in ../connectors/contract.json");
  expect(stderr).toContain("pre-push: Dipper can't use the connector library's contract");
  expect(pushed()).toBe(false);
});

test("leaves a branch that isn't checked out alone, since the checks can't read it", () => {
  branchWith(repo, "dipper/a.ts");
  git(repo, "switch", "--quiet", "main");
  expect(git(repo, "push", "--quiet", "origin", "change").status).toBe(0);
  expect(git(repo, "push", "--quiet", "origin", "--delete", "change").status).toBe(0);
  expect(recorded("checked")).toBe("");
});
