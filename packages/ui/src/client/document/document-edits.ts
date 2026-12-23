// Every change to an open document, as an editor transaction. The editor keeps the undo history,
// and use-document-saves.ts sends what a transaction changed.
import type { DocumentBlock } from "@dipper/core/browser";
import { Fragment, Slice, type Node, type Schema } from "@tiptap/pm/model";
import { Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Value } from "typebox/value";
import {
  blockNode,
  blockNodes,
  blockOf,
  blocksOf,
  findBlock,
  idOf,
  rememberBlocks,
} from "./document-schema.ts";
import { duplicateBlock, nextBlockId } from "./blocks.ts";

/** Puts the caret in the block at `pos`, or in the nearest words after it. */
function caretIn(tr: Transaction, pos: number, atEnd = false): Transaction {
  const node = tr.doc.nodeAt(pos);
  const inside = atEnd && node !== null ? pos + node.nodeSize - 1 : pos + 1;
  const at = tr.doc.resolve(Math.min(inside, tr.doc.content.size));
  return tr.setSelection(Selection.near(at, atEnd ? -1 : 1)).scrollIntoView();
}

const blank = (schema: Schema, id: string) => blockNode(schema, { id, type: "text", text: "" });

/** Whether a block is an empty paragraph, which a block picked for it replaces. */
export const isBlankText = (block: DocumentBlock | undefined): boolean =>
  block?.type === "text" && block.text.trim() === "";

/** Puts a block below the named one, or in its place when that one is a blank paragraph. */
export function insertBlock(state: EditorState, after: string, block: DocumentBlock): Transaction {
  const { tr, schema } = state;
  const at = findBlock(state.doc, after);
  if (at === undefined) {
    return tr;
  }
  const end = at.pos + at.node.nodeSize;
  const pos = isBlankText(blockOf(at.node)) ? at.pos : end;
  return caretIn(tr.replaceWith(pos, end, blockNode(schema, block)), pos);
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
    return caretIn(tr.replaceWith(at.pos, end, blank(schema, nextBlockId(blocksOf(doc)))), 0);
  }
  tr.delete(at.pos, end);
  const near = Selection.near(tr.doc.resolve(at.pos), at.index === 0 ? 1 : -1);
  return tr.setSelection(near).scrollIntoView();
}

export function moveBlock(state: EditorState, id: string, by: -1 | 1): Transaction {
  const { tr, doc } = state;
  const at = findBlock(doc, id);
  const neighbor = at === undefined ? null : doc.maybeChild(at.index + by);
  if (at === undefined || neighbor === null) {
    return tr;
  }
  const to = by === 1 ? at.pos + neighbor.nodeSize : at.pos - neighbor.nodeSize;
  return caretIn(tr.delete(at.pos, at.pos + at.node.nodeSize).insert(to, at.node), to, true);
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

/** Pasted plain text, a block for each line. In a list each line is an item. */
export function pasteText(state: EditorState, text: string): Transaction {
  const { schema, selection, tr } = state;
  const lines = text
    .replaceAll(/\r\n?/g, "\n")
    .split(/\n+/)
    .filter((line) => line !== "");
  const { parent, depth } = selection.$from;
  const type = isList(parent.type.name) ? parent.type : schema.nodes["paragraph"];
  if (lines.length < 2 || depth !== 1 || type === undefined) {
    return tr.insertText(text.replaceAll(/\r\n?/g, "\n")).scrollIntoView();
  }
  const blocks = lines.map((line) => type.create(null, schema.text(line)));
  return tr.replaceSelection(new Slice(Fragment.from(blocks), 1, 1)).scrollIntoView();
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

/** Replaces only the words that differ, so the rest stay what they are to undo and the caret. */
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
    if (old.isTextblock && node.isTextblock) {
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
 * charts stay drawn, and the caret stays at its words. It is not a step to undo.
 */
export function showBlocks(state: EditorState, blocks: readonly DocumentBlock[]): Transaction {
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
  return tr.docChanged ? putCaret(tr.setMeta("addToHistory", false), caretOf(state)) : tr;
}
