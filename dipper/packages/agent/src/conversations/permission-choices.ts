// A saved question and its answer use the exact option labels the person saw.
// Only selections checked against the open question count, never text typed under Other.
import { isGrantable, type PendingGrant } from "@dipper/core";
import type { Answer } from "../browser.ts";

/** The choice that lets a change run. */
export const ALLOW = "Allow";
/** Allows a call once in a routine conversation without saving a standing grant. */
export const ALLOW_ONCE = "Allow once";
/** Saves a target-scoped permission grant for future runs of the same routine. */
export const ALLOW_ALWAYS_ROUTINE = "Allow always for this routine";
/** Lets this and later calls in the conversation go past the usual limits. */
export const ALLOW_CONVERSATION = "Allow for this conversation";
/** Lets a function make changes in other tools, now and unasked until its code changes. */
export const ALLOW_FUNCTION = "Allow until its code changes";
/** Creates a recurring routine, opens its conversation, and runs it now to teach grants. */
export const CREATE_AND_TEST = "Create & test now";
/** Creates a recurring routine on its schedule without running it immediately. */
export const CREATE_ONLY = "Create without running now";

const ALLOWING_CHOICES: ReadonlySet<string> = new Set([
  ALLOW,
  ALLOW_ONCE,
  ALLOW_ALWAYS_ROUTINE,
  ALLOW_CONVERSATION,
  ALLOW_FUNCTION,
  CREATE_AND_TEST,
  CREATE_ONLY,
]);

export interface PermissionAnswer {
  readonly answers: readonly Answer[];
  readonly allowed: boolean;
  readonly alwaysForRoutine: boolean;
  readonly forConversation: boolean;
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
    alwaysForRoutine: picked.includes(ALLOW_ALWAYS_ROUTINE),
    forConversation: picked.includes(ALLOW_CONVERSATION),
    untilCodeChanges: picked.includes(ALLOW_FUNCTION),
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
