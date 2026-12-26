// The exact call a person is asked to allow, written out for the Details of a question
// (concept/commands.md, "The in-app agent asks before a write"): the command, then its input as
// YAML. A line break inside a value is always indented under its key, so nothing in the input can
// pass for a line of its own.
import { stringify } from "yaml";
import { WRITTEN_OUT } from "../repo/yaml-print.ts";

/** Characters that don't show, or turn text around. Line breaks and tabs are kept. */
const UNSEEN = /(?![\n\t])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;

/** The character as JSON would escape it: two escapes for one beyond the first 65,536. */
const escaped = (char: string): string =>
  char
    .split("")
    .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`)
    .join("");

/** The text with every character that wouldn't show written out. */
export const seen = (text: string): string => text.replaceAll(UNSEEN, escaped);

export function exactCall(command: string, input: unknown): string {
  const written = seen(stringify(input, { ...WRITTEN_OUT, lineWidth: 0 }).trimEnd());
  return `${command}\n${written.replaceAll(/^(?=.)/gmu, "  ")}`;
}
