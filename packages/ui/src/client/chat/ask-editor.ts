// The ask box's editor (concept/chat.md#metric-names-while-typing): Tiptap with plain paragraphs,
// its Mention node as the chip a chosen word becomes, and a highlight under each word that names
// one metric or dimension. A chip's kind says what it names: a metric, a component of the open
// app (mentions.ts), an app, a hub, or a page picked from the @ menu (at-menu.ts), or a skill
// (chip-view.tsx). What is sent is text, with each chip as a tag. Pasted text keeps a mark, and
// no word in it is tagged, so pasted SQL or code reaches the agent as it was.
import { Extension, Mark, mergeAttributes, type Extensions, type JSONContent } from "@tiptap/core";
import { Document } from "@tiptap/extension-document";
import { Mention } from "@tiptap/extension-mention";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { Paragraph } from "@tiptap/extension-paragraph";
import { Text } from "@tiptap/extension-text";
import { Placeholder } from "@tiptap/extensions";
import { Fragment, Slice, type Mark as Marked, type Node } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { AtOption } from "./at-menu.ts";
import { CHIP_KINDS, ChipView, chipOf, type ChipKind } from "./chip-view.tsx";
import type { Mentionable } from "../page-chat.ts";
import { TAGGED_WORDS } from "./metric-tag.tsx";
import {
  definitionOf,
  taggedIn,
  withTags,
  type Choices,
  type Tagged,
  type Vocabulary,
} from "./names.ts";
import { skillTitle } from "./skills.ts";

/** What the box reads words against, and the words it shows while empty. */
export interface Reading {
  readonly vocabulary: Vocabulary;
  readonly choices: Choices;
  readonly placeholder: string;
}

/** Words that name a metric or dimension, by where they are in the document. */
export type Found = Tagged;

/** The newest Reading, the words found by it, and their highlights. */
interface Read {
  readonly reading: Reading;
  readonly found: readonly Found[];
  readonly highlights: DecorationSet;
}

/**
 * Where the editor keeps what it read. A transaction that sets this to a Reading replaces it, and
 * the words are read again.
 */
export const READING = new PluginKey<Read>("dipper-reading");

function isReading(value: unknown): value is Reading {
  return (
    typeof value === "object" &&
    value !== null &&
    "vocabulary" in value &&
    "choices" in value &&
    "placeholder" in value
  );
}

/** The document's named words, their highlights, and each metric chip's definition. */
function readOf(doc: Node, reading: Reading): Read {
  const found = foundIn(doc, reading);
  const highlights = [...wordHighlights(found), ...chipTitles(doc, reading)];
  return { reading, found, highlights: DecorationSet.create(doc, highlights) };
}

/** Reads the words again when they or the Reading change, and not when only the caret moves. */
function readingPlugin(first: Reading): Plugin<Read> {
  return new Plugin({
    key: READING,
    state: {
      init: (_config, state) => readOf(state.doc, first),
      apply: (transaction, read, _old, state) => {
        const next: unknown = transaction.getMeta(READING);
        if (isReading(next)) {
          return readOf(state.doc, next);
        }
        return transaction.docChanged ? readOf(state.doc, read.reading) : read;
      },
    },
    props: {
      decorations: (state) => READING.getState(state)?.highlights,
    },
  });
}

/** The placeholder the newest Reading shows. */
export const placeholderOf = (state: EditorState): string =>
  READING.getState(state)?.reading.placeholder ?? "";

/** The words at the caret that name several things and wait for a choice. */
export function unsureAt(state: EditorState): Found | undefined {
  const { empty, from: caret } = state.selection;
  return empty
    ? READING.getState(state)?.found.find(
        ({ from, to, meaning }) => meaning === undefined && from <= caret && caret <= to,
      )
    : undefined;
}

const UNSURE = "underline decoration-fg-3 decoration-wavy underline-offset-4";

/** A chip that names a thing by its kind and ID, with the words it shows. */
export const chip = (kind: ChipKind, id: string, label: string): JSONContent => ({
  type: "mention",
  attrs: { kind, id, label },
});

const SPACE: JSONContent = { type: "text", text: " " };

/** A chip for the component and a space after it, to insert in the box. */
export const componentChip = ({ id, title }: Mentionable): JSONContent[] => [
  chip("component", id, title),
  SPACE,
];

/** A chip for an @ menu pick and a space after it. */
export const atChip = ({ kind, id, title }: AtOption): JSONContent[] => [
  chip(kind, id, title),
  SPACE,
];

/** A chip for the skill, which Tab in the / menu puts at the start, and a space for the words. */
export const skillChip = (name: string): JSONContent[] => [
  chip("skill", name, skillTitle(name)),
  SPACE,
];

/** What stands for a chip in a paragraph's text, one character as a chip is one position. */
const CHIP_MARK = "\uFFFC";

/** What the box holds as typed, a line for each paragraph, with a mark where each chip is. */
export const typedIn = (doc: Node): string => doc.textBetween(0, doc.content.size, "\n", CHIP_MARK);

/**
 * An @ at the start of a word, and what is typed after it, up to the caret. That can hold spaces,
 * as a component's title does, but can't start with one.
 */
const AT = /(?:^|\s)@((?:[^\s@\uFFFC][^@\uFFFC]*)?)$/;

/** The @ the caret is typing after, and where it and what is typed after it are. */
export function mentionAt(
  state: EditorState,
): { from: number; to: number; typed: string } | undefined {
  const { empty, $from, from: caret } = state.selection;
  if (!empty) {
    return undefined;
  }
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, CHIP_MARK);
  const typed = AT.exec(before)?.[1];
  return typed === undefined ? undefined : { from: caret - typed.length - 1, to: caret, typed };
}

/** The mark pasted text keeps, so its words stay as they are. */
const PASTED = "pasted";

/** Whether the node is typed text, whose words may be tagged. */
const isTyped = (node: Node): boolean =>
  node.isText && !node.marks.some(({ type }) => type.name === PASTED);

/** The fragment with the pasted mark on all its text. */
function markPasted(fragment: Fragment, mark: Marked): Fragment {
  const nodes: Node[] = [];
  fragment.forEach((node) => {
    nodes.push(
      node.isText
        ? node.mark(mark.addToSet(node.marks))
        : node.copy(markPasted(node.content, mark)),
    );
  });
  return Fragment.from(nodes);
}

/** The named words in every run of text, in the document's own positions. */
function foundIn(doc: Node, { vocabulary, choices }: Reading): Found[] {
  const found: Found[] = [];
  doc.descendants((node, at) => {
    if (isTyped(node)) {
      for (const tagged of taggedIn(node.text ?? "", vocabulary, choices)) {
        found.push({ ...tagged, from: at + tagged.from, to: at + tagged.to });
      }
    }
  });
  return found;
}

/** The highlight under words with one meaning, and a wavy line under words still to choose. */
const wordHighlights = (found: readonly Found[]): Decoration[] =>
  found.map(({ from, to, meaning, candidates }) =>
    meaning === undefined
      ? Decoration.inline(from, to, {
          class: UNSURE,
          title: `May mean ${candidates.map(({ title }) => title).join(" or ")}`,
        })
      : Decoration.inline(from, to, {
          class: TAGGED_WORDS,
          title: definitionOf(meaning),
          "data-metric": meaning.name,
        }),
  );

/** Each metric chip's definition, to check it by hovering. */
function chipTitles(doc: Node, { vocabulary }: Reading): Decoration[] {
  const titles: Decoration[] = [];
  doc.descendants((node, at) => {
    const { kind, id } = chipOf(node);
    const meaning = kind === "metric" ? vocabulary.meanings.get(id) : undefined;
    if (meaning !== undefined) {
      titles.push(Decoration.node(at, at + node.nodeSize, { title: definitionOf(meaning) }));
    }
  });
  return titles;
}

/** A chip as it is sent or copied, or its words when it names nothing known. */
function chipText(node: Node, as: "sent" | "copied"): string {
  const { kind, id, words } = chipOf(node);
  return kind === undefined || id === "" ? words : CHIP_KINDS[kind][as](id, words);
}

/** The attribute that finds a chip on the page, such as data-metric. */
function chipData(node: Node): Record<string, string> {
  const { kind, id } = chipOf(node);
  return kind === undefined ? {} : CHIP_KINDS[kind].data(id);
}

/**
 * Pasted text: drawn as plain text, and never read from a page's HTML, so only a paste sets it.
 * Typing right after a paste isn't pasted.
 */
const Pasted = Mark.create({
  name: PASTED,
  inclusive: false,
  parseHTML: () => [],
  renderHTML: () => ["span", 0],
  addProseMirrorPlugins() {
    const mark = this.type.create();
    return [
      new Plugin({
        props: {
          transformPasted: (slice) =>
            new Slice(markPasted(slice.content, mark), slice.openStart, slice.openEnd),
        },
      }),
    ];
  },
});

/** Every chip: Tiptap's Mention without its own menu, which the box draws itself. */
const Chip = Mention.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      kind: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-kind"),
        renderHTML: ({ kind }: { kind?: unknown }) =>
          typeof kind === "string" ? { "data-kind": kind } : {},
      },
    };
  },
  addProseMirrorPlugins: () => [],
  addNodeView: () =>
    ReactNodeViewRenderer(ChipView, {
      as: "span",
      attrs: ({ node }) => ({ "data-type": "mention", ...chipData(node) }),
    }),
}).configure({
  // Backspace takes the whole chip, and leaves no @ behind.
  deleteTriggerWithBackspace: true,
  renderText: ({ node }) => chipText(node, "copied"),
  renderHTML: ({ node, options }) => [
    "span",
    mergeAttributes(options.HTMLAttributes, chipData(node)),
    chipText(node, "copied"),
  ],
});

/** The editor's parts, which start from the first Reading. */
export function askExtensions(first: Reading): Extensions {
  return [
    Document,
    Paragraph,
    Text,
    Pasted,
    Placeholder.configure({ placeholder: ({ editor }) => placeholderOf(editor.state) }),
    Chip,
    Extension.create({ name: "reading", addProseMirrorPlugins: () => [readingPlugin(first)] }),
  ];
}

/** One paragraph as text, with its chips and its words that have one meaning as tags. */
function lineOf(block: Node, { vocabulary, choices }: Reading): string {
  let line = "";
  block.forEach((node) => {
    if (isTyped(node)) {
      const text = node.text ?? "";
      line += withTags(text, taggedIn(text, vocabulary, choices));
    } else if (node.isText) {
      line += node.text ?? "";
    } else {
      line += chipText(node, "sent");
    }
  });
  return line;
}

/** The question as it is sent: text, a line for each paragraph. */
export function questionOf(doc: Node, reading: Reading): string {
  const lines: string[] = [];
  doc.forEach((block) => {
    lines.push(lineOf(block, reading));
  });
  return lines.join("\n").trim();
}
