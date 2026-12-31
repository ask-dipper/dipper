import { expect, test } from "bun:test";
import { parse } from "yaml";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { REPO, repoFiles, ROOT } from "./files.ts";
import { testGroups } from "./test-files.ts";
import {
  filesToTest,
  needsEveryTest,
  packageRuleTests,
  selectedTests,
  shardOf,
} from "./unit-test.ts";

const exists = (): boolean => true;

test("the changed files are the ones checked for affected tests, each once", () => {
  const changed = ["packages/core/src/version.ts", "README.md", "packages/core/src/version.ts"];
  expect(filesToTest(changed, exists)).toEqual(["packages/core/src/version.ts", "README.md"]);
});

test.each(["bunfig.toml", "scripts/test/setup.ts", "packages/ui/test/client/setup.ts"])(
  "a change to %s, which every test loads, does not select every test",
  (path) => {
    expect(filesToTest([path, "scripts/checks/fast.ts"], exists)).toEqual([
      "scripts/checks/fast.ts",
    ]);
  },
);

test("a deleted file is left out", () => {
  const changed = ["scripts/checks/gone.ts", "scripts/checks/fast.ts"];
  expect(filesToTest(changed, (path) => path !== "scripts/checks/gone.ts")).toEqual([
    "scripts/checks/fast.ts",
  ]);
});

test("a change to source and docs lets CI run only the tests it can affect", () => {
  const changed = ["packages/core/src/version.ts", "scripts/checks/fast.ts", "concept/apps.md"];
  expect(needsEveryTest(changed)).toBe(false);
});

test.each([
  "bunfig.toml",
  "scripts/test/matchers.ts",
  "scripts/checks/run-tests.ts",
  "scripts/checks/unit-test.ts",
  "scripts/checks/test-files.ts",
  "packages/ui/test/client/setup.ts",
  "package.json",
  "pnpm-lock.yaml",
  "fixtures/client/access.yaml",
  "stack/up.sh",
  "packages/ui/index.html",
  "packages/ui/src/client/theme/tokens.css",
  "packages/core/src/skills/built-in/set-up-dipper/SKILL.md",
  "../.github/workflows/dipper.yml",
  "../templates/weekly-review/SKILL.md",
  "../templates/weekly-review/light.webp",
])("a change to %s, which a test may read without importing it, runs every test in CI", (path) => {
  expect(needsEveryTest(["packages/core/src/version.ts", path])).toBe(true);
});

test("without a passing commit to compare with, CI runs every test", () => {
  expect(needsEveryTest(undefined)).toBe(true);
});

test("a changed package's rule tests, the tests directly in its src folder, are selected", () => {
  const changed = ["packages/ui/src/client/pages/home.tsx", "packages/ui/src/client/app.tsx"];
  const list = (folder: string): string[] =>
    folder === "packages/ui/src" ? ["colors.test.ts", "colors.ts", "kept.test.tsx", "client"] : [];
  expect(packageRuleTests(changed, list)).toEqual([
    "packages/ui/src/colors.test.ts",
    "packages/ui/src/kept.test.tsx",
  ]);
  expect(packageRuleTests(["scripts/checks/fast.ts", "concept/apps.md"], list)).toEqual([]);
});

test("selects affected tests, including the dynamic story imports, without adding stack tests", () => {
  const tests = ["a.test.ts", "b.test.tsx", "packages/ui/src/client/stories.test.tsx"] as const;
  expect(
    selectedTests(tests, ["a.test.ts", "x.stack.test.ts", "packages/ui/src/client/a.stories.tsx"]),
  ).toEqual([tests[0], tests[2]]);
  expect(selectedTests(tests, ["b.test.tsx"])).toEqual(["b.test.tsx"]);
  expect(selectedTests(tests, [])).toEqual([]);
});

test.each([
  ["a full run", testGroups(repoFiles()).unit],
  ["an affected run", ["d.test.ts", "b.test.ts", "a.test.ts", "c.test.ts"]],
  ["fewer files than shards", ["a.test.ts"]],
  ["no files", []],
])("the shards of %s hold every selected test once", (_, tests) => {
  const shards = ["1/3", "2/3", "3/3"].map((shard) => shardOf(tests, shard));
  expect(shards.flat().toSorted()).toEqual(tests.toSorted());
  const sizes = shards.map(({ length }) => length);
  expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
});

test.each(["0/3", "4/3", "3", "1/0", ""])("%p is no shard", (shard) => {
  expect(() => shardOf(["a.test.ts"], shard)).toThrow("Expected a shard such as 1/3");
});

test("dipper.yml runs every shard, in full and affected runs alike", () => {
  const text = readFileSync(resolve(REPO, ".github/workflows/dipper.yml"), "utf8");
  expect(parse(text)).toMatchObject({
    jobs: { test: { strategy: { "fail-fast": false, matrix: { shard: [1, 2, 3] } } } },
  });
  const runs = [...text.matchAll(/unit-test\.ts (--\S+) --shard=(\S+ \S+ \S+)$/gmu)];
  expect(runs.map(([, mode, shard]) => [mode, shard])).toEqual([
    ["--ci", "${{ matrix.shard }}/3"],
    ["--all", "${{ matrix.shard }}/3"],
  ]);
});

test("the job that chooses the tests can load this without any packages installed", () => {
  const folder = mkdtempSync(join(tmpdir(), "dipper-no-packages-"));
  try {
    cpSync(resolve(ROOT, "scripts/checks"), join(folder, "scripts/checks"), { recursive: true });
    cpSync(resolve(ROOT, "package.json"), join(folder, "package.json"));
    const { status, stderr } = spawnSync("node", ["scripts/checks/unit-test.ts", "--shard=x"], {
      cwd: folder,
      encoding: "utf8",
    });
    expect({ status, stderr }).toMatchObject({ status: 1 });
    expect(stderr).not.toContain("ERR_MODULE_NOT_FOUND");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
