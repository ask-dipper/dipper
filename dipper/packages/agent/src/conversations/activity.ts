// Match the input the model actually received, not the last send (which may still be queued,
// or be withdrawn). No activity data goes into a transcript, submission, or model context.
import {
  activityOrigin,
  workKey,
  workUuid,
  type PendingOrigin,
  type SubmissionLink,
} from "@dipper/core";
import type { Context as PiContext } from "@earendil-works/chord/context";
import type {
  Conversation,
  ConversationId,
  EntryId,
  EntryRecord,
  Harness,
  Submission,
} from "@earendil-works/pi-durable";
import { Value } from "typebox/value";
import { entryById, newestFirst } from "../content/transcript.ts";
import { followedSaidOf } from "./followed-entry-data.ts";
import { messageDataOf } from "./message-entry.ts";
import { RoutineEntryData, routineTurnOf } from "./routine-entry-data.ts";

const pending = new WeakMap<Harness, Map<string, Promise<void>>>();
const admission = (id: ConversationId, request: string) =>
  workUuid("admission", String(id), request);
export const submissionKey = (id: ConversationId, submission: Submission["id"]): string =>
  workUuid("submission", String(id), String(submission));

/** A fast model can reach a tool before the link finishes saving. Only Pi's assigned
 * submission ID is used for the link, never a caller's deduplication key. */
export async function linkSubmission(
  harness: Harness,
  id: ConversationId,
  request: string | undefined,
  link: SubmissionLink | undefined,
  submit: () => Promise<Submission>,
): Promise<void> {
  if (request === undefined || !link) {
    await submit();
    return;
  }
  const key = admission(id, request);
  const sending = pending.get(harness) ?? new Map<string, Promise<void>>();
  pending.set(harness, sending);
  const sent = submit().then(async (submission) => link(submissionKey(id, submission.id), "new"));
  sending.set(key, sent);
  try {
    await sent;
  } finally {
    sending.delete(key);
  }
}

async function messageKey(
  harness: Harness,
  conversation: Conversation,
  request: string,
  context: PiContext,
) {
  const { id } = conversation;
  await pending.get(harness)?.get(admission(id, request));
  const submission = await conversation.commit(
    async (tx) => tx.submissionByRequest(id, request),
    context,
  );
  return submission && submissionKey(id, submission.id);
}

function routineOrigin(entry: EntryRecord): PendingOrigin | undefined {
  const data: unknown = entry.data;
  if (!Value.Check(RoutineEntryData, data) || data.requestId === undefined) {
    return undefined;
  }
  const workId = workKey(data.requestId);
  const manual = data.manual !== false;
  return {
    rootId: workUuid("routine", workId),
    trigger: manual ? "unknown" : "schedule",
    initiator: null,
    ...(manual && { linkKey: workId }),
    executor: "agent",
    workId,
  };
}

/** Whether the message is the person's answers to questions. */
function answers(entry: EntryRecord): boolean {
  const message = messageDataOf(entry);
  return message !== undefined && (message.sets ?? message.answered) !== undefined;
}

/** Answers continue the same request. An automatic follow-up may only use the instruction
 * it explicitly follows, never a later human message in that conversation. */
export async function turnEntry(
  conversation: Conversation,
  newest?: EntryId,
): Promise<EntryRecord | undefined> {
  for await (const entry of newestFirst(conversation, newest)) {
    const said = followedSaidOf(entry);
    if (said !== undefined) {
      const named = said === null ? entry : await entryById(conversation, said);
      // A run can follow an answer the person picked, which continues the request before it.
      return named !== undefined && answers(named) ? turnEntry(conversation, named.id) : named;
    }
    if (
      (messageDataOf(entry) !== undefined && !answers(entry)) ||
      routineTurnOf(entry) !== undefined
    ) {
      return entry;
    }
  }
  return undefined;
}

/**
 * Whether Dipper started the turn that reads up to `newest`, so it only reads: a routine's turn,
 * or a followed run's that goes on from one. A person's message or answer after it makes the turn
 * theirs again. Undefined when the transcript has neither.
 */
export async function startedByRoutine(
  conversation: Conversation,
  newest?: EntryId,
): Promise<boolean | undefined> {
  for await (const entry of newestFirst(conversation, newest)) {
    const said = followedSaidOf(entry);
    if (typeof said === "number") {
      const named = await entryById(conversation, said);
      // A run can follow an answer the person picked, which continues the request before it.
      return named !== undefined && answers(named)
        ? false
        : startedByRoutine(conversation, named?.id);
    }
    // A followed run that names no instruction, as a recurring routine's does, reads on back.
    if (said === undefined && messageDataOf(entry) !== undefined) {
      return false;
    }
    if (routineTurnOf(entry) !== undefined) {
      return true;
    }
  }
  return undefined;
}

/**
 * How something submits to a conversation that may be working. It joins the run under way, unless
 * a routine started that one: joining it would lend the routine's turn a person's say.
 */
export async function whenBusyIn(conversation: Conversation): Promise<"steer" | "followUp"> {
  return (await startedByRoutine(conversation)) === true ? "followUp" : "steer";
}

async function fromEntry(
  harness: Harness,
  conversation: Conversation,
  entry: EntryRecord,
  context: PiContext,
): Promise<PendingOrigin> {
  const request = messageDataOf(entry)?.requestId;
  const routine = request === undefined ? routineOrigin(entry) : undefined;
  if (routine) {
    return routine;
  }
  const linkKey =
    request === undefined ? undefined : await messageKey(harness, conversation, request, context);
  return {
    rootId: workUuid("turn", String(conversation.id), String(entry.id)),
    trigger: "unknown",
    initiator: null,
    executor: "agent",
    ...(linkKey !== undefined && { linkKey }),
  };
}

/** Approval uses the exact instruction that opened the question. A missing entry
 * can't be replaced by whatever the user said most recently. */
export async function originOfEntry(
  harness: Harness,
  conversation: Conversation,
  said: number,
  context: PiContext,
): Promise<PendingOrigin | undefined> {
  const entry = await entryById(conversation, said);
  return entry && fromEntry(harness, conversation, entry, context);
}

export async function turnOrigin(
  harness: Harness,
  id: ConversationId,
  context: PiContext,
): Promise<PendingOrigin> {
  const conversation = await harness.conversation(id, context);
  const entry = conversation && (await turnEntry(conversation));
  if (!conversation || !entry) {
    return activityOrigin({ trigger: "unknown", executor: "agent", initiator: null });
  }
  return fromEntry(harness, conversation, entry, context);
}
