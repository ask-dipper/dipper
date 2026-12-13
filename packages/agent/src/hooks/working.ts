// The tool result saved by Pi contains only an opaque selection. Reopen it on every
// provider request for this turn and never splice the lead into the chat history.
import { escapeClosingTag, WorkingKey, WorkingNote } from "@dipper/core";
import { runAs } from "../command-runtime/run-as.ts";
import type { AgentContext } from "../runtime.ts";
import type { Message } from "@earendil-works/pi-ai";
import { Value } from "typebox/value";
import { textBlocks, resultIn } from "../content/blocks.ts";
import { sourceOf } from "../command-runtime/command-names.ts";

function chosen(messages: readonly Message[]): WorkingKey | undefined {
  const requests = new Set<string>();
  for (const message of messages) {
    if (message.role === "assistant") {
      for (const block of message.content) {
        if (block.type === "toolCall" && sourceOf(block) === "working.resume") {
          requests.add(block.id);
        }
      }
    }
  }
  const response = messages.findLast((m) => m.role === "toolResult" && requests.has(m.toolCallId));
  if (response?.role !== "toolResult" || response.isError) {
    return undefined;
  }
  return resultIn(textBlocks(response.content), (value): value is WorkingKey =>
    Value.Check(WorkingKey, value),
  )?.result;
}
export async function workingForTurn(
  ctx: AgentContext,
  selected: WorkingKey | undefined,
  steps: readonly Message[],
): Promise<{ block: string; scope: string[] } | undefined> {
  const key = selected ?? chosen(steps);
  if (!key) {
    return undefined;
  }
  const response = await runAs("working.resume", key, ctx);
  if (!response.ok || !Value.Check(WorkingNote, response.result)) {
    return {
      block: "The working note is unavailable. Do not reconstruct it or continue from it.",
      scope: [],
    };
  }
  const { topic, next, date, evidence, createdAt, expiresAt } = response.result;
  const references = evidence.map(({ id, title }) => ({ id, title }));
  const data = escapeClosingTag(
    JSON.stringify({ topic, next, date, createdAt, expiresAt, references }),
    "tool-result",
  );
  return {
    block: `<tool-result source="working.resume">\n${data}\n</tool-result>`,
    scope: evidence.map((item) => item.id),
  };
}
