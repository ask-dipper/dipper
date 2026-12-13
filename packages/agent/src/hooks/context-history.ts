// Access to an earlier result doesn't authorize it in a later turn. Leave the
// person’s words and answers intact. Retain tool call IDs for the provider.
import { escapeClosingTag } from "@dipper/core";
import { runAs } from "../command-runtime/run-as.ts";
import type { AgentContext } from "../runtime.ts";
import type { Message, ToolCall } from "@earendil-works/pi-ai";
import { contextCommand, contextRead } from "../command-runtime/context.ts";
import { toolResult } from "../command-runtime/run.ts";
import { messageText } from "../content/blocks.ts";
import { withoutNotes } from "../content/notes.ts";
import { inputOf, sourceOf } from "../command-runtime/command-names.ts";
import { labeled } from "../command-runtime/result-label.ts";

const approval =
  /<dipper-note>\nThe person (?:allowed|didn't allow) (?:working|note|suggestion)\./u;
const isApproval = (message: Message) =>
  message.role === "user" && approval.test(messageText(message.content));

function isContextCall(message: Message) {
  return (
    message.role === "assistant" &&
    message.content.some((b) => b.type === "toolCall" && contextCommand(sourceOf(b)))
  );
}

// Pi's normal compaction includes arguments, inputs to denied writes, and every
// tool result. It does not run the generation hook. In ranges that include
// Context, carry forward only a bounded excerpt of the visible conversation.
export function contextSummary(messages: readonly Message[]): { summary: string } | undefined {
  if (!messages.some((m) => isContextCall(m) || isApproval(m))) {
    return undefined;
  }
  const text = messages
    .flatMap((m) => {
      if (m.role !== "user" && m.role !== "assistant") {
        return [];
      }
      const words = withoutNotes(messageText(m.content));
      return words === "" ? [] : [`${m.role}: ${words}`];
    })
    .join("\n")
    .slice(-8000);
  const transcript = escapeClosingTag(text, "transcript");
  return {
    summary: `Earlier conversation for reference only. Reopen Context before using it. Prior approvals applied only to those calls.\n<transcript>\n${transcript}\n</transcript>`,
  };
}

function past(message: Message, hidden: Set<string>): Message {
  if (message.role === "assistant") {
    const content = message.content.map((block) => {
      if (block.type !== "toolCall" || !contextCommand(sourceOf(block))) {
        return block;
      }
      hidden.add(block.id);
      return { ...block, arguments: { command: sourceOf(block) } };
    });
    return { ...message, content };
  }
  if (message.role === "toolResult" && hidden.has(message.toolCallId)) {
    return {
      ...message,
      content: [
        { type: "text", text: "Previous Context call. Read again if needed and still allowed." },
      ],
    };
  }
  if (message.role === "user" && isApproval(message)) {
    return { ...message, content: withoutNotes(messageText(message.content)) };
  }
  return message;
}

type Outcome = Extract<Message, { role: "toolResult" }>;
async function checked(ctx: AgentContext, message: Outcome, call: ToolCall): Promise<Message> {
  const name = sourceOf(call);
  if (message.isError || !contextRead(name)) {
    return message;
  }
  const envelope = await runAs(name, inputOf(call) ?? {}, ctx);
  const { output } = labeled(call, toolResult(envelope));
  // After the label, Pi may have attached command-set rules or a turn limit.
  const end = message.content.findIndex((c) => c.type === "text" && c.text === "</tool-result>");
  const suffix = end === -1 ? [] : message.content.slice(end + 1);
  return { ...message, isError: !envelope.ok, content: [...(output ?? []), ...suffix] };
}

function rememberReads(message: Message, calls: Map<string, ToolCall>) {
  if (message.role === "assistant") {
    for (const b of message.content) {
      if (b.type === "toolCall") {
        calls.set(b.id, b);
      }
    }
  }
}

export async function contextHistory(
  ctx: AgentContext,
  messages: readonly Message[],
  index: number,
): Promise<readonly Message[]> {
  if (!messages.some((m) => isContextCall(m) || isApproval(m))) {
    return messages;
  }
  const cutoff = index === -1 ? messages.length : index;
  const hidden = new Set<string>();
  const view = messages.slice(0, cutoff).map((m) => past(m, hidden));
  const calls = new Map<string, ToolCall>();
  for (const m of messages.slice(cutoff)) {
    rememberReads(m, calls);
    const call = m.role === "toolResult" ? calls.get(m.toolCallId) : undefined;
    view.push(m.role === "toolResult" && call ? await checked(ctx, m, call) : m);
  }
  return view;
}
