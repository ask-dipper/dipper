// `pnpm ship` tests the checked-out branch on GitHub, then merges its pull request. Nothing on
// GitHub runs for a pull request, so this is what keeps a change that fails off main.
//
// It adds main's newest commits to the branch, pushes it, and runs what a push to main would run: each
// workflow below whose `paths` the branch changes. It merges only the commit that passed.
// Main can still move during the run, so the workflows check main again after the merge.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { parse } from "yaml";
import { git, REPO, ROOT, workingChanges } from "./checks/files.ts";

/** The workflows that test a push to main, each with the inputs that make a branch's run the same. */
const WORKFLOWS = [
  { file: "dipper.yml", inputs: ["-f", "run=affected"] },
  { file: "connectors.yml", inputs: ["-f", "scope=changed"] },
  { file: "contract.yml", inputs: [] },
] as const;

const POLL_MS = 10_000;
/** Longer than any workflow's own time limits leave it running. */
const LIMIT_MS = 90 * 60_000;
/** How many times in a row GitHub may fail to answer before this gives up. */
const MAX_MISSES = 6;

const Pull = Type.Object({
  number: Type.Integer(),
  state: Type.String(),
  isDraft: Type.Boolean(),
  baseRefName: Type.String(),
});
const Run = Type.Object({
  status: Type.String(),
  conclusion: Type.String(),
  headSha: Type.String(),
  jobs: Type.Array(Type.Object({ name: Type.String(), conclusion: Type.String() })),
});
const Workflow = Type.Object({
  on: Type.Object({ push: Type.Object({ paths: Type.Array(Type.String()) }) }),
});

/** A reason not to merge, for the person or agent who ran this. */
class ShipError extends Error {}

/** Runs a command in dipper/. What it prints as errors shows as it runs. */
function run(command: string, args: readonly string[]): { ok: boolean; stdout: string } {
  const { status, stdout, error } = spawnSync(command, args, {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (error !== undefined) {
    throw new ShipError(`Could not run ${command}: ${error.message}`);
  }
  return { ok: status === 0, stdout };
}

function must(problem: string, command: string, args: readonly string[]): string {
  const { ok, stdout } = run(command, args);
  if (!ok) {
    throw new ShipError(problem);
  }
  return stdout;
}

/** The branch to ship. Only committed work is tested, so anything else stops it. */
function readyBranch(): string {
  const branch = git(["branch", "--show-current"]).trim();
  if (branch === "" || branch === "main") {
    throw new ShipError("Check out the branch to ship first.");
  }
  if (workingChanges().length > 0) {
    throw new ShipError("Commit your changes first: only committed work is tested and merged.");
  }
  return branch;
}

/** The number of the branch's pull request, if it can merge to main. */
function readyPull(branch: string): string {
  const missing = `${branch} has no open pull request. Open one with gh pr create, then run this again.`;
  const fields = "number,state,isDraft,baseRefName";
  const pull = Value.Parse(
    Pull,
    JSON.parse(must(missing, "gh", ["pr", "view", branch, "--json", fields])),
  );
  const number = String(pull.number);
  if (pull.state !== "OPEN") {
    throw new ShipError(missing);
  }
  if (pull.isDraft) {
    throw new ShipError(`#${number} is a draft. Run gh pr ready ${number} when it is done.`);
  }
  if (pull.baseRefName !== "main") {
    throw new ShipError(`#${number} merges to ${pull.baseRefName}, and this ships only to main.`);
  }
  return number;
}

/** Runs git, and says what went wrong in the words of this script if it fails. */
function mustGit(problem: string, args: readonly string[]): void {
  try {
    git(args);
  } catch (error) {
    throw new ShipError(problem, { cause: error });
  }
}

/** Adds main's newest commits, so the run tests what the merge will make. */
function addMain(): void {
  mustGit("Could not fetch main.", ["fetch", "--quiet", "origin", "main"]);
  try {
    git(["merge", "--quiet", "--no-edit", "origin/main"]);
  } catch (error) {
    mustGit("Could not merge main into the branch. See what git says above.", ["merge", "--abort"]);
    throw new ShipError(
      "The branch conflicts with main. Run git merge origin/main, fix it, commit, and run this again.",
      { cause: error },
    );
  }
}

/** Whether the branch changes a path that starts this workflow on main. */
function isNeeded(file: string): boolean {
  const text = readFileSync(resolve(REPO, ".github/workflows", file), "utf8");
  const { paths } = Value.Parse(Workflow, parse(text)).on.push;
  const specs = paths.map((path) => `:(top,glob)${path}`);
  return git(["diff", "--name-only", "--no-renames", "origin/main...HEAD", "--", ...specs]) !== "";
}

/** Starts a workflow on the branch and returns the run's ID. */
function start(file: string, inputs: readonly string[], branch: string): string {
  const args = ["workflow", "run", file, "--ref", branch, ...inputs];
  const stdout = must(`Could not start ${file}.`, "gh", args);
  const id = /\/actions\/runs\/(\d+)/.exec(stdout)?.[1];
  if (id === undefined) {
    throw new ShipError(`gh started ${file} without naming its run. Update gh, then try again.`);
  }
  console.log(`${file}: ${stdout.trim()}`);
  return id;
}

/** Whether this run passed on `head`: false while it still runs. Throws if it can't pass any more. */
function hasPassed(id: string, answer: string, head: string): boolean {
  const { status, conclusion, headSha, jobs } = Value.Parse(Run, JSON.parse(answer));
  if (headSha !== head) {
    throw new ShipError(
      `Run ${id} tested ${headSha}, not ${head}. Did someone else push the branch?`,
    );
  }
  if (status !== "completed") {
    return false;
  }
  if (conclusion !== "success") {
    const failed = jobs.filter((job) => job.conclusion === "failure").map((job) => job.name);
    throw new ShipError(
      `Run ${id} ended as ${conclusion}${failed.length > 0 ? `: ${failed.join(", ")}` : ""}. Nothing was merged. Read why with: gh run view ${id} --log-failed`,
    );
  }
  return true;
}

/** Waits until every run passes, and throws as soon as one doesn't. */
async function waitFor(ids: readonly string[], head: string): Promise<void> {
  const deadline = Date.now() + LIMIT_MS;
  let waiting = ids;
  let misses = 0;
  while (waiting.length > 0) {
    const fields = "status,conclusion,headSha,jobs";
    const answers = waiting.map((id) => ({
      id,
      ...run("gh", ["run", "view", id, "--json", fields]),
    }));
    misses = answers.every(({ ok }) => ok) ? 0 : misses + 1;
    if (misses >= MAX_MISSES || Date.now() > deadline) {
      throw new ShipError(`Gave up waiting for run ${waiting.join(" and ")}. Nothing was merged.`);
    }
    waiting = answers
      .filter(({ id, ok, stdout }) => !ok || !hasPassed(id, stdout, head))
      .map(({ id }) => id);
    if (waiting.length > 0) {
      await sleep(POLL_MS);
    }
  }
}

async function ship(): Promise<void> {
  const branch = readyBranch();
  const pull = readyPull(branch);
  addMain();
  const head = git(["rev-parse", "HEAD"]).trim();
  mustGit("The push failed, so nothing was tested or merged.", [
    "push",
    "--quiet",
    "origin",
    `HEAD:refs/heads/${branch}`,
  ]);
  const needed = WORKFLOWS.filter(({ file }) => isNeeded(file));
  const ids = needed.map(({ file, inputs }) => start(file, inputs, branch));
  await waitFor(ids, head);
  must(`The checks passed, but GitHub did not merge #${pull}.`, "gh", [
    ...["pr", "merge", pull, "--squash", "--match-head-commit", head],
  ]);
  const tested =
    needed.length > 0 ? needed.map(({ file }) => file).join(", ") : "no workflow needed";
  console.log(`Merged #${pull} (${tested}).`);
}

try {
  await ship();
} catch (error) {
  if (!(error instanceof ShipError)) {
    throw error;
  }
  console.error(`ship: ${error.message}`);
  process.exitCode = 1;
}
