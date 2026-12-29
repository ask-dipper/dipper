import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { OWN_PATHS, ROOT } from "./checks/files.ts";
import { NODE } from "./test/node.ts";

const FILES = [
  "release.ts",
  "release-push.sh",
  "checks/changelog.ts",
  "checks/changes.ts",
  "checks/files.ts",
];
const IMPORTED = ["checks/last-pass.ts", "checks/py-test.ts"];
const OURS = "dipper";
const THEIRS = "connectors/VERSION";
let work: string;
let runner: string;
let tested: string;

function run(cwd: string, command: string, ...args: string[]) {
  return spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    env: { HOME: work, PATH: `${dirname(NODE)}:/usr/bin:/bin` },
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

function write(repo: string, path: string, text: string): void {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), text);
}

/** Someone else pushes a change to main. */
function push(path: string): string {
  const other = join(work, "other");
  git(other, "pull", "--quiet", "origin", "main");
  write(other, path, "changed\n");
  git(other, "add", ".");
  git(other, "commit", "--quiet", "--message", `Change ${path}`);
  git(other, "push", "--quiet", "origin", "HEAD:main");
  return git(other, "rev-parse", "HEAD");
}

const release = () =>
  run(
    join(runner, OURS),
    "bash",
    "scripts/release-push.sh",
    tested,
    join(work, "notes.md"),
    ...OWN_PATHS,
  );
const onMain = (...args: string[]) => git(join(work, "origin.git"), ...args);

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "dipper-release-"));
  runner = join(work, "runner");
  writeFileSync(
    join(work, ".gitconfig"),
    "[user]\nname = Dipper Test\nemail = test@example.com\n[init]\ndefaultBranch = main\n",
  );
  git(work, "init", "--quiet", "--bare", "origin.git");
  git(work, "clone", "--quiet", "origin.git", "other");
  const other = join(work, "other");
  for (const path of [...FILES, ...IMPORTED]) {
    cpSync(resolve(ROOT, "scripts", path), join(other, OURS, "scripts", path));
  }
  write(other, `${OURS}/VERSION`, "0.3.2\n");
  write(other, `${OURS}/CHANGELOG.md`, "# Changelog\n\n## 0.3.2\n\n- Older. Upgrade step: none.\n");
  write(other, `${OURS}/changes/README.md`, "How to write an entry.\n");
  write(other, `${OURS}/changes/a-change.md`, "- A change. Upgrade step: none.\n");
  write(other, THEIRS, "8.0.0\n");
  git(other, "add", ".");
  git(other, "commit", "--quiet", "--message", "Tested");
  git(other, "push", "--quiet", "origin", "HEAD:main");
  git(work, "clone", "--quiet", "origin.git", "runner");
  tested = git(runner, "rev-parse", "HEAD");
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

test("releases the tested commit with its tag", () => {
  const { status, stdout } = release();
  expect([status, stdout]).toEqual([0, "0.3.3\n"]);
  expect(onMain("rev-parse", "main^")).toBe(tested);
  expect(onMain("rev-parse", "v0.3.3^{commit}")).toBe(onMain("rev-parse", "main"));
  expect(onMain("log", "-1", "--format=%b", "main")).toBe("[skip ci]");
  expect(onMain("show", "main:dipper/VERSION")).toBe("0.3.3");
  expect(onMain("show", "main:dipper/CHANGELOG.md")).toContain(
    "## 0.3.3\n\n- A change. Upgrade step: none.\n\n## 0.3.2\n",
  );
  // The entry's file goes with the release, and the folder stays for the next one.
  expect(onMain("ls-tree", "--name-only", "main", "dipper/changes/")).toBe(
    "dipper/changes/README.md",
  );
  const notes = readFileSync(join(work, "notes.md"), "utf8").trim();
  expect(onMain("for-each-ref", "refs/tags/v0.3.3", "--format=%(contents)")).toBe(
    `Dipper 0.3.3\n\n${notes}`,
  );
});

test("a Dipper Connectors change on main goes under the release commit", () => {
  const moved = push(THEIRS);
  expect(release().stdout).toBe("0.3.3\n");
  expect(onMain("rev-parse", "main^")).toBe(moved);
  expect(onMain("show", `main:${THEIRS}`)).toBe("changed");
});

test.each([
  "dipper/changes/another.md",
  "dipper/packages/core/src/index.ts",
  ".github/workflows/stack.yml",
])("a change to %s on main leaves the release to the next run", (path) => {
  const moved = push(path);
  const { status, stdout, stderr } = release();
  expect([status, stdout]).toEqual([0, ""]);
  expect(stderr).toContain(path);
  expect(onMain("rev-parse", "main")).toBe(moved);
  expect(onMain("tag")).toBe("");
});

test("running it again after the release landed changes nothing", () => {
  release();
  const released = onMain("rev-parse", "main");
  const { status, stdout } = release();
  expect([status, stdout]).toEqual([0, ""]);
  expect(onMain("rev-parse", "main")).toBe(released);
});

/** A pre-push hook runs after the fetch, so what it pushes to main gets there first. */
function moveMainBeforePush(times: number): void {
  const hook = `#!/bin/sh
count=$(cat "$HOME/count" 2>/dev/null || echo 0)
if [ "$count" -ge ${String(times)} ]; then exit 0; fi
echo $((count + 1)) > "$HOME/count"
cd "$HOME/other"
unset GIT_DIR GIT_INDEX_FILE
git pull --quiet origin main
echo "$count" > ${THEIRS}
git commit --quiet --all --message "Dipper Connectors $count"
git push --quiet origin HEAD:main
`;
  writeFileSync(join(runner, ".git/hooks/pre-push"), hook, { mode: 0o755 });
}

test("tries again when main moves between the fetch and the push", () => {
  moveMainBeforePush(2);
  expect(release().stdout).toBe("0.3.3\n");
  expect(onMain("log", "--format=%s", "main")).toBe(
    "Release v0.3.3\nDipper Connectors 1\nDipper Connectors 0\nTested",
  );
  expect(onMain("rev-parse", "v0.3.3^{commit}")).toBe(onMain("rev-parse", "main"));
});

test("fails without a tag when every push is refused", () => {
  moveMainBeforePush(99);
  const { status, stdout } = release();
  expect([status, stdout]).toEqual([1, ""]);
  expect(onMain("tag")).toBe("");
});

test("fails when the tested commit is unknown", () => {
  tested = "0".repeat(40);
  expect(release().status).not.toBe(0);
  expect(onMain("tag")).toBe("");
});
