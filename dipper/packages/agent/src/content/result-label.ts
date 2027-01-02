// Label every tool result with its source before the AI model sees it
// (concept/agent-runtime.md#untrusted-content).
import { createHash } from "node:crypto";
import type { ToolExecutionResult, ToolHookCall } from "@earendil-works/pi-durable";
import { escapeClosingTag, fieldsOf } from "@dipper/core";
import { textBlocks } from "./blocks.ts";
import { CODE_RUN, inputOf, QUERY, sourceOf, type Call } from "./command-names.ts";

/** The name a call's result goes by in number tags, such as q3f9a1: short, and the same every time. */
export function resultName(callId: string): string {
  return `q${createHash("sha256").update(callId).digest("hex").slice(0, 5)}`;
}

/** The name of the nth query a code run showed, or the nth table of a function, such as q3f9a1-2. */
export const shownName = (run: string, n: number): string => `${run}-${String(n)}`;

/** A result's name, and which of its queries or tables it means, if any. */
export function splitName(ref: string): { readonly run: string; readonly shown?: number } {
  const [run = "", n] = ref.split("-");
  return n === undefined ? { run } : { run, shown: Number(n) };
}

const NAME = /^<tool-result [^>]*\bname="(q[0-9a-f]+)"/;

/** Only the opening label can give the result its name. */
export function resultNameIn(blocks: readonly string[]): string | undefined {
  return NAME.exec(blocks[0] ?? "")?.[1];
}

export type TableKind = "query" | "code" | "chart" | "function";

/** Which table a later turn can read from this command. Only these results get a name. */
export function tableKindOf(command: string): TableKind | undefined {
  if (command === QUERY) {
    return "query";
  }
  if (command === CODE_RUN) {
    return "code";
  }
  if (command === "answer.chart") {
    return "chart";
  }
  return command === "function.run" || command === "ai.ask" ? "function" : undefined;
}

/** An attribute value with its quotes and angle brackets escaped. */
function attribute(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}

/** The commands that open an address the AI model gives. */
const OPENS_URL: ReadonlySet<string> = new Set(["web.read", "app.slides.images.fetch"]);

/**
 * The URL such a call asks for, as the AI model wrote it, or undefined for any other call. It
 * isn't parsed: the label shows the text as given, and web-hosts.ts parses it for the host.
 */
export function openedUrl(call: Call): string | undefined {
  const url = OPENS_URL.has(sourceOf(call)) ? fieldsOf(inputOf(call)).get("url") : undefined;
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
  const url = openedUrl(call);
  const named = tableKindOf(source) !== undefined && result.isError !== true;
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

/** The words of a result, one block to a line, inside the label every tool result gets. */
export function labeledText(command: string, text: string): string {
  return textBlocks(labeledOutput({ source: command }, [{ type: "text", text }])).join("\n");
}

/** What a `<tool-result>` label says: its source, the URL it opened, or a table's name. */
interface Label {
  readonly source: string;
  readonly url?: string;
  readonly name?: string;
}

/** Wrap the output in its source label and escape closing tags in the data. */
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
