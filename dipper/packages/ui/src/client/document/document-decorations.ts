// What the Notebook shows about its blocks that is not saved: what to type in an empty one, which
// ones a selection takes whole, and the room under a block for Ask Dipper.
import { Extension } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { AllSelection, Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { findBlock, hasWords, levelOf } from "./document-schema.ts";

/** Where Ask Dipper is open, and the element its bar is drawn in. */
interface AskRoom {
  readonly blockId: string;
  readonly element: HTMLElement;
  readonly asking: boolean;
}

const isRoom = (value: unknown): value is AskRoom =>
  typeof value === "object" && value !== null && "blockId" in value;

/** A transaction that sets this to an AskRoom, or to null, opens or closes it. */
export const ASK_ROOM = new PluginKey<AskRoom | null>("documentAskRoom");

function hintFor(node: Node, blank: boolean): string | undefined {
  switch (node.type.name) {
    case "heading":
      return `Heading ${String(levelOf(node))}`;
    case "bullet":
    case "numbered":
      return "List item";
    case "aside":
      return "Add context for this block";
    default:
      return blank ? "Write something, / for blocks, @ for metrics" : undefined;
  }
}

function hints(doc: Node): Decoration[] {
  const found: Decoration[] = [];
  doc.descendants((node, pos) => {
    const hint = node.isTextblock && node.childCount === 0 && hintFor(node, doc.childCount === 1);
    if (typeof hint === "string") {
      const style = `--doc-hint: "${hint}"`;
      found.push(Decoration.node(pos, pos + node.nodeSize, { class: "doc-empty", style }));
    }
    return !node.isTextblock;
  });
  return found;
}

function selected({ doc, selection }: EditorState): Decoration[] {
  const { $from, $to, from, to } = selection;
  const found: Decoration[] = [];
  const all = selection instanceof AllSelection && hasWords(doc);
  if (all || (!(selection instanceof AllSelection) && $from.index(0) !== $to.index(0))) {
    doc.forEach((node, pos) => {
      const end = pos + node.nodeSize;
      // A chart goes with any part of its commentary that a longer selection takes.
      if (node.isTextblock ? pos >= from - 1 && end <= to + 1 : pos < to && end > from) {
        found.push(Decoration.node(pos, pos + node.nodeSize, { class: "doc-selected" }));
      }
    });
  }
  return found;
}

function askRoom(state: EditorState): Decoration[] {
  const room = ASK_ROOM.getState(state);
  const at = room ? findBlock(state.doc, room.blockId) : undefined;
  if (!room || at === undefined) {
    return [];
  }
  const end = at.pos + at.node.nodeSize;
  return [
    ...(room.asking ? [Decoration.node(at.pos, end, { "data-asking": "true" })] : []),
    Decoration.widget(end, room.element, {
      side: -1,
      stopEvent: () => true,
      ignoreSelection: true,
    }),
  ];
}

export const DocumentDecorations = Extension.create({
  name: "documentDecorations",
  addProseMirrorPlugins: () => [
    new Plugin<AskRoom | null>({
      key: ASK_ROOM,
      state: {
        init: () => null,
        apply: (tr, room) => {
          const next: unknown = tr.getMeta(ASK_ROOM);
          return next === undefined ? room : isRoom(next) ? next : null;
        },
      },
      props: {
        decorations: (state) =>
          DecorationSet.create(state.doc, [
            ...hints(state.doc),
            ...selected(state),
            ...askRoom(state),
          ]),
      },
    }),
  ],
});
