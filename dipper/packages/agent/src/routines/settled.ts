// A routine may span several idle turns while a confirmation or a followed run is open.
import {
  formatQuietRoutineDivider,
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
import { markUnreadIn, type Store } from "../conversations/conversations.ts";
import { questionSnapshot, waitingForAnswers } from "../conversations/questions-state.ts";
import { FOLLOWED, FollowedDoc } from "../conversations/docs.ts";
import { usageOf } from "../usage/conversation.ts";
import { messageText } from "../content/blocks.ts";
import {
  ROUTINE_OUTCOME_ENTRY,
  routineInfoOf,
  routineLine,
  routineOutcomeOf,
} from "./routine-entry.ts";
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
  if (await waitingForAnswers(tx, conversationId)) {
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

interface SettledInput {
  readonly conversation: Conversation;
  readonly routine: Routine;
  readonly options: RoutineRunOptions;
  readonly timezone: string;
  readonly beforeCost: number | undefined;
}

// Queued inputs have an entry only once placed. Look it up after the run is idle.
async function startingCost(input: SettledInput): Promise<number | undefined> {
  if (input.beforeCost !== undefined) {
    return input.beforeCost;
  }
  const { conversation, options } = input;
  return conversation.commit(async (tx) => {
    const turn = await tx.submissionByRequest(conversation.id, options.requestId);
    if (turn?.type !== "input" || turn.entry === undefined) {
      return undefined;
    }
    return routineInfoOf(await tx.entry(turn.entry))?.beforeCost;
  }, bgContext);
}

async function applySettledOutcome(
  input: SettledInput,
  outcome: RoutineTurnResult["outcome"],
  costUsd: number,
  requestId: string,
): Promise<number> {
  const { conversation, routine, options, timezone } = input;
  const conversationId = conversation.id;
  return conversation.commit(async (tx) => {
    const existing = await tx.submissionByRequest(conversationId, requestId);
    if (existing !== undefined) {
      const saved = existing.entry === undefined ? undefined : await tx.entry(existing.entry);
      return routineOutcomeOf(saved)?.costUsd ?? 0;
    }
    // Claim the request and deliver it atomically, including across restarts.
    const quiet = outcome === "quiet";
    const entry = await tx.appendEntry(conversationId, {
      kind: ROUTINE_OUTCOME_ENTRY,
      data: {
        routineId: routine.id,
        requestId: options.requestId,
        quiet,
        costUsd,
        line: quiet
          ? formatQuietRoutineDivider(options.at.toISOString(), timezone)
          : routineLine(routine, timezone, options.at),
      },
    });
    await tx.createSubmission({
      conversationId,
      requestId,
      type: "write",
      status: "done",
      entry: entry.id,
    });
    if (!quiet) {
      await markUnreadIn(tx, conversationId, true);
    }
    return costUsd;
  }, bgContext);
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
  const { conversation, options } = input;
  await conversation.waitForIdle(bgContext);
  const busy = await conversation.commit(
    async (tx) => waitingOn(tx, conversation.id, String(conversation.id)),
    bgContext,
  );
  const beforeCost = await startingCost(input);
  const afterCost = (await usageOf(store.harness, conversation.id)).costUsd;
  let costUsd = beforeCost === undefined ? 0 : Math.max(0, afterCost - beforeCost);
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
  let questionId: string | undefined;
  // Question notifications must not claim the final outcome of a multi-turn run.
  if (busy === undefined) {
    costUsd = await applySettledOutcome(
      input,
      classified.outcome,
      costUsd,
      `${options.requestId}:outcome`,
    );
  } else if (busy === "question") {
    const questions = await questionSnapshot(store.harness, conversation.id, bgContext);
    const question = questions?.open[0];
    if (question !== undefined) {
      questionId = question.id;
      await applySettledOutcome(
        input,
        classified.outcome,
        costUsd,
        `${options.requestId}:question:${question.id}`,
      );
    }
  }
  const result: RoutineTurnResult = {
    ...classified,
    ...(questionId !== undefined ? { questionId } : {}),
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
    if (result.outcome !== "waiting" || result.questionId !== undefined) {
      await recordRoutineOutcome(routines, routine, { ...options, result, runner });
    }
    handled = true;
  }
  return handled;
}
