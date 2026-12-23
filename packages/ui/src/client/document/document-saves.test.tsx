// Tests for typing in a document while saves, refusals, and other people's edits come back.
import type { App, AppOp, DocumentBlock } from "@dipper/core/browser";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "bun:test";
import { sampleApi } from "../../../stories/sample.ts";
import { THEME } from "../../../test/client/fake-api.ts";
import { AppView } from "../app-view/app-view.tsx";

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
  const page = (blocks: readonly DocumentBlock[]) => {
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
  const { rerender } = render(page(start));
  return {
    saves,
    /** Shows the server's blocks, as a save or a read of the draft brings them. */
    serve: (blocks: readonly DocumentBlock[]) => {
      rerender(page(blocks));
    },
    answer: async (saved: boolean) => {
      await act(async () => {
        saves.at(-1)?.settle(saved);
        await Promise.resolve();
      });
    },
  };
}

function field(index = 0): HTMLElement {
  const found = screen.getAllByRole("textbox")[index];
  if (found === undefined) {
    throw new Error(`There is no field ${String(index)}`);
  }
  return found;
}

/** Types into a field and leaves the caret at the end, before the save timer runs. */
function type(box: HTMLElement, words: string): void {
  box.focus();
  box.textContent = words;
  window.getSelection()?.collapse(box.firstChild, words.length);
  fireEvent.input(box);
}

const setText = (id: string, words: string): AppOp => ({
  op: "document.block.update",
  id,
  set: { text: words },
});

describe("typing in a document while the server answers", () => {
  it("keeps a title typed before the heading's own save returns, and its undo", async () => {
    const { saves, serve, answer } = open([text("b1", "")]);
    type(field(), "# ");
    const heading = field();
    type(heading, "March review");
    // Core writes a changed block's fields in its own order.
    serve([{ id: "b1", type: "heading", text: "", level: 1 }]);
    await answer(true);
    expect(field()).toBe(heading);
    expect(heading.textContent).toBe("March review");
    fireEvent.blur(heading);
    expect(saves.at(-1)?.ops).toEqual([setText("b1", "March review")]);

    serve([{ id: "b1", type: "heading", text: "March review", level: 1 }]);
    await answer(true);
    fireEvent.keyDown(field(), { key: "z", metaKey: true });
    fireEvent.keyDown(field(), { key: "z", metaKey: true });
    expect(field().tagName).toBe("DIV");
  });

  it("keeps the field, focus, and caret when someone changes another block", () => {
    const { saves, serve } = open([text("b1", "Mine"), text("b2", "Theirs")]);
    const box = field();
    type(box, "Mine, longer");
    serve([text("b1", "Mine"), text("b2", "Theirs, changed"), text("b3", "Added")]);
    expect(screen.getAllByRole("textbox").map((el) => el.textContent)).toEqual([
      "Mine, longer",
      "Theirs, changed",
      "Added",
    ]);
    expect(document.activeElement).toBe(box);
    expect(window.getSelection()?.anchorNode).toBe(box.firstChild);
    expect(window.getSelection()?.anchorOffset).toBe("Mine, longer".length);
    fireEvent.blur(box);
    expect(saves.map((save) => save.ops)).toEqual([[setText("b1", "Mine, longer")]]);
  });

  it("lets typing win over someone's change to the same block, and shows it otherwise", async () => {
    const { saves, serve, answer } = open([text("b1", "Start")]);
    const box = field();
    type(box, "My words");
    serve([text("b1", "Their words")]);
    expect(field()).toBe(box);
    expect(box.textContent).toBe("My words");
    fireEvent.blur(box);
    expect(saves.map((save) => save.ops)).toEqual([[setText("b1", "My words")]]);
    serve([text("b1", "My words")]);
    await answer(true);
    expect(field().textContent).toBe("My words");

    serve([text("b1", "Their later words")]);
    expect(field().textContent).toBe("Their later words");
    fireEvent.blur(field());
    expect(saves).toHaveLength(1);
  });

  it("keeps typing when someone turns its block into a heading", async () => {
    const { saves, serve } = open([text("b1", "Start")]);
    type(field(), "My words");
    serve([{ id: "b1", type: "heading", level: 2, text: "Start" }]);
    await act(async () => Promise.resolve());
    expect(saves.map((save) => save.ops)).toEqual([[setText("b1", "My words")]]);
    expect(field().tagName).toBe("H2");
    expect(field().textContent).toBe("My words");
  });

  it("keeps the words and the caret when their save fails, and saves them with the next", async () => {
    const { saves, answer } = open([text("b1", "Saved")]);
    const box = field();
    type(box, "Saved and more");
    fireEvent.input(box);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 700)));
    expect(saves).toHaveLength(1);
    await answer(false);
    expect(field()).toBe(box);
    expect(document.activeElement).toBe(box);
    expect(box.textContent).toBe("Saved and more");
    type(box, "Saved and more still");
    fireEvent.blur(box);
    expect(saves.at(-1)?.ops).toEqual([setText("b1", "Saved and more still")]);
  });

  it("keeps a new block and what is typed in it when adding it fails", async () => {
    const { answer } = open([text("b1", "Saved")]);
    fireEvent.keyDown(field(), { key: "Enter" });
    type(field(1), "Second paragraph");
    await answer(false);
    expect(field(1).textContent).toBe("Second paragraph");
  });

  it("puts a block back when changing its type is refused, even at once", async () => {
    const { saves, answer } = open([text("b1", "")]);
    await act(async () => {
      type(field(), "# ");
      saves[0]?.settle(false);
      await Promise.resolve();
    });
    expect(field().tagName).toBe("DIV");
    type(field(), "# ");
    expect(field().tagName).toBe("H1");
    await answer(false);
    expect(field().tagName).toBe("DIV");
  });

  it("keeps words typed after an edit the server refuses, and saves them", async () => {
    const { saves, answer } = open([text("b1", "Saved")]);
    const box = field();
    type(box, "Refused");
    fireEvent.blur(box);
    type(box, "Refused, then more");
    await answer(false);
    expect(field()).toBe(box);
    expect(box.textContent).toBe("Refused, then more");
    fireEvent.blur(box);
    expect(saves.at(-1)?.ops).toEqual([setText("b1", "Refused, then more")]);
  });

  it("draws arithmetic as typed, and still draws bold and italic", () => {
    const { saves } = open([
      text("b1", "2 * 3 * 4 ** 5 ** 6"),
      text("b2", "* 3 *"),
      text("b3", "**a b** *c*"),
    ]);
    expect(field(0).innerHTML).toBe("2 * 3 * 4 ** 5 ** 6");
    expect(field(1).innerHTML).toBe("* 3 *");
    expect(field(2).innerHTML).toBe("<strong>a b</strong> <em>c</em>");
    [0, 1, 2].forEach((index) => fireEvent.blur(field(index)));
    expect(saves).toEqual([]);
  });

  it("keeps the space at the edge of a selection outside its bold", () => {
    const { saves } = open([text("b1", "one two")]);
    const box = field();
    box.focus();
    const words = box.firstChild;
    if (words === null) {
      throw new Error("The field is empty");
    }
    window.getSelection()?.setBaseAndExtent(words, 0, words, 4);
    fireEvent.keyDown(box, { key: "b", ctrlKey: true, metaKey: true });
    expect(saves[0]?.ops).toEqual([
      { op: "document.block.update", id: "b1", set: { text: "**one** two" } },
    ]);
  });
});
