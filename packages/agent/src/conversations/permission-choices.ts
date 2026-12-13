// A saved question and its answer use the exact option labels the person saw.
// Only selections checked against the open question count, never text typed under Other.
import { isGrantable } from "@dipper/core";
import type { PendingGrant } from "./docs.ts";
import type { Answer } from "../browser.ts";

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

const ALLOWING_CHOICES: ReadonlySet<string> = new Set([
  ALLOW,
  ALLOW_ONCE,
  ALLOW_ALWAYS_ROUTINE,
  CREATE_AND_TEST,
  CREATE_ONLY,
]);

export interface PermissionAnswer {
  readonly answers: readonly Answer[];
  readonly allowed: boolean;
  readonly alwaysForRoutine: boolean;
  readonly wantsTestRun: boolean;
}

/** Interpret the selections once. The card and the current policy still decide what can be saved. */
export function permissionAnswer(answers: readonly Answer[]): PermissionAnswer {
  const picked = answers.flatMap((answer) => answer.picked ?? []);
  return {
    answers,
    allowed: picked.some((label) => ALLOWING_CHOICES.has(label)),
    alwaysForRoutine: picked.includes(ALLOW_ALWAYS_ROUTINE),
    wantsTestRun: picked.includes(CREATE_AND_TEST),
  };
}

/**
 * The grant an answer on a card saves: the card's, on "Allow always for this routine", while its
 * command may still hold one. A card opened before its command became never granted, such as
 * event.publish, allows only that one call.
 */
export function grantChosen(
  pending: PendingGrant | undefined,
  allowsAlways: boolean,
): PendingGrant | undefined {
  return allowsAlways && pending !== undefined && isGrantable(pending) ? { ...pending } : undefined;
}
