// Tests for reading a document into the editor and back, and for showing another person's blocks.
import type { DocumentBlock } from "@dipper/core/browser";
import { getSchema } from "@tiptap/core";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "bun:test";
import { showBlocks } from "./document-edits.ts";
import {
  blockNodes,
  blocksOf,
  ComponentBlock,
  Metric,
  WORDS_AND_MARKS,
} from "./document-schema.ts";

const schema = getSchema([...WORDS_AND_MARKS, ComponentBlock, Metric]);

const text = (id: string, words: string): DocumentBlock => ({ id, type: "text", text: words });
const chart = (id: string, aside?: string): DocumentBlock => ({
  id,
  type: "component",
  component: { id: `${id}_kpi`, type: "kpi", dataset: "totals", field: "sales.net_revenue" },
  ...(aside === undefined ? {} : { aside }),
});

function open(blocks: readonly DocumentBlock[]): EditorState {
  return EditorState.create({ doc: schema.node("doc", null, blockNodes(schema, blocks)) });
}

/** The Markdown a paragraph is saved as once its words were edited and put back. */
function rewritten(words: string): string | undefined {
  const state = open([text("b1", words)]);
  const { doc } = state.apply(state.tr.insertText("x", 1)).tr.delete(1, 2);
  const [block] = blocksOf(doc);
  return block !== undefined && "text" in block ? block.text : undefined;
}

describe("a document in the editor", () => {
  it("writes back the Markdown it read", () => {
    for (const words of [
      "plain",
      "**bold** and *italic* and `code`",
      "**bold *both* bold**",
      "***both***",
      "2 * 3 * 4 ** 5",
      "a_snake_case and b",
      "See [sales](/apps/sales) for {{metric:totals:sales.net_revenue}} total.",
      "**{{metric:totals:sales.net_revenue}}** up",
      "two\nlines",
      "",
    ]) {
      expect(rewritten(words)).toBe(words);
    }
  });

  it("gives back every kind of block as it was", () => {
    const blocks: DocumentBlock[] = [
      { id: "h", type: "heading", text: "Title" },
      { id: "h1", type: "heading", level: 1, text: "Top" },
      text("t", "Words"),
      { id: "b", type: "bullet", text: "Item" },
      { id: "n", type: "numbered", text: "First" },
      { id: "d", type: "divider" },
      chart("c"),
      chart("e", ""),
      chart("a", "East **led**."),
    ];
    expect(blocksOf(open(blocks).doc)).toEqual(blocks);
  });
});

describe("showBlocks", () => {
  const start = [text("a", "Alpha"), chart("c", "Note"), text("b", "Beta"), text("d", "Delta")];

  it("shows any other list of blocks", () => {
    for (const next of [
      [text("z", "All new")],
      [text("z", "New"), ...start, text("y", "Last")],
      [start[3], start[1], start[0]].flatMap((block) => block ?? []),
      [chart("c"), text("a", "Alpha two")],
      [
        { id: "a", type: "heading", level: 1, text: "Alpha" } as const,
        { id: "b", type: "divider" } as const,
      ],
    ]) {
      const state = open(start);
      expect(blocksOf(state.apply(showBlocks(state, next)).doc)).toEqual(next);
    }
  });

  it("keeps the nodes of blocks that did not change, and the caret at its words", () => {
    const opened = open(start);
    const at = opened.doc.content.size - 3;
    const state = opened.apply(opened.tr.setSelection(TextSelection.create(opened.doc, at)));
    const next = [text("z", "New"), text("a", "Changed"), chart("c", "Note"), text("d", "Delta")];
    const shown = state.apply(showBlocks(state, next));
    expect(shown.doc.child(2)).toBe(state.doc.child(1));
    expect(shown.selection.$head.parent.textContent).toBe("Delta");
    expect(shown.selection.$head.parentOffset).toBe(state.selection.$head.parentOffset);
  });

  it("changes nothing when the blocks are the ones shown", () => {
    const state = open(start);
    expect(showBlocks(state, start).docChanged).toBe(false);
  });
});
