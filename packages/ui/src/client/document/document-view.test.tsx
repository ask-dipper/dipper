// Tests for DocumentView inside AppView: Reader, Notebook, Present, slash menu, block actions,
// and keyboard writing behavior.
import type { DocumentFocus } from "@dipper/agent/browser";
import type { App, AppOp, DocumentBlock, LiveApp } from "@dipper/core/browser";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { useDocumentActions } from "./use-document-actions.ts";
import { describe, expect, it, vi } from "bun:test";
import { sampleApi, WEEKLY_SALES } from "../../../stories/sample.ts";
import { THEME } from "../../../test/client/fake-api.ts";
import type { AppApi } from "../api.ts";
import { AppView } from "../app-view/app-view.tsx";
import { OpenAppProvider, openAppStore } from "../data/open-app.ts";
import { PageChatProvider, type Message, type PageChat } from "../page-chat.ts";

const DOC_APP: App = {
  ...WEEKLY_SALES,
  id: "march-review",
  title: "March business review",
  icon: "file-text",
  document: {
    blocks: [
      { id: "intro", type: "text", text: "Revenue rose in March." },
      { id: "h1", type: "heading", text: "Weekly trend" },
      {
        id: "chart_block",
        type: "component",
        component: {
          id: "rev_trend",
          type: "line",
          title: "Net revenue",
          dataset: "revenue_weekly",
          y: ["sales.net_revenue"],
        },
        aside: "East led the gain.",
      },
      { id: "sep", type: "divider" },
      { id: "h2", type: "heading", text: "Next steps" },
      { id: "closing", type: "text", text: "Confirm wholesale reorder timing." },
    ],
  },
  layout: [],
};

const BLANK_DOC: App = {
  id: "untitled",
  title: "Untitled",
  icon: "file-text",
  document: {
    blocks: [{ id: "b1", type: "text", text: "" }],
  },
  layout: [],
};

function show(
  app: App,
  edit?: (op: AppOp) => Promise<void>,
  extra?: { readonly api?: AppApi; readonly editBatch?: (ops: readonly AppOp[]) => Promise<void> },
): void {
  render(
    <AppView
      app={app}
      theme={THEME}
      weekStart="monday"
      timezone="America/New_York"
      api={extra?.api ?? sampleApi()}
      onInputsChange={() => undefined}
      edit={edit}
      editBatch={extra?.editBatch}
      canEdit={edit !== undefined}
    />,
  );
}

describe("DocumentView", () => {
  it("opens in Reader mode without edit handles and switches to Present mode with slides", () => {
    show(DOC_APP);
    expect(screen.getByText("Revenue rose in March.")).toBeDefined();
    expect(screen.getByRole("navigation", { name: "Document outline" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Insert block" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Notebook" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Present" }));
    expect(screen.getByText(/1 \/ 3/)).toBeDefined();
    expect(screen.getByText("Revenue rose in March.")).toBeDefined();
    expect(screen.queryByText("Confirm wholesale reorder timing.")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText(/2 \/ 3/)).toBeDefined();

    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByText(/3 \/ 3/)).toBeDefined();
    expect(screen.getByText("Confirm wholesale reorder timing.")).toBeDefined();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByRole("navigation", { name: "Document outline" })).toBeDefined();
  });

  it("edits text on blur, inserts blocks via the + menu, and supports block actions", () => {
    const edit = vi.fn(async () => Promise.resolve());
    show(DOC_APP, edit);

    // Notebook mode is active by default when edit is provided.
    expect(screen.getByRole("button", { name: "Notebook" }).getAttribute("aria-pressed")).toBe(
      "true",
    );

    // Blur a modified paragraph commits document.block.update.
    const boxes = screen.getAllByRole("textbox");
    const first = boxes[0];
    expect(first).toBeDefined();
    if (first !== undefined) {
      first.textContent = "Updated intro text.";
      fireEvent.blur(first);
    }
    expect(edit).toHaveBeenCalledWith({
      op: "document.block.update",
      id: "intro",
      set: { text: "Updated intro text." },
    });

    // Insert a heading via the + button on the first block.
    const plusButtons = screen.getAllByRole("button", { name: "Insert block" });
    const firstPlus = plusButtons[0];
    expect(firstPlus).toBeDefined();
    if (firstPlus !== undefined) {
      fireEvent.click(firstPlus);
    }
    fireEvent.click(screen.getByRole("option", { name: /Heading 2/ }));
    expect(edit).toHaveBeenCalledWith({
      op: "document.block.add",
      position: 1,
      block: { id: "b7", type: "heading", level: 2, text: "" },
    });

    // Block actions: remove commentary on the component block.
    const handles = screen.getAllByRole("button", { name: "Block actions" });
    // After inserting b7 at index 1, chart_block is at index 3.
    const chartHandle = handles[3];
    expect(chartHandle).toBeDefined();
    if (chartHandle !== undefined) {
      fireEvent.click(chartHandle);
    }
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove commentary" }));
    expect(edit).toHaveBeenCalledWith({
      op: "document.block.update",
      id: "chart_block",
      set: { aside: null },
    });
  });

  it("shows the placeholder only on a single blank paragraph and leaves new Enter rows blank", () => {
    const edit = vi.fn(async () => Promise.resolve());
    show(BLANK_DOC, edit);

    const first = screen.getByRole("textbox");
    expect(first.getAttribute("data-placeholder")).toBe(
      "Write something, / for blocks, @ for metrics",
    );

    // Insert a second paragraph via + menu -> neither row repeats the blank-doc placeholder.
    fireEvent.click(screen.getByRole("button", { name: "Insert block" }));
    fireEvent.click(screen.getByRole("option", { name: "Text" }));
    const boxes = screen.getAllByRole("textbox");
    expect(boxes.length).toBe(1); // replaced the empty first text block

    // Now type into it and add a second text block.
    const box = boxes[0];
    if (box !== undefined) {
      box.textContent = "First line";
      fireEvent.blur(box);
    }
    fireEvent.click(screen.getByRole("button", { name: "Insert block" }));
    fireEvent.click(screen.getByRole("option", { name: "Text" }));
    const after = screen.getAllByRole("textbox");
    expect(after.length).toBe(2);
    expect(after[1]?.getAttribute("data-placeholder")).toBe("");
  });

  it("turns Notion markdown prefixes into headings, lists, and dividers", () => {
    const edit = vi.fn(async () => Promise.resolve());
    const editBatch = vi.fn(async () => Promise.resolve());
    show(BLANK_DOC, edit, { editBatch });

    const box = screen.getByRole("textbox");
    box.textContent = "# March summary";
    fireEvent.input(box);
    expect(editBatch).toHaveBeenCalledWith([
      {
        op: "document.block.update",
        id: "b1",
        set: { type: "heading", level: 1, text: "March summary" },
      },
    ]);
    const heading = screen.getByRole("textbox", { name: "Heading 1" });
    expect(heading.tagName).toBe("H1");
    expect(heading.textContent).toBe("March summary");

    // Backspace at the start of a heading unwraps it back to plain text.
    const range = document.createRange();
    range.setStart(heading.firstChild ?? heading, 0);
    range.collapse(true);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    fireEvent.keyDown(heading, { key: "Backspace" });
    expect(editBatch).toHaveBeenCalledWith([
      {
        op: "document.block.update",
        id: "b1",
        set: { type: "text", level: null, text: "March summary" },
      },
    ]);

    // Typing `1. ` creates a numbered list item, and Enter continues numbering.
    const textBox = screen.getByRole("textbox");
    textBox.textContent = "1. First item";
    fireEvent.input(textBox);
    expect(editBatch).toHaveBeenCalledWith([
      {
        op: "document.block.update",
        id: "b1",
        set: { type: "numbered", text: "First item" },
      },
    ]);
    const numbered = screen.getByRole("textbox", { name: "Numbered list item" });
    const endRange = document.createRange();
    endRange.selectNodeContents(numbered);
    endRange.collapse(false);
    sel?.removeAllRanges();
    sel?.addRange(endRange);
    fireEvent.keyDown(numbered, { key: "Enter" });
    expect(editBatch).toHaveBeenCalledWith([
      {
        op: "document.block.add",
        position: 1,
        block: { id: "b2", type: "numbered", text: "" },
      },
    ]);
    expect(screen.getByText("1.")).toBeDefined();
    expect(screen.getByText("2.")).toBeDefined();

    // Pressing Enter on an empty numbered item exits the list back to plain text.
    const secondItem = screen.getAllByRole("textbox", { name: "Numbered list item" })[1];
    expect(secondItem).toBeDefined();
    if (secondItem !== undefined) {
      const emptyRange = document.createRange();
      emptyRange.setStart(secondItem, 0);
      emptyRange.collapse(true);
      sel?.removeAllRanges();
      sel?.addRange(emptyRange);
      fireEvent.keyDown(secondItem, { key: "Enter" });
    }
    expect(editBatch).toHaveBeenCalledWith([
      {
        op: "document.block.update",
        id: "b2",
        set: { type: "text", text: "" },
      },
    ]);

    // Typing `---` in that plain text row converts it to a divider and adds a fresh text block.
    const plain = screen.getAllByRole("textbox")[1];
    expect(plain).toBeDefined();
    if (plain !== undefined) {
      plain.textContent = "---";
      fireEvent.input(plain);
    }
    expect(editBatch).toHaveBeenCalledWith([
      {
        op: "document.block.update",
        id: "b2",
        set: { type: "divider", text: null },
      },
      {
        op: "document.block.add",
        position: 2,
        block: { id: "b3", type: "text", text: "" },
      },
    ]);
  });

  it("formats inline **bold**, *italic*, and `code` live while typing", () => {
    const edit = vi.fn(async () => Promise.resolve());
    show(BLANK_DOC, edit);

    const box = screen.getByRole("textbox");
    const textNode = document.createTextNode("Revenue is **strong**");
    box.replaceChildren(textNode);
    const range = document.createRange();
    range.setStart(textNode, textNode.data.length);
    range.collapse(true);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);

    fireEvent.input(box);
    expect(box.querySelector("strong")?.textContent).toBe("strong");
    fireEvent.blur(box);
    expect(edit).toHaveBeenCalledWith({
      op: "document.block.update",
      id: "b1",
      set: { text: "Revenue is **strong**" },
    });
  });

  it("navigates vertically between editable blocks with ArrowUp and ArrowDown, skipping dividers", () => {
    const edit = vi.fn(async () => Promise.resolve());
    show(DOC_APP, edit);

    // Editable blocks in DOC_APP: intro (0), h1 (1), chart aside (2), h2 (3), closing (4).
    const boxes = screen
      .getAllByRole("textbox")
      .filter((el) => el.classList.contains("doc-writing"));
    expect(boxes.length).toBe(5);
    const intro = boxes[0];
    const h1 = boxes[1];
    const aside = boxes[2];
    const h2 = boxes[3];
    if (intro === undefined || h1 === undefined || aside === undefined || h2 === undefined) {
      throw new Error("Expected editable blocks");
    }

    const focusAtStart = (el: HTMLElement): void => {
      el.focus();
      const range = document.createRange();
      range.setStart(el.firstChild ?? el, 0);
      range.collapse(true);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    };

    focusAtStart(intro);
    fireEvent.keyDown(intro, { key: "ArrowDown" });
    expect(document.activeElement).toBe(h1);

    // Move down from aside across the divider into h2.
    focusAtStart(aside);
    fireEvent.keyDown(aside, { key: "ArrowDown" });
    expect(document.activeElement).toBe(h2);

    // Move back up from h2 across the divider into aside.
    fireEvent.keyDown(h2, { key: "ArrowUp" });
    expect(document.activeElement).toBe(aside);
  });

  it("browses another app and copies a component with its datasets into the document", async () => {
    const edit = vi.fn<(op: AppOp) => Promise<void>>(async () => Promise.resolve());
    const editBatch = vi.fn<(ops: readonly AppOp[]) => Promise<void>>(async () =>
      Promise.resolve(),
    );
    const can = {
      edit: true,
      setVisibility: false,
      setOwner: false,
      lock: false,
      archive: false,
      restore: false,
    };
    const liveWeekly: LiveApp = {
      ...WEEKLY_SALES,
      can,
    };
    const api: AppApi = {
      ...sampleApi(),
      listApps: async () =>
        Promise.resolve([
          {
            id: WEEKLY_SALES.id,
            title: WEEKLY_SALES.title,
            owner: "maya@acme.com",
            visibility: "workspace",
            groups: [],
            components: ["Weekly net revenue"],
            createdAt: "2026-01-01T00:00:00Z",
            updatedAt: "2026-01-01T00:00:00Z",
            locked: false,
            can,
          },
        ]),
      getApp: async () => Promise.resolve(liveWeekly),
    };

    show(BLANK_DOC, edit, { api, editBatch });

    // Open slash menu via + button and pick "From another app".
    fireEvent.click(screen.getByRole("button", { name: "Insert block" }));
    fireEvent.click(screen.getByRole("option", { name: "From another app" }));

    // Search for a chart from Weekly sales and insert it.
    const search = await screen.findByLabelText("Search charts, tables, KPIs, or apps");
    await waitFor(() => {
      expect(screen.getAllByRole("option").length).toBeGreaterThan(0);
    });
    fireEvent.change(search, { target: { value: "Weekly sales" } });
    fireEvent.click(screen.getByRole("button", { name: "Insert into document" }));

    expect(editBatch).toHaveBeenCalledTimes(1);
    const ops = editBatch.mock.calls[0]?.[0] ?? [];
    expect(ops.some((op) => op.op === "dataset.add")).toBe(true);
    expect(ops.some((op) => op.op === "document.block.add")).toBe(true);
    expect(ops.some((op) => op.op === "document.block.remove")).toBe(true);
  });

  it("opens component hand-edit formatting from the block actions menu", () => {
    const edit = vi.fn<(op: AppOp) => Promise<void>>(async () => Promise.resolve());
    show(DOC_APP, edit);

    // Block index 2 is chart_block ("Net revenue").
    const handles = screen.getAllByRole("button", { name: "Block actions" });
    const chartHandle = handles[2];
    expect(chartHandle).toBeDefined();
    if (chartHandle !== undefined) {
      fireEvent.click(chartHandle);
    }
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit formatting" }));
    expect(screen.getByRole("complementary", { name: "Edit Net revenue" })).toBeDefined();
  });

  it("does not save discarded typing when Undo remounts the paragraph", () => {
    const edit = vi.fn(async () => Promise.resolve());
    show(BLANK_DOC, edit);
    const box = screen.getByRole("textbox");
    box.textContent = "Temporary note";
    fireEvent.input(box);
    fireEvent.keyDown(box, { key: "z", ctrlKey: true });
    expect(screen.getByRole("textbox").textContent).toBe("");
    expect(edit).not.toHaveBeenCalled();
  });

  it("sends both halves of a split as one change", () => {
    const edit = vi.fn(async () => Promise.resolve());
    const editBatch = vi.fn(async () => Promise.resolve());
    const serverBlocks: DocumentBlock[] = [{ id: "b1", type: "text", text: "left right" }];
    const { result } = renderHook(() =>
      useDocumentActions({
        app: BLANK_DOC,
        uid: "split",
        serverBlocks,
        edit,
        editBatch,
        ask: undefined,
      }),
    );
    act(() => {
      result.current.splitEnter(0, "left ", "right");
    });
    expect(edit).not.toHaveBeenCalled();
    expect(editBatch).toHaveBeenCalledWith([
      { op: "document.block.update", id: "b1", set: { text: "left " } },
      { op: "document.block.add", position: 1, block: { id: "b2", type: "text", text: "right" } },
    ]);
  });

  it("restores both halves and resets history when the server refuses a split", async () => {
    const serverBlocks: DocumentBlock[] = [{ id: "b1", type: "text", text: "left right" }];
    const { result } = renderHook(() =>
      useDocumentActions({
        app: BLANK_DOC,
        uid: "refused",
        serverBlocks,
        edit: undefined,
        editBatch: async () => Promise.resolve(false as const),
        ask: undefined,
      }),
    );
    await act(async () => {
      result.current.splitEnter(0, "left ", "right");
      await Promise.resolve();
    });
    expect(result.current.blocks).toEqual(serverBlocks);
    expect(result.current.undo()).toBe(false);
  });

  it("clears, undoes and redoes a full document within the edit batch limit", () => {
    const serverBlocks = Array.from({ length: 200 }, (_, i): DocumentBlock => ({
      id: `b${String(i + 1)}`,
      type: "text",
      text: String(i),
    }));
    const editBatch = vi.fn<(ops: readonly AppOp[]) => Promise<void>>(async () =>
      Promise.resolve(),
    );
    const { result } = renderHook(() =>
      useDocumentActions({
        app: BLANK_DOC,
        uid: "full",
        serverBlocks,
        edit: undefined,
        editBatch,
        ask: undefined,
      }),
    );
    act(() => {
      result.current.clearAll();
    });
    expect(result.current.blocks).toHaveLength(1);
    act(() => {
      result.current.undo();
    });
    expect(result.current.blocks).toEqual(serverBlocks);
    act(() => {
      result.current.redo();
    });
    expect(editBatch).toHaveBeenCalledTimes(3);
    for (const [ops] of editBatch.mock.calls) {
      expect(ops).toHaveLength(1);
      expect(ops[0]?.op).toBe("document.block.replace");
    }
  });

  it("releases document selection when focus moves to another control", () => {
    const editBatch = vi.fn(async () => Promise.resolve());
    show(DOC_APP, async () => Promise.resolve(), { editBatch });
    const intro = screen.getAllByRole("textbox")[0];
    if (intro === undefined) {
      throw new Error("Missing paragraph");
    }
    intro.focus();
    window.getSelection()?.collapse(intro, 0);
    fireEvent.keyDown(intro, { key: "a", ctrlKey: true });
    fireEvent.keyDown(intro, { key: "a", ctrlKey: true });
    const paper = screen.getByRole("article");
    expect(paper.getAttribute("data-all-selected")).toBe("true");
    const outside = render(<input aria-label="Search elsewhere" />).getByLabelText(
      "Search elsewhere",
    );
    act(() => {
      outside.focus();
    });
    expect(fireEvent.keyDown(outside, { key: "Backspace" })).toBe(true);
    expect(fireEvent.cut(outside)).toBe(true);
    expect(paper.getAttribute("data-all-selected")).toBeNull();
    expect(editBatch).not.toHaveBeenCalled();
  });

  it("progressively selects the current block then all blocks on Cmd/Ctrl+A", () => {
    const edit = vi.fn<(op: AppOp) => Promise<void>>(async () => Promise.resolve());
    const editBatch = vi.fn<(ops: readonly AppOp[]) => Promise<void>>(async () =>
      Promise.resolve(),
    );
    show(DOC_APP, edit, { editBatch });

    const intro = screen.getAllByRole("textbox").find((el) => el.classList.contains("doc-writing"));
    expect(intro).toBeDefined();
    if (intro === undefined) {
      return;
    }

    // Put collapsed caret inside the first paragraph.
    intro.focus();
    const range = document.createRange();
    range.setStart(intro.firstChild ?? intro, 0);
    range.collapse(true);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);

    // 1st Cmd+A selects the entire current block (not the whole document yet).
    fireEvent.keyDown(intro, { key: "a", metaKey: true });
    expect(window.getSelection()?.toString()).toBe("Revenue rose in March.");
    expect(screen.getByRole("article").getAttribute("data-all-selected")).toBeNull();

    // 2nd Cmd+A escalates to selecting every block in the document.
    fireEvent.keyDown(intro, { key: "a", metaKey: true });
    expect(screen.getByRole("article").getAttribute("data-all-selected")).toBe("true");

    // Backspace clears all blocks atomically to a single blank paragraph.
    fireEvent.keyDown(window, { key: "Backspace" });
    expect(screen.getByRole("article").getAttribute("data-all-selected")).toBeNull();
    expect(editBatch).toHaveBeenCalledTimes(1);
    const ops = editBatch.mock.calls[0]?.[0] ?? [];
    expect(ops.filter((op) => op.op === "document.block.remove").length).toBe(6);
    expect(ops.at(-1)?.op).toBe("document.block.add");

    // Cmd+Z restores all 6 blocks; Cmd+Y clears them again; Cmd+Shift+Z also redoes.
    fireEvent.keyDown(window, { key: "z", metaKey: true });
    expect(
      screen.getAllByRole("textbox").filter((el) => el.classList.contains("doc-writing")).length,
    ).toBe(5);
    fireEvent.keyDown(window, { key: "y", metaKey: true });
    expect(
      screen.getAllByRole("textbox").filter((el) => el.classList.contains("doc-writing")).length,
    ).toBe(1);
    fireEvent.keyDown(window, { key: "z", metaKey: true });
    expect(
      screen.getAllByRole("textbox").filter((el) => el.classList.contains("doc-writing")).length,
    ).toBe(5);
    fireEvent.keyDown(window, { key: "z", metaKey: true, shiftKey: true });
    expect(
      screen.getAllByRole("textbox").filter((el) => el.classList.contains("doc-writing")).length,
    ).toBe(1);
  });

  it("undoes and redoes mid-paragraph typing and block transforms with Cmd+Z and Cmd+Y", () => {
    const edit = vi.fn<(op: AppOp) => Promise<void>>(async () => Promise.resolve());
    const editBatch = vi.fn<(ops: readonly AppOp[]) => Promise<void>>(async () =>
      Promise.resolve(),
    );
    show(BLANK_DOC, edit, { editBatch });

    const box = screen.getByRole("textbox");
    box.textContent = "# Headline";
    fireEvent.input(box);
    expect(screen.getByRole("textbox", { name: "Heading 1" }).textContent).toBe("Headline");

    // Undo heading transform -> back to empty paragraph.
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Heading 1" }), {
      key: "z",
      metaKey: true,
    });
    expect(screen.getByRole("textbox").tagName).toBe("DIV");
    expect(screen.getByRole("textbox").textContent).toBe("");

    // Redo with Ctrl+Y -> back to H1 "Headline".
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "y", ctrlKey: true });
    expect(screen.getByRole("textbox", { name: "Heading 1" }).textContent).toBe("Headline");
  });

  it("opens the inline Ask Dipper prompt bar and sends targeted DocumentFocus context", () => {
    const store = openAppStore();
    const seenFocus: (DocumentFocus | undefined)[] = [];
    const asked: Message[] = [];
    const chat: PageChat = {
      conversations: [],
      ask: (message) => {
        seenFocus.push(store.get()?.document?.focus());
        asked.push(message);
      },
      open: () => undefined,
    };

    render(
      <OpenAppProvider value={store}>
        <PageChatProvider value={chat}>
          <AppView
            app={DOC_APP}
            theme={THEME}
            weekStart="monday"
            timezone="America/New_York"
            api={sampleApi()}
            edit={vi.fn(async () => Promise.resolve())}
            canEdit
          />
        </PageChatProvider>
      </OpenAppProvider>,
    );

    // Ask Dipper on the component block ("Net revenue", index 2) via six-dot menu.
    const handles = screen.getAllByRole("button", { name: "Block actions" });
    const chartHandle = handles[2];
    expect(chartHandle).toBeDefined();
    if (chartHandle !== undefined) {
      fireEvent.click(chartHandle);
    }
    fireEvent.click(screen.getByRole("menuitem", { name: "Ask Dipper" }));
    expect(screen.getByText("Editing Net revenue")).toBeDefined();

    const input = screen.getByLabelText("Ask Dipper prompt");
    fireEvent.change(input, { target: { value: "Make this a bar chart" } });
    fireEvent.submit(input.closest("form") ?? input);

    expect(asked).toEqual([{ text: "Make this a bar chart", typed: "Make this a bar chart" }]);
    expect(seenFocus).toEqual([{ position: 2, blockId: "chart_block", componentId: "rev_trend" }]);
    // After submission, one-shot target clears back to generic document context.
    expect(store.get()?.document?.focus()).toEqual({});
  });

  it("opens the @ metric picker, inserts a governed metric atomically, and ignores email @", async () => {
    const edit = vi.fn(async () => Promise.resolve());
    const batches: (readonly AppOp[])[] = [];
    const editBatch = vi.fn(async (ops: readonly AppOp[]) => {
      batches.push(ops);
      return Promise.resolve();
    });
    const api: AppApi = {
      ...sampleApi(),
      listMetrics: async () =>
        Promise.resolve({
          metrics: [
            {
              name: "sales.net_revenue",
              icon: "dollar-sign",
              title: "Net revenue",
              aliases: ["revenue"],
              date: "sales.happened_at",
              targets: [],
              apps: [],
              splitBy: [],
            },
            {
              name: "orders.count",
              icon: "hash",
              title: "Orders",
              aliases: [],
              targets: [],
              apps: [],
              splitBy: [],
            },
          ],
          can: { editWording: false, openCalculation: false, addMetric: false },
        }),
    };

    show(BLANK_DOC, edit, { api, editBatch });

    const box = screen.getByRole("textbox");
    box.textContent = "maya";
    const emailRange = document.createRange();
    emailRange.setStart(box.firstChild ?? box, 4);
    emailRange.collapse(true);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(emailRange);
    fireEvent.keyDown(box, { key: "@" });
    expect(screen.queryByRole("listbox", { name: "Insert live metric" })).toBeNull();

    // After whitespace, typing `@` opens the governed metric picker.
    box.textContent = "March revenue reached ";
    const atRange = document.createRange();
    atRange.setStart(box.firstChild ?? box, "March revenue reached ".length);
    atRange.collapse(true);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(atRange);
    fireEvent.keyDown(box, { key: "@" });

    const picker = screen.getByRole("listbox", { name: "Insert live metric" });
    expect(picker).toBeDefined();
    await waitFor(() => {
      expect(screen.getByRole("option", { name: /Net revenue/ })).toBeDefined();
    });
    fireEvent.click(screen.getByRole("option", { name: /Net revenue/ }));

    expect(screen.queryByRole("listbox", { name: "Insert live metric" })).toBeNull();
    expect(batches).toHaveLength(1);
    expect(batches[0]).toEqual([
      {
        op: "input.add",
        name: "dates",
        input: {
          type: "date_range",
          label: "Dates",
          default: { operator: "in_last", count: 1, unit: "month", completed: true },
        },
      },
      {
        op: "dataset.add",
        name: "metric_sales_net_revenue",
        dataset: {
          measures: ["sales.net_revenue"],
          timeDimension: { dimension: "sales.happened_at", dateRange: "$dates" },
        },
      },
      {
        op: "document.block.update",
        id: "b1",
        set: {
          text: "March revenue reached {{metric:metric_sales_net_revenue:sales.net_revenue}}",
        },
      },
    ]);
  });

  it("resolves live inline metric tokens in Reader and Notebook modes", async () => {
    const docWithMetric: App = {
      ...WEEKLY_SALES,
      id: "metric-doc",
      title: "Live metric check",
      icon: "file-text",
      document: {
        blocks: [
          {
            id: "lead",
            type: "text",
            text: "Total revenue reached {{metric:totals:sales.net_revenue}} across **all channels**.",
          },
        ],
      },
      layout: [],
    };
    show(docWithMetric);
    await waitFor(() => {
      const el = document.querySelector("[data-metric='{{metric:totals:sales.net_revenue}}']");
      expect(el).not.toBeNull();
      expect(el?.getAttribute("data-state")).toBe("loaded");
      expect(el?.textContent).toMatch(/^\$/);
    });
  });

  it("clicks an existing live metric chip in Notebook mode to swap or remove it", async () => {
    const edit = vi.fn(async () => Promise.resolve());
    const batches: (readonly AppOp[])[] = [];
    const editBatch = vi.fn(async (ops: readonly AppOp[]) => {
      batches.push(ops);
      return Promise.resolve();
    });
    const api: AppApi = {
      ...sampleApi(),
      listMetrics: async () =>
        Promise.resolve({
          metrics: [
            {
              name: "orders.count",
              icon: "hash",
              title: "Orders",
              aliases: [],
              targets: [],
              apps: [],
              splitBy: [],
            },
          ],
          can: { editWording: false, openCalculation: false, addMetric: false },
        }),
    };
    const docWithMetric: App = {
      ...WEEKLY_SALES,
      id: "metric-swap-doc",
      title: "Swap check",
      icon: "file-text",
      document: {
        blocks: [
          {
            id: "lead",
            type: "text",
            text: "Revenue reached {{metric:totals:sales.net_revenue}} last month.",
          },
        ],
      },
      layout: [],
    };
    show(docWithMetric, edit, { api, editBatch });

    const chip = document.querySelector("[data-metric='{{metric:totals:sales.net_revenue}}']");
    expect(chip).not.toBeNull();
    if (chip !== null) {
      fireEvent.click(chip);
    }
    expect(screen.getByRole("button", { name: "Swap metric" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Swap metric" }));
    await waitFor(() => {
      expect(screen.getByRole("option", { name: /Orders/ })).toBeDefined();
    });
    fireEvent.click(screen.getByRole("option", { name: /Orders/ }));

    expect(batches).toHaveLength(1);
    expect(batches[0]).toContainEqual({
      op: "document.block.update",
      id: "lead",
      set: { text: "Revenue reached {{metric:metric_orders_count:orders.count}} last month." },
    });

    // Click the updated chip and remove it cleanly.
    const swapped = document.querySelector(
      "[data-metric='{{metric:metric_orders_count:orders.count}}']",
    );
    expect(swapped).not.toBeNull();
    if (swapped !== null) {
      fireEvent.click(swapped);
    }
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(editBatch).toHaveBeenCalledWith([
      {
        op: "document.block.update",
        id: "lead",
        set: { text: "Revenue reached  last month." },
      },
    ]);
  });

  it("ignores / typed mid-word in prose, closes BlockActionsMenu on Escape, and flushes pending typing on unmount", () => {
    const edit = vi.fn(async () => Promise.resolve());
    const { unmount } = render(
      <AppView
        app={BLANK_DOC}
        theme={THEME}
        weekStart="monday"
        timezone="America/New_York"
        api={sampleApi()}
        onInputsChange={() => undefined}
        edit={edit}
        canEdit
      />,
    );

    const box = screen.getByRole("textbox");
    box.textContent = "Q4";
    const midRange = document.createRange();
    midRange.setStart(box.firstChild ?? box, 2);
    midRange.collapse(true);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(midRange);
    fireEvent.keyDown(box, { key: "/" });
    expect(screen.queryByRole("listbox", { name: "Insert block" })).toBeNull();

    // Open BlockActionsMenu and dismiss it with Escape.
    fireEvent.click(screen.getByRole("button", { name: "Block actions" }));
    const menu = screen.getByRole("menu", { name: "Block actions" });
    expect(menu).toBeDefined();
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "Block actions" })).toBeNull();

    // Debounced typing flushes cleanly on unmount instead of dropping.
    box.textContent = "Q4/Q3 summary";
    fireEvent.input(box);
    unmount();
    expect(edit).toHaveBeenCalledWith({
      op: "document.block.update",
      id: "b1",
      set: { text: "Q4/Q3 summary" },
    });
  });

  it("invalidates undo and redo before an external edit can receive input", () => {
    const initial: DocumentBlock[] = [{ id: "b1", type: "text", text: "Original" }];
    const incoming: DocumentBlock[] = [{ id: "b1", type: "text", text: "Server edit" }];
    const attempts: boolean[] = [];
    const { result, rerender } = renderHook(
      (updated: boolean) => {
        const actions = useDocumentActions({
          app: BLANK_DOC,
          uid: "history",
          serverBlocks: updated ? incoming : initial,
          edit: undefined,
          ask: undefined,
        });
        // Exercise the interval between DOM commit and passive effects, without a timer.
        useLayoutEffect(() => {
          if (actions.blocks === incoming) {
            attempts.push(actions.undo(), actions.redo());
          }
        }, [actions]);
        return actions;
      },
      { initialProps: false },
    );
    act(() => {
      result.current.commitText("b1", "First");
    });
    act(() => {
      result.current.commitText("b1", "Second");
    });
    act(() => {
      expect(result.current.undo()).toBe(true);
    });
    rerender(true);
    expect(attempts).toEqual([false, false]);
    expect(result.current.blocks).toEqual(incoming);
  });

  it("clears local undo history on external server updates and preserves Markdown links beside live metrics", async () => {
    const edit = vi.fn(async () => Promise.resolve());
    const editBatch = vi.fn(async () => Promise.resolve());
    const initialDoc: App = {
      id: "linked-review",
      title: "Linked review",
      datasets: {
        totals: { measures: ["sales.net_revenue"] },
      },
      document: {
        blocks: [
          {
            id: "lead",
            type: "text",
            text: "See [sales overview](/apps/sales) for {{metric:totals:sales.net_revenue}} total.",
          },
        ],
      },
      layout: [],
    };

    // Reader mode preserves Markdown links alongside live metric chips.
    const reader = render(
      <AppView
        app={initialDoc}
        theme={THEME}
        weekStart="monday"
        timezone="America/New_York"
        api={sampleApi()}
        onInputsChange={() => undefined}
      />,
    );
    await waitFor(() => {
      const chip = document.querySelector("[data-metric='{{metric:totals:sales.net_revenue}}']");
      expect(chip?.getAttribute("data-state")).toBe("loaded");
    });
    const link = screen.getByRole("link", { name: "sales overview" });
    expect(link.getAttribute("href")).toBe("/apps/sales");
    reader.unmount();

    // External server block update clears local undo stack so Cmd+Z does not wipe agent edits.
    const { rerender } = render(
      <AppView
        app={BLANK_DOC}
        theme={THEME}
        weekStart="monday"
        timezone="America/New_York"
        api={sampleApi()}
        onInputsChange={() => undefined}
        edit={edit}
        editBatch={editBatch}
        canEdit
      />,
    );
    const box = screen.getByRole("textbox");
    box.textContent = "Local note";
    fireEvent.blur(box);

    const agentUpdated: App = {
      ...BLANK_DOC,
      document: {
        blocks: [
          { id: "b1", type: "text", text: "Local note" },
          { id: "agent_b2", type: "text", text: "Added by Dipper" },
        ],
      },
    };
    rerender(
      <AppView
        app={agentUpdated}
        theme={THEME}
        weekStart="monday"
        timezone="America/New_York"
        api={sampleApi()}
        onInputsChange={() => undefined}
        edit={edit}
        editBatch={editBatch}
        canEdit
      />,
    );

    await waitFor(() => {
      expect(screen.getAllByRole("textbox")).toHaveLength(2);
    });
    editBatch.mockClear();
    fireEvent.keyDown(window, { key: "z", metaKey: true });
    expect(editBatch).not.toHaveBeenCalled();
    expect(screen.getAllByRole("textbox")).toHaveLength(2);
  });
});
