// `pnpm check` runs the unit tests through this script: only the tests that the files changed since
// main can affect, found from what each test imports. Every test at once is more than a
// laptop should run.
//
// CI runs it with `--ci` (dipper.yml). A push to main is compared with the last commit that passed
// there, and runs the same selection when it changed only source and docs. Any other change, and
// the nightly run, runs every test: the import graph misses any file a test reads
// without importing it. `--all` does the same whatever changed, as CI does before a release.
// `--shard=1/3` runs the first of three shares of whichever tests those are, each on a runner of its own.
import { availableParallelism } from "node:os";
import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { repoFiles, ROOT } from "./files.ts";
import { runTests, shares } from "./run-tests.ts";
import { testGroups } from "./test-files.ts";
import { changedSinceBase, pushedFrom } from "./py-test.ts";

/**
 * Files every test loads: the test settings and the setup files. The runner would select every test when
 * one of them changes, so they are left out, and CI checks such a change against every test.
 */
const EVERY_TEST_LOADS = new Set([
  "bunfig.toml",
  "scripts/test/setup.ts",
  "scripts/test/matchers.ts",
  "packages/ui/test/client/setup.ts",
]);

// A change to the runner must exercise the full CI path.
const FULL_RUN = new Set([
  ...EVERY_TEST_LOADS,
  "scripts/checks/run-tests.ts",
  "scripts/checks/unit-test.ts",
  "scripts/checks/test-files.ts",
]);

/** Changed files used for test selection: those still there, without the ones every test loads. */
export function filesToTest(
  changed: readonly string[],
  exists: (path: string) => boolean,
): string[] {
  const files = new Set(changed.filter((path) => !EVERY_TEST_LOADS.has(path) && exists(path)));
  return [...files];
}

/** Source reachable through imports, and docs that no unit test reads. */
function selectable(path: string): boolean {
  const source = /^(?:packages|scripts)\/.*\.tsx?$/.test(path);
  const doc = path.endsWith(".md") && !/^(?:packages|fixtures|\.\.\/templates)\//.test(path);
  return source || doc;
}

/**
 * Whether CI runs every test for these changed paths. It does when the paths are unknown, and when
 * one is a file every test loads or one a test may read without importing it: settings, fixtures,
 * styles, scripts, and a package's own Markdown.
 */
export function needsEveryTest(changed: readonly string[] | undefined): boolean {
  return changed === undefined || changed.some((path) => FULL_RUN.has(path) || !selectable(path));
}

/**
 * The rule tests of each changed package. A test directly in a package's `src` folder checks a
 * rule over every file there, such as where colors come from, by reading the files. There is
 * no import, so a change anywhere in the package selects them.
 */
export function packageRuleTests(
  changed: readonly string[],
  list: (folder: string) => string[],
): string[] {
  const folders = new Set(
    changed.flatMap((path) => /^packages\/[^/]+\/src(?=\/)/.exec(path)?.[0] ?? []),
  );
  return [...folders].flatMap((folder) =>
    list(folder)
      .filter((name) => /\.test\.tsx?$/.test(name))
      .map((name) => `${folder}/${name}`),
  );
}

/** Storybook stories are discovered by glob, so they have no static importer. */
export function selectedTests(tests: readonly string[], affected: readonly string[]): string[] {
  const selected = new Set(affected);
  if (affected.some((path) => path.endsWith(".stories.tsx"))) {
    selected.add("packages/ui/src/client/stories.test.tsx");
  }
  return tests.filter((path) => selected.has(path));
}

/** Follow imports with the same workspace exports and resolution as check:imports. */
async function related(tests: readonly string[], changed: readonly string[]): Promise<string[]> {
  const files = filesToTest(changed, (path) => existsSync(resolve(ROOT, path)));
  const rules = packageRuleTests(files, (folder) => readdirSync(resolve(ROOT, folder)));
  const sources = files.filter((path) => !path.endsWith(".md") && !/\.test\.tsx?$/.test(path));
  if (sources.length === 0) {
    return selectedTests(tests, [...files, ...rules]);
  }
  // The CI job that imports needsEveryTest has no dependencies installed yet.
  const { cruise } = await import("dependency-cruiser");
  const { default: config } = await import("../../dependency-cruiser.config.js");
  const reaches = sources.map((path) => `^${path.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
  const { output } = await cruise(
    ["packages", "scripts"],
    { ...config.options, reaches },
    config.options?.enhancedResolveOptions,
  );
  if (typeof output === "string") {
    throw new Error("Expected the checked import graph.");
  }
  return selectedTests(tests, [...files, ...rules, ...output.modules.map(({ source }) => source)]);
}

/** The tests of one share, such as "1/3". Every test is in exactly one of the three. */
export function shardOf(tests: readonly string[], shard: string): string[] {
  const [, index, count] = /^([1-9]\d*)\/([1-9]\d*)$/.exec(shard) ?? [];
  const share = shares(tests, Number(count ?? 0))[Number(index) - 1];
  if (share === undefined) {
    throw new Error(`Expected a shard such as 1/3, not ${shard}.`);
  }
  return share;
}

if (import.meta.main) {
  const ci = process.argv.includes("--ci");
  const all = process.argv.includes("--all");
  const shard = process.argv.find((arg) => arg.startsWith("--shard="))?.slice("--shard=".length);
  const changed = ci && pushedFrom() === undefined ? undefined : changedSinceBase();
  const { unit } = testGroups(repoFiles());
  const every = all || (ci && needsEveryTest(changed));
  const selected = every ? unit : await related(unit, changed ?? []);
  const tests = shard === undefined ? selected : shardOf(selected, shard);
  if (every) {
    console.log("Every unit test runs.");
  }
  if (shard !== undefined) {
    console.log(
      `Shard ${shard} has ${String(tests.length)} of the ${String(selected.length)} test files.`,
    );
  }
  if (tests.length > 0) {
    process.exitCode = runTests(tests, ci || shard !== undefined ? availableParallelism() : 3);
  } else if (selected.length === 0) {
    console.log("Nothing a unit test reads has changed, so none run.");
  }
}
