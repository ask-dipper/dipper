// A routine may span several idle turns while a confirmation or a followed run is open.
import { setTimeout as after } from "node:timers/promises";
import {
  formatQuietRoutineDivider,
  type RoutineWait,
  type RoutineTurnResult,
  type StartedTurn,
  type StoredRoutine,
} from "@dipper/core";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { LiveDoc, type Conversation, type Tx } from "@earendil-works/pi-durable";
import { markUnreadIn, type Store } from "../conversations/conversations.ts";
import { questionSnapshot, waitingForAnswers } from "../conversations/questions-state.ts";
import { FOLLOWED, FollowedDoc } from "../conversations/docs.ts";
import { usageOf } from "../usage/conversation.ts";
import { lastModelMessage } from "../conversations/latest.ts";
import { messageText } from "../content/blocks.ts";
import { MAX_TURNS, stoppedAtLimit } from "../hooks/run-limits.ts";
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

/** How long a turn that was just sent gets to begin, before it is asked how it stands. */
const BEGINS_MS = 1000;

/** Whether it is idle now. */
async function isIdle(conversation: Conversation): Promise<boolean> {
  const stop = new AbortController();
  const late = after(BEGINS_MS, false, { signal: stop.signal }).catch(() => false);
  const idle = conversation.waitForIdle(bgContext).then(() => true);
  return Promise.race([idle, late]).finally(() => {
    stop.abort();
  });
}

interface SettledInput {
  readonly conversation: Conversation;
  readonly routine: StoredRoutine;
  readonly started: StartedTurn;
}

// Queued inputs have an entry only once placed. Look it up after the run is idle.
async function startingCost(input: SettledInput): Promise<number | undefined> {
  const { conversation, started } = input;
  if (started.turn.beforeCost !== null) {
    return started.turn.beforeCost;
  }
  return conversation.commit(async (tx) => {
    const turn = await tx.submissionByRequest(conversation.id, started.requestId);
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
  preview?: string | null,
): Promise<number> {
  const { conversation, routine, started } = input;
  const { timezone } = started.turn;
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
        requestId: started.requestId,
        quiet,
        costUsd,
        line: quiet
          ? formatQuietRoutineDivider(started.at.toISOString(), timezone)
          : routineLine(routine, timezone, started.at),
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
      await markUnreadIn(tx, conversationId, preview ?? undefined);
    }
    return costUsd;
  }, bgContext);
}

/** What the owner reads of a run cut off partway, which would otherwise look finished. */
const AT_LIMIT = `Dipper stopped this run at its limit of ${String(MAX_TURNS)} steps, before it finished. Open its chat to see what it found and ask it to go on, or give it less to do at once.`;
const CUT_OFF =
  "This run stopped before it finished. Open its chat to see what it found and ask it to go on.";

/** What a run left as its last message. */
interface Ending {
  readonly text: string;
  readonly error: string | null;
}

/**
 * Nothing answers a tool result once a run stops, at its limit, by hand, or because its chat
 * couldn't be summarized, so one that comes last means the run never got to its report.
 */
async function endingOf(conversation: Conversation): Promise<Ending> {
  const last = await lastModelMessage(conversation);
  if (last?.role === "toolResult") {
    return { text: "", error: (await stoppedAtLimit(conversation)) ? AT_LIMIT : CUT_OFF };
  }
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
  const { text, error } = await endingOf(conversation);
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

/** Tells the chat of the question the run waits for, once, and names it. */
async function askedIn(
  store: Store,
  input: SettledInput,
  costUsd: number,
): Promise<string | undefined> {
  const { conversation, started } = input;
  const questions = await questionSnapshot(store.harness, conversation.id, bgContext);
  const question = questions?.open[0];
  if (question !== undefined) {
    // It must not claim the final outcome of a run of several turns.
    const asked = `${started.requestId}:question:${question.id}`;
    await applySettledOutcome(input, "waiting", costUsd, asked);
  }
  return question?.id;
}

/** How a routine's turn stands, or undefined while one goes on in its conversation. */
export async function lookAt(
  store: Store,
  input: SettledInput,
): Promise<RoutineTurnResult | undefined> {
  const { conversation, started } = input;
  if (!(await isIdle(conversation))) {
    return undefined;
  }
  const id = String(conversation.id);
  const waits = await conversation.commit(
    async (tx) => waitingOn(tx, conversation.id, id),
    bgContext,
  );
  if (waits === "busy") {
    return undefined;
  }
  const before = await startingCost(input);
  const { costUsd: now } = await usageOf(store.harness, conversation.id);
  const spent = before === undefined ? 0 : Math.max(0, now - before);
  if (waits !== undefined) {
    const questionId = waits === "question" ? await askedIn(store, input, spent) : undefined;
    return {
      ...{ outcome: "waiting", summary: null, error: null, conversation: id, costUsd: spent },
      ...(questionId === undefined ? {} : { questionId }),
    };
  }
  const went = await classifySettled(input);
  const said = `${started.requestId}:outcome`;
  const costUsd = await applySettledOutcome(input, went.outcome, spent, said, went.summary);
  return { ...went, conversation: id, costUsd };
}
