// `pnpm check` runs the Python tests through this script. They are most of the check's work, and
// only Python, SQL, and the files they read can change their result, so a change to anything
// else leaves them out. A branch is compared with main. A push to main is compared in CI with the
// last commit that passed there. On a laptop main differs from nothing, so nothing runs: only CI
// runs every test. `--all` runs every test whatever changed, as CI does before a release.
import { spawnSync } from "node:child_process";
import { relative, resolve } from "node:path";
import { git, OWN_PATHS, REPO, ROOT, workingChanges } from "./files.ts";

/** Folders the Python tests read: the Python package, Acme's generator, and its dbt project. */
const FOLDERS = ["packages/data-core/", "fixtures/client/transform/", "fixtures/client/generator/"];
/** Python's settings and locked dependencies, and this script, which decides what runs. */
const FILES = new Set(["pyproject.toml", "uv.lock", "scripts/checks/py-test.ts"]);

function affectsPython(path: string): boolean {
  return (
    FILES.has(path) ||
    path.endsWith(".py") ||
    path.endsWith(".sql") ||
    FOLDERS.some((folder) => path.startsWith(folder))
  );
}

/**
 * Whether the Python tests run for these changed paths. They run when the paths are unknown, so a
 * checkout with no main to compare with tests everything. With nothing changed, nothing runs.
 */
export function needsPythonTests(changed: readonly string[] | undefined): boolean {
  return changed === undefined || changed.some(affectsPython);
}

/** Where CI's check of a push to main records the last commit that passed there (dipper.yml). */
const PUSHED_FROM = "refs/dipper/pushed-from";

/** The last commit that passed on main, when CI is checking a push there and knows of one. */
export function pushedFrom(): string | undefined {
  try {
    return git(["rev-parse", "--verify", `${PUSHED_FROM}^{commit}`], { quiet: true }).trim();
  } catch {
    // Not a push to main in CI, so the ref is not there.
    return undefined;
  }
}

/** The commit to compare with: the one CI recorded, or where the branch left main. */
function baseOrThrow(): string {
  return pushedFrom() ?? git(["merge-base", "origin/main", "HEAD"], { quiet: true }).trim();
}

/**
 * Every path of Dipper's that differs from the base, relative to dipper/: committed since it, changed,
 * or untracked. Ask for repo paths explicitly, even when Git defaults to relative ones.
 */
export function changedSinceBase(): string[] | undefined {
  try {
    const base = baseOrThrow();
    const committed = git(
      [
        "diff",
        "--name-only",
        "-z",
        "--no-renames",
        "--no-relative",
        base,
        "HEAD",
        "--",
        ...OWN_PATHS,
      ],
      { quiet: true },
    );
    const uncommitted = workingChanges(OWN_PATHS).map(({ path }) => path);
    return [...committed.split("\0").filter(Boolean), ...uncommitted].map((path) =>
      relative(ROOT, resolve(REPO, path)),
    );
  } catch {
    // No origin/main in this checkout, so there is nothing to compare with.
    return undefined;
  }
}

if (import.meta.main) {
  if (process.argv.includes("--all") || needsPythonTests(changedSinceBase())) {
    const { status } = spawnSync("uv", ["run", "--locked", "pytest", "--cov"], {
      stdio: "inherit",
    });
    // pytest exits with 5 when it collects no tests.
    process.exitCode = status === 5 ? 0 : (status ?? 1);
  } else {
    console.log("Nothing the Python tests read has changed, so they are left out.");
  }
}
