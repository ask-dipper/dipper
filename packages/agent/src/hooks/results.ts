// Label every tool result with its source before the AI model sees it
// (concept/agent-runtime.md#untrusted-content).
import type { ToolExecutionResult, ToolHookCall } from "@earendil-works/pi-durable";
import { escapeClosingTag } from "@dipper/core";
import { canChartResult, resultName } from "../conversations/shown.ts";
import { RUN_COMMAND, TYPED_COMMANDS, toolName } from "../command-runtime/command-names.ts";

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
