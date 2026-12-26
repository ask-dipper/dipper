// What every question that asks the person to allow something shares (concept/commands.md, "The
// in-app agent asks before a write"): the Allow choice, the wording a write's question is built
// from, and the one question that covers several changes at once.
import type { Question } from "../browser.ts";
import { ALLOW } from "../conversations/permission-choices.ts";
import { fieldsOf } from "@dipper/core";
import type { WritePreview } from "../runtime.ts";

/** What Dipper asks before a call. The exact call is added to every question's details. */
export interface Wording {
  readonly question: string;
  /**
   * What allowing it does, for someone who doesn't know how Dipper works: what changes, what stays,
   * and whether it can be undone. It stands on its own, since details are closed until asked for.
   */
  readonly effect: string;
  /** How Dipper does it, such as the file it commits to, before the exact call. */
  readonly details?: string | undefined;
  /** All that would be sent to an outside service, a value on each line. */
  readonly sends?: string;
}

/**
 * A command's own wording, given its input once the command's input schema accepted it and what
 * Dipper looked up about it, or undefined to fall back to the plain write question.
 */
export type Worded = (input: unknown, shown?: WritePreview) => Wording | undefined;

/** A call's input, by field. */
export type Fields = ReadonlyMap<string, unknown>;

/** A wording whose question reads the input, and whose other words are always the same. */
export const always =
  (question: (fields: Fields) => string, effect: string, details?: string) =>
  (input: unknown): Wording => ({ question: question(fieldsOf(input)), effect, details });

const MOST_LINES = 4;
const MOST_CHARACTERS = 160;

/**
 * The lines a person can take in at a glance: the first few, each cut when it is long, then how
 * many are left for Details, which hold every one.
 */
export function briefly(lines: readonly string[]): string[] {
  const shown = lines
    .slice(0, MOST_LINES)
    .map((line) =>
      line.length > MOST_CHARACTERS ? `${line.slice(0, MOST_CHARACTERS).trimEnd()}…` : line,
    );
  const rest = lines.length - shown.length;
  return rest === 0 ? shown : [...shown, `And ${String(rest)} more, listed under Details.`];
}

/** The parts of a question's details that say something, apart from each other. */
export const detailsOf = (...parts: readonly (string | undefined)[]): string =>
  parts.filter((part) => part !== undefined && part !== "").join("\n\n");

/** The two answers to every plain permission question. The question says what each means. */
export const YES_OR_NO: Question["options"] = [
  { label: ALLOW, description: "" },
  { label: "Don't allow", description: "" },
];

/** The texts of a list in a call's input, such as emails or columns. None where it isn't a list. */
export const textsOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((each) => typeof each === "string") : [];

/**
 * One question for several changes, each on its own line: what a code run listed, or
 * the drafts publish_cube_drafts was given.
 */
export function batchQuestion({
  question,
  lines,
  after,
  details,
}: {
  /** Such as "Publish these 3 cubes?". */
  readonly question: string;
  readonly lines: readonly string[];
  /** What happens once allowed, after the list. */
  readonly after: string;
  /** The exact calls, and how they work. */
  readonly details: string;
}): Question {
  return {
    header: "Permission",
    question,
    effect: `${lines.map((line) => `- ${line}`).join("\n")}\n\n${after}`,
    details,
    options: YES_OR_NO,
  };
}
