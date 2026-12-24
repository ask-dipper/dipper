// Shared helpers for the client repo's files.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { CommandError } from "../errors.ts";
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

/** For a promise's catch: a missing file gives the fallback, and other errors pass through. */
export function ifMissing<T>(fallback: T): (error: unknown) => T {
  return (error) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return fallback;
    }
    throw error;
  };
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

/**
 * A checked file's items: none where the file is missing. Throws invalid_file where it has
 * problems, in the words `saying` makes of them.
 */
export function itemsOf<T>(
  checked: Checked<T[]> | undefined,
  saying: (problems: readonly string[]) => string,
): T[] {
  if (checked === undefined) {
    return [];
  }
  if ("problems" in checked) {
    throw new CommandError("invalid_file", saying(checked.problems));
  }
  return checked.value;
}

/** The items in a file's text, for a change to build on. Throws when the file has problems. */
export function itemsToChange<T>(
  file: string,
  text: string | undefined,
  check: (text: string) => Checked<T[]>,
): T[] {
  return itemsOf(
    text === undefined ? undefined : check(text),
    () => `${file} has problems, so Dipper can't change it. Run workspace.validate.`,
  );
}
