// Says, as the agent opens, that a change the person allowed may have happened, when Dipper stopped
// while it made it. Nothing makes the change again or finishes it: the person checks.
import { escapeClosingTag } from "@dipper/core";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ConversationId, Harness } from "@earendil-works/pi-durable";
import { dipperNote } from "../content/notes.ts";
import { NOTICE } from "./notice.ts";
import { clearCutOff, cutOffIn } from "./questions-state.ts";

const MODEL_NOTE =
  "Don't run it again by yourself. Check what it changed, and tell the person what you find before you ask to run it again.";

function lineOf(question: string | undefined): string {
  const what = question === undefined ? "" : `: ${question.replace(/\?$/u, "")}`;
  return `Dipper stopped while making a change that was allowed${what}. This may have happened, so check before trying again.`;
}

/** Only one process has the conversations, so as it opens them no change can still be running. */
export async function sayCutOff(
  harness: Harness,
  ids: Iterable<ConversationId>,
  now: () => Date,
): Promise<void> {
  for (const id of ids) {
    const sets = await cutOffIn(harness, id);
    const conversation =
      sets.length === 0 ? undefined : await harness.conversation(id, BACKGROUND_CONTEXT);
    if (conversation === undefined) {
      continue;
    }
    for (const { set, question } of sets) {
      const text = lineOf(question);
      const content = `${escapeClosingTag(text, "dipper-note")}${dipperNote(MODEL_NOTE)}`;
      const model = [{ role: "user" as const, content, timestamp: now().getTime() }];
      // The ID keeps it said once when Dipper stops again before the next step.
      await conversation.submit(
        { type: "write", requestId: `cut-off:${set}`, entry: { kind: NOTICE, data: text, model } },
        BACKGROUND_CONTEXT,
      );
    }
    await clearCutOff(conversation);
  }
}
