import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { ROOT } from "./files.ts";
import {
  filesToTest,
  needsEveryTest,
  packageRuleTests,
  readingTests,
  selectedTests,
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

test.each([
  ["docs/guide/custom-code-packages.md", "packages/contracts/src/apps/packages-docs.test.ts"],
  ["packages/cli/src/remote/run-remote.ts", "packages/server/src/cli-download.test.ts"],
  ["scripts/lint/rules.ts", "scripts/lint/rules.test.ts"],
  ["scripts/release.ts", "scripts/release-push.test.ts"],
  ["scripts/checks/changelog.ts", "scripts/release-push.test.ts"],
  ["scripts/checks/docs-links.ts", "scripts/checks/docs-links.test.ts"],
  ["packages/server/test/model-streams.ts", "packages/server/src/telemetry/model-streams.test.ts"],
])("a change to %s selects the test that reads it without importing it", (path, reader) => {
  expect(readingTests([path, "concept/apps.md"])).toEqual([reader]);
  // A moved file would leave its entry selecting nothing.
  expect([path, reader].filter((name) => !existsSync(resolve(ROOT, name)))).toEqual([]);
});

test("selects affected tests, including the dynamic story imports, without adding stack tests", () => {
  const tests = ["a.test.ts", "b.test.tsx", "packages/ui/src/client/stories.test.tsx"] as const;
  expect(
    selectedTests(tests, ["a.test.ts", "x.stack.test.ts", "packages/ui/src/client/a.stories.tsx"]),
  ).toEqual([tests[0], tests[2]]);
  expect(selectedTests(tests, ["b.test.tsx"])).toEqual(["b.test.tsx"]);
  expect(selectedTests(tests, [])).toEqual([]);
});
