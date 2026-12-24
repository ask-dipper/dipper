// Every change to an open document, as an editor transaction. The editor keeps the undo history,
// and use-document-saves.ts sends what a transaction changed.
import { MAX_DOCUMENT_BLOCKS, newBlockId, type DocumentBlock } from "@dipper/core/browser";
import { Fragment, Slice, type Node, type Schema } from "@tiptap/pm/model";
import {
  NodeSelection,
  Selection,
  TextSelection,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state";
import { Value } from "typebox/value";
import {
  blockNode,
  blockNodes,
  blockOf,
  blocksOf,
  findBlock,
  wordNodes,
  idOf,
  rememberBlocks,
} from "./document-schema.ts";
import { duplicateBlock } from "./blocks.ts";

/** Marks a transaction that shows the server's blocks, which is nothing to save or undo. */
export const FROM_SERVER = "documentFromServer";

/** Puts the caret in the block at `pos`. A chart or divider without words is selected whole. */
function caretIn(tr: Transaction, pos: number, atEnd = false): Transaction {
  const node = tr.doc.nodeAt(pos);
  const words = node !== null && (node.isTextblock || node.childCount > 0);
  const inside = atEnd && node !== null ? pos + node.nodeSize - 1 : pos + 1;
  return tr
    .setSelection(
      words
        ? Selection.near(tr.doc.resolve(inside), atEnd ? -1 : 1)
        : NodeSelection.create(tr.doc, pos),
    )
    .scrollIntoView();
}

const blank = (schema: Schema) => blockNode(schema, { id: newBlockId(), type: "text", text: "" });

/** Whether a block is an empty paragraph, which a block picked for it replaces. */
export const isBlankText = (block: DocumentBlock | undefined): boolean =>
  block?.type === "text" && block.text.trim() === "";

/**
 * Puts a block below the named one, or in its place when that one is a blank paragraph. A divider
 * comes with a paragraph to go on in.
 */
export function insertBlock(state: EditorState, after: string, block: DocumentBlock): Transaction {
  const { tr, schema } = state;
  const at = findBlock(state.doc, after);
  if (at === undefined) {
    return tr;
  }
  const end = at.pos + at.node.nodeSize;
  const pos = isBlankText(blockOf(at.node)) ? at.pos : end;
  const node = blockNode(schema, block);
  return block.type === "divider"
    ? caretIn(tr.replaceWith(pos, end, [node, blank(schema)]), pos + node.nodeSize)
    : caretIn(tr.replaceWith(pos, end, node), pos);
}

export function duplicate(state: EditorState, id: string): Transaction {
  const { tr, schema } = state;
  const at = findBlock(state.doc, id);
  if (at === undefined) {
    return tr;
  }
  const end = at.pos + at.node.nodeSize;
  const copy = duplicateBlock(blockOf(at.node), blocksOf(state.doc));
  return caretIn(tr.insert(end, blockNode(schema, copy)), end);
}

/** Removes a block and puts the caret at the end of the one above. A page keeps one to type in. */
export function removeBlock(state: EditorState, id: string): Transaction {
  const { tr, schema, doc } = state;
  const at = findBlock(doc, id);
  if (at === undefined) {
    return tr;
  }
  const end = at.pos + at.node.nodeSize;
  if (doc.childCount === 1) {
    return caretIn(tr.replaceWith(at.pos, end, blank(schema)), 0);
  }
  tr.delete(at.pos, end);
  const $gap = tr.doc.resolve(at.pos);
  const words = Selection.findFrom($gap, -1, true) ?? Selection.findFrom($gap, 1, true);
  return tr.setSelection(words ?? Selection.near($gap)).scrollIntoView();
}

/** Moves a block to before the one at `index`, or to the end when no block is there. */
export function dropBlock(state: EditorState, id: string, index: number): Transaction {
  const { tr, doc } = state;
  const at = findBlock(doc, id);
  if (at === undefined || index === at.index || index === at.index + 1) {
    return tr;
  }
  const place = doc.resolve(0).posAtIndex(index);
  tr.delete(at.pos, at.pos + at.node.nodeSize);
  const to = tr.mapping.map(place);
  return caretIn(tr.insert(to, at.node), to, true);
}

export function moveBlock(state: EditorState, id: string, by: -1 | 1): Transaction {
  const index = (findBlock(state.doc, id)?.index ?? 0) + (by === 1 ? 2 : -1);
  return index < 0 || index > state.doc.childCount ? state.tr : dropBlock(state, id, index);
}

/** Opens an empty commentary beside a component, or takes away the one it has. */
export function toggleAside(state: EditorState, id: string): Transaction {
  const { tr, schema } = state;
  const at = findBlock(state.doc, id);
  const aside = schema.nodes["aside"];
  if (at === undefined || aside === undefined) {
    return tr;
  }
  return at.node.childCount === 0
    ? caretIn(tr.insert(at.pos + 1, aside.create()), at.pos)
    : tr.delete(at.pos + 1, at.pos + at.node.nodeSize - 1);
}

/** The block the caret is in, when the selection is only a caret in a block's own words. */
function caretBlock({ selection }: EditorState) {
  const { $from, empty } = selection;
  return empty && $from.depth === 1 ? { node: $from.parent, pos: $from.before() } : undefined;
}

const isList = (type: string): boolean => type === "bullet" || type === "numbered";

function asText(state: EditorState, pos: number, id: unknown): Transaction {
  const { tr } = state;
  tr.setNodeMarkup(pos, state.schema.nodes["paragraph"], { id });
  return tr;
}

/** Enter: continues a list, ends one on an empty item, and otherwise starts a paragraph. */
export function splitLine(state: EditorState): Transaction | undefined {
  const { schema, selection } = state;
  const at = caretBlock(state);
  if (at !== undefined && isList(at.node.type.name) && at.node.childCount === 0) {
    return asText(state, at.pos, at.node.attrs["id"]);
  }
  if (selection.$from.depth !== 1 || selection.$to.depth !== 1) {
    return undefined;
  }
  const { parent } = selection.$from;
  const type = isList(parent.type.name) ? parent.type : schema.nodes["paragraph"];
  const { tr } = state;
  tr.deleteSelection();
  return type === undefined
    ? undefined
    : tr.split(tr.selection.from, 1, [{ type, attrs: { id: null } }]).scrollIntoView();
}

/** Backspace at the start of a heading or list item makes it text, and removes a blank paragraph. */
export function unwrapLine(state: EditorState): Transaction | undefined {
  const at = caretBlock(state);
  if (at === undefined || state.selection.$from.parentOffset > 0) {
    return undefined;
  }
  if (at.node.type.name !== "paragraph") {
    return asText(state, at.pos, at.node.attrs["id"]);
  }
  return at.node.childCount === 0 && state.doc.childCount > 1
    ? removeBlock(state, blockOf(at.node).id)
    : undefined;
}

const LINE = /^(?:(#{1,3})|([-*])|(\d+[.)]))\s+(.+)$/;

/** The block a line of pasted Markdown stands for. */
function pastedBlock(
  line: string,
  plain: "text" | "bullet" | "numbered",
  id: string,
): DocumentBlock {
  if (/^-{3,}$/.test(line)) {
    return { id, type: "divider" };
  }
  const [, hashes, dash, , text = line] = LINE.exec(line) ?? [];
  if (hashes !== undefined) {
    const level = hashes.length === 1 ? 1 : hashes.length === 2 ? 2 : 3;
    return { id, type: "heading", level, text };
  }
  return { id, type: text === line ? plain : dash === undefined ? "numbered" : "bullet", text };
}

/** Pasted text in the words around it. */
function pasteWords({ schema, selection, tr }: EditorState, text: string): Transaction {
  const words = wordNodes(schema, text);
  const plain = words.every((node) => node.isText && node.marks.length === 0);
  return plain || selection.$from.parent.type.name === "heading"
    ? tr.insertText(text).scrollIntoView()
    : tr.replaceSelection(new Slice(Fragment.from(words), 0, 0)).scrollIntoView();
}

/** The blocks a paste takes the place of: an empty line, or blocks that are selected whole. */
function replacedBy({ selection }: EditorState): { from: number; to: number } | undefined {
  const { $from, from, to, empty } = selection;
  if ($from.depth === 0) {
    return { from, to };
  }
  const { parent } = $from;
  return empty && $from.depth === 1 && parent.childCount === 0 && parent.type.name !== "heading"
    ? { from: $from.before(), to: $from.after() }
    : undefined;
}

/** Pasted Markdown, a block for each line. In a list each plain line is an item. */
export function pasteText(state: EditorState, pasted: string): Transaction {
  const text = pasted.replaceAll(/\r\n?/g, "\n");
  const lines = text.split(/\n+/).filter((line) => line !== "");
  const place = replacedBy(state);
  const fits = state.doc.childCount + lines.length <= MAX_DOCUMENT_BLOCKS;
  if (state.selection.$from.depth > 1 || !fits || lines.length < (place === undefined ? 2 : 1)) {
    return pasteWords(state, text);
  }
  return pasteLines(state, lines, place);
}

/** Puts lines in place of whole blocks, or among the words at the caret. */
function pasteLines(
  { schema, selection: { $from }, tr }: EditorState,
  lines: readonly string[],
  place: { from: number; to: number } | undefined,
): Transaction {
  const { name } = $from.parent.type;
  const plain = name === "bullet" || name === "numbered" ? name : "text";
  // An empty line keeps its ID.
  const kept = place !== undefined && $from.depth === 1 ? idOf($from.parent) : newBlockId();
  const nodes = lines.map((line, index) =>
    blockNode(schema, pastedBlock(line, plain, index === 0 ? kept : newBlockId())),
  );
  if (place !== undefined) {
    tr.replaceWith(place.from, place.to, nodes);
    return caretIn(tr, place.from + Fragment.from(nodes.slice(0, -1)).size, true);
  }
  // The first line goes on from the words before the caret, whatever it starts with.
  const first = blockNode(schema, { id: kept, type: plain, text: lines[0] ?? "" });
  const openEnd = nodes.at(-1)?.isTextblock === true ? 1 : 0;
  const slice = new Slice(Fragment.from([first, ...nodes.slice(1)]), 1, openEnd);
  return tr.replaceSelection(slice).scrollIntoView();
}

interface Caret {
  readonly id: string;
  readonly anchor: number;
  readonly head: number;
}

function caretOf({ doc, selection }: EditorState): Caret | undefined {
  const { $anchor, $head } = selection;
  if (!(selection instanceof TextSelection) || $anchor.index(0) !== $head.index(0)) {
    return undefined;
  }
  const start = $anchor.posAtIndex($anchor.index(0), 0);
  const id = blockOf(doc.child($anchor.index(0))).id;
  return { id, anchor: $anchor.pos - start, head: $head.pos - start };
}

function putCaret(tr: Transaction, caret: Caret | undefined): Transaction {
  const at = caret === undefined ? undefined : findBlock(tr.doc, caret.id);
  if (at === undefined || caret === undefined) {
    return tr;
  }
  const within = (offset: number) =>
    tr.doc.resolve(at.pos + Math.min(offset, at.node.nodeSize - 1));
  return tr.setSelection(TextSelection.between(within(caret.anchor), within(caret.head)));
}

/** Puts a live metric in place of the selection, with the caret after it. */
export function insertMetric({ tr, schema }: EditorState, token: string): Transaction {
  const { from } = tr.selection;
  tr.replaceSelectionWith(schema.node("metric", { token }), false);
  return tr.setSelection(TextSelection.create(tr.doc, from + 1));
}

/** Puts back blocks copied from this page, with the caret after them. */
export function pasteBlocks({ tr }: EditorState, slice: Slice): Transaction {
  const { from, to } = tr.selection;
  let end = to;
  tr.replaceRange(from, to, slice);
  tr.mapping.maps.at(-1)?.forEach((_from, _to, _start, pasted) => {
    end = pasted;
  });
  return tr.setSelection(Selection.near(tr.doc.resolve(end), -1)).scrollIntoView();
}

/** Replaces only the words that differ, so the caret stays at the rest. */
function patchBlock(tr: Transaction, pos: number, old: Node, next: Node): void {
  const from = old.content.findDiffStart(next.content);
  const to = old.content.findDiffEnd(next.content);
  if (!old.sameMarkup(next)) {
    tr.setNodeMarkup(pos, next.type, next.attrs);
  }
  if (from !== null && to !== null) {
    const shared = Math.max(0, from - Math.min(to.a, to.b));
    const slice = next.slice(from, to.b + shared);
    tr.replace(pos + 1 + from, pos + 1 + to.a + shared, slice);
  }
}

/** Makes `node` the block at `index`, which starts at `pos`. */
function placeBlock(tr: Transaction, node: Node, index: number, pos: number): void {
  const old = tr.doc.maybeChild(index);
  if (old === null || idOf(old) !== idOf(node)) {
    // From further down, if it is there. Its own node moves up when nothing in it changed.
    const from = findBlock(tr.doc, idOf(node));
    if (from !== undefined) {
      tr.delete(from.pos, from.pos + from.node.nodeSize);
    }
    const same = from !== undefined && Value.Equal(blockOf(from.node), blockOf(node));
    tr.insert(pos, same ? from.node : node);
  } else if (!Value.Equal(blockOf(old), blockOf(node))) {
    if (old.isTextblock && node.isTextblock && node.type.validContent(old.content)) {
      patchBlock(tr, pos, old, node);
    } else {
      tr.replaceWith(pos, pos + old.nodeSize, node);
    }
  }
}

/** Takes out every block that is not among these IDs. */
function dropOthers(tr: Transaction, ids: ReadonlySet<string>): void {
  const gone: { pos: number; end: number }[] = [];
  tr.doc.forEach((node, pos) => {
    if (!ids.has(idOf(node))) {
      gone.push({ pos, end: pos + node.nodeSize });
    }
  });
  for (const { pos, end } of gone.toReversed()) {
    tr.delete(pos, end);
  }
}

/**
 * Shows blocks that came from the server. Blocks that did not change keep their nodes, so their
 * charts stay drawn, and the caret stays at its words, in a block that `renamed` gives another ID too.
 */
export function showBlocks(
  state: EditorState,
  blocks: readonly DocumentBlock[],
  renamed: ReadonlyMap<string, DocumentBlock> = new Map(),
): Transaction {
  const { tr, doc } = state;
  const next = blockNodes(state.schema, blocks);
  const ids = new Set(next.map(idOf));
  if (doc.content.content.some((node) => ids.has(idOf(node)))) {
    dropOthers(tr, ids);
  } else {
    // A document always has a block, so its last one can't go before the first new one comes.
    tr.replaceWith(0, doc.content.size, next);
  }
  let pos = 0;
  for (const [index, node] of next.entries()) {
    placeBlock(tr, node, index, pos);
    pos += tr.doc.child(index).nodeSize;
  }
  rememberBlocks(tr.doc, blocks);
  const caret = caretOf(state);
  const at = caret && { ...caret, id: renamed.get(caret.id)?.id ?? caret.id };
  return tr.docChanged ? putCaret(tr.setMeta(FROM_SERVER, true), at) : tr;
}
