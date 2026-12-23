// Tests for reading a document into the editor and back, and for showing another person's blocks.
import type { DocumentBlock } from "@dipper/core/browser";
import { getSchema } from "@tiptap/core";
import { AllSelection, EditorState, NodeSelection, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "bun:test";
import { dropBlock, duplicate, insertBlock, pasteText, showBlocks } from "./document-edits.ts";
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
      "**bold *both***",
      "***both* bold**",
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
      [chart("c"), chart("k")],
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

  it("turns words with bold and a metric into a heading, and back", () => {
    const words = "**Up** {{metric:totals:sales.net_revenue}} now";
    const heading: DocumentBlock = { id: "a", type: "heading", level: 2, text: words };
    const state = open([text("a", words)]);
    const shown = state.apply(showBlocks(state, [heading]));
    expect(blocksOf(shown.doc)).toEqual([heading]);
    expect(blocksOf(shown.apply(showBlocks(shown, [text("a", words)])).doc)).toEqual([
      text("a", words),
    ]);
  });

  it("changes nothing when the blocks are the ones shown", () => {
    const state = open(start);
    expect(showBlocks(state, start).docChanged).toBe(false);
  });
});

describe("editing blocks", () => {
  const ids = (state: EditorState) => blocksOf(state.doc).map(({ id }) => id);

  it("drops a block before the one at an index", () => {
    const state = open([text("a", "A"), chart("b"), text("c", "C")]);
    for (const [index, order] of [
      [0, "bac"],
      [1, "abc"],
      [2, "abc"],
      [3, "acb"],
    ] as const) {
      expect(ids(state.apply(dropBlock(state, "b", index))).join("")).toBe(order);
    }
  });

  it("selects a copied chart that has no words, and not the words nearest it", () => {
    const state = open([chart("a"), text("b", "Words")]);
    const { selection } = state.apply(duplicate(state, "a"));
    expect(selection instanceof NodeSelection && selection.from).toBe(2);
  });

  it("goes on typing below a divider picked from the menu", () => {
    const state = open([text("a", "A"), text("b", "B")]);
    const next = state.apply(insertBlock(state, "a", { id: "d", type: "divider" }));
    expect(blocksOf(next.doc).map(({ type }) => type)).toEqual(["text", "divider", "text", "text"]);
    expect(next.selection.$head.index(0)).toBe(2);
  });

  const pasted = (into: string, words: string): string[] => {
    const state = open([text("a", into)]);
    const end = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, state.doc.content.size - 1)),
    );
    return blocksOf(end.apply(pasteText(end, words)).doc).map((block) =>
      [block.type, "level" in block ? block.level : "", "text" in block ? block.text : ""].join(
        " ",
      ),
    );
  };

  it("reads pasted Markdown as blocks", () => {
    expect(pasted("", "# Title\n\n- one\n2. two\n---\n**bold** end")).toEqual([
      "heading 1 Title",
      "bullet  one",
      "numbered  two",
      "divider  ",
      "text  **bold** end",
    ]);
    expect(pasted("", "- one")).toEqual(["bullet  one"]);
    expect(pasted("Start ", "- one")).toEqual(["text  Start - one"]);
    expect(pasted("Start ", "one\n# Two")).toEqual(["text  Start one", "heading 1 Two"]);
  });

  it("reads Markdown pasted over the whole page or into an empty list item", () => {
    const all = open([text("a", "A"), chart("b")]);
    const selected = all.apply(all.tr.setSelection(new AllSelection(all.doc)));
    const types = (state: EditorState) => blocksOf(state.doc).map(({ type }) => type);
    expect(types(selected.apply(pasteText(selected, "# Title\n- one\ntwo")))).toEqual([
      "heading",
      "bullet",
      "text",
    ]);
    const list = open([{ id: "l", type: "bullet", text: "" }]);
    const caret = list.apply(list.tr.setSelection(TextSelection.create(list.doc, 1)));
    expect(blocksOf(caret.apply(pasteText(caret, "- x")).doc)).toEqual([
      { id: "l", type: "bullet", text: "x" },
    ]);
  });

  it("pastes more lines than a page may have blocks as one block", () => {
    expect(pasted("", Array.from({ length: 300 }, () => "x").join("\n"))).toHaveLength(1);
  });
});
