// Runs `pnpm ship` in a made-up repo, against a folder as its remote and a `gh` that logs its calls.
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { REPO, ROOT } from "./checks/files.ts";
import { NODE } from "./test/node.ts";

const WORKFLOWS = ["dipper.yml", "connectors.yml", "contract.yml"];
let work: string;
let repo: string;

// Each answer is a file, so a test can change it. A run's number is its workflow's place above.
const GH = `#!/bin/sh
echo "$*" >> "$HOME/calls"
echo "hint: something long" >&2
case "$1 $2" in
  "pr view") cat "$HOME/pr" ;;
  "workflow run")
    case "$3" in dipper.yml) id=1 ;; connectors.yml) id=2 ;; *) id=3 ;; esac
    echo "https://github.com/acme/repo/actions/runs/$id" ;;
  "run view")
    conclusion=success
    [ "$3" = "$(cat "$HOME/fails")" ] && conclusion=failure
    sha=$(cat "$HOME/sha" 2>/dev/null || git rev-parse HEAD)
    printf '{"status":"completed","conclusion":"%s","headSha":"%s","jobs":[{"name":"test (1)","conclusion":"%s"}]}' "$conclusion" "$sha" "$conclusion" ;;
esac
`;

function run(cwd: string, command: string, ...args: string[]) {
  return spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    env: {
      HOME: work,
      PATH: `${join(work, "bin")}:${dirname(NODE)}:/usr/bin:/bin`,
      GIT_CONFIG_NOSYSTEM: "1",
    },
    timeout: 30_000,
  });
}

function git(cwd: string, ...args: string[]): string {
  const { status, stdout, stderr } = run(cwd, "git", ...args);
  if (status !== 0) {
    throw new Error(stderr);
  }
  return stdout.trim();
}

function commit(cwd: string, path: string, text = "changed\n"): void {
  mkdirSync(dirname(join(cwd, path)), { recursive: true });
  writeFileSync(join(cwd, path), text);
  git(cwd, "add", ".");
  git(cwd, "commit", "--quiet", "--message", `Change ${path}`);
}

/** Someone else merges a change to main. */
function mergeElsewhere(path: string, text?: string): void {
  const other = join(work, "other");
  git(work, "clone", "--quiet", join(work, "origin.git"), other);
  commit(other, path, text);
  git(other, "push", "--quiet", "origin", "main");
}

const pr = (fields: object = {}) => {
  const open = { number: 7, state: "OPEN", isDraft: false, baseRefName: "main" };
  writeFileSync(join(work, "pr"), JSON.stringify({ ...open, ...fields }));
};
const ship = () => run(join(repo, "dipper"), NODE, "scripts/ship.ts");
const calls = (start: string) =>
  readFileSync(join(work, "calls"), { encoding: "utf8", flag: "a+" })
    .split("\n")
    .filter((line) => line !== "" && line.startsWith(start));

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "dipper-ship-"));
  repo = join(work, "repo");
  mkdirSync(join(work, "bin"));
  writeFileSync(join(work, "bin/gh"), GH);
  chmodSync(join(work, "bin/gh"), 0o755);
  writeFileSync(join(work, "fails"), "none");
  writeFileSync(
    join(work, ".gitconfig"),
    "[user]\n\tname = Dipper Test\n\temail = test@example.com\n",
  );
  pr();
  git(work, "init", "--quiet", "--bare", "-b", "main", "origin.git");
  git(work, "clone", "--quiet", "origin.git", "repo");
  git(repo, "checkout", "--quiet", "-B", "main");
  for (const name of ["ship.ts", "checks/files.ts"]) {
    cpSync(resolve(ROOT, "scripts", name), join(repo, "dipper/scripts", name));
  }
  for (const name of WORKFLOWS) {
    const path = join(".github/workflows", name);
    cpSync(resolve(REPO, path), join(repo, path));
  }
  writeFileSync(join(repo, ".gitignore"), "node_modules\n");
  symlinkSync(resolve(ROOT, "node_modules"), join(repo, "dipper/node_modules"));
  commit(repo, "site/index.html", "first\n");
  git(repo, "push", "--quiet", "origin", "main");
  git(repo, "checkout", "--quiet", "-b", "feature");
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

test("pushes, runs the workflow the change needs, and merges the commit it tested", () => {
  commit(repo, "dipper/a.ts");
  const { status, stderr } = ship();
  // gh prints a hint on every call, and a wait makes many calls.
  expect({ status, stderr }).toEqual({ status: 0, stderr: "" });
  const head = git(repo, "rev-parse", "HEAD");
  expect(git(join(work, "origin.git"), "rev-parse", "feature")).toBe(head);
  expect(calls("workflow run")).toEqual(["workflow run dipper.yml --ref feature -f run=affected"]);
  expect(calls("pr merge")).toEqual([`pr merge 7 --squash --match-head-commit ${head}`]);
});

test("runs each workflow whose paths the branch changes, and none for other files", () => {
  const own = ".github/workflows/connectors.yml";
  commit(repo, own, `${readFileSync(join(repo, own), "utf8")}# changed\n`);
  commit(repo, "README.md");
  expect(ship().status).toBe(0);
  expect(calls("workflow run")).toEqual([
    "workflow run connectors.yml --ref feature -f scope=changed",
    "workflow run contract.yml --ref feature",
  ]);
  rmSync(join(work, "calls"));
  git(repo, "checkout", "--quiet", "-b", "page", "main");
  commit(repo, "site/index.html");
  expect(ship().status).toBe(0);
  expect(calls("workflow run")).toEqual([]);
  expect(calls("pr merge")).toHaveLength(1);
});

test("a failed run stops the merge, and says which job failed and how to read it", () => {
  commit(repo, "dipper/a.ts");
  writeFileSync(join(work, "fails"), "1");
  const { status, stderr } = ship();
  expect(status).toBe(1);
  expect(stderr).toContain("test (1)");
  expect(stderr).toContain("gh run view 1 --log-failed");
  expect(calls("pr merge")).toEqual([]);
});

test("a run of another commit doesn't count", () => {
  commit(repo, "dipper/a.ts");
  writeFileSync(join(work, "sha"), "0".repeat(40));
  expect(ship().status).toBe(1);
  expect(calls("pr merge")).toEqual([]);
});

test("tests the branch together with what main has now", () => {
  commit(repo, "dipper/a.ts");
  mergeElsewhere("dipper/b.ts");
  expect(ship().status).toBe(0);
  expect(readFileSync(join(repo, "dipper/b.ts"), "utf8")).toBe("changed\n");
  expect(calls("pr merge")).toHaveLength(1);
});

test("a conflict with main leaves the branch as it was", () => {
  commit(repo, "dipper/a.ts", "ours\n");
  mergeElsewhere("dipper/a.ts", "theirs\n");
  const head = git(repo, "rev-parse", "HEAD");
  const { status, stderr } = ship();
  expect(status).toBe(1);
  expect(stderr).toContain("conflicts with main");
  expect(git(repo, "rev-parse", "HEAD")).toBe(head);
  expect(git(repo, "status", "--porcelain")).toBe("");
  expect(calls("workflow run")).toEqual([]);
});

test.each([
  [{ isDraft: true }, "draft"],
  [{ state: "MERGED" }, "open pull request"],
  [{ baseRefName: "other" }, "main"],
])("refuses a pull request that can't merge to main: %o", (fields, message) => {
  commit(repo, "dipper/a.ts");
  pr(fields);
  const { status, stderr } = ship();
  expect(status).toBe(1);
  expect(stderr).toContain(message);
  expect(calls("workflow run")).toEqual([]);
});

test("refuses uncommitted work, and main itself", () => {
  writeFileSync(join(repo, "dipper/new.ts"), "");
  expect(ship().stderr).toContain("Commit");
  rmSync(join(repo, "dipper/new.ts"));
  git(repo, "checkout", "--quiet", "main");
  expect(ship().stderr).toContain("branch");
  expect(calls("")).toEqual([]);
});
