// Helpers for routine-scoped grants and test-run-to-teach creation (concept/routines.md).
import { randomUUID } from "node:crypto";
import {
  addRoutineGrant,
  isGrantable,
  personKey,
  runCommand,
  type Context,
  type Routine,
  type RoutineGrant,
  type RoutineGrantTarget,
  type RoutineStore,
} from "@dipper/core";
import type { ConversationId } from "@earendil-works/pi-durable";
import Type from "typebox";
import { Value } from "typebox/value";
import type { Question } from "../browser.ts";
import type { PendingGrant } from "../conversations/docs.ts";
import { ALLOW_ALWAYS_ROUTINE } from "../hooks/approval.ts";

const CreatedRecurring = Type.Object({
  id: Type.String(),
  kind: Type.Literal("recurring"),
  conversation: Type.String({ minLength: 1 }),
});

/** Finds the owner's recurring routine bound to this conversation, if any. */
export async function recurringRoutineFor(
  as: Context,
  conversationId: ConversationId,
): Promise<Routine | undefined> {
  if (as.routines === undefined) {
    return undefined;
  }
  const matches = await as.routines.list({
    owner: personKey(as.person.email),
    conversation: String(conversationId),
  });
  return matches.find(({ kind }) => kind === "recurring");
}

/** The third confirmation choice that saves a target-scoped grant on future routine runs. */
export function routineGrantOption(
  routine: Routine,
  target: RoutineGrantTarget,
): Question["options"][number] {
  return {
    label: ALLOW_ALWAYS_ROUTINE,
    description: `${target.label} on future runs of ${routine.name} without asking.`,
  };
}

/** Builds the serializable pending grant stored on an open question in QuestionsDoc. */
export function pendingGrantOf(
  routine: Routine,
  command: string,
  target: RoutineGrantTarget,
): PendingGrant {
  return {
    routineId: routine.id,
    command,
    target: target.target,
    label: target.label,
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

/** Persists a target-scoped grant onto the owner's recurring routine, deduplicating repeats. */
export async function saveRoutineGrant(
  routines: RoutineStore | undefined,
  owner: string,
  pending: PendingGrant,
  now: Date,
): Promise<void> {
  if (routines === undefined) {
    return;
  }
  const routine = await routines.get(pending.routineId);
  if (routine === undefined || routine.owner !== personKey(owner) || routine.kind !== "recurring") {
    return;
  }
  const grant: RoutineGrant = {
    id: randomUUID(),
    command: pending.command,
    target: pending.target,
    label: pending.label,
    grantedAt: now.toISOString(),
  };
  const grants = addRoutineGrant(routine.grants, grant);
  if (grants.length === routine.grants.length) {
    return;
  }
  const { lastRun: _lastRun, spendUsd: _spend, ...stored } = routine;
  await routines.update({ ...stored, grants, updatedAt: grant.grantedAt });
}

/** Opens the newly created recurring routine's conversation and starts an immediate test run. */
export async function startCreatedTestRun(
  as: Context,
  createdValue: unknown,
): Promise<{ readonly conversation: string; readonly note: string } | undefined> {
  if (!Value.Check(CreatedRecurring, createdValue)) {
    return undefined;
  }
  const started = await runCommand("routine.run", { id: createdValue.id }, as);
  return {
    conversation: createdValue.conversation,
    note: started.ok
      ? "Dipper opened the routine's conversation and started a test run there now."
      : `Dipper opened the routine's conversation, though starting the test run failed: ${started.error.message}`,
  };
}
