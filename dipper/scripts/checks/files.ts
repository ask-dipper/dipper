import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/** Dipper's folder, dipper/. */
export const ROOT = resolve(import.meta.dirname, "../..");

/** The repository root, one level up, where git and GitHub read their files. */
export const REPO = resolve(ROOT, "..");

/**
 * Runs git in dipper/ and returns what it prints. --no-optional-locks: never write the index,
 * which the commit hook and the agent may be using. `quiet` drops what git prints as errors.
 */
export function git(args: readonly string[], options: { quiet?: boolean } = {}): string {
  return execFileSync("git", ["--no-optional-locks", ...args], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", options.quiet === true ? "ignore" : "inherit"],
  });
}

/** Reads raw objects in the current Git checkout without substitutions or noisy errors. */
export function gitBytes(args: readonly string[], input?: string): Buffer {
  return execFileSync("git", ["--no-optional-locks", "--no-replace-objects", ...args], {
    input,
    stdio: ["pipe", "pipe", "ignore"],
    timeout: 120_000,
    maxBuffer: 64 * 1024 * 1024,
  });
}

/** Verifies a Git command in the current checkout without buffering output. */
export function gitCheck(args: readonly string[]): void {
  execFileSync("git", ["--no-optional-locks", "--no-replace-objects", ...args], {
    stdio: "ignore",
    timeout: 120_000,
  });
}

/**
 * What Dipper's checks, tests and releases depend on, as git pathspecs from dipper/: the folder,
 * the templates it ships, and the files git and GitHub read only at the root. dipper.yml repeats this list.
 */
export const OWN_PATHS = [
  ".",
  ":/templates",
  ":/.githooks",
  ":/.gitleaks.toml",
  ":/.gitleaksignore",
  ":/.github/workflows/dipper.yml",
  ":/.github/workflows/stack.yml",
] as const;

/**
 * NUL records keep each path intact. Counting a rename as a deletion and an addition
 * lets either path select tests.
 */
export function workingChanges(paths: readonly string[] = []): { status: string; path: string }[] {
  const status = git(["status", "--porcelain", "-z", "--no-renames", "-uall", "--", ...paths], {
    quiet: true,
  });
  return status
    .split("\0")
    .filter(Boolean)
    .map((entry) => ({ status: entry.slice(0, 2), path: entry.slice(3) }));
}

/** The files git tracks or would add, relative to dipper/, without deleted ones and prototypes/. */
function listedFiles(paths: readonly string[]): string[] {
  const output = git([
    ...["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--"],
    ...paths,
  ]);
  const files = new Set(output.split("\0"));
  return [...files].filter(
    (file) => file !== "" && !file.startsWith("prototypes/") && existsSync(resolve(ROOT, file)),
  );
}

/** The files in dipper/, relative to it. */
export function repoFiles(): string[] {
  return listedFiles(["."]);
}

/** Dipper's files: those in dipper/, and those of `OWN_PATHS` at the root, such as ../.githooks/pre-push. */
export function ownFiles(): string[] {
  return listedFiles(OWN_PATHS);
}

/** The names of the scripts in dipper/package.json. */
export function packageScripts(): string[] {
  const parsed: unknown = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8"));
  if (typeof parsed !== "object" || parsed === null || !("scripts" in parsed)) {
    throw new Error("package.json has no scripts.");
  }
  const { scripts } = parsed;
  if (typeof scripts !== "object" || scripts === null) {
    throw new Error("package.json has no scripts.");
  }
  return Object.keys(scripts);
}

/** Prints each problem and sets a failing exit code. */
export function report(check: string, problems: readonly string[]): void {
  for (const problem of problems) {
    console.error(`${check}: ${problem}`);
  }
  if (problems.length > 0) {
    process.exitCode = 1;
  }
}
