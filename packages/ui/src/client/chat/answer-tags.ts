// Only replace Dipper links in prose. CommonMark itself decides where code begins and ends.
import { MENTION_KINDS, MENTION_TAGS, VALUE_TAG } from "@dipper/core/browser";
import type { fromMarkdown } from "mdast-util-from-markdown";
import { COMPONENT_TAGS } from "./mentions.ts";
import { METRIC_TAG } from "./names.ts";

type Parse = typeof fromMarkdown;
type MdNode = ReturnType<Parse> | ReturnType<Parse>["children"][number];

// The Markdown parser is a sizable part of the app's code and only an answer with a link needs it,
// so it loads with the Markdown renderer (messages.tsx) and not with the page.
let parse: Parse | undefined;
let loading: Promise<void> | undefined;

/** Loads the Markdown parser that finds an answer's code. Asking again waits for the same load. */
export async function loadAnswerParser(): Promise<void> {
  loading ??= (async () => {
    try {
      parse = (await import("mdast-util-from-markdown")).fromMarkdown;
    } catch (error) {
      // A failed download is tried again by the next answer.
      loading = undefined;
      throw error;
    }
  })();
  await loading;
}

/** A fenced block, closed or still arriving, or a span between backticks on one line. */
const BACKTICKED = /```[\s\S]*?(?:```|$)|`[^`\n]+`/g;

/**
 * The code a scan for backticks finds, for the moment before the parser has loaded. It misses
 * what only CommonMark knows, such as an indented block, so a link there reads as prose until then.
 */
function scannedCode(text: string): readonly [number, number][] {
  return [...text.matchAll(BACKTICKED)].map((found) => [
    found.index,
    found.index + found[0].length,
  ]);
}

/** Where the text's code is. The text's first link starts the parser's load. */
function codeRanges(text: string): readonly [number, number][] {
  if (parse === undefined) {
    // A failed download is tried again by the next link, and by the Markdown renderer's own load.
    void loadAnswerParser().catch(() => undefined);
    return scannedCode(text);
  }
  const protectedRanges: [number, number][] = [];
  const inspect = (node: MdNode): void => {
    if (node.type === "code" || node.type === "inlineCode") {
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (start !== undefined && end !== undefined) {
        protectedRanges.push([start, end]);
      }
    } else if ("children" in node) {
      node.children.forEach(inspect);
    }
  };
  inspect(parse(text));
  return protectedRanges;
}

function outsideCode(text: string, transform: (part: string) => string): string {
  // The vast majority of streaming updates do not contain a possible Dipper link.
  if (!text.includes("](")) {
    return text;
  }
  let offset = 0;
  let out = "";
  for (const [start, end] of codeRanges(text)) {
    out += transform(text.slice(offset, start)) + text.slice(start, end);
    offset = end;
  }
  return out + transform(text.slice(offset));
}

/** Component links in prose, in the same order used to highlight their tag words. */
export function pointedIn(text: string): readonly string[] {
  const ids: string[] = [];
  outsideCode(text, (part) => {
    for (const [, , id = ""] of part.matchAll(COMPONENT_TAGS)) {
      ids.push(id);
    }
    return part;
  });
  return ids;
}

/** A tag left over: one still arriving, or one that names nothing a tag can. */
const TAG = new RegExp(
  String.raw`\[([^\]]*)\]\((?:${[...MENTION_KINDS, "value"].join("|")}):[^)\s]*(?:\)|$)`,
  "g",
);

/** The words as HTML text, so nothing in them is read as a tag. */
const asText = (words: string): string => words.replaceAll("&", "&amp;").replaceAll("<", "&lt;");

/** The words as an attribute's value. */
const asAttribute = (words: string): string => asText(words).replaceAll('"', "&quot;");

/** The text with Dipper tags outside code replaced by their visible words. */
export function untagged(text: string): string {
  return outsideCode(text, (part) => part.replaceAll(TAG, "$1")).trim();
}

/**
 * The text with each metric tag as a <metric> element, which draws the metric's hover card, each
 * component tag as a <pointer> element, which points at the component and says which of the
 * answer's component tags it is, each app, hub, or page tag as a <mention> element, which opens
 * it, each number tag as a <quoted> element, which draws the number's card, and every other tag as
 * its words, which
 * Streamdown would otherwise show as "[blocked]" (concept/chat.md#metric-definitions).
 */
export function tagged(text: string): string {
  let pointers = 0;
  return outsideCode(text, (part) =>
    part
      .replaceAll(
        METRIC_TAG,
        (_tag, words: string, member: string) =>
          `<metric member="${asAttribute(member)}">${asText(words)}</metric>`,
      )
      .replaceAll(
        COMPONENT_TAGS,
        (_tag, words: string, id: string) =>
          `<pointer to="${asAttribute(id)}" n="${String(pointers++)}">${asText(words)}</pointer>`,
      )
      .replaceAll(
        MENTION_TAGS,
        (_tag, words: string, kind: string, id: string) =>
          `<mention to="${asAttribute(`${kind}:${id}`)}">${asText(words)}</mention>`,
      )
      .replaceAll(
        VALUE_TAG,
        (_tag, words: string, at: string) =>
          `<quoted at="${asAttribute(at)}" says="${asAttribute(words)}">${asText(words)}</quoted>`,
      )
      .replaceAll(TAG, "$1"),
  );
}
