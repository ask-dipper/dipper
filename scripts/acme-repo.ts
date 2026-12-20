// `pnpm acme:repo` and `pnpm acme:reset`: Acme's own client repo on this machine, which
// `pnpm dipper` and `pnpm web` serve. It copies fixtures/client, without the generator and dbt's
// output that `pnpm acme` makes in the fixture, and makes the copy its own git repo with one first commit,
// so changes made while testing commit there. The copy is throwaway: `pnpm acme:repo` keeps one
// that is there, with its commits, and `pnpm acme:reset` deletes it and copies the fixture again.
// Nothing else in the folder above it, such as the lake, changes.
import { geoCubeText, starterMetroJoin } from "@dipper/core";
import { execFileSync } from "node:child_process";
import { cp, mkdir, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

/** The fixture client that tests read, and the source of every copy. */
const FIXTURE = resolve(import.meta.dirname, "../fixtures/client");

/**
 * What `pnpm acme` runs and writes in the fixture, which Dipper doesn't read: the generator, and
 * what dbt installs and builds. The dbt project itself is copied, since Dipper reads its marts.
 */
const DATA_CODE = ["generator", "transform/target", "transform/logs", "transform/dbt_packages"];

/** The made-up person the first commit is by, as in the tests' client repos. */
// maintenance.auto: a commit otherwise starts git's upkeep in the background, which was at times
// still writing in .git when a reset deleted the folder, so the delete failed.
const SETUP = [
  "-c",
  "user.name=Setup",
  "-c",
  "user.email=setup@acme.com",
  "-c",
  "maintenance.auto=false",
];

const MESSAGE = "Copy Acme from fixtures/client";

/**
 * Runs git on the repo in the folder. The repo is named on the command line, since a git hook that
 * runs this sets GIT_DIR to Dipper's own repo.
 */
function git(repoDir: string, args: readonly string[]): void {
  const where = [`--git-dir=${join(repoDir, ".git")}`, `--work-tree=${repoDir}`];
  execFileSync("git", [...where, ...SETUP, ...args], { cwd: repoDir, stdio: "ignore" });
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    (error: unknown) => {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") {
        return false;
      }
      throw error;
    },
  );
}

/** Whether the folder is the other one or inside it. */
function within(folder: string, other: string): boolean {
  const path = relative(other, folder);
  return !path.startsWith("..") && !isAbsolute(path);
}

/**
 * Why the folder can't hold the client repo, if it can't: a reset deletes it, so it is never the
 * home folder, nor the fixture, a folder inside it, or one that holds it, such as Dipper's checkout.
 */
export function targetProblem(target: string): string | undefined {
  if (target === "") {
    return "Name the folder for Acme's client repo.";
  }
  const folder = resolve(target);
  if (folder === homedir()) {
    return `${folder} is your home folder.`;
  }
  if (within(FIXTURE, folder)) {
    return `${folder} holds fixtures/client, which every copy comes from.`;
  }
  return within(folder, FIXTURE)
    ? `${folder} is inside fixtures/client, which every copy comes from.`
    : undefined;
}

/** What happened to the client repo. */
export type Outcome = "made" | "kept";

export interface MakeOptions {
  readonly reset?: boolean;
  /** Files written over the copy before its commit, by their path in the repo, as an eval plants. */
  readonly files?: Readonly<Record<string, string>>;
}

/** Writes the files into the repo, refusing a path that leaves it. */
async function writeFiles(target: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    const file = resolve(target, path);
    if (file === resolve(target) || !within(file, target)) {
      throw new Error(`${path} is outside the client repo.`);
    }
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
  }
}

/**
 * Copies the fixture to the target and commits it once, unless the target is there already. With
 * `reset`, it deletes the target first. It refuses a target with a problem before it changes anything.
 */
export async function makeAcmeRepo(
  target: string,
  { reset = false, files = {} }: MakeOptions = {},
): Promise<Outcome> {
  const problem = targetProblem(target);
  if (problem !== undefined) {
    throw new Error(problem);
  }
  if (reset) {
    await rm(target, { recursive: true, force: true });
  } else if (await exists(target)) {
    return "kept";
  }
  const skipped = new Set(DATA_CODE.map((dir) => join(FIXTURE, dir)));
  await cp(FIXTURE, target, { recursive: true, filter: (source) => !skipped.has(source) });
  // Generate the nationwide references once in the copy, not a second time in Git.
  await writeFiles(target, {
    "model/cubes/geo_cities.yml": geoCubeText("geo_cities"),
    "model/cubes/geo_states.yml": geoCubeText("geo_states"),
    "model/cubes/geo_counties.yml": geoCubeText("geo_counties"),
  });
  const orders = await starterMetroJoin(target, "orders", {
    country: "shipping_country_code",
    state: "shipping_region_code",
    city: "shipping_city",
    zip: "shipping_zip",
  });
  await writeFiles(target, {
    [orders.file]: orders.text,
    ...files,
  });
  git(target, ["init", "--quiet", "--initial-branch=main"]);
  git(target, ["add", "--all"]);
  git(target, ["commit", "--quiet", `--message=${MESSAGE}`]);
  return "made";
}

const USAGE = "Usage: node scripts/acme-repo.ts [--reset] <folder>";

async function main(args: readonly string[]): Promise<void> {
  const reset = args.includes("--reset");
  const [target, ...rest] = args.filter((arg) => arg !== "--reset");
  if (target === undefined || rest.length > 0) {
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }
  const problem = targetProblem(target);
  if (problem !== undefined) {
    console.error(problem);
    process.exitCode = 2;
    return;
  }
  const outcome = await makeAcmeRepo(resolve(target), { reset });
  console.log(
    outcome === "made"
      ? `Copied fixtures/client to ${target} and committed it.`
      : `Kept Acme's client repo in ${target}. pnpm acme:reset copies the fixture again.`,
  );
}

if (import.meta.main) {
  await main(process.argv.slice(2));
}
