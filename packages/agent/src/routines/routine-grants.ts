// Helpers for routine-scoped grants and test-run-to-teach creation (concept/routines.md).
import { runAs } from "../command-runtime/run-as.ts";
import type { AgentContext } from "../runtime.ts";
import { personKey, type Routine, type RoutineGrantTarget } from "@dipper/core";
import type { ConversationId } from "@earendil-works/pi-durable";
import Type from "typebox";
import { Value } from "typebox/value";
import type { Question } from "../browser.ts";
import type { PendingGrant } from "../conversations/docs.ts";
import { ALLOW_ALWAYS_ROUTINE } from "../conversations/permission-choices.ts";

const CreatedRecurring = Type.Object({
  id: Type.String(),
  kind: Type.Literal("recurring"),
  conversation: Type.String({ minLength: 1 }),
});

/** Finds the owner's recurring routine bound to this conversation, if any. */
export async function recurringRoutineFor(
  as: AgentContext,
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

/** Opens the newly created recurring routine's conversation and starts an immediate test run. */
export async function startCreatedTestRun(
  as: AgentContext,
  createdValue: unknown,
): Promise<{ readonly conversation: string; readonly note: string } | undefined> {
  if (!Value.Check(CreatedRecurring, createdValue)) {
    return undefined;
  }
  const started = await runAs("routine.run", { id: createdValue.id }, as, true);
  return {
    conversation: createdValue.conversation,
    note: started.ok
      ? "Dipper opened the routine's conversation and started a test run there now."
      : `Dipper opened the routine's conversation, though starting the test run failed: ${started.error.message}`,
  };
}
