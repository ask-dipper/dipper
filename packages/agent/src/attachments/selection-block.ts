// Shared helper for wrapping browser selection metadata as untrusted text blocks and reading it back.
import type { TextContent } from "@earendil-works/pi-ai";
import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";
import { escapeClosingTag } from "@dipper/core";
import { parsedJson } from "../conversations/shown.ts";

/** Formats a browser selection payload inside a delimited XML-like tag with closing tags escaped. */
export function selectionBlock(tag: string, note: string, payload: unknown): TextContent {
  // Keep data from looking like another prompt section, without losing it when read back. JSON
  // leaves lookalike tags, such as a fullwidth one, as they are, so those are broken up too.
  const json = escapeClosingTag(
    JSON.stringify(payload).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e"),
    tag,
  );
  return { type: "text", text: `${note}\n<${tag}>\n${json}\n</${tag}>` };
}

/** Parses and schema-validates a browser selection payload from a delimited text block. */
export function selectionFrom<T extends TSchema>(
  tag: string,
  schema: T,
  block: string,
): Static<T> | undefined {
  const startTag = `\n<${tag}>\n`;
  const endTag = `\n</${tag}>`;
  const start = block.indexOf(startTag);
  if (start === -1 || !block.endsWith(endTag)) {
    return undefined;
  }
  const data = parsedJson(block.slice(start + startTag.length, -endTag.length));
  return Value.Check(schema, data) ? data : undefined;
}
