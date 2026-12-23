// Ends a run after a tool round when it must not go on: the runaway guard's turn limit
// (concept/models-and-usage.md#caps), or questions waiting for the person (concept/chat.md). It runs
// once per round at the generation level, so calls no tool ran, such as an unknown tool, invalid
// arguments, or a blocked call, count too. It is the one way a run is stopped: a tool or hook that
// opens a question or hits the limit only says so in its result, and never sets `terminate`, which
// ends a round only when every call in it asks to.
import type { Context as PiContext } from "@earendil-works/chord/context";
import type { Message } from "@earendil-works/pi-ai";
import type { ConversationId, HookApi, ToolExecutionResult } from "@earendil-works/pi-durable";
import { askedInRun } from "../conversations/questions-state.ts";
import type { Runtime } from "../runtime.ts";

/** A run stops after this many turns, so one looping conversation can't use up the month. */
export const MAX_TURNS = 25;

type MessageRole = Pick<Message, "role">;

/** Count only the model's turns since the person last wrote. Older messages do not matter. */
function atLimit(messages: readonly MessageRole[], maxTurns: number): boolean {
  let turns = 0;
  for (let i = messages.length - 1; i >= 0 && turns < maxTurns; i -= 1) {
    const role = messages[i]?.role;
    if (role === "user") {
      break;
    }
    if (role === "assistant") {
      turns += 1;
    }
  }
  return turns >= maxTurns;
}

/** A final answer on the last allowed turn is still a normal finish. */
export function stoppedAtLimit(messages: readonly MessageRole[], maxTurns: number): boolean {
  return messages.at(-1)?.role === "toolResult" && atLimit(messages, maxTurns);
}

/** The same turn boundary controls the tool notice and the end of a round. */
export async function runAtLimit(
  runtime: Runtime,
  conversationId: ConversationId,
  context: PiContext,
): Promise<boolean> {
  const conversation = await runtime.harness().conversation(conversationId, context);
  const messages = conversation === undefined ? [] : (await conversation.context(context)).messages;
  return atLimit(messages, runtime.maxTurns);
}

/** Tell the model why the run will end. Only afterRound stops it. */
export function withLimitNotice(
  runtime: Runtime,
  result: ToolExecutionResult,
): ToolExecutionResult {
  const notice = `Dipper stopped this run after ${String(runtime.maxTurns)} turns. Tell the person what you found so far when they write again.`;
  return { ...result, output: [...(result.output ?? []), { type: "text", text: notice }] };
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
