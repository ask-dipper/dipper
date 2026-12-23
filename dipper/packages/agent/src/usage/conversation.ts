// Reads a conversation's usage independently of its displayed transcript.
import type { LedgerTotals } from "@dipper/core";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { UsageDoc, type ConversationId, type Harness } from "@earendil-works/pi-durable";
import { combine, NONE, totalsOf, type ConversationUsage } from "./spending.ts";

export async function readUsage(
  harness: Harness,
  conversation: ConversationId,
): Promise<ConversationUsage | undefined> {
  return harness.snapshot(UsageDoc, conversation, BACKGROUND_CONTEXT);
}

/** The conversation's AI model and tool use so far, from Pi Durable's pi.usage document. */
export async function usageOf(
  harness: Harness,
  conversation: ConversationId,
): Promise<LedgerTotals> {
  const usage = await readUsage(harness, conversation);
  if (usage === undefined) {
    return NONE;
  }
  return [...Object.values(usage.models), ...Object.values(usage.tools)].reduce(
    (total, bucket) => combine(total, totalsOf(bucket), 1),
    NONE,
  );
}
