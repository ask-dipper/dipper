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

const THEIR_HOOK = "connectors/.githooks/pre-commit";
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
  // Compare the physical path Git reports, including on hosts where /var is a symlink.
  work = realpathSync(mkdtempSync(join(tmpdir(), "dipper-commit-")));
  repo = join(work, "repo");
  write(join(work, ".gitconfig"), "[user]\nname = Dipper Test\nemail = test@example.com\n");
  for (const tool of ["gitleaks", "node", "uv"]) {
    write(join(work, "bin", tool), "#!/bin/sh\n");
  }
  // Prettier's stub rewrites what it is given in .github/, so a test sees whether that is committed.
  write(
    join(work, "bin/pnpm"),
    `#!/bin/sh
echo "$*" >> "$HOME/formatted"
for file do case $file in ../.github/*) echo formatted > "$file" ;; esac; done
`,
  );
  mkdirSync(repo);
  git(repo, "init", "--quiet", "--initial-branch=main");
  write(join(repo, THEIR_HOOK), '#!/bin/sh\ngit rev-parse --show-toplevel >> "$HOME/theirs"\n');
  cpSync(resolve(REPO, ".githooks/pre-commit"), join(repo, ".githooks/pre-commit"));
  cpSync(resolve(ROOT, ".githooks/pre-commit"), join(repo, "dipper/.githooks/pre-commit"));
  git(repo, "add", ".");
  git(repo, "commit", "--quiet", "--message", "Start");
  git(repo, "config", "core.hooksPath", ".githooks");
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

test("Dipper Connectors' files go through its hook, and stay out of ours", () => {
  const { status, stderr } = commit(repo, "connectors/a.py", "dipper/b.ts");
  expect([status, stderr]).toEqual([0, ""]);
  expect(recorded("theirs")).toBe(`${repo}\n`);
  expect(recorded("formatted")).toContain(" b.ts");
  expect(recorded("formatted")).not.toContain("a.py");
});

test("workflows and issue forms at the root are formatted as check:format does", () => {
  const { status, stderr } = commit(repo, ".github/workflows/a.yml", ".github/b c.yml");
  expect([status, stderr]).toEqual([0, ""]);
  expect(recorded("theirs")).toBe("");
  expect(recorded("formatted")).toBe(
    "exec prettier --write --config .prettierrc.json --ignore-unknown --log-level warn " +
      "../.github/b c.yml ../.github/workflows/a.yml\n",
  );
});

test("a commit without Dipper Connectors' files leaves its hook alone", () => {
  expect(commit(repo, "dipper/b.ts").status).toBe(0);
  expect(recorded("theirs")).toBe("");
});

test("a file Dipper Connectors' hook refuses is not committed", () => {
  write(join(repo, THEIR_HOOK), "#!/bin/sh\nexit 1\n");
  expect(commit(repo, "connectors/a.py").status).toBe(1);
  expect(git(repo, "log", "-1", "--format=%s").stdout).toBe("Start\n");
});

test("a file at the root goes through neither folder's hook", () => {
  expect(commit(repo, "README.md").status).toBe(0);
  expect([recorded("theirs"), recorded("formatted")]).toEqual(["", ""]);
});

// Git names its folder to the hook in a linked worktree, and the index in a commit of named files.
test.each(["repo", "linked"])("commits what was staged and nothing else, in %s", (name) => {
  const cwd = join(work, name);
  if (name === "linked") {
    git(repo, "worktree", "add", "--quiet", cwd);
  }
  expect(commit(cwd, ".github/a.yml", "dipper/b.ts", "connectors/a.py").status).toBe(0);
  expect(recorded("theirs")).toBe(`${cwd}\n`);
  const committed = () => git(cwd, "show", "--format=", "--name-only", "HEAD").stdout;
  expect(committed()).toBe(".github/a.yml\nconnectors/a.py\ndipper/b.ts\n");
  expect(git(cwd, "show", "HEAD:.github/a.yml").stdout).toBe("formatted\n");
  write(join(cwd, "dipper/b.ts"), "again\n");
  expect(git(cwd, "commit", "--quiet", "--message", "Named", "dipper/b.ts").status).toBe(0);
  expect(committed()).toBe("dipper/b.ts\n");
  expect(git(cwd, "status", "--porcelain").stdout).toBe("");
});
