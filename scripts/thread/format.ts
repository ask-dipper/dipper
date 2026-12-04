// A stored conversation as text for whoever looks into a problem: who and what, then every entry
// in order with its entry number, the person's and the agent's words, each tool call with its
// arguments and result, errors, and AI model use. Long tool text and the system prompt are cut
// unless `full` is set.
import type { Block, Entry, Message, Thread } from "./thread.ts";
import { KNOWN_SCHEMA } from "./read.ts";

/** How much of a long tool argument, tool result, or thinking block shows without `full`. */
export const CUT_AT = 1500;

/** How the thread prints. */
export interface Options {
  readonly full: boolean;
  /** Where it was read from, such as "acme" or "host:/srv/dipper". */
  readonly source: string;
}

const at = (ms: number): string => new Date(ms).toISOString();
const count = (n: number): string => n.toLocaleString("en-US");
const dollars = (n: number): string => `$${n.toFixed(n < 1 ? 4 : 2)}`;
const seconds = (ms: number | undefined): string =>
  ms === undefined ? "" : ` · ${(ms / 1000).toFixed(1)}s`;
const indent = (text: string): string => text.replace(/^/gm, "  ");

function cut(text: string, { full }: Options): string {
  if (full || text.length <= CUT_AT) {
    return text;
  }
  const rest = count(text.length - CUT_AT);
  return `${text.slice(0, CUT_AT)}… (${rest} more characters; --full shows them)`;
}

function blockText(block: Block, options: Options): string {
  switch (block.type) {
    case "text":
      return "text" in block ? block.text : "";
    case "thinking":
      return "thinking" in block ? `[thinking] ${cut(block.thinking, options)}` : "[thinking]";
    case "toolCall":
      return "name" in block
        ? `→ ${block.name} (${block.id})\n${indent(cut(JSON.stringify(block.arguments), options))}`
        : "";
    case "image":
      return "mimeType" in block ? `[image ${block.mimeType}]` : "[image]";
    default:
      return `[${block.type} block]`;
  }
}

const blocksText = (blocks: readonly Block[], options: Options): string =>
  blocks
    .map((block) => blockText(block, options))
    .filter((text) => text !== "")
    .join("\n");

type Of<R extends Message["role"]> = Extract<Message, { role: R }>;

function assistantLine(message: Of<"assistant">): string {
  const model = message.model === undefined ? "" : ` · ${message.provider ?? ""}/${message.model}`;
  const { usage } = message;
  const use =
    usage === undefined
      ? ""
      : ` · ${count(usage.input + usage.cacheRead + usage.cacheWrite)} in (${count(usage.cacheRead)} cached) / ${count(usage.output)} out · ${dollars(usage.cost.total)}`;
  return `agent${model}${use}${seconds(message.durationMs)} · ${message.stopReason ?? "no stop reason"}`;
}

function systemText(message: Of<"system">, options: Options): string {
  const names = Object.entries(message.sections).map(
    ([name, text]) => `${name} (${count(text.length)} characters)`,
  );
  const tools = [
    ...(message.toolsAdded ?? []).map(({ name }) => `+${name}`),
    ...(message.toolsRemoved ?? []).map(({ name }) => `-${name}`),
  ];
  const head = `system: ${names.join(", ") || "no sections"}${tools.length === 0 ? "" : `\n  tools: ${tools.join(" ")}`}`;
  if (!options.full) {
    return head;
  }
  return [head, ...Object.values(message.sections).map(indent)].join("\n");
}

function messageText(id: number, message: Message, options: Options): string {
  const start = `#${String(id)} ${at(message.timestamp)}`;
  switch (message.role) {
    case "user": {
      const text =
        typeof message.content === "string"
          ? message.content
          : blocksText(message.content, options);
      return `${start} person\n${indent(text)}`;
    }
    case "assistant": {
      const error = message.errorMessage === undefined ? "" : `\n  ! ${message.errorMessage}`;
      const body = blocksText(message.content, options);
      return `${start} ${assistantLine(message)}${error}${body === "" ? "" : `\n${indent(body)}`}`;
    }
    case "toolResult": {
      const outcome = message.isError ? "failed" : "ok";
      const body = cut(blocksText(message.content, options), options);
      return `${start} ← ${message.toolName} ${outcome} (${message.toolCallId})${seconds(message.durationMs)}\n${indent(body)}`;
    }
    case "system":
      return `${start} ${systemText(message, options)}`;
  }
}

function entryText(entry: Entry, options: Options): string {
  if ("raw" in entry) {
    return `#${String(entry.id)} unrecognised entry\n${indent(cut(entry.raw, options))}`;
  }
  return entry.messages.map((message) => messageText(entry.id, message, options)).join("\n");
}

/** AI model calls, tokens, and cost over the whole thread. */
function useLine(entries: readonly Entry[]): string {
  const uses = entries
    .flatMap((entry) => ("messages" in entry ? entry.messages : []))
    .flatMap((message) => (message.role === "assistant" && message.usage ? [message.usage] : []));
  const tokens = uses.reduce((sum, u) => sum + u.input + u.cacheRead + u.cacheWrite + u.output, 0);
  const cost = uses.reduce((sum, u) => sum + u.cost.total, 0);
  const calls = `${count(uses.length)} ${uses.length === 1 ? "call" : "calls"}`;
  return `AI model use: ${calls}, ${count(tokens)} tokens, ${dollars(cost)}`;
}

function header(thread: Thread, options: Options): string[] {
  const { info } = thread;
  return [
    `Thread ${thread.id} in ${options.source}`,
    `Title: ${info.title ?? "(none)"}`,
    `Owner: ${info.owner ?? "(unknown)"}`,
    `Started: ${info.createdAt ?? "(unknown)"} · last message: ${info.updatedAt ?? "(unknown)"}`,
    ...(thread.removed ? ["Removed from history by its owner."] : []),
    useLine(thread.entries),
  ];
}

/** Notes about the store itself, such as a schema newer than this reader. */
export function warnings(thread: Thread): string[] {
  return thread.schema === KNOWN_SCHEMA
    ? []
    : [
        `The chat store has schema ${String(thread.schema)}; this reader knows ${String(KNOWN_SCHEMA)}. Entries it can't read print raw.`,
      ];
}

/** The thread as text. */
export function formatThread(thread: Thread, options: Options): string {
  const entries = thread.entries.map((entry) => entryText(entry, options));
  return [header(thread, options).join("\n"), ...entries].join("\n\n");
}
