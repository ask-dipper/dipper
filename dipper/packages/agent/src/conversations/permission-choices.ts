// A saved question and its answer use the exact option labels the person saw.
// Only selections checked against the open question count, never text typed under Other.
import type { Answer } from "../browser.ts";

/** The choice that lets a change run. */
export const ALLOW = "Allow";
/** Lets a call through this once, where the card also offers more. */
export const ALLOW_ONCE = "Allow once";
/** Lets a function make changes in other tools, now and unasked until its code changes. */
export const ALLOW_FUNCTION = "Allow until its code changes";
/** Creates a recurring routine, opens its conversation, and runs it now, to try it. */
export const CREATE_AND_TEST = "Create & test now";
/** Creates a recurring routine on its schedule without running it immediately. */
export const CREATE_ONLY = "Create without running now";

const ALLOWING_CHOICES: ReadonlySet<string> = new Set([
  ALLOW,
  ALLOW_ONCE,
  // From cards answered before routines stopped holding standing permissions.
  "Allow always for this routine",
  ALLOW_FUNCTION,
  CREATE_AND_TEST,
  CREATE_ONLY,
]);

export interface PermissionAnswer {
  readonly answers: readonly Answer[];
  readonly allowed: boolean;
  /** Whether a function may go on until its code changes. */
  readonly untilCodeChanges: boolean;
  readonly wantsTestRun: boolean;
}

/** Interpret the selections once. The card and the current policy still decide what can be saved. */
export function permissionAnswer(answers: readonly Answer[]): PermissionAnswer {
  const picked = answers.flatMap((answer) => answer.picked ?? []);
  return {
    answers,
    allowed: picked.some((label) => ALLOWING_CHOICES.has(label)),
    untilCodeChanges: picked.includes(ALLOW_FUNCTION),
    wantsTestRun: picked.includes(CREATE_AND_TEST),
  };
}
