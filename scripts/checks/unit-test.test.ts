import { expect, test } from "bun:test";
import { filesToTest, needsEveryTest, packageRuleTests, selectedTests } from "./unit-test.ts";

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
  "scripts/test/coverage.ts",
  "scripts/test/stubs.ts",
  "scripts/checks/coverage.ts",
  "scripts/checks/coverage-report.ts",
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
  "packages/core/src/skills/built-in/review-context/SKILL.md",
  ".github/workflows/check.yml",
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
