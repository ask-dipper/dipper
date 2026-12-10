// `pnpm check` runs the unit tests through this script: only the tests that the files changed since
// main can affect, found by Vitest from what each test imports. Every test at once is more than a
// laptop should run.
//
// CI runs it with `--ci` (check.yml). A push to main is compared with the last commit that passed
// there, and runs the same selection when it changed only source and docs. Any other change, and
// the nightly run, runs every test and measures coverage: Vitest can't see a file that a test reads
// without importing it. `--all` does the same whatever changed, as CI does before a release.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { ROOT } from "./files.ts";
import { changedSinceBase, pushedFrom } from "./py-test.ts";

/**
 * Files every test loads: the test settings and the setup files. Vitest selects every test when
 * one of them changes, so they are left out, and CI checks such a change against every test.
 */
const EVERY_TEST_LOADS = new Set([
  "vitest.config.ts",
  "vitest.setup.ts",
  "packages/ui/test/client/setup.ts",
]);

/** The changed files Vitest is asked about: those still there, without the ones every test loads. */
export function filesToTest(
  changed: readonly string[],
  exists: (path: string) => boolean,
): string[] {
  const files = new Set(changed.filter((path) => !EVERY_TEST_LOADS.has(path) && exists(path)));
  return [...files];
}

/** Source that Vitest follows through imports, and docs that no unit test reads. */
function selectable(path: string): boolean {
  const source = /^(?:packages|scripts)\/.*\.tsx?$/.test(path);
  const doc = path.endsWith(".md") && !/^(?:packages|fixtures)\//.test(path);
  return source || doc;
}

/**
 * Whether CI runs every test for these changed paths. It does when the paths are unknown, and when
 * one is a file every test loads or one a test may read without importing it: settings, fixtures,
 * styles, scripts, and a package's own Markdown.
 */
export function needsEveryTest(changed: readonly string[] | undefined): boolean {
  return (
    changed === undefined || changed.some((path) => EVERY_TEST_LOADS.has(path) || !selectable(path))
  );
}

/**
 * The rule tests of each changed package. A test directly in a package's `src` folder checks a
 * rule over every file there, such as where colors come from, by reading the files. Vitest sees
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

const PROJECTS = ["unit", "unit-chat", "unit-dom", "unit-own-worker"].flatMap((name) => [
  "--project",
  name,
]);

/**
 * CI runs a worker for each core of GitHub's runner. Four workers on two cores left tests waiting
 * so long that some ran out of time.
 */
const CI_WORKERS = ["--maxWorkers=100%"];

function vitest(args: readonly string[]): void {
  const { status } = spawnSync("vitest", [...args, ...PROJECTS], { cwd: ROOT, stdio: "inherit" });
  process.exitCode = status ?? 1;
}

if (import.meta.main) {
  const ci = process.argv.includes("--ci");
  const all = process.argv.includes("--all");
  // CI compares only with a commit that passed. A laptop also compares with where it left main.
  const changed = ci && pushedFrom() === undefined ? undefined : changedSinceBase();
  if (all || (ci && needsEveryTest(changed))) {
    console.log("Every unit test runs, with coverage.");
    vitest(["run", "--coverage", ...CI_WORKERS]);
  } else {
    const exists = (path: string): boolean => existsSync(resolve(ROOT, path));
    const files = filesToTest(changed ?? [], exists);
    const rules = packageRuleTests(files, (folder) => readdirSync(resolve(ROOT, folder)));
    if (files.length === 0) {
      console.log("Nothing a unit test reads has changed, so none run.");
    } else {
      const workers = ci ? CI_WORKERS : [];
      vitest(["related", "--run", "--passWithNoTests", ...workers, ...files, ...rules]);
    }
  }
}
