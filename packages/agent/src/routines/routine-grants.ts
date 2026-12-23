// Helpers for routine-scoped grants and test-run-to-teach creation (concept/routines.md).
import { runAs } from "../command-runtime/run-as.ts";
import type { AgentContext } from "../runtime.ts";
import { randomUUID } from "node:crypto";
import {
  addRoutineGrant,
  grantTargetOf,
  personKey,
  type Routine,
  type RoutineGrant,
  type RoutineStore,
} from "@dipper/core";
import type { ConversationId } from "@earendil-works/pi-durable";
import Type from "typebox";
import { Value } from "typebox/value";
import type { Question } from "../browser.ts";
import type { PendingGrant } from "../conversations/docs.ts";
import { ALLOW_ALWAYS_ROUTINE, ALLOW_ONCE } from "../conversations/permission-choices.ts";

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

/** Letting a recurring routine make this call without asking again: the choice, and what it saves. */
interface GrantOffer {
  readonly option: Question["options"][number];
  readonly grant: PendingGrant;
}

/** The offer for a call the routine makes, or undefined when no standing grant can cover it. */
export function grantOffer(
  routine: Routine | undefined,
  command: string,
  input: unknown,
): GrantOffer | undefined {
  const target = routine === undefined ? undefined : grantTargetOf(command, input);
  if (routine === undefined || target === undefined) {
    return undefined;
  }
  return {
    option: {
      label: ALLOW_ALWAYS_ROUTINE,
      description: `${target.label} on future runs of ${routine.name} without asking.`,
    },
    grant: { routineId: routine.id, command, target: target.target, label: target.label },
  };
}

/** The question with Allow made Allow once, and the offer's choice after it. */
export function withGrantOption(
  question: Question,
  { option }: GrantOffer,
  onceDescription?: string,
): Question {
  const [allow, ...rest] = question.options;
  const once = { label: ALLOW_ONCE, description: onceDescription ?? allow?.description ?? "" };
  return { ...question, options: [once, option, ...rest] };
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
  const grant: RoutineGrant = {
    id: randomUUID(),
    command: pending.command,
    target: pending.target,
    label: pending.label,
    grantedAt: now.toISOString(),
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    const routine = await routines.get(pending.routineId);
    if (
      routine === undefined ||
      routine.owner !== personKey(owner) ||
      routine.kind !== "recurring"
    ) {
      return;
    }
    const grants = addRoutineGrant(routine.grants, grant);
    if (grants.length === routine.grants.length) {
      return;
    }
    if (await routines.setGrants(routine.id, grants, routine.grants, grant.grantedAt)) {
      return;
    }
  }
  throw new Error("The routine's permissions changed repeatedly before the grant could be saved.");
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
