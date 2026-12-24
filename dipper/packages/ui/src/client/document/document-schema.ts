// The Notebook editor's document: one Tiptap node per app block, so a block keeps its ID through
// every edit, and the text inside a block is read from and written to its stored Markdown.
import {
  newBlockId,
  splitInlineMetricParts,
  type Component,
  type DocumentBlock,
  type DocumentHeadingLevel,
} from "@dipper/core/browser";
import { Mark, Node, type JSONContent } from "@tiptap/core";
import { Document } from "@tiptap/extension-document";
import { Text } from "@tiptap/extension-text";
import type { Fragment, Node as DocNode, Schema } from "@tiptap/pm/model";
import { HEADING_TAGS } from "./blocks.ts";

// A bold or italic span has no space just inside its asterisks, so "2 * 3 * 4" stays as typed.
// A bold one may hold italic ones.
const INLINE_MARKS =
  /(\*{3}[^*\s](?:[^*]*[^*\s])?\*{3}|\*\*(?!\s)(?:\*[^*\s](?:[^*]*[^*\s])?\*|[^*])+(?<!\s)\*\*|\*[^*\s](?:[^*]*[^*\s])?\*|`[^`]+`)/;

type MarkName = "bold" | "italic" | "code";

/** Each mark's Markdown, outermost first. */
const DELIMITERS: readonly (readonly [MarkName, string])[] = [
  ["bold", "**"],
  ["italic", "*"],
  ["code", "`"],
];

function marksOpening(span: string): readonly MarkName[] {
  if (/^\*{3}[^*]+\*{3}$/.test(span)) {
    return ["bold", "italic"];
  }
  if (span.startsWith("**")) {
    return ["bold"];
  }
  return span.startsWith("*") ? ["italic"] : ["code"];
}

function markedText(text: string, marks: readonly MarkName[]): JSONContent[] {
  return text === "" ? [] : [{ type: "text", text, marks: marks.map((type) => ({ type })) }];
}

function formattedText(text: string, outer: readonly MarkName[] = []): JSONContent[] {
  // Splitting on the one group puts the marked spans at the odd places.
  return text.split(INLINE_MARKS).flatMap((part, index) => {
    if (index % 2 === 0) {
      return markedText(part, outer);
    }
    const opened = marksOpening(part);
    const marks = [...outer, ...opened];
    const width = opened.length === 2 ? 3 : opened[0] === "bold" ? 2 : 1;
    const inside = part.slice(width, -width);
    return opened.includes("code") ? markedText(inside, marks) : formattedText(inside, marks);
  });
}

function proseContent(text: string): JSONContent[] {
  return splitInlineMetricParts(text).flatMap((part) =>
    part.kind === "text"
      ? formattedText(part.value)
      : [{ type: "metric", attrs: { token: part.ref.token } }],
  );
}

/**
 * The words in their mark. Markdown draws no bold or italic with a space just inside it, so a
 * marked "word " is saved as "**word** ".
 */
function withMark(content: string, delimiter: string): string {
  if (delimiter === "`") {
    return `${delimiter}${content}${delimiter}`;
  }
  const words = content.trim();
  return words === "" ? content : content.replace(words, () => `${delimiter}${words}${delimiter}`);
}

const hasMark = (node: DocNode, name: MarkName): boolean =>
  node.isText && node.marks.some((mark) => mark.type.name === name);

/** Neighbors that agree on a mark, together, so a span that is part italic has one pair of `**`. */
function runsOf(nodes: readonly DocNode[], name: MarkName): DocNode[][] {
  const runs: DocNode[][] = [];
  for (const node of nodes) {
    const last = runs.at(-1);
    if (last?.[0] !== undefined && hasMark(last[0], name) === hasMark(node, name)) {
      last.push(node);
    } else {
      runs.push([node]);
    }
  }
  return runs;
}

export function metricToken(node: DocNode): string {
  const token: unknown = node.attrs["token"];
  return typeof token === "string" ? token : "";
}

function markdownOf(nodes: readonly DocNode[], depth = 0): string {
  const level = DELIMITERS[depth];
  if (level === undefined) {
    return nodes.map((node) => (node.isText ? (node.text ?? "") : metricToken(node))).join("");
  }
  const [name, delimiter] = level;
  return runsOf(nodes, name)
    .map((run) => {
      const inside = markdownOf(run, depth + 1);
      return run[0] !== undefined && hasMark(run[0], name) ? withMark(inside, delimiter) : inside;
    })
    .join("");
}

/** The stored Markdown of the words in a block. */
export function markdownIn(content: Fragment): string {
  return markdownOf(content.content);
}

// Nodes never change once made, so each one is read once. A node drawn from a saved block stands
// for exactly that block, whose Markdown may be written in a way this editor would not write it.
const blockByNode = new WeakMap<DocNode, DocumentBlock>();
const components = new WeakMap<object, Component>();

/** The component an attribute holds, which is always one that blockContent put there. */
export function componentOf(node: DocNode): Component | undefined {
  const value: unknown = node.attrs["component"];
  return typeof value === "object" && value !== null ? components.get(value) : undefined;
}

export function idOf(node: DocNode): string {
  const id: unknown = node.attrs["id"];
  return typeof id === "string" ? id : "";
}

export function levelOf(node: DocNode): DocumentHeadingLevel {
  const level: unknown = node.attrs["level"];
  return level === 1 || level === 3 ? level : 2;
}

function blockContent(block: DocumentBlock): JSONContent {
  const { id, type } = block;
  switch (block.type) {
    case "divider":
      return { type, attrs: { id } };
    case "component":
      components.set(block.component, block.component);
      return {
        type,
        attrs: { id, component: block.component },
        content:
          block.aside === undefined ? [] : [{ type: "aside", content: proseContent(block.aside) }],
      };
    case "heading":
      return {
        type,
        attrs: { id, level: block.level ?? null },
        content: markedText(block.text, []),
      };
    case "text":
      return { type: "paragraph", attrs: { id }, content: proseContent(block.text) };
    case "bullet":
    case "numbered":
      return { type, attrs: { id }, content: proseContent(block.text) };
  }
}

/**
 * An editor document needs a block to type in, so one with none opens on a blank paragraph. Its ID
 * is new on each page, so two people who start in the same empty document each add a block.
 */
const orBlank = (blocks: readonly DocumentBlock[]): readonly DocumentBlock[] =>
  blocks.length > 0 ? blocks : [{ id: newBlockId(), type: "text", text: "" }];

export function documentContent(blocks: readonly DocumentBlock[]): JSONContent {
  return { type: "doc", content: orBlank(blocks).map(blockContent) };
}

export function blockNode(schema: Schema, block: DocumentBlock): DocNode {
  const node = schema.nodeFromJSON(blockContent(block));
  blockByNode.set(node, block);
  return node;
}

/** Words as the editor holds them, with their marks and live metrics. */
export function wordNodes(schema: Schema, text: string): DocNode[] {
  return proseContent(text).map((node) => schema.nodeFromJSON(node));
}

export function blockNodes(schema: Schema, blocks: readonly DocumentBlock[]): DocNode[] {
  return orBlank(blocks).map((block) => blockNode(schema, block));
}

/** Remembers which saved block each node of a freshly made document stands for. */
export function rememberBlocks(doc: DocNode, blocks: readonly DocumentBlock[]): void {
  for (const [index, block] of blocks.entries()) {
    const node = doc.maybeChild(index);
    if (node !== null) {
      blockByNode.set(node, block);
    }
  }
}

function readBlock(node: DocNode): DocumentBlock {
  const id = idOf(node);
  const component = componentOf(node);
  if (component !== undefined) {
    const aside = node.firstChild;
    return {
      id,
      type: "component",
      component,
      ...(aside === null ? {} : { aside: markdownIn(aside.content) }),
    };
  }
  const type = node.type.name;
  if (type === "divider") {
    return { id, type };
  }
  const text = markdownIn(node.content);
  if (type === "heading") {
    return node.attrs["level"] === null
      ? { id, type, text }
      : { id, type, level: levelOf(node), text };
  }
  return { id, type: type === "bullet" || type === "numbered" ? type : "text", text };
}

export function blockOf(node: DocNode): DocumentBlock {
  const known = blockByNode.get(node);
  if (known !== undefined) {
    return known;
  }
  const block = readBlock(node);
  blockByNode.set(node, block);
  return block;
}

export function blocksOf(doc: DocNode): DocumentBlock[] {
  return doc.content.content.map(blockOf);
}

export interface PlacedBlock {
  readonly node: DocNode;
  readonly pos: number;
  readonly index: number;
}

export function findBlock(doc: DocNode, id: string): PlacedBlock | undefined {
  let pos = 0;
  for (const [index, node] of doc.content.content.entries()) {
    if (idOf(node) === id) {
      return { node, pos, index };
    }
    pos += node.nodeSize;
  }
  return undefined;
}

/** Whether the caret has anywhere to go. A page of charts without commentary has no words. */
export function hasWords(doc: DocNode): boolean {
  return doc.content.content.some((node) => node.type.name !== "component" || node.childCount > 0);
}

/** The attributes the page's styles, outline, and tests find a block by, in every mode. */
export function blockAttributes(block: DocumentBlock): Record<string, string> {
  return {
    "data-block": block.id,
    "data-block-type": block.type,
    ...(block.type === "heading" ? { "data-heading-level": String(block.level ?? 2) } : {}),
  };
}

/** A line of words. Newlines in saved text stay as they are. */
const words = (name: string, content: string) =>
  Node.create({ name, content, whitespace: "pre", defining: name !== "paragraph" });

/** A block, drawn as one element around its words. Its marker and placeholder are CSS. */
const block = (name: string, content: string) =>
  words(name, content).extend({
    group: "block",
    addAttributes: () => ({ id: { default: null } }),
    renderHTML: ({ node }) => [
      "div",
      { class: "doc-block", ...blockAttributes(blockOf(node)) },
      ["div", { class: "doc-writing" }, 0],
    ],
  });

// Nothing here is read back from HTML: a paste is plain text, or what this editor copied
// (document-keys.ts).
const ParagraphBlock = block("paragraph", "inline*").extend({
  priority: 1000, // The first block defined is the one a cleared page is left with.
});
// A metric among its words becomes plain Markdown at once (document-keys.ts). A heading that could
// not hold one would lose it to a join.
const HeadingBlock = block("heading", "inline*").extend({
  marks: "",
  addAttributes: () => ({ id: { default: null }, level: { default: null } }),
  renderHTML: ({ node }) => {
    const level = levelOf(node);
    return [
      "div",
      { class: "doc-block", ...blockAttributes(blockOf(node)) },
      [HEADING_TAGS[level], { class: `doc-writing doc-heading doc-heading-${String(level)}` }, 0],
    ];
  },
});
const DividerBlock = block("divider", "").extend({
  renderHTML: ({ node }) => [
    "div",
    { class: "doc-block", ...blockAttributes(blockOf(node)) },
    ["hr"],
  ],
});
/** A component, with its commentary in it while it has some. */
export const ComponentBlock = block("component", "aside?").extend({
  isolating: true,
  addAttributes: () => ({ id: { default: null }, component: { default: null } }),
});
const Aside = words("aside", "inline*").extend({
  isolating: true,
  renderHTML: () => [
    "div",
    { class: "doc-writing", role: "group", "aria-label": "Component commentary" },
    0,
  ],
});

export const Metric = Node.create<{ readonly words: (token: string) => string }>({
  name: "metric",
  group: "inline",
  inline: true,
  atom: true,
  selectable: false,
  marks: "",
  addOptions: () => ({ words: (token) => token }),
  addAttributes: () => ({ token: { default: "" } }),
  renderHTML({ node }) {
    return ["span", this.options.words(metricToken(node))];
  },
});

/** What an open document is made of, apart from components and metrics, which React draws. */
export const WORDS_AND_MARKS = [
  Document,
  Text,
  ParagraphBlock,
  HeadingBlock,
  block("bullet", "inline*"),
  block("numbered", "inline*"),
  DividerBlock,
  Aside,
  Mark.create({ name: "bold", renderHTML: () => ["strong", 0] }),
  Mark.create({ name: "italic", renderHTML: () => ["em", 0] }),
  Mark.create({ name: "code", inclusive: false, renderHTML: () => ["code", 0] }),
];
