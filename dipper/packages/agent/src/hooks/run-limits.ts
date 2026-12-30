// Ends a run after a tool round when it must not go on: the runaway guard's turn limit
// (concept/models-and-usage.md#caps), or questions waiting for the person (concept/chat.md). It runs
// once per round at the generation level, so calls no tool ran, such as an unknown tool, invalid
// arguments, or a blocked call, count too. It is the one way a run is stopped: a tool or hook that
// opens a question or hits the limit only says so in its result, and never sets `terminate`, which
// ends a round only when every call in it asks to.
import type { Context as PiContext } from "@earendil-works/chord/context";
import {
  CompactionEntry,
  type ConversationId,
  type HookApi,
  type ToolExecutionResult,
} from "@earendil-works/pi-durable";
import { withText } from "../content/blocks.ts";
import { newestFirst, type Transcript } from "../content/transcript.ts";
import { askedInRun } from "../conversations/questions-state.ts";
import type { Runtime } from "../runtime.ts";

/** A run stops after this many turns, so one looping conversation can't use up the month. */
export const MAX_TURNS = 100;

/** A reply that failed or was stopped isn't a turn: Pi leaves it out of what the model reads. */
const UNFINISHED = new Set(["aborted", "error", "deferred"]);

/**
 * Whether the model has had all its turns since the person last wrote. This counts the transcript,
 * not what the model reads, since a long run is compacted partway and its summary isn't a message
 * of the person's.
 */
async function atLimit(conversation: Transcript): Promise<boolean> {
  let turns = 0;
  for await (const { kind, model = [] } of newestFirst(conversation)) {
    if (kind === CompactionEntry.kind) {
      continue;
    }
    for (const message of model.toReversed()) {
      if (message.role === "user") {
        return false;
      }
      if (message.role === "assistant" && !UNFINISHED.has(message.stopReason)) {
        turns += 1;
      }
    }
    if (turns >= MAX_TURNS) {
      return true;
    }
  }
  return false;
}

/** A final answer on the last allowed turn is still a normal finish. */
export async function stoppedAtLimit(conversation: Transcript): Promise<boolean> {
  for await (const { kind, model = [] } of newestFirst(conversation)) {
    const last = kind === CompactionEntry.kind ? undefined : model.at(-1);
    if (last !== undefined) {
      return last.role === "toolResult" && (await atLimit(conversation));
    }
  }
  return false;
}

/** The same turn boundary controls the tool notice and the end of a round. */
export async function runAtLimit(
  runtime: Runtime,
  conversationId: ConversationId,
  context: PiContext,
): Promise<boolean> {
  const conversation = await runtime.harness().conversation(conversationId, context);
  return conversation !== undefined && atLimit(conversation);
}

/** Tell the model why the run will end. Only afterRound stops it. */
export function withLimitNotice(result: ToolExecutionResult): ToolExecutionResult {
  const notice = `Dipper stopped this run after ${String(MAX_TURNS)} turns. Tell the person what you found so far when they write again.`;
  return withText(result, notice);
}

/** Whether the run has to stop after this round. */
async function mustStop(runtime: Runtime, api: HookApi, context: PiContext): Promise<boolean> {
  if (await askedInRun(api, context)) {
    return true;
  }
  return runAtLimit(runtime, api.conversationId, context);
}

/** The generation hook: stops the run once a round leaves it nowhere to go, or readies the next. */
export async function afterRound(
  runtime: Runtime,
  api: HookApi,
  context: PiContext,
): Promise<void> {
  if (await mustStop(runtime, api, context)) {
    runtime.stopRun(api.conversationId);
    return;
  }
  await runtime.keepModel?.(api.conversationId);
}
