// Shared hashing and exact-match text replacement for file-based drafts (cube.edit, dbt.edit).
import { createHash } from "node:crypto";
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
