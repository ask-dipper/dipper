import { expect, test } from "vitest";
import { uncollected, unrenderedStories } from "./test-files.ts";

test("names test files that no runner collects", () => {
  const files = [
    "packages/core/src/a.test.ts",
    "packages/core/src/b.spec.ts",
    "packages/core/src/__tests__/c.ts",
    "packages/data-core/tests/test_d.py",
    "scripts/test_e.py",
    "packages/core/src/f_test.py",
    "packages/core/src/index.ts",
    "packages/core/src/testing.ts",
  ];
  const collected = new Set(["packages/core/src/a.test.ts", "packages/data-core/tests/test_d.py"]);
  expect(uncollected(files, collected)).toEqual([
    "packages/core/src/b.spec.ts is named like a test, but no test runner collects it.",
    "packages/core/src/__tests__/c.ts is named like a test, but no test runner collects it.",
    "scripts/test_e.py is named like a test, but no test runner collects it.",
    "packages/core/src/f_test.py is named like a test, but no test runner collects it.",
  ]);
});

test("names story files that Storybook and the stories test leave out", () => {
  const files = [
    "packages/ui/src/client/components/kpi.stories.tsx",
    "packages/ui/src/client/foundations.stories.tsx",
    "packages/ui/src/client/components/kpi.stories.ts",
    "packages/ui/src/server/server.stories.tsx",
    "packages/core/src/a.stories.tsx",
    "packages/ui/src/client/intro.stories.mdx",
    "packages/ui/src/client/stories/sample.ts",
    "packages/ui/src/client/stories.test.tsx",
  ];
  const problem = "is named like a story, but Storybook and the stories test don't read it.";
  expect(unrenderedStories(files)).toEqual([
    `packages/ui/src/client/components/kpi.stories.ts ${problem}`,
    `packages/ui/src/server/server.stories.tsx ${problem}`,
    `packages/core/src/a.stories.tsx ${problem}`,
    `packages/ui/src/client/intro.stories.mdx ${problem}`,
  ]);
});
