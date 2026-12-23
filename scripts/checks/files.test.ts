import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { expect, test } from "bun:test";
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

test("check.yml runs for, and compares, the same paths", () => {
  const workflow: unknown = parse(
    readFileSync(resolve(ROOT, ".github/workflows/check.yml"), "utf8"),
  );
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
