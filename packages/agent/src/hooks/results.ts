// What every tool result goes through before the AI model sees it: a label naming its source
// (concept/agent-runtime.md#untrusted-content), and the runaway guard, which ends a run after a set
// number of turns (concept/models-and-usage.md#caps).
import type { Context as PiContext } from "@earendil-works/chord/context";
import type { Message } from "@earendil-works/pi-ai";
import type { ConversationId, ToolExecutionResult, ToolHookCall } from "@earendil-works/pi-durable";
import { escapeClosingTag } from "@dipper/core";
import { canChartResult, resultName } from "../conversations/shown.ts";
import { RUN_COMMAND, TYPED_COMMANDS, toolName } from "../command-runtime/command-names.ts";
import type { Runtime } from "../runtime.ts";

const COMMAND_OF = new Map(TYPED_COMMANDS.map((name) => [toolName(name), name]));

/** Where a call's result came from: the command it ran, or the tool's own name. */
export function sourceOf(call: Pick<ToolHookCall, "name" | "arguments">): string {
  if (call.name === RUN_COMMAND) {
    const { command } = call.arguments;
    return typeof command === "string" ? command : RUN_COMMAND;
  }
  return COMMAND_OF.get(call.name) ?? call.name;
}

/** An attribute value with its quotes and angle brackets escaped. */
function attribute(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}

/**
 * The URL a web.read call asks for, as the AI model wrote it, or undefined for any other call. It
 * isn't parsed: the label shows the text as given, and web-hosts.ts parses it for the host.
 */
export function webReadUrl(call: Pick<ToolHookCall, "name" | "arguments">): string | undefined {
  const { input } = call.arguments;
  if (sourceOf(call) !== "web.read" || typeof input !== "object" || input === null) {
    return undefined;
  }
  if (!("url" in input)) {
    return undefined;
  }
  const { url } = input;
  return typeof url === "string" ? url : undefined;
}

/**
 * The result wrapped in a `<tool-result source="…">` block. A closing tag inside the result is
 * broken up, so a result can't end its own block and pass text off as Dipper's. A query's rows
 * also get a name, which the agent's number tags point at (concept/chat.md#numbers).
 */
export function labeled(
  call: Pick<ToolHookCall, "id" | "name" | "arguments">,
  result: ToolExecutionResult,
): ToolExecutionResult {
  const source = sourceOf(call);
  const url = webReadUrl(call);
  const named = canChartResult(source) && result.isError !== true;
  return {
    ...result,
    output: labeledOutput(
      {
        source,
        ...(url === undefined ? {} : { url }),
        ...(named ? { name: resultName(call.id) } : {}),
      },
      result.output ?? [],
    ),
  };
}

/** What a `<tool-result>` label says: its source, and a web.read's URL or a table's name. */
interface Label {
  readonly source: string;
  readonly url?: string;
  readonly name?: string;
}

/** The output inside its `<tool-result>` label, for a result that came from no tool call. */
export function labeledOutput(
  { source, url, name }: Label,
  output: NonNullable<ToolExecutionResult["output"]>,
): NonNullable<ToolExecutionResult["output"]> {
  const attrs = [
    `source="${attribute(source)}"`,
    ...(url === undefined ? [] : [`url="${attribute(url)}"`]),
    ...(name === undefined ? [] : [`name="${name}"`]),
  ].join(" ");
  return [
    { type: "text", text: `<tool-result ${attrs}>` },
    ...output.map((item) =>
      item.type === "text" ? { ...item, text: escapeClosingTag(item.text, "tool-result") } : item,
    ),
    { type: "text", text: "</tool-result>" },
  ];
}

/** The AI model's turns since the person's last message. */
export function turnsSince(messages: readonly Message[]): number {
  let turns = 0;
  for (const message of messages.toReversed()) {
    if (message.role === "user") {
      break;
    }
    if (message.role === "assistant") {
      turns += 1;
    }
  }
  return turns;
}

/** The conversation's messages so far, or none when it is gone. */
async function conversationMessages(
  runtime: Runtime,
  conversationId: ConversationId,
  context: PiContext,
): Promise<readonly Message[]> {
  const conversation = await runtime.harness().conversation(conversationId, context);
  return conversation === undefined ? [] : (await conversation.context(context)).messages;
}

/** The turns of the conversation's current run. */
export async function runTurns(
  runtime: Runtime,
  conversationId: ConversationId,
  context: PiContext,
): Promise<number> {
  return turnsSince(await conversationMessages(runtime, conversationId, context));
}

/** Says the run stopped once it reached the limit. afterRound (run-limits.ts) then ends it. */
export function stopped(runtime: Runtime, result: ToolExecutionResult): ToolExecutionResult {
  const notice = `Dipper stopped this run after ${String(runtime.maxTurns)} turns. Tell the person what you found so far when they write again.`;
  return { ...result, output: [...(result.output ?? []), { type: "text", text: notice }] };
}
