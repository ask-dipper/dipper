import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/** The repository root. */
export const ROOT = resolve(import.meta.dirname, "../..");

/**
 * Runs git at the root and returns what it prints. --no-optional-locks: never write the index,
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
 * Dipper's own files, as git pathspecs. Pipelines, in its own folder, has its own checks, tests and
 * releases, and contract.yml tests both sides together. check.yml repeats this list.
 */
export const OWN_PATHS = [
  ".",
  ":!pipelines",
  ":!.github/workflows/pipelines.yml",
  ":!.github/workflows/contract.yml",
] as const;

/** Dipper's files git tracks or would add, relative to the root, without deleted ones and prototypes/. */
export function repoFiles(): string[] {
  const output = git([
    "ls-files",
    "-z",
    "--cached",
    "--others",
    "--exclude-standard",
    "--",
    ...OWN_PATHS,
  ]);
  const files = new Set(output.split("\0"));
  return [...files].filter(
    (file) => file !== "" && !file.startsWith("prototypes/") && existsSync(resolve(ROOT, file)),
  );
}

/** The names of the root package's scripts. */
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
