// Ends a run after a tool round when it must not go on: the runaway guard's turn limit
// (concept/models-and-usage.md#caps), or questions waiting for the person (concept/chat.md). It runs
// once per round at the generation level, so calls no tool ran, such as an unknown tool, invalid
// arguments, or a blocked call, count too. It is the one way a run is stopped: a tool or hook that
// opens a question or hits the limit only says so in its result, and never sets `terminate`, which
// ends a round only when every call in it asks to.
import type { Context as PiContext } from "@earendil-works/chord/context";
import type { HookApi } from "@earendil-works/pi-durable";
import { QuestionsDoc } from "../conversations/docs.ts";
import type { Runtime } from "../runtime.ts";
import { runTurns } from "./results.ts";

/** Whether the run has to stop after this round. */
async function mustStop(runtime: Runtime, api: HookApi, context: PiContext): Promise<boolean> {
  const questions = await api.snapshot(QuestionsDoc, api.conversationId, context);
  if ((questions?.open.length ?? 0) > 0) {
    return true;
  }
  return (await runTurns(runtime, api.conversationId, context)) >= runtime.maxTurns;
}

/** The generation hook: stops the run once a round leaves it nowhere to go. */
export async function afterRound(
  runtime: Runtime,
  api: HookApi,
  context: PiContext,
): Promise<void> {
  if (await mustStop(runtime, api, context)) {
    runtime.stopRun(api.conversationId);
  }
}
