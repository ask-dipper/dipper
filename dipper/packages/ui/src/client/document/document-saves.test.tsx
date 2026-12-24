// Tests for typing in a document while saves, refusals, and other people's edits come back.
import type { App, AppOp, DocumentBlock } from "@dipper/core/browser";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "bun:test";
import { sampleApi } from "../../../stories/sample.ts";
import { THEME } from "../../../test/client/fake-api.ts";
import {
  block,
  caret,
  caretIn,
  leave,
  lines,
  page,
  press,
  type,
} from "../../../test/client/document-page.ts";
import { AppView } from "../app-view/app-view.tsx";
import { moveBlock, removeBlock } from "./document-edits.ts";

interface Save {
  readonly ops: readonly AppOp[];
  readonly settle: (saved: boolean) => void;
}

const text = (id: string, words: string): DocumentBlock => ({ id, type: "text", text: words });

/** The page over a server that answers when the test says so. */
function open(start: readonly DocumentBlock[]) {
  const saves: Save[] = [];
  const editBatch = async (ops: readonly AppOp[]): Promise<boolean> => {
    const { promise, resolve } = Promise.withResolvers<boolean>();
    saves.push({ ops, settle: resolve });
    return promise;
  };
  const view = (blocks: readonly DocumentBlock[]) => {
    const app: App = { id: "notes", title: "Notes", document: { blocks: [...blocks] }, layout: [] };
    return (
      <AppView
        app={app}
        theme={THEME}
        weekStart="monday"
        timezone="America/New_York"
        api={sampleApi()}
        edit={async () => Promise.resolve()}
        editBatch={editBatch}
        canEdit
      />
    );
  };
  const { rerender, unmount } = render(view(start));
  return {
    saves,
    close: unmount,
    /** Shows the server's blocks, as a save or a read of the draft brings them. */
    serve: async (blocks: readonly DocumentBlock[]) => {
      await act(async () => {
        rerender(view(blocks));
        await Promise.resolve();
      });
    },
    settle: async (index: number, saved: boolean) => {
      await act(async () => {
        saves[index]?.settle(saved);
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    },
    answer: async (saved: boolean) => {
      await act(async () => {
        saves.at(-1)?.settle(saved);
        await Promise.resolve();
      });
    },
  };
}

const setText = (id: string, words: string): AppOp => ({
  op: "document.block.update",
  id,
  set: { text: words },
});

/** Whether closing the tab now would ask the person first. */
const asksToStay = (): boolean =>
  !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

describe("closing the tab on a document", () => {
  it("asks first while words are unsaved, on their way, or refused, and not once saved", async () => {
    const { serve, answer } = open([text("b1", "Saved")]);
    caretIn("b1");
    expect(asksToStay()).toBe(false);
    type(" and more");
    expect(asksToStay()).toBe(true);
    leave();
    expect(asksToStay()).toBe(true);
    await answer(false);
    expect(asksToStay()).toBe(true);
    type(" still");
    leave();
    await serve([text("b1", "Saved and more still")]);
    await answer(true);
    expect(asksToStay()).toBe(false);
  });

  it("doesn't ask on a page that opens empty", () => {
    open([]);
    expect(asksToStay()).toBe(false);
  });

  it("saves the words just typed when the tab is hidden", () => {
    const { saves } = open([text("b1", "Saved")]);
    caretIn("b1");
    type(" and more");
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    try {
      document.dispatchEvent(new Event("visibilitychange"));
    } finally {
      Reflect.deleteProperty(document, "visibilityState");
    }
    expect(saves.map((save) => save.ops)).toEqual([[setText("b1", "Saved and more")]]);
  });
});

describe("typing in a document while the server answers", () => {
  it("keeps a title typed before the heading's own save returns, and its undo", async () => {
    const { saves, serve, answer } = open([text("b1", "")]);
    caretIn("b1");
    type("# March review");
    // Core writes a changed block's fields in its own order.
    await serve([{ id: "b1", type: "heading", text: "", level: 1 }]);
    await answer(true);
    expect(lines()).toEqual(["heading: March review"]);
    leave();
    expect(saves.at(-1)?.ops).toEqual([setText("b1", "March review")]);

    await serve([{ id: "b1", type: "heading", text: "March review", level: 1 }]);
    await answer(true);
    press("z", { ctrlKey: true });
    press("z", { ctrlKey: true });
    expect(lines()[0]).toStartWith("text:");
  });

  it("keeps the caret and what is typed when someone changes other blocks", async () => {
    const { saves, serve } = open([text("b1", "Mine"), text("b2", "Theirs")]);
    caretIn("b1");
    type(", longer");
    const drawn = block("b1");
    await serve([text("b0", "New"), text("b1", "Mine"), text("b2", "Theirs, changed")]);
    expect(lines()).toEqual(["text: New", "text: Mine, longer", "text: Theirs, changed"]);
    expect(block("b1")).toBe(drawn);
    expect(caret()).toEqual(["b1", "Mine, longer".length]);
    leave();
    expect(saves.map((save) => save.ops)).toEqual([[setText("b1", "Mine, longer")]]);
  });

  it("has nothing to undo once someone's change is shown", async () => {
    const { serve } = open([text("b1", "Mine"), text("b2", "Theirs")]);
    caretIn("b1");
    type(", longer");
    await serve([text("b1", "Mine"), text("b2", "Theirs, changed"), text("b3", "Added")]);
    press("z", { ctrlKey: true });
    expect(lines()).toEqual(["text: Mine, longer", "text: Theirs, changed", "text: Added"]);
  });

  it("lets typing win over someone's change to the same block, and shows it otherwise", async () => {
    const { saves, serve, answer } = open([text("b1", "Start")]);
    caretIn("b1");
    type(" mine");
    await serve([text("b1", "Their words")]);
    expect(lines()).toEqual(["text: Start mine"]);
    leave();
    expect(saves.map((save) => save.ops)).toEqual([[setText("b1", "Start mine")]]);
    await serve([text("b1", "Start mine")]);
    await answer(true);
    expect(lines()).toEqual(["text: Start mine"]);

    await serve([text("b1", "Their later words")]);
    expect(lines()).toEqual(["text: Their later words"]);
    leave();
    expect(saves).toHaveLength(1);
  });

  it("keeps typing when someone turns its block into a heading", async () => {
    const { saves, serve } = open([text("b1", "Start")]);
    caretIn("b1");
    type(" mine");
    await serve([{ id: "b1", type: "heading", level: 2, text: "Start" }]);
    expect(lines()).toEqual(["heading: Start mine"]);
    leave();
    expect(saves.map((save) => save.ops)).toEqual([[setText("b1", "Start mine")]]);
  });

  it("keeps the words and the caret when their save fails, and saves them with the next", async () => {
    const { saves, answer } = open([text("b1", "Saved")]);
    caretIn("b1");
    type(" and more");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 700)));
    expect(saves).toHaveLength(1);
    await answer(false);
    expect(lines()).toEqual(["text: Saved and more"]);
    expect(caret()).toEqual(["b1", "Saved and more".length]);
    type(" still");
    leave();
    expect(saves.at(-1)?.ops).toEqual([setText("b1", "Saved and more still")]);
  });

  it("keeps a new block and what is typed in it when adding it fails", async () => {
    const { answer } = open([text("b1", "Saved")]);
    caretIn("b1");
    press("Enter");
    type("Second paragraph");
    await answer(false);
    expect(lines()).toEqual(["text: Saved", "text: Second paragraph"]);
  });

  it("puts a block back when changing its type is refused, even at once", async () => {
    const { answer } = open([text("b1", "")]);
    caretIn("b1");
    type("# ");
    expect(lines()).toEqual(["heading:"]);
    await answer(false);
    expect(lines()).toEqual(["text:"]);
    type("# ");
    expect(lines()).toEqual(["heading:"]);
    await answer(false);
    expect(lines()).toEqual(["text:"]);
  });

  it("puts a removed block back when the server refuses to remove it", async () => {
    const { saves, answer } = open([text("b1", "One"), { id: "b2", type: "divider" }]);
    caretIn("b1");
    press("Enter");
    await answer(true);
    act(() => {
      page().commands.clearContent(true);
    });
    expect(saves.at(-1)?.ops.some(({ op }) => op === "document.block.remove")).toBe(true);
    await answer(false);
    expect(lines()).toEqual(["text: One", "divider:"]);
  });

  it("keeps words typed after an edit the server refuses, and saves them", async () => {
    const { saves, answer } = open([text("b1", "Saved")]);
    caretIn("b1");
    type(", refused");
    leave();
    caretIn("b1");
    type(", then more");
    await answer(false);
    expect(lines()).toEqual(["text: Saved, refused, then more"]);
    leave();
    expect(saves.at(-1)?.ops).toEqual([setText("b1", "Saved, refused, then more")]);
  });

  it("draws arithmetic as typed, and still draws bold and italic", () => {
    const { saves } = open([
      text("b1", "2 * 3 * 4 ** 5 ** 6"),
      text("b2", "* 3 *"),
      text("b3", "**a b** *c*"),
    ]);
    expect(block("b1").firstElementChild?.innerHTML).toBe("2 * 3 * 4 ** 5 ** 6");
    expect(block("b2").firstElementChild?.innerHTML).toBe("* 3 *");
    expect(block("b3").firstElementChild?.innerHTML).toBe("<strong>a b</strong> <em>c</em>");
    caretIn("b1");
    leave();
    expect(saves).toEqual([]);
  });

  it("keeps the space at the edge of a selection outside its bold", () => {
    const { saves } = open([text("b1", "one two")]);
    caretIn("b1");
    act(() => {
      page().commands.setTextSelection({ from: 1, to: 5 });
    });
    press("b", { ctrlKey: true });
    leave();
    expect(saves[0]?.ops).toEqual([setText("b1", "**one** two")]);
  });

  it("puts a joined block back once when the server refuses the join", async () => {
    const { answer } = open([text("a", "One"), text("b", "Two")]);
    caretIn("b", 0);
    press("Backspace");
    act(() => {
      page().commands.joinBackward();
    });
    expect(lines()).toEqual(["text: OneTwo"]);
    await answer(false);
    expect(lines()).toEqual(["text: One", "text: Two"]);
  });

  it("keeps both blocks when two people add one at once", async () => {
    const { serve, saves } = open([text("a", "One")]);
    caretIn("a");
    press("Enter");
    type("Mine");
    const [op] = saves[0]?.ops ?? [];
    const id = op?.op === "document.block.add" ? op.block.id : "";
    expect(id).not.toBe("b2");
    await act(async () => {
      saves[0]?.settle(true);
      await Promise.resolve();
    });
    await serve([text("a", "One"), text(id, ""), text("b2", "Theirs")]);
    expect(lines()).toEqual(["text: One", "text: Mine", "text: Theirs"]);
  });

  it("saves the other words when the server refuses one block's", async () => {
    const { saves, settle } = open([text("a", "One"), text("b", "Two")]);
    caretIn("a");
    type("!");
    caretIn("b");
    type("?");
    leave();
    expect(saves[0]?.ops).toHaveLength(2);
    await settle(0, false);
    await settle(1, false);
    await settle(2, true);
    expect(saves.slice(1).map((save) => save.ops)).toEqual([
      [setText("a", "One!")],
      [setText("b", "Two?")],
    ]);
    expect(saves).toHaveLength(3);
    expect(lines()).toEqual(["text: One!", "text: Two?"]);
  });

  it("never sends older words after newer ones when a save is refused", async () => {
    const { saves, settle, serve } = open([text("a", "One"), text("b", "Two")]);
    caretIn("a");
    type("!");
    caretIn("b");
    type("?");
    leave();
    caretIn("b");
    type(" and more");
    leave();
    await settle(0, false);
    await settle(1, true);
    await serve([text("a", "One!"), text("b", "Two")]);
    await settle(2, true);
    await serve([text("a", "One!"), text("b", "Two? and more")]);
    expect(saves.slice(1).map((save) => save.ops)).toEqual([
      [setText("a", "One!")],
      [setText("b", "Two? and more")],
    ]);
    expect(lines()).toEqual(["text: One!", "text: Two? and more"]);
  });

  it("keeps words typed just before a removal the server refuses", async () => {
    const { saves, settle } = open([text("a", "One"), { id: "d", type: "divider" }]);
    caretIn("a");
    type(" typed");
    act(() => {
      page().view.dispatch(removeBlock(page().state, "d"));
    });
    await settle(0, false);
    expect(lines()).toEqual(["text: One typed", "divider:"]);
    expect(saves.at(-1)?.ops).toEqual([setText("a", "One typed")]);
  });

  it("keeps words typed while a removal waits for another save", async () => {
    const { saves, settle, serve } = open([text("a", "One"), text("b", "Two"), text("c", "Three")]);
    caretIn("a");
    type("!");
    leave();
    act(() => {
      page().view.dispatch(removeBlock(page().state, "c"));
    });
    caretIn("b");
    type(" typed");
    await serve([text("a", "One!"), text("b", "Two"), text("c", "Three")]);
    await settle(0, true);
    await settle(1, false);
    expect(lines()).toEqual(["text: One!", "text: Two typed", "text: Three"]);
    expect(saves.at(-1)?.ops).toEqual([setText("b", "Two typed")]);
  });

  it("keeps the server's words when it refuses a split and then a join", async () => {
    const { saves, settle } = open([text("b", "B words"), text("c", "C")]);
    caretIn("b", 2);
    press("Enter");
    caretIn("c", 0);
    press("Backspace");
    expect(saves).toHaveLength(1);
    await settle(0, false);
    await settle(1, false);
    expect(lines().join(" ")).toContain("words");
    expect(lines().at(-1)).toBe("text: C");
  });

  it("keeps only the new words of a refused join", async () => {
    const { saves, settle } = open([text("b", "B"), text("c", "C")]);
    caretIn("c", 0);
    press("Backspace");
    caretIn("b");
    type(" more");
    await settle(0, false);
    expect(lines()).toEqual(["text: B more", "text: C"]);
    expect(saves.at(-1)?.ops).toEqual([setText("b", "B more")]);
  });

  it("keeps unsaved words and paragraphs when every save is refused", async () => {
    const { saves, settle } = open([text("a", "One"), { id: "d", type: "divider" }]);
    caretIn("a");
    type(" typed");
    press("Enter");
    type("New");
    act(() => {
      page().view.dispatch(removeBlock(page().state, "d"));
    });
    for (let index = 0; index < saves.length; index += 1) {
      await settle(index, false);
    }
    expect(lines()).toEqual(["text: One typed", "text: New", "divider:"]);
  });

  it("never cuts words from the server when it refuses the block a split made", async () => {
    const { saves, settle } = open([text("a", "One Two")]);
    caretIn("a", 4);
    press("Enter");
    await settle(0, false);
    expect(saves).toHaveLength(1);
    expect(lines()).toEqual(["text: One", "text: Two"]);
  });

  it("adds no block past the most a page may have", () => {
    const full = Array.from({ length: 200 }, (_, index) => text(`t${String(index)}`, "x"));
    const { saves } = open(full);
    caretIn("t0");
    press("Enter");
    expect(lines()).toHaveLength(200);
    expect(saves).toEqual([]);
  });

  it("offers no undo for a chart that someone else removed", async () => {
    const chart: DocumentBlock = {
      id: "c",
      type: "component",
      component: { id: "kpi", type: "kpi", dataset: "totals", field: "sales.net_revenue" },
    };
    const { serve } = open([text("a", "One"), chart]);
    await serve([text("a", "One")]);
    expect(lines()).toEqual(["text: One"]);
    expect(screen.queryByText("Component removed")).toBeNull();
  });

  it("never undoes someone's later change to a block that was moved", async () => {
    const { serve, answer } = open([text("a", "One"), text("b", "Two")]);
    act(() => {
      page().view.dispatch(moveBlock(page().state, "a", 1));
    });
    await serve([text("b", "Two"), text("a", "One, by them")]);
    await answer(true);
    press("z", { ctrlKey: true });
    expect(lines()).toEqual(["text: Two", "text: One, by them"]);
  });

  it("keeps both people's words when they start in the same empty document", async () => {
    const { saves, serve, settle } = open([]);
    caretIn(caret()[0]);
    type("Mine");
    const [op] = saves[0]?.ops ?? [];
    const id = op?.op === "document.block.add" ? op.block.id : "";
    // Their page opened on a blank paragraph too, so the two must never share an ID.
    expect(id).not.toBe("b1");
    await settle(0, true);
    await serve([text(id, "M"), text("theirs", "Theirs")]);
    expect(lines()).toEqual(["text: Mine", "text: Theirs"]);
    expect(caret()).toEqual([id, "Mine".length]);
  });

  it("keeps the caret out of the first block someone else adds to an empty document", async () => {
    const { saves, serve } = open([]);
    const [id] = caret();
    caretIn(id);
    await serve([text("theirs", "Theirs")]);
    expect(lines()).toEqual(["text: Theirs", "text:"]);
    expect(caret()).toEqual([id, 0]);
    await serve([text("theirs", "Theirs, longer"), text("more", "More")]);
    expect(lines()).toEqual(["text: Theirs, longer", "text: More", "text:"]);
    // The line to write on is nothing to save until there are words in it.
    leave();
    expect(saves).toEqual([]);
    caretIn(id);
    type("M");
    expect(saves.map((save) => save.ops)).toEqual([
      [{ op: "document.block.add", position: 2, block: text(id, "M") }],
    ]);
  });

  it("keeps a menu open on the blank paragraph when someone else adds the first block", async () => {
    const { serve } = open([]);
    const [id] = caret();
    caretIn(id);
    press("/");
    expect(screen.getByRole("listbox")).toBeDefined();
    await serve([text("theirs", "Theirs")]);
    fireEvent.click(screen.getByRole("option", { name: /Bulleted list/ }));
    type("Mine");
    expect(lines()).toEqual(["text: Theirs", "bullet: Mine"]);
  });

  it("keeps words in a joined block that was edited before the join is refused", async () => {
    const { settle } = open([text("a", "One"), text("b", "Two")]);
    caretIn("b", 0);
    press("Backspace");
    caretIn("a", 3);
    type(", ");
    caretIn("a");
    press("Enter");
    type("Two more");
    await settle(0, false);
    expect(lines()).toEqual(["text: One,", "text: Two more", "text: Two"]);
  });

  it("saves nothing for the blank paragraph an empty document opens on", async () => {
    const { saves, serve, close } = open([]);
    caretIn(caret()[0]);
    leave();
    await serve([]);
    close();
    expect(saves).toEqual([]);
  });

  it("leaves no block in a document that is cleared", async () => {
    const { saves, serve, settle } = open([text("a", "One"), text("b", "Two")]);
    act(() => {
      page().commands.clearContent(true);
    });
    expect(saves[0]?.ops.map(({ op }) => op)).toEqual([
      "document.block.remove",
      "document.block.remove",
    ]);
    await settle(0, true);
    await serve([]);
    expect(lines()).toEqual(["text:"]);
    caretIn(caret()[0]);
    type("New");
    expect(saves[1]?.ops.map(({ op }) => op)).toEqual(["document.block.add"]);
  });

  it("shows joined words once when they were split again before the join was refused", async () => {
    const { saves, settle } = open([text("a", "One"), text("b", "Two")]);
    caretIn("b", 0);
    press("Backspace");
    caretIn("a", 3);
    press("Enter");
    caretIn(caret()[0]);
    type(" more");
    await settle(0, false);
    expect(lines()).toEqual(["text: One", "text: Two more"]);
    expect(caret()).toEqual(["b", "Two more".length]);
    expect(saves.at(-1)?.ops).toEqual([setText("b", "Two more")]);
  });

  it("loses no words when joined words were split elsewhere before the join was refused", async () => {
    const { settle } = open([text("a", "One"), text("b", "Two")]);
    caretIn("b", 0);
    press("Backspace");
    caretIn("a", 4);
    press("Enter");
    await settle(0, false);
    expect(lines()).toEqual(["text: OneT", "text: wo"]);
  });

  it("keeps joined words when a paragraph is added below them before the join is refused", async () => {
    const { settle } = open([text("a", "One"), text("b", "Two")]);
    caretIn("b", 0);
    press("Backspace");
    caretIn("a");
    press("Enter");
    type("New");
    await settle(0, false);
    expect(lines()).toEqual(["text: One", "text: New", "text: Two"]);
  });

  it("puts back a removed block whose words the split block above also has", async () => {
    const { settle } = open([text("a", "Sales rose a lot"), text("b", "a")]);
    act(() => {
      page().view.dispatch(removeBlock(page().state, "b"));
    });
    caretIn("a", "Sales rose".length);
    press("Enter");
    await settle(0, false);
    expect(lines()).toEqual(["text: Sales rose", "text:  a lot", "text: a"]);
  });

  it("puts a joined heading back as a heading when it was split again", async () => {
    const { settle } = open([
      text("a", "One"),
      { id: "b", type: "heading", level: 2, text: "Two" },
    ]);
    caretIn("b", 0);
    act(() => {
      page().commands.joinBackward();
    });
    expect(lines()).toEqual(["text: OneTwo"]);
    caretIn("a", 3);
    press("Enter");
    await settle(0, false);
    expect(lines()).toEqual(["text: One", "heading: Two"]);
  });

  it("keeps and saves words typed in a block that someone else removed", async () => {
    const { saves, serve, settle } = open([text("a", "One"), text("b", "Two")]);
    caretIn("b");
    type(" typed");
    await serve([text("a", "One")]);
    expect(lines()).toEqual(["text: One", "text: Two typed"]);
    expect(caret()).toEqual(["b", "Two typed".length]);
    leave();
    await settle(0, true);
    expect(saves.map((save) => save.ops)).toEqual([
      [{ op: "document.block.add", position: 1, block: text("b", "Two typed") }],
    ]);
  });

  it("keeps words typed in a block whose removal the page hears of from a refused save", async () => {
    const { saves, serve, settle } = open([text("a", "One"), text("b", "Two")]);
    caretIn("b");
    type(" typed");
    leave();
    await settle(0, false);
    await serve([text("a", "One")]);
    expect(lines()).toEqual(["text: One", "text: Two typed"]);
    leave();
    expect(saves.at(-1)?.ops).toEqual([
      { op: "document.block.add", position: 1, block: text("b", "Two typed") },
    ]);
  });

  it("saves words typed just before the page closes", () => {
    const { saves, close } = open([text("a", "One")]);
    caretIn("a");
    type(" more");
    close();
    expect(saves.map((save) => save.ops)).toEqual([[setText("a", "One more")]]);
  });
});
