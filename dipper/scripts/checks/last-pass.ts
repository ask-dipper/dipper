// `pnpm check` runs through this script, which records the state of the changed files when a run
// passes. Pi's guard reads the record and skips its own end-of-run check when the files still
// match, so a check the agent (or the user) just ran does not run a second time.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { git, REPO, ROOT } from "./files.ts";

/** Where the last pass is recorded. node_modules/ is ignored, so writing it changes no state. */
const PASS_FILE = resolve(ROOT, "node_modules/.cache/dipper/check-passed");

/** The paths in `git status --porcelain` output, from the repository root, with a renamed file under its new name. */
export function changedPaths(status: string): string[] {
  return status
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => line.slice(3).split(" -> ").at(-1) ?? "");
}

/** Changes with the commit or any changed or untracked file, so a passing state is not re-checked. */
function fingerprint(): string {
  const status = git(["status", "--porcelain", "-uall"]);
  const times = changedPaths(status).map((path) => {
    const stats = statSync(resolve(REPO, path), { throwIfNoEntry: false });
    return `${String(stats?.mtimeMs ?? 0)}:${String(stats?.size ?? 0)}`;
  });
  return `${git(["rev-parse", "HEAD"])}${status}\n${times.join(",")}`;
}

/** The fingerprint of the last passing run, or undefined if the last run failed or none ran. */
export function lastPass(file = PASS_FILE): string | undefined {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}

/** Runs the command and records `before` only if it passes. Returns the command's exit code. */
export function runAndRecord(file: string, before: string, command: readonly string[]): number {
  rmSync(file, { force: true });
  const [name = "", ...args] = command;
  const { status } = spawnSync(name, args, { stdio: "inherit" });
  if (status === 0) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, before);
  }
  return status ?? 1;
}

if (import.meta.main) {
  process.exitCode = runAndRecord(PASS_FILE, fingerprint(), process.argv.slice(2));
}
