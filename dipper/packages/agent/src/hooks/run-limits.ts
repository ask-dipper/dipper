// Ends a run after a tool round when it must not go on: the runaway guard's turn limit
// (concept/models-and-usage.md#caps), or questions waiting for the person (concept/chat.md). It runs
// once per round at the generation level, so calls no tool ran, such as an unknown tool, invalid
// arguments, or a blocked call, count too. It is the one way a run is stopped: a tool or hook that
// opens a question or hits the limit only says so in its result, and never sets `terminate`, which
// ends a round only when every call in it asks to.
import { once } from "node:events";
import type { Context as PiContext } from "@earendil-works/chord/context";
import type { Message } from "@earendil-works/pi-ai";
import type { ConversationId, HookApi, ToolExecutionResult } from "@earendil-works/pi-durable";
import { withText } from "../content/blocks.ts";
import { askedInRun } from "../conversations/questions-state.ts";
import { queuedGoesOn } from "../conversations/queued.ts";
import type { Runtime } from "../runtime.ts";

/** A run stops after this many turns, so one looping conversation can't use up the month. */
const MAX_TURNS = 25;

type MessageRole = Pick<Message, "role">;

/** Count only the model's turns since the person last wrote. Older messages do not matter. */
function atLimit(messages: readonly MessageRole[]): boolean {
  let turns = 0;
  for (let i = messages.length - 1; i >= 0 && turns < MAX_TURNS; i -= 1) {
    const role = messages[i]?.role;
    if (role === "user") {
      break;
    }
    if (role === "assistant") {
      turns += 1;
    }
  }
  return turns >= MAX_TURNS;
}

/** A final answer on the last allowed turn is still a normal finish. */
export function stoppedAtLimit(messages: readonly MessageRole[]): boolean {
  return messages.at(-1)?.role === "toolResult" && atLimit(messages);
}

/** The same turn boundary controls the tool notice and the end of a round. */
export async function runAtLimit(
  runtime: Runtime,
  conversationId: ConversationId,
  context: PiContext,
): Promise<boolean> {
  const conversation = await runtime.harness().conversation(conversationId, context);
  const messages = conversation === undefined ? [] : (await conversation.context(context)).messages;
  return atLimit(messages);
}

/** Tell the model why the run will end. Only afterRound stops it. */
export function withLimitNotice(result: ToolExecutionResult): ToolExecutionResult {
  const notice = `Dipper stopped this run after ${String(MAX_TURNS)} turns. Tell the person what you found so far when they write again.`;
  return withText(result, notice);
}

/** Resolves once the run is marked to stop. */
async function marked(signal: AbortSignal | undefined): Promise<void> {
  if (signal !== undefined && !signal.aborted) {
    await once(signal, "abort");
  }
}

/** The generation hook: stops the run once a round leaves it nowhere to go, or readies the next. */
export async function afterRound(
  runtime: Runtime,
  api: HookApi,
  context: PiContext,
): Promise<void> {
  const { conversationId, taskId } = api;
  const asked = await askedInRun(api, context);
  const stops = asked || (await runAtLimit(runtime, conversationId, context));
  if (stops && !(await queuedGoesOn(runtime.harness(), conversationId, asked))) {
    // Pi places what is queued as the round ends, and the abort would then lose it. So the round
    // waits here until it is marked to stop.
    const stopped = runtime.stopRun({ conversationId, taskId, asked });
    await Promise.race([stopped, marked(context.abortSignal)]);
    return;
  }
  await runtime.keepModel?.(conversationId);
}
