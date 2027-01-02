// The hash of a text, for all of core, and exact-match text replacement for file-based drafts (cube.edit, dbt.edit).
import { createHash } from "node:crypto";
import type { Stored } from "./store.ts";
import { repoText } from "../repo/files.ts";
import { CommandError } from "../errors.ts";
import type { Replacement } from "./replacement.ts";

/** What tells one text of a file from another. */
export const hashOf = (text: string): string => createHash("sha256").update(text).digest("hex");

/** Options naming the read command and optional file/field target in replacement errors. */
export interface ReplaceOptions {
  readonly readCommand: string;
  readonly target?: string;
}

/** The text with each replacement made in order. Throws when one doesn't match exactly once. */
export function replaced(
  text: string,
  edits: readonly Replacement[],
  { readCommand, target }: ReplaceOptions,
): string {
  return edits.reduce((now, { old, new: next }, index) => {
    // Every place it starts is counted, so text that overlaps itself isn't taken for one match.
    let found = 0;
    for (let at = now.indexOf(old); at !== -1; at = now.indexOf(old, at + 1)) {
      found += 1;
    }
    if (found !== 1) {
      const times = found === 0 ? "nowhere" : `${String(found)} times`;
      const where = target === undefined ? "" : ` for ${target}`;
      throw new CommandError(
        "invalid_input",
        `Replacement ${String(index + 1)}${where} is in the file ${times}, so the draft stays as it was. Give text that is there exactly once, as ${readCommand} returns it.`,
      );
    }
    return now.replace(old, () => next);
  }, text);
}

interface Reader {
  readonly name: string;
  readonly readCommand: string;
}

/** A caller starts without a version, or with 0 for no draft, or continues the exact draft they read. */
export function mustBeReadVersion(
  stored: Stored<unknown>,
  version: number | undefined,
  { name, readCommand }: Reader,
): number {
  const current = stored.draft === undefined ? 0 : stored.version;
  if ((version ?? 0) !== current) {
    throw new CommandError(
      "conflict",
      current === 0
        ? `There is no draft of ${name} at version ${String(version)}. Leave the version out to start one from the published file.`
        : `The draft of ${name} is at version ${String(current)}. Read it with ${readCommand}, then name that version, so nobody changes a draft they haven't seen.`,
    );
  }
  return current;
}

interface BaseFile {
  readonly file: string;
  readonly base: string | undefined;
}

export function staleFile(
  file: string,
  { name, readCommand }: Reader,
  added = false,
): CommandError {
  const change = added ? "was added on main" : "changed";
  return new CommandError(
    "conflict",
    `${file} ${change} after the draft of ${name} started, so the draft no longer fits it. Discard the draft with draft.discard, read again with ${readCommand}, and make the changes again.`,
  );
}

/** An absent base means the file must still be absent. */
export function mustStillBe(
  repoDir: string,
  target: BaseFile & { base: string },
  reader: Reader,
): Promise<string>;
export function mustStillBe(
  repoDir: string,
  target: BaseFile,
  reader: Reader,
): Promise<string | undefined>;
export async function mustStillBe(
  repoDir: string,
  { file, base }: BaseFile,
  reader: Reader,
): Promise<string | undefined> {
  const text = await repoText(repoDir, file);
  if ((text === undefined ? undefined : hashOf(text)) !== base) {
    throw staleFile(file, reader, base === undefined);
  }
  return text;
}
