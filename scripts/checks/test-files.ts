// Every file named like a test must run. A foo.spec.ts outside Vitest's include pattern, or a
// test_foo.py outside pytest's test paths, never runs, so it never fails. The same goes for a
// story: one that Storybook and the stories test don't read is never drawn.
import { execFileSync } from "node:child_process";
import { relative } from "node:path";
import { repoFiles, report, ROOT } from "./files.ts";

const TS_TEST = /(?:^|\/)__tests__\/|\.(?:test|spec)\.[cm]?[jt]sx?$/;
const PY_TEST = /(?:^|\/)(?:test_[^/]*|[^/]*_test)\.py$/;
const STORY = /\.stories\.(?:[cm]?[jt]sx?|mdx?)$/;
/**
 * The story files Storybook shows (packages/ui/.storybook/main.ts) and Vitest renders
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

function run(command: string, args: readonly string[]): string {
  return execFileSync(command, args, { cwd: ROOT, encoding: "utf8" });
}

function collectedFiles(): Set<string> {
  const vitest: unknown = JSON.parse(
    run("pnpm", ["exec", "vitest", "list", "--filesOnly", "--json"]),
  );
  const files = Array.isArray(vitest)
    ? vitest.map((entry: unknown) =>
        typeof entry === "object" &&
        entry !== null &&
        "file" in entry &&
        typeof entry.file === "string"
          ? relative(ROOT, entry.file)
          : "",
      )
    : [];
  const pytest = run("uv", ["run", "--locked", "pytest", "--collect-only", "-q"]);
  files.push(...pytest.split("\n").map((line) => line.split("::")[0] ?? ""));
  return new Set(files);
}

if (import.meta.main) {
  const files = repoFiles();
  report("test-files", [...uncollected(files, collectedFiles()), ...unrenderedStories(files)]);
}
