// What every question that asks the person to allow something shares (concept/commands.md, "The
// in-app agent asks before a write"): the Allow choice, the wording a write's question is built
// from, and the one question that covers several changes at once.
import type { Question } from "../browser.ts";

/** The fields of a call's input, which the AI model wrote. None when it isn't an object. */
export const fieldsOf = (input: unknown): ReadonlyMap<string, unknown> =>
  new Map(typeof input === "object" && input !== null ? Object.entries(input) : []);

/**
 * Whether a draft.* call is about a client's own pipe, which the loads commands teach and ask about
 * in their own words, rather than about the model.
 */
export const isPipeDraft = (command: string, input: unknown): boolean =>
  command.startsWith("draft.") && fieldsOf(input).get("kind") === "source.pipe";

/** The choice that lets a change run. */
export const ALLOW = "Allow";
/** Allows a call once in a routine conversation without saving a standing grant. */
export const ALLOW_ONCE = "Allow once";
/** Saves a target-scoped permission grant for future runs of the same routine. */
export const ALLOW_ALWAYS_ROUTINE = "Allow always for this routine";
/** Creates a recurring routine, opens its conversation, and runs it now to teach grants. */
export const CREATE_AND_TEST = "Create & test now";
/** Creates a recurring routine on its schedule without running it immediately. */
export const CREATE_ONLY = "Create without running now";

/** What Dipper asks before a call, and what Allow lets through. */
export interface Wording {
  readonly question: string;
  readonly allowing: string;
}

/**
 * A command's own wording, given its input once the command's input schema accepted it, or
 * undefined to fall back to the plain write question.
 */
export type Worded = (input: unknown) => Wording | undefined;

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
