import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { expect, test } from "bun:test";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { parse } from "yaml";
import { NODE } from "../test/node.ts";
import { OWN_PATHS, ROOT } from "./files.ts";

const EXCLUDED = OWN_PATHS.slice(1).map((path) => path.replace(":!", ""));

test("the paths Pipelines owns are left out of the file list and of what changed", () => {
  const repo = mkdtempSync(join(tmpdir(), "dipper-paths-"));
  try {
    const run = (command: string, ...args: string[]): string => {
      const { status, stdout, stderr } = spawnSync(command, args, { cwd: repo, encoding: "utf8" });
      if (status !== 0) {
        throw new Error(stderr);
      }
      return stdout;
    };
    const git = (...args: string[]) => run("git", "-c", "core.hooksPath=/dev/null", ...args);
    const write = (path: string) => {
      mkdirSync(dirname(join(repo, path)), { recursive: true });
      writeFileSync(join(repo, path), "text\n");
    };
    for (const name of ["files.ts", "last-pass.ts", "py-test.ts"]) {
      const path = join("scripts/checks", name);
      cpSync(resolve(ROOT, path), join(repo, path));
    }
    git("init", "--quiet", "-b", "main");
    git("config", "user.name", "Dipper Test");
    git("config", "user.email", "test@example.com");
    git("config", "commit.gpgsign", "false");
    git("add", ".");
    git("commit", "--quiet", "--message", "Base");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    const moved = [".github/workflows/pipelines.yml", ".github/workflows/contract.yml"];
    ["committed.sql", "pipelines/committed.sql", ...moved].forEach(write);
    git("add", ".");
    git("commit", "--quiet", "--message", "Both sides");
    ["new.py", "pipelines/new.py"].forEach(write);

    const code = `
      import { repoFiles } from "./scripts/checks/files.ts";
      import { changedSinceBase } from "./scripts/checks/py-test.ts";
      console.log(JSON.stringify({ files: repoFiles(), changed: changedSinceBase() }));`;
    const found: unknown = JSON.parse(run(NODE, "--input-type=module", "--eval", code));
    expect(found).toEqual({
      changed: ["committed.sql", "new.py"],
      files: [
        "new.py",
        "committed.sql",
        "scripts/checks/files.ts",
        "scripts/checks/last-pass.ts",
        "scripts/checks/py-test.ts",
      ],
    });
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

const workflow: unknown = parse(readFileSync(resolve(ROOT, ".github/workflows/check.yml"), "utf8"));

test("check.yml runs for, and compares, the same paths", () => {
  // A later pattern wins, so what to run for comes first.
  const paths = [
    "**",
    ...EXCLUDED.map((path) => (path === "pipelines" ? "!pipelines/**" : `!${path}`)),
  ];
  expect(workflow).toMatchObject({
    on: { push: { paths } },
    env: { OWN_PATHS: OWN_PATHS.join(" ") },
  });
});

const Checkouts = Type.Object({
  jobs: Type.Record(
    Type.String(),
    Type.Object({
      steps: Type.Optional(
        Type.Array(
          Type.Object({
            uses: Type.Optional(Type.String()),
            with: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
          }),
        ),
      ),
    }),
  ),
});

test.each([
  ["check.yml", "test"],
  ["check.yml", "python"],
  ["stack.yml", "stack"],
])("%s's %s job checks out no Pipelines, so Dipper is tested without it", (file, job) => {
  const text = readFileSync(resolve(ROOT, ".github/workflows", file), "utf8");
  const steps = Value.Parse(Checkouts, parse(text)).jobs[job]?.steps ?? [];
  const checkout = steps.find(({ uses }) => (uses ?? "").startsWith("actions/checkout@"));
  expect(checkout?.with).toMatchObject({
    "sparse-checkout": "/*\n!pipelines/**\n",
    "sparse-checkout-cone-mode": false,
  });
});

const Steps = Type.Object({
  jobs: Type.Object({
    "last-pass": Type.Object({
      steps: Type.Array(
        Type.Object({ id: Type.Optional(Type.String()), run: Type.Optional(Type.String()) }),
      ),
    }),
  }),
});

/** Runs check.yml's step that chooses the unit tests, on a schedule with nothing to release. */
function scheduledScope(merge: readonly { path: string; daysAgo: number }[]): string {
  const repo = mkdtempSync(join(tmpdir(), "dipper-idle-"));
  try {
    const run = (command: string, args: readonly string[], env: Record<string, string>) => {
      const { status, stderr } = spawnSync(command, args, {
        cwd: repo,
        encoding: "utf8",
        env: { PATH: "/usr/bin:/bin", HOME: repo, ...env },
      });
      if (status !== 0) {
        throw new Error(stderr);
      }
    };
    const git = (daysAgo: number, ...args: string[]) => {
      const date = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
      run("git", ["-c", "user.name=Dipper Test", "-c", "user.email=test@example.com", ...args], {
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_DATE: date,
      });
    };
    git(9, "init", "--quiet", "-b", "main");
    git(9, "commit", "--quiet", "--allow-empty", "--message", "Base");
    // Each change was written five days ago, on a branch merged to main later.
    for (const [index, { path, daysAgo }] of merge.entries()) {
      git(5, "switch", "--quiet", "--create", `branch-${String(index)}`, "main");
      mkdirSync(dirname(join(repo, path)), { recursive: true });
      writeFileSync(join(repo, path), "text\n");
      git(5, "add", path);
      git(5, "commit", "--quiet", "--message", `Change ${path}`);
      git(5, "switch", "--quiet", "main");
      git(daysAgo, "merge", "--quiet", "--no-ff", "--no-edit", `branch-${String(index)}`);
    }
    const steps = Value.Parse(Steps, workflow).jobs["last-pass"].steps;
    const script = steps.find(({ id }) => id === "scope")?.run ?? "exit 1";
    const output = join(repo, "output");
    run("bash", ["-euo", "pipefail", "-c", script], {
      EVENT: "schedule",
      CHANNEL: "none",
      PUBLISH: "false",
      PASSED: "",
      OWN_PATHS: OWN_PATHS.join(" "),
      GITHUB_OUTPUT: output,
    });
    return readFileSync(output, "utf8").trim();
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}

test.each([
  ["runs when an older branch was merged today", [{ path: "a.ts", daysAgo: 0 }], "full"],
  ["skips when main was idle", [{ path: "a.ts", daysAgo: 3 }], "skip"],
  [
    "skips when only Pipelines changed",
    [
      { path: "a.ts", daysAgo: 3 },
      { path: "pipelines/a.py", daysAgo: 0 },
    ],
    "skip",
  ],
])("the nightly unit test run %s", (_, merges, scope) => {
  expect(scheduledScope(merges)).toBe(`scope=${scope}`);
});
