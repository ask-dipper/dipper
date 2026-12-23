// Waiting for a reply without an event stream, for conversation.wait: until the agent stops
// working, which a question it opens makes it do too, or the caller's time is up.
import { setTimeout as after } from "node:timers/promises";
import type { TurnState } from "@dipper/core";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Conversation } from "@earendil-works/pi-durable";
import { newestFirst } from "../content/transcript.ts";
import { stoppedAtLimit } from "../hooks/run-limits.ts";
import type { Runtime } from "../runtime.ts";
import { failureLine } from "./events.ts";

const STOPPED =
  "Dipper stopped after many steps without an answer. Ask again, or narrow the question.";

interface Limit {
  readonly ms: number;
  readonly signal?: AbortSignal | undefined;
}

/** True once the time is up or the caller leaves, unless `stop` fires first. */
async function timeUp({ ms, signal }: Limit, stop: AbortSignal): Promise<boolean> {
  const both = signal === undefined ? stop : AbortSignal.any([signal, stop]);
  try {
    await after(ms, undefined, { signal: both });
  } catch (error) {
    if (!both.aborted) {
      throw error;
    }
  }
  return true;
}

/**
 * Why the last reply ended unfinished, if it did. Pi keeps a failed attempt in the transcript, and
 * one it retried is followed by the retry, so only a failure that comes last stands.
 */
async function problemOf(
  runtime: Runtime,
  conversation: Conversation,
): Promise<string | undefined> {
  for await (const { model } of newestFirst(conversation)) {
    const last = model?.at(-1);
    if (last === undefined) {
      continue;
    }
    if (last.role === "assistant" && last.stopReason === "error") {
      return failureLine(last.errorMessage);
    }
    break;
  }
  const { messages } = await conversation.context(BACKGROUND_CONTEXT);
  return stoppedAtLimit(messages, runtime.maxTurns) ? STOPPED : undefined;
}

/** Waits for the reply, and says how it stands. */
export async function settledWithin(
  runtime: Runtime,
  conversation: Conversation,
  limit: Limit,
): Promise<TurnState> {
  const stop = new AbortController();
  const working = await Promise.race([
    conversation.waitForIdle(BACKGROUND_CONTEXT).then(() => false),
    timeUp(limit, stop.signal),
  ]).finally(() => {
    stop.abort();
  });
  if (working) {
    return { working };
  }
  const problem = await problemOf(runtime, conversation);
  return { working, ...(problem === undefined ? {} : { problem }) };
}
