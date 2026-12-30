// Shared helpers for the client repo's files.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ifMissing } from "../errors.ts";
import type { Checked } from "../parse.ts";

/**
 * What `dipper validate` found in one file. The file passes when it has no problems, even with
 * warnings.
 */
export interface FileReport {
  /** The file's path in the client repo, such as apps/weekly-sales/app.yaml. */
  readonly file: string;
  readonly problems: readonly string[];
  /** Things to fix that are fine for a while, such as a term the model now has data for. */
  readonly warnings?: readonly string[];
}

/** A file of the client repo: its path there, such as model/cubes/orders.yml, and its whole text. */
export interface RepoFile {
  readonly file: string;
  readonly text: string;
}

/** What a change makes of one file: its new text, or undefined to remove it. */
export interface RepoChange {
  readonly file: string;
  readonly text: string | undefined;
}

/** A repo file's text, or undefined when the repo has no such file. */
export async function repoText(repoDir: string, file: string): Promise<string | undefined> {
  return readFile(join(repoDir, file), "utf8").catch(ifMissing(undefined));
}

/** Reads a repo file and checks its text. Undefined when the repo has no such file. */
export async function checkRepoFile<T>(
  repoDir: string,
  file: string,
  check: (text: string) => Checked<T>,
): Promise<Checked<T> | undefined> {
  const text = await repoText(repoDir, file);
  return text === undefined ? undefined : check(text);
}
