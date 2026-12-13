// A routine may span several idle turns while a confirmation or a followed run is open.
import {
  type RoutineWait,
  recordRoutineOutcome,
  type Routine,
  type RoutineRunner,
  type RoutineRunOptions,
  type RoutineTurnResult,
  type RoutineStore,
} from "@dipper/core";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { LiveDoc, type Conversation, type Tx } from "@earendil-works/pi-durable";
import { markUnread, type Store } from "../conversations/conversations.ts";
import { FOLLOWED, FollowedDoc, QuestionsDoc } from "../conversations/docs.ts";
import { usageOf } from "../usage/conversation.ts";
import { messageText } from "../content/blocks.ts";
import { quietRoutineLine, ROUTINE_OUTCOME_ENTRY } from "./routine-entry.ts";
import { parseRoutineReply } from "./routine-summary.ts";

const bgContext = BACKGROUND_CONTEXT;

export async function waitingOn(
  tx: Tx,
  conversationId: Conversation["id"],
  id: string,
): Promise<RoutineWait | undefined> {
  if ((await tx.doc(LiveDoc, conversationId)).run !== undefined) {
    return "busy";
  }
  const questions = await tx.doc(QuestionsDoc, conversationId);
  if (questions.open.length > 0 || (questions.running?.length ?? 0) > 0) {
    return "question";
  }
  const followed = await tx.doc(FollowedDoc, FOLLOWED, null);
  return (followed.conversations[id]?.runs.length ?? 0) > 0 ? "followed_run" : undefined;
}

async function lastAssistantMessage(conversation: Conversation) {
  const page = await conversation.entries({ order: "descending" }, 10, undefined, bgContext);
  for (const entry of page.items) {
    const msg = entry.model?.at(-1);
    if (msg !== undefined) {
      return msg;
    }
  }
  return undefined;
}

async function recordQuietOutcome(
  conversation: Conversation,
  routine: Routine,
  options: RoutineRunOptions,
  timezone: string,
): Promise<void> {
  await conversation.submit(
    {
      type: "write",
      entry: {
        kind: ROUTINE_OUTCOME_ENTRY,
        data: {
          routineId: routine.id,
          requestId: options.requestId,
          quiet: true,
          line: quietRoutineLine(timezone, options.at),
        },
      },
      requestId: `${options.requestId}:outcome`,
    },
    bgContext,
  );
}

interface SettledInput {
  readonly conversation: Conversation;
  readonly routine: Routine;
  readonly options: RoutineRunOptions;
  readonly timezone: string;
  readonly beforeCost: number | undefined;
}

async function applySettledOutcome(
  store: Store,
  input: SettledInput,
  outcome: RoutineTurnResult["outcome"],
): Promise<void> {
  if (input.beforeCost === undefined) {
    return;
  }
  if (outcome === "quiet") {
    await recordQuietOutcome(input.conversation, input.routine, input.options, input.timezone);
    return;
  }
  await markUnread(store, input.conversation.id, true);
}

function assistantFailure(last: Awaited<ReturnType<typeof lastAssistantMessage>>): {
  readonly text: string;
  readonly error: string | null;
} {
  if (last?.role !== "assistant") {
    return { text: "", error: null };
  }
  const failed = last.stopReason === "error" || last.stopReason === "aborted";
  return {
    text: messageText(last.content),
    error: failed ? (last.errorMessage ?? "The AI model failed.") : null,
  };
}

async function classifySettled(input: SettledInput) {
  const { conversation, routine } = input;
  const { text, error } = assistantFailure(await lastAssistantMessage(conversation));
  if (error !== null) {
    return { outcome: "failed" as const, summary: null, error };
  }

  const recurring = routine.kind === "recurring";
  const parsed = parseRoutineReply(text, {
    recurring,
    allowQuiet: recurring && routine.delivery === "quiet_when_unchanged",
  });
  return {
    outcome: parsed.quiet ? ("quiet" as const) : ("ran" as const),
    summary: parsed.summary,
    error: null,
  };
}

export async function awaitSettled(store: Store, input: SettledInput): Promise<RoutineTurnResult> {
  const { conversation, options, beforeCost } = input;
  await conversation.waitForIdle(bgContext);
  const busy = await conversation.commit(
    async (tx) => waitingOn(tx, conversation.id, String(conversation.id)),
    bgContext,
  );
  const afterCost = (await usageOf(store.harness, conversation.id)).costUsd;
  const costUsd = beforeCost === undefined ? 0 : Math.max(0, afterCost - beforeCost);
  const classified =
    busy === undefined
      ? await classifySettled(input)
      : {
          outcome: "waiting" as const,
          summary: null,
          error: null,
          continuation: {
            beforeCost: beforeCost ?? afterCost,
            timezone: input.timezone,
            delivery: input.routine.delivery,
            updatedAt: input.routine.updatedAt,
          },
        };
  // Only a question needs the owner's attention while a routine is waiting.
  if (busy === undefined || busy === "question") {
    await applySettledOutcome(store, input, classified.outcome);
  }
  const result: RoutineTurnResult = {
    ...classified,
    conversation: String(conversation.id),
    costUsd,
  };
  if (options.onSettled !== undefined) {
    await options.onSettled(result);
  }
  return result;
}

/** Settles a waiting request even if the agent was reopened between turns. */
export async function finishWaiting(
  store: Store,
  conversation: Conversation,
  owner: string,
  {
    routines,
    runner,
  }: { readonly routines: RoutineStore | undefined; readonly runner: RoutineRunner | undefined },
): Promise<boolean> {
  if (routines === undefined) {
    return false;
  }
  let handled = false;
  for (const pending of await routines.waiting(String(conversation.id))) {
    const current = await routines.get(pending.routineId);
    if (current?.owner !== owner) {
      continue;
    }
    const { requestId, continuation } = pending;
    const { beforeCost, timezone, delivery, updatedAt } = continuation;
    const routine = { ...current, delivery, updatedAt };
    const options = { requestId, at: new Date(pending.at) };
    const result = await awaitSettled(store, {
      conversation,
      routine,
      options,
      beforeCost,
      timezone,
    });
    if (result.outcome !== "waiting") {
      await recordRoutineOutcome(routines, routine, { ...options, result, runner });
    }
    handled = true;
  }
  return handled;
}
