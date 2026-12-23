// Tests for DocumentView inside AppView: Reader, Notebook, Present, slash menu, block actions,
// and keyboard writing behavior.
import type { DocumentFocus } from "@dipper/agent/browser";
import type { App, AppOp, DocumentBlock, LiveApp, Metric } from "@dipper/core/browser";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { useDocumentActions, type DocumentActionsOptions } from "./use-document-actions.ts";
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

interface ViewOptions {
  readonly edit?: ((op: AppOp) => Promise<void>) | undefined;
  readonly editBatch?: (ops: readonly AppOp[]) => Promise<void>;
  readonly api?: AppApi;
}

function view(app: App, { edit, editBatch, api = sampleApi() }: ViewOptions = {}) {
  return (
    <AppView
      app={app}
      theme={THEME}
      weekStart="monday"
      timezone="America/New_York"
      api={api}
      edit={edit}
      editBatch={editBatch}
      canEdit={edit !== undefined}
    />
  );
}

const show = (app: App, options?: ViewOptions) => render(view(app, options));

/** The document's editable fields, in order. */
const fields = () =>
  screen.getAllByRole("textbox").filter((el) => el.classList.contains("doc-writing"));

function fieldAt(index: number): HTMLElement {
  const field = fields()[index];
  if (field === undefined) {
    throw new Error(`No editable field at ${String(index)}`);
  }
  return field;
}

function clickButton(name: string, index: number): void {
  const button = screen.getAllByRole("button", { name })[index];
  if (button === undefined) {
    throw new Error(`No "${name}" button at ${String(index)}`);
  }
  fireEvent.click(button);
}

function metricChip(token: string): Element {
  const chip = document.querySelector(`[data-metric='${token}']`);
  if (chip === null) {
    throw new Error(`No chip for ${token}`);
  }
  return chip;
}

/** Puts the caret in the element's text, `offset` characters in, without focusing the field. */
function caretIn(element: HTMLElement, offset: number): void {
  window.getSelection()?.collapse(element.firstChild ?? element, offset);
}

function actionsFor(options: Partial<DocumentActionsOptions>) {
  return renderHook(() =>
    useDocumentActions({
      app: BLANK_DOC,
      uid: "doc",
      serverBlocks: [],
      edit: undefined,
      ask: undefined,
      ...options,
    }),
  ).result;
}

function apiWithMetrics(...metrics: readonly Pick<Metric, "name" | "title" | "date">[]): AppApi {
  return {
    ...sampleApi(),
    listMetrics: async () =>
      Promise.resolve({
        metrics: metrics.map((metric) => ({
          icon: "hash" as const,
          aliases: [],
          targets: [],
          apps: [],
          splitBy: [],
          ...metric,
        })),
        can: { editWording: false, openCalculation: false, addMetric: false },
      }),
  };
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
    show(DOC_APP, { edit });

    // Notebook mode is active by default when edit is provided.
    expect(screen.getByRole("button", { name: "Notebook" }).getAttribute("aria-pressed")).toBe(
      "true",
    );

    // Blur a modified paragraph commits document.block.update.
    const first = fieldAt(0);
    first.textContent = "Updated intro text.";
    fireEvent.blur(first);
    expect(edit).toHaveBeenCalledWith({
      op: "document.block.update",
      id: "intro",
      set: { text: "Updated intro text." },
    });

    // Insert a heading via the + button on the first block.
    clickButton("Insert block", 0);
    fireEvent.click(screen.getByRole("option", { name: /Heading 2/ }));
    expect(edit).toHaveBeenCalledWith({
      op: "document.block.add",
      position: 1,
      block: { id: "b7", type: "heading", level: 2, text: "" },
    });

    // Remove commentary on the component block, at index 3 now that b7 is at index 1.
    clickButton("Block actions", 3);
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove commentary" }));
    expect(edit).toHaveBeenCalledWith({
      op: "document.block.update",
      id: "chart_block",
      set: { aside: null },
    });
  });

  it("shows the placeholder only on a single blank paragraph and leaves new Enter rows blank", () => {
    const edit = vi.fn(async () => Promise.resolve());
    show(BLANK_DOC, { edit });

    const first = screen.getByRole("textbox");
    expect(first.getAttribute("data-placeholder")).toBe(
      "Write something, / for blocks, @ for metrics",
    );

    // Insert a second paragraph via + menu -> neither row repeats the blank-doc placeholder.
    fireEvent.click(screen.getByRole("button", { name: "Insert block" }));
    fireEvent.click(screen.getByRole("option", { name: "Text" }));
    expect(fields()).toHaveLength(1); // replaced the empty first text block

    // Now type into it and add a second text block.
    const box = fieldAt(0);
    box.textContent = "First line";
    fireEvent.blur(box);
    fireEvent.click(screen.getByRole("button", { name: "Insert block" }));
    fireEvent.click(screen.getByRole("option", { name: "Text" }));
    expect(fields()).toHaveLength(2);
    expect(fieldAt(1).getAttribute("data-placeholder")).toBe("");
  });

  it("turns Notion markdown prefixes into headings, lists, and dividers", () => {
    const edit = vi.fn(async () => Promise.resolve());
    const editBatch = vi.fn(async () => Promise.resolve());
    show(BLANK_DOC, { edit, editBatch });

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
    caretIn(heading, 0);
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
    caretIn(numbered, "First item".length);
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
    const secondItem = fieldAt(1);
    caretIn(secondItem, 0);
    fireEvent.keyDown(secondItem, { key: "Enter" });
    expect(editBatch).toHaveBeenCalledWith([
      {
        op: "document.block.update",
        id: "b2",
        set: { type: "text", text: "" },
      },
    ]);

    // Typing `---` in that plain text row converts it to a divider and adds a fresh text block.
    const plain = fieldAt(1);
    plain.textContent = "---";
    fireEvent.input(plain);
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
    show(BLANK_DOC, { edit });

    const box = screen.getByRole("textbox");
    box.textContent = "Revenue is **strong**";
    caretIn(box, box.textContent.length);
    fireEvent.input(box);
    expect(box.querySelector("strong")?.textContent).toBe("strong");
    fireEvent.blur(box);
    expect(edit).toHaveBeenCalledWith({
      op: "document.block.update",
      id: "b1",
      set: { text: "Revenue is **strong**" },
    });
  });

  it("bolds the selection with Cmd+B and unwraps it the second time", () => {
    const edit = vi.fn(async () => Promise.resolve());
    show(DOC_APP, { edit });
    const intro = fieldAt(0);
    intro.focus();
    caretIn(intro, 0);
    window.getSelection()?.extend(intro.firstChild ?? intro, "Revenue".length);
    fireEvent.keyDown(intro, { key: "b", metaKey: true });
    expect(edit).toHaveBeenLastCalledWith({
      op: "document.block.update",
      id: "intro",
      set: { text: "**Revenue** rose in March." },
    });

    window.getSelection()?.selectAllChildren(intro.querySelector("strong") ?? intro);
    fireEvent.keyDown(intro, { key: "b", metaKey: true });
    expect(edit).toHaveBeenLastCalledWith({
      op: "document.block.update",
      id: "intro",
      set: { text: "Revenue rose in March." },
    });
  });

  it("navigates vertically between editable blocks with ArrowUp and ArrowDown, skipping dividers", () => {
    const edit = vi.fn(async () => Promise.resolve());
    show(DOC_APP, { edit });

    // Editable blocks in DOC_APP: intro (0), h1 (1), chart aside (2), h2 (3), closing (4).
    expect(fields()).toHaveLength(5);
    const intro = fieldAt(0);
    const aside = fieldAt(2);
    const h2 = fieldAt(3);

    intro.focus();
    caretIn(intro, 0);
    fireEvent.keyDown(intro, { key: "ArrowDown" });
    expect(document.activeElement).toBe(fieldAt(1));

    // Move down from aside across the divider into h2.
    aside.focus();
    caretIn(aside, 0);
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

    show(BLANK_DOC, { edit, api, editBatch });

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

  it("shows the error in place of the earlier list when another app can't be read again", async () => {
    let refuse = false;
    const listApps: AppApi["listApps"] = async () =>
      refuse ? Promise.reject(new Error("offline")) : Promise.resolve([]);
    show(BLANK_DOC, {
      edit: async () => Promise.resolve(),
      api: { ...sampleApi(), listApps },
    });
    const openCatalog = (): void => {
      fireEvent.click(screen.getByRole("button", { name: "Insert block" }));
      fireEvent.click(screen.getByRole("option", { name: "From another app" }));
    };
    const error = "Could not load components from other apps.";
    openCatalog();
    await waitFor(() => {
      expect(screen.queryByText("Loading apps…")).toBeNull();
    });
    expect(screen.queryByText(error)).toBeNull();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    refuse = true;
    openCatalog();
    expect(await screen.findByText(error)).toBeDefined();
  });

  it("opens component hand-edit formatting from the block actions menu", () => {
    const edit = vi.fn<(op: AppOp) => Promise<void>>(async () => Promise.resolve());
    show(DOC_APP, { edit });

    // Block index 2 is chart_block ("Net revenue").
    clickButton("Block actions", 2);
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit formatting" }));
    expect(screen.getByRole("complementary", { name: "Edit Net revenue" })).toBeDefined();
  });

  it("does not save discarded typing when Undo remounts the paragraph", () => {
    const edit = vi.fn(async () => Promise.resolve());
    show(BLANK_DOC, { edit });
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
    const result = actionsFor({ serverBlocks, edit, editBatch });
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
    const result = actionsFor({
      serverBlocks,
      editBatch: async () => Promise.resolve(false as const),
    });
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
    const result = actionsFor({ serverBlocks, editBatch });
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
    show(DOC_APP, { edit: async () => Promise.resolve(), editBatch });
    const intro = fieldAt(0);
    intro.focus();
    caretIn(intro, 0);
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
    show(DOC_APP, { edit, editBatch });

    const intro = fieldAt(0);
    intro.focus();
    caretIn(intro, 0);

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
    expect(fields()).toHaveLength(5);
    fireEvent.keyDown(window, { key: "y", metaKey: true });
    expect(fields()).toHaveLength(1);
    fireEvent.keyDown(window, { key: "z", metaKey: true });
    expect(fields()).toHaveLength(5);
    fireEvent.keyDown(window, { key: "z", metaKey: true, shiftKey: true });
    expect(fields()).toHaveLength(1);
  });

  it("undoes and redoes mid-paragraph typing and block transforms with Cmd+Z and Cmd+Y", () => {
    const edit = vi.fn<(op: AppOp) => Promise<void>>(async () => Promise.resolve());
    const editBatch = vi.fn<(ops: readonly AppOp[]) => Promise<void>>(async () =>
      Promise.resolve(),
    );
    show(BLANK_DOC, { edit, editBatch });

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
          {view(DOC_APP, { edit: async () => Promise.resolve() })}
        </PageChatProvider>
      </OpenAppProvider>,
    );

    // Ask Dipper on the component block ("Net revenue", index 2) via six-dot menu.
    clickButton("Block actions", 2);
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
    const api = apiWithMetrics(
      { name: "sales.net_revenue", title: "Net revenue", date: "sales.happened_at" },
      { name: "orders.count", title: "Orders" },
    );

    show(BLANK_DOC, { edit, api, editBatch });

    const box = screen.getByRole("textbox");
    box.textContent = "maya";
    caretIn(box, 4);
    fireEvent.keyDown(box, { key: "@" });
    expect(screen.queryByRole("listbox", { name: "Insert live metric" })).toBeNull();

    // After whitespace, typing `@` opens the governed metric picker.
    box.textContent = "March revenue reached ";
    caretIn(box, box.textContent.length);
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

  it("clicks an existing live metric chip in Notebook mode to swap or remove it", async () => {
    const edit = vi.fn(async () => Promise.resolve());
    const batches: (readonly AppOp[])[] = [];
    const editBatch = vi.fn(async (ops: readonly AppOp[]) => {
      batches.push(ops);
      return Promise.resolve();
    });
    const api = apiWithMetrics({ name: "orders.count", title: "Orders" });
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
    show(docWithMetric, { edit, api, editBatch });

    fireEvent.click(metricChip("{{metric:totals:sales.net_revenue}}"));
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
    fireEvent.click(metricChip("{{metric:metric_orders_count:orders.count}}"));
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
    const { unmount } = show(BLANK_DOC, { edit });

    const box = screen.getByRole("textbox");
    box.textContent = "Q4";
    caretIn(box, 2);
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

  it("closes the block menu, metric picker, and chip menu on a press outside them", () => {
    const token = "{{metric:totals:sales.net_revenue}}";
    const text = `${token} so far`;
    const app: App = {
      ...WEEKLY_SALES,
      icon: "file-text",
      document: { blocks: [{ id: "b1", type: "text", text }] },
      layout: [],
    };
    show(app, { edit: async () => Promise.resolve(), api: apiWithMetrics() });

    const closesOutside = (popover: () => HTMLElement | null): void => {
      fireEvent.mouseDown(popover() ?? document.body);
      expect(popover()).not.toBeNull();
      fireEvent.mouseDown(document.body);
      expect(popover()).toBeNull();
    };
    clickButton("Block actions", 0);
    closesOutside(() => screen.queryByRole("menu", { name: "Block actions" }));

    const box = fieldAt(0);
    caretIn(box, 0);
    fireEvent.keyDown(box, { key: "@" });
    closesOutside(() => screen.queryByRole("listbox", { name: "Insert live metric" }));

    fireEvent.click(metricChip(token));
    closesOutside(() => screen.queryByRole("button", { name: "Swap metric" }));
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
    const reader = show(initialDoc);
    await waitFor(() => {
      const chip = metricChip("{{metric:totals:sales.net_revenue}}");
      expect(chip.getAttribute("data-state")).toBe("loaded");
      expect(chip.textContent).toMatch(/^\$/);
    });
    const link = screen.getByRole("link", { name: "sales overview" });
    expect(link.getAttribute("href")).toBe("/apps/sales");
    reader.unmount();

    // External server block update clears local undo stack so Cmd+Z does not wipe agent edits.
    const { rerender } = show(BLANK_DOC, { edit, editBatch });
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
    rerender(view(agentUpdated, { edit, editBatch }));

    await waitFor(() => {
      expect(screen.getAllByRole("textbox")).toHaveLength(2);
    });
    editBatch.mockClear();
    fireEvent.keyDown(window, { key: "z", metaKey: true });
    expect(editBatch).not.toHaveBeenCalled();
    expect(screen.getAllByRole("textbox")).toHaveLength(2);
  });
});
