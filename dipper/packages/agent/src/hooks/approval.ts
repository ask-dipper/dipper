// What every question that asks the person to allow something shares (concept/commands.md, "The
// in-app agent asks before a write"): the Allow choice, the wording a write's question is built
// from, and the one question that covers several changes at once.
import type { Question } from "../browser.ts";
import { ALLOW } from "../conversations/permission-choices.ts";
import { fieldsOf } from "@dipper/core";

/** What Dipper asks before a call, and what Allow lets through. */
export interface Wording {
  readonly question: string;
  readonly allowing: string;
  /** All that would be sent to an outside service, a value on each line. */
  readonly sends?: string;
}

/**
 * A command's own wording, given its input once the command's input schema accepted it, or
 * undefined to fall back to the plain write question.
 */
export type Worded = (input: unknown) => Wording | undefined;

/** A call's input, by field. */
export type Fields = ReadonlyMap<string, unknown>;

/** A wording whose question reads the input, and whose Allow always says the same. */
export const always =
  (question: (fields: Fields) => string, allowing: string) =>
  (input: unknown): Wording => ({ question: question(fieldsOf(input)), allowing });

/** The texts of a list in a call's input, such as emails or columns. None where it isn't a list. */
export const textsOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((each) => typeof each === "string") : [];

/**
 * One question for several changes, each on its own line under Allow: what a code run listed, or
 * the drafts publish_cube_drafts was given.
 */
export function batchQuestion({
  question,
  lines,
  after,
  none,
}: {
  /** Such as "Publish these 3 cubes?". */
  readonly question: string;
  readonly lines: readonly string[];
  /** What happens once allowed, after the list. */
  readonly after: string;
  /** What Don't allow does. */
  readonly none: string;
}): Question {
  return {
    header: "Permission",
    question,
    options: [
      { label: ALLOW, description: `${lines.map((line) => `- ${line}`).join("\n")}\n\n${after}` },
      { label: "Don't allow", description: none },
    ],
  };
}
