// Every file named like a test must run. A foo.spec.ts outside the Bun file list, or a
// test_foo.py outside pytest's test paths, never runs, so it never fails. The same goes for a
// story: one that Storybook and the stories test don't read is never drawn.
import { execFileSync } from "node:child_process";
import { repoFiles, report, ROOT } from "./files.ts";

const TS_TEST = /(?:^|\/)__tests__\/|\.(?:test|spec)\.[cm]?[jt]sx?$/;
const PY_TEST = /(?:^|\/)(?:test_[^/]*|[^/]*_test)\.py$/;
const STORY = /\.stories\.(?:[cm]?[jt]sx?|mdx?)$/;
/**
 * The story files Storybook shows (packages/ui/.storybook/main.ts) and Bun renders
 * (packages/ui/src/client/stories.test.tsx, which checks that the two read the same files).
 */
const READ_STORY = /^packages\/ui\/src\/client\/.+\.stories\.tsx$/;

/** Names the test files that no test runner collects. */
export function uncollected(files: readonly string[], collected: ReadonlySet<string>): string[] {
  return files
    .filter((file) => (TS_TEST.test(file) || PY_TEST.test(file)) && !collected.has(file))
    .map((file) => `${file} is named like a test, but no test runner collects it.`);
}

/** Names the story files that Storybook doesn't show and no test renders. */
export function unrenderedStories(files: readonly string[]): string[] {
  return files
    .filter((file) => STORY.test(file) && !READ_STORY.test(file))
    .map(
      (file) => `${file} is named like a story, but Storybook and the stories test don't read it.`,
    );
}

/** These are the exact file lists passed to Bun. A writer runs after every stack reader. */
export function testGroups(files: readonly string[]): {
  unit: string[];
  stack: string[];
  writes: string[];
} {
  const stack = files.filter((file) => file.endsWith(".stack.test.ts"));
  const writes = (file: string): boolean => file.endsWith("-writes.stack.test.ts");
  return {
    unit: files.filter((file) => /\.test\.tsx?$/.test(file) && !/\.stack\.test\.tsx?$/.test(file)),
    stack: stack.filter((file) => !writes(file)),
    writes: stack.filter(writes),
  };
}

function collectedFiles(files: readonly string[]): Set<string> {
  const tests = Object.values(testGroups(files)).flat();
  const pytest = execFileSync("uv", ["run", "--locked", "pytest", "--collect-only", "-q"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  return new Set([...tests, ...pytest.split("\n").map((line) => line.split("::")[0] ?? "")]);
}

if (import.meta.main) {
  const files = repoFiles();
  report("test-files", [...uncollected(files, collectedFiles(files)), ...unrenderedStories(files)]);
}
