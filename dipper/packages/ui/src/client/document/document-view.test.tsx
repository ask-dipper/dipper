// Tests for DocumentView inside AppView: Reader, Notebook, Present, slash menu, block actions,
// and keyboard writing behavior.
import type { DocumentFocus } from "@dipper/agent/browser";
import type { App, AppOp, DocumentBlock, LiveApp } from "@dipper/core/browser";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "bun:test";
import { sampleApi, WEEKLY_SALES } from "../../../stories/sample.ts";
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
import type { AppApi } from "../api.ts";
import { AppView } from "../app-view/app-view.tsx";
import { findBlock } from "./document-schema.ts";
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
  const sendEach = async (ops: readonly AppOp[]): Promise<void> => {
    await Promise.all(ops.map(async (op) => edit?.(op)));
  };
  render(
    <AppView
      app={app}
      theme={THEME}
      weekStart="monday"
      timezone="America/New_York"
      api={extra?.api ?? sampleApi()}
      onInputsChange={() => undefined}
      edit={edit}
      editBatch={extra?.editBatch ?? (edit === undefined ? undefined : sendEach)}
      canEdit={edit !== undefined}
    />,
  );
}

/** Opens the menu of a block from the handles that show with the pointer over it. */
function openTools(id: string, tool: "Insert block" | "Block actions"): void {
  fireEvent.mouseOver(block(id));
  const tools = document.querySelector(".doc-tools[data-shown]");
  if (!(tools instanceof HTMLElement)) {
    throw new Error(`Block ${id} has no handles`);
  }
  fireEvent.click(within(tools).getByRole("button", { name: tool }));
}

/** Lets the server answer, as the next save goes out only then. */
const answered = async (): Promise<void> =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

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

  it("edits text on blur, inserts blocks via the + menu, and supports block actions", async () => {
    const edit = vi.fn(async () => Promise.resolve());
    show(DOC_APP, edit);

    // Notebook mode is active by default when edit is provided.
    expect(screen.getByRole("button", { name: "Notebook" }).getAttribute("aria-pressed")).toBe(
      "true",
    );

    // Leaving the page saves what was typed.
    caretIn("intro");
    type(" Again.");
    leave();
    expect(edit).toHaveBeenCalledWith({
      op: "document.block.update",
      id: "intro",
      set: { text: "Revenue rose in March. Again." },
    });
    await answered();

    openTools("intro", "Insert block");
    fireEvent.click(screen.getByRole("option", { name: /Heading 2/ }));
    expect(edit).toHaveBeenCalledWith({
      op: "document.block.add",
      position: 1,
      block: { id: caret()[0], type: "heading", level: 2, text: "" },
    });
    await answered();

    openTools("chart_block", "Block actions");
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

    const hint = (id: string) => block(id).style.getPropertyValue("--doc-hint").replaceAll('"', "");
    expect(hint("b1")).toBe("Write something, / for blocks, @ for metrics");

    // Text picked for a blank paragraph takes its place.
    openTools("b1", "Insert block");
    fireEvent.click(screen.getByRole("option", { name: "Text" }));
    expect(lines()).toEqual(["text:"]);

    type("First line");
    openTools(caret()[0], "Insert block");
    fireEvent.click(screen.getByRole("option", { name: "Text" }));
    expect(lines()).toEqual(["text: First line", "text:"]);
    expect(hint(caret()[0])).toBe("");
  });

  it("turns Notion markdown prefixes into headings, lists, and dividers", async () => {
    const edit = vi.fn(async () => Promise.resolve());
    const editBatch = vi.fn(async () => Promise.resolve());
    show(BLANK_DOC, edit, { editBatch });

    caretIn("b1");
    type("# March summary");
    expect(lines()).toEqual(["heading: March summary"]);
    expect(screen.getByRole("heading", { level: 2, name: "March summary" })).toBeDefined();
    expect(editBatch).toHaveBeenLastCalledWith([
      { op: "document.block.update", id: "b1", set: { type: "heading", level: 1 } },
    ]);
    await answered();

    // Backspace at the start of a heading makes it plain text.
    caretIn("b1", 0);
    press("Backspace");
    expect(lines()).toEqual(["text: March summary"]);
    expect(editBatch).toHaveBeenLastCalledWith([
      {
        op: "document.block.update",
        id: "b1",
        set: { type: "text", text: "March summary", level: null },
      },
    ]);
    await answered();

    // `1. ` starts a numbered list, and Enter goes on with it.
    type("1. ");
    await answered();
    caretIn("b1");
    press("Enter");
    expect(lines()).toEqual(["numbered: March summary", "numbered:"]);
    expect(editBatch).toHaveBeenLastCalledWith([
      {
        op: "document.block.add",
        position: 1,
        block: { id: caret()[0], type: "numbered", text: "" },
      },
    ]);
    await answered();

    // Enter on an empty item leaves the list.
    const [added] = caret();
    press("Enter");
    expect(editBatch).toHaveBeenLastCalledWith([
      { op: "document.block.update", id: added, set: { type: "text" } },
    ]);
    await answered();

    // `---` becomes a divider with a fresh paragraph below, where typing goes on.
    type("---After");
    expect(lines()).toEqual(["numbered: March summary", "divider:", "text: After"]);
    expect(editBatch).toHaveBeenLastCalledWith([
      { op: "document.block.update", id: added, set: { type: "divider", text: null } },
      { op: "document.block.add", position: 2, block: { id: caret()[0], type: "text", text: "" } },
    ]);
  });

  it("leaves what only looks like Markdown as typed", () => {
    for (const typed of [
      "#hashtag",
      "#### x",
      "2026 f",
      "-dash",
      "2)x",
      "** **",
      "**almost*",
      "a_b_c",
    ]) {
      show(
        BLANK_DOC,
        vi.fn(async () => Promise.resolve()),
      );
      caretIn("b1");
      type(typed);
      expect(lines()).toEqual([`text: ${typed}`]);
      expect(block("b1").querySelector("strong, em, code")).toBeNull();
      cleanup();
    }
  });

  it("makes a heading of words that hold bold", () => {
    show(
      BLANK_DOC,
      vi.fn(async () => Promise.resolve()),
    );
    caretIn("b1");
    type("**Up** now");
    caretIn("b1", 0);
    type("# ");
    expect(lines()).toEqual(["heading: **Up** now"]);
  });

  it("takes no typing on a page of charts alone, which would replace them all", () => {
    const chart = DOC_APP.document?.blocks.find(({ type: kind }) => kind === "component");
    const { aside: _aside, ...bare } = chart?.type === "component" ? chart : { aside: "" };
    if (!("component" in bare)) {
      throw new Error("The sample document has no chart");
    }
    show(
      { ...DOC_APP, document: { blocks: [bare] } },
      vi.fn(async () => Promise.resolve()),
    );
    expect(page().view.dom.getAttribute("contenteditable")).toBe("false");
  });

  it("takes typing again once a page of charts alone has words", () => {
    const chart = DOC_APP.document?.blocks.find(({ type: kind }) => kind === "component");
    if (chart?.type !== "component") {
      throw new Error("The sample document has no chart");
    }
    const { aside: _aside, ...bare } = chart;
    show(
      { ...DOC_APP, document: { blocks: [bare] } },
      vi.fn(async () => Promise.resolve()),
    );
    openTools(bare.id, "Insert block");
    fireEvent.click(screen.getByRole("option", { name: "Text" }));
    expect(page().view.dom.getAttribute("contenteditable")).toBe("true");
    type("Words");
    expect(lines().at(-1)).toBe("text: Words");
  });

  const paste = (words: string): void => {
    act(() => {
      fireEvent.paste(page().view.dom, { clipboardData: { getData: () => words } });
    });
  };

  it("keeps a metric when its paragraph is joined to a heading", () => {
    const metric = "{{metric:totals:sales.net_revenue}}";
    const blocks: DocumentBlock[] = [
      { id: "h", type: "heading", level: 2, text: "Title " },
      { id: "t", type: "text", text: `Now ${metric}` },
    ];
    show(
      { ...DOC_APP, document: { blocks } },
      vi.fn(async () => Promise.resolve()),
    );
    caretIn("t", 0);
    press("Backspace");
    expect(lines()).toEqual([`heading: Title Now ${metric}`]);
  });

  it("changes nothing when the clipboard holds no text", () => {
    show(
      DOC_APP,
      vi.fn(async () => Promise.resolve()),
    );
    const before = lines();
    act(() => {
      page().commands.selectAll();
    });
    paste("");
    expect(lines()).toEqual(before);
  });

  it("copies words from a commentary without its chart", () => {
    const chart = DOC_APP.document?.blocks.find(({ type: kind }) => kind === "component");
    show(
      DOC_APP,
      vi.fn(async () => Promise.resolve()),
    );
    caretIn(chart?.id ?? "", 0);
    press("a", { ctrlKey: true });
    const setData = vi.fn();
    fireEvent.copy(page().view.dom, { clipboardData: { setData, clearData: () => undefined } });
    const words = chart?.type === "component" ? chart.aside : undefined;
    expect(setData).toHaveBeenCalledWith("text/plain", words);
    const before = lines();
    caretIn("intro");
    paste(words ?? "");
    expect(lines()).toHaveLength(before.length);
    expect(lines()[0]).toBe(`${before[0] ?? ""}${words ?? ""}`);
  });

  it("pastes a copied chart into a commentary as words", () => {
    const chart = DOC_APP.document?.blocks.find(({ type: kind }) => kind === "component");
    show(
      DOC_APP,
      vi.fn(async () => Promise.resolve()),
    );
    const before = lines();
    let copied = "";
    act(() => {
      const { state, view, commands } = page();
      commands.setNodeSelection(findBlock(state.doc, chart?.id ?? "")?.pos ?? 0);
      const setData = (kind: string, words: string) => {
        copied = kind === "text/plain" ? words : copied;
      };
      fireEvent.copy(view.dom, { clipboardData: { setData, clearData: () => undefined } });
    });
    expect(copied).not.toBe("");
    caretIn(chart?.id ?? "", 0);
    paste(copied);
    expect(lines()).toHaveLength(before.length);
  });

  it("shows the handles of a chart that has the keyboard's focus", () => {
    show(
      DOC_APP,
      vi.fn(async () => Promise.resolve()),
    );
    caretIn("intro");
    fireEvent.focus(block("chart_block").querySelector("[tabindex]") ?? block("chart_block"));
    expect(screen.getAllByRole("button", { name: "Block actions" })).toHaveLength(2);
  });

  it("formats inline **bold**, *italic*, and `code` live while typing", () => {
    const edit = vi.fn(async () => Promise.resolve());
    show(BLANK_DOC, edit);

    caretIn("b1");
    type("Revenue is **strong**, *up*, and in `code`");
    const words = block("b1");
    expect(words.textContent).toBe("Revenue is strong, up, and in code");
    expect(words.querySelector("strong")?.textContent).toBe("strong");
    expect(words.querySelector("em")?.textContent).toBe("up");
    expect(words.querySelector("code")?.textContent).toBe("code");
    leave();
    expect(edit).toHaveBeenCalledWith({
      op: "document.block.update",
      id: "b1",
      set: { text: "Revenue is **strong**, *up*, and in `code`" },
    });
  });

  it("joins a paragraph to the one above with Backspace at its start", () => {
    show(DOC_APP, async () => Promise.resolve());
    caretIn("closing", 0);
    press("Backspace");
    expect(lines().slice(-1)).toEqual(["heading: Next stepsConfirm wholesale reorder timing."]);
    expect(caret()).toEqual(["h2", "Next steps".length]);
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

    openTools("b1", "Insert block");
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
    await waitFor(() => {
      expect(lines()[0]).toStartWith("component:");
    });
  });

  it("opens component hand-edit formatting from the block actions menu", () => {
    const edit = vi.fn<(op: AppOp) => Promise<void>>(async () => Promise.resolve());
    show(DOC_APP, edit);

    openTools("chart_block", "Block actions");
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit formatting" }));
    expect(screen.getByRole("complementary", { name: "Edit Net revenue" })).toBeDefined();
  });

  it("does not save discarded typing after Undo", () => {
    const edit = vi.fn(async () => Promise.resolve());
    show(BLANK_DOC, edit);
    caretIn("b1");
    type("Temporary note");
    press("z", { ctrlKey: true });
    expect(lines()).toEqual(["text:"]);
    leave();
    expect(edit).not.toHaveBeenCalled();
  });

  it("sends both halves of a split as one change", () => {
    const edit = vi.fn(async () => Promise.resolve());
    const editBatch = vi.fn<(ops: readonly AppOp[]) => Promise<void>>(async () =>
      Promise.resolve(),
    );
    show(DOC_APP, edit, { editBatch });
    caretIn("intro", "Revenue ".length);
    press("Enter");
    expect(edit).not.toHaveBeenCalled();
    expect(editBatch.mock.calls).toEqual([
      [
        [
          { op: "document.block.update", id: "intro", set: { text: "Revenue " } },
          {
            op: "document.block.add",
            position: 1,
            block: { id: caret()[0], type: "text", text: "rose in March." },
          },
        ],
      ],
    ]);
  });

  it("clears, undoes and redoes a full document within the edit batch limit", async () => {
    const blocks = Array.from({ length: 200 }, (_, i): DocumentBlock => ({
      id: `b${String(i + 1)}`,
      type: "text",
      text: String(i),
    }));
    const editBatch = vi.fn<(ops: readonly AppOp[]) => Promise<void>>(async () =>
      Promise.resolve(),
    );
    const app = { ...BLANK_DOC, document: { blocks } };
    show(app, async () => Promise.resolve(), { editBatch });
    caretIn("b1");
    press("a", { ctrlKey: true });
    press("a", { ctrlKey: true });
    press("Backspace");
    expect(lines()).toEqual(["text:"]);
    await answered();
    press("z", { ctrlKey: true });
    expect(lines()).toHaveLength(200);
    await answered();
    press("y", { ctrlKey: true });
    expect(lines()).toEqual(["text:"]);
    expect(editBatch).toHaveBeenCalledTimes(3);
    for (const [ops] of editBatch.mock.calls) {
      expect(ops.map(({ op }) => op)).toEqual(["document.block.replace"]);
    }
  });

  it("leaves keys in another control alone while the whole page is selected", () => {
    const editBatch = vi.fn(async () => Promise.resolve());
    show(DOC_APP, async () => Promise.resolve(), { editBatch });
    caretIn("intro");
    press("a", { ctrlKey: true });
    press("a", { ctrlKey: true });
    const outside = render(<input aria-label="Search elsewhere" />).getByLabelText(
      "Search elsewhere",
    );
    act(() => {
      outside.focus();
    });
    expect(fireEvent.keyDown(outside, { key: "Backspace" })).toBe(true);
    expect(fireEvent.cut(outside)).toBe(true);
    expect(lines()).toHaveLength(6);
    expect(editBatch).not.toHaveBeenCalled();
  });

  it("selects the current block and then every block on Cmd/Ctrl+A", () => {
    const editBatch = vi.fn<(ops: readonly AppOp[]) => Promise<void>>(async () =>
      Promise.resolve(),
    );
    show(DOC_APP, async () => Promise.resolve(), { editBatch });
    const chosen = () => document.querySelectorAll(".doc-selected").length;

    caretIn("intro", 0);
    press("a", { ctrlKey: true });
    const { state } = page();
    expect(state.doc.textBetween(state.selection.from, state.selection.to)).toBe(
      "Revenue rose in March.",
    );
    expect(chosen()).toBe(0);
    press("a", { ctrlKey: true });
    expect(chosen()).toBe(6);

    // Backspace clears every block at once to a single blank paragraph.
    press("Backspace");
    expect(chosen()).toBe(0);
    expect(editBatch).toHaveBeenCalledTimes(1);
    const ops = editBatch.mock.calls[0]?.[0] ?? [];
    expect(ops).toHaveLength(6);
    expect(ops.every(({ op }) => op === "document.block.remove")).toBe(true);
    expect(screen.getByText("Document cleared")).toBeDefined();

    // Undo and redo work from anywhere on the page that is not a field.
    fireEvent.keyDown(window, { key: "z", metaKey: true });
    expect(lines()).toHaveLength(6);
    expect(screen.queryByText("Document cleared")).toBeNull();
    fireEvent.keyDown(window, { key: "y", metaKey: true });
    expect(lines()).toHaveLength(1);
    fireEvent.keyDown(window, { key: "z", metaKey: true });
    expect(lines()).toHaveLength(6);
    fireEvent.keyDown(window, { key: "z", metaKey: true, shiftKey: true });
    expect(lines()).toHaveLength(1);
  });

  it("undoes and redoes a block's change of type with Cmd+Z and Cmd+Y", () => {
    show(BLANK_DOC, async () => Promise.resolve());
    caretIn("b1");
    type("# Headline");
    expect(lines()).toEqual(["heading: Headline"]);
    press("z", { ctrlKey: true });
    press("z", { ctrlKey: true });
    expect(lines()[0]).toStartWith("text:");
    press("y", { ctrlKey: true });
    press("y", { ctrlKey: true });
    expect(lines()).toEqual(["heading: Headline"]);
  });

  it("copies whole blocks within the page, and other text as a paragraph for each line", () => {
    show(DOC_APP, async () => Promise.resolve());
    const pasteText = (words: string): void => {
      const clipboardData = { getData: (kind: string) => (kind === "text/plain" ? words : "") };
      fireEvent.paste(page().view.dom, { clipboardData });
    };
    caretIn("closing");
    pasteText(" One\r\nTwo\n\nThree");
    expect(lines().slice(-3)).toEqual([
      "text: Confirm wholesale reorder timing. One",
      "text: Two",
      "text: Three",
    ]);

    let copied = "";
    act(() => {
      page().commands.selectAll();
      const { view, state } = page();
      copied = view.serializeForClipboard(state.selection.content()).text;
    });
    expect(copied).toContain("## Weekly trend");
    caretIn("intro");
    press("Enter");
    const before = lines().length;
    pasteText(copied);
    expect(lines().filter((line) => line.startsWith("component:"))).toHaveLength(2);
    expect(lines().length).toBeGreaterThan(before);
    const ids = [...document.querySelectorAll("[data-block]")].map((row) =>
      row.getAttribute("data-block"),
    );
    expect(new Set(ids).size).toBe(ids.length);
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
            editBatch={vi.fn(async () => Promise.resolve())}
            canEdit
          />
        </PageChatProvider>
      </OpenAppProvider>,
    );

    openTools("chart_block", "Block actions");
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

  it("asks Dipper to insert, not replace, on the page an empty document opens on", () => {
    const store = openAppStore();
    const seen: (DocumentFocus | undefined)[] = [];
    const chat: PageChat = {
      conversations: [],
      ask: () => {
        seen.push(store.get()?.document?.focus());
      },
      open: () => undefined,
    };
    const askOn = (blocks: readonly DocumentBlock[]): void => {
      render(
        <OpenAppProvider value={store}>
          <PageChatProvider value={chat}>
            <AppView
              app={{ ...BLANK_DOC, document: { blocks: [...blocks] } }}
              theme={THEME}
              weekStart="monday"
              timezone="America/New_York"
              api={sampleApi()}
              edit={vi.fn(async () => Promise.resolve())}
              editBatch={vi.fn(async () => Promise.resolve())}
              canEdit
            />
          </PageChatProvider>
        </OpenAppProvider>,
      );
      fireEvent.click(screen.getByRole("button", { name: "Ask Dipper" }));
      const input = screen.getByLabelText("Ask Dipper prompt");
      fireEvent.change(input, { target: { value: "Write an opening" } });
      fireEvent.submit(input.closest("form") ?? input);
      cleanup();
    };

    askOn([]);
    askOn([{ id: "b1", type: "text", text: "" }]);
    expect(seen).toEqual([{ position: 0 }, { position: 0, blockId: "b1", replace: true }]);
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

    caretIn("b1");
    type("maya");
    press("@");
    expect(screen.queryByRole("listbox", { name: "Insert live metric" })).toBeNull();

    // After a space, `@` opens the metric picker.
    press("z", { ctrlKey: true });
    type("March revenue reached ");
    press("@");
    const picker = screen.getByRole("listbox", { name: "Insert live metric" });
    expect(picker).toBeDefined();
    await waitFor(() => {
      expect(screen.getByRole("option", { name: /Net revenue/ })).toBeDefined();
    });
    fireEvent.click(screen.getByRole("option", { name: /Net revenue/ }));

    expect(screen.queryByRole("listbox", { name: "Insert live metric" })).toBeNull();
    // What was typed is saved first, and the metric in one change with what it reads.
    expect(batches).toHaveLength(2);
    expect(batches[1]).toEqual([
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

    const clickChip = async (token: string): Promise<void> => {
      fireEvent.click(
        await waitFor(() => {
          const chip = document.querySelector(`[data-metric='${token}']`);
          if (chip === null) {
            throw new Error(`There is no ${token}`);
          }
          return chip;
        }),
      );
    };
    await clickChip("{{metric:totals:sales.net_revenue}}");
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
    await clickChip("{{metric:metric_orders_count:orders.count}}");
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
    const editBatch = vi.fn(async () => Promise.resolve());
    const { unmount } = render(
      <AppView
        app={BLANK_DOC}
        theme={THEME}
        weekStart="monday"
        timezone="America/New_York"
        api={sampleApi()}
        onInputsChange={() => undefined}
        edit={async () => Promise.resolve()}
        editBatch={editBatch}
        canEdit
      />,
    );

    caretIn("b1");
    type("Q4");
    press("/");
    expect(screen.queryByRole("listbox", { name: "Insert block" })).toBeNull();

    // Open BlockActionsMenu and dismiss it with Escape.
    openTools("b1", "Block actions");
    const menu = screen.getByRole("menu", { name: "Block actions" });
    expect(menu).toBeDefined();
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "Block actions" })).toBeNull();

    // Debounced typing flushes cleanly on unmount instead of dropping.
    type("/Q3 summary");
    unmount();
    expect(editBatch).toHaveBeenCalledWith([
      { op: "document.block.update", id: "b1", set: { text: "Q4/Q3 summary" } },
    ]);
  });

  it("leaves an outside edit in place on undo, and preserves Markdown links beside live metrics", async () => {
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

    // Once the agent has changed the page, Cmd+Z takes back nothing from before that.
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
    caretIn("b1");
    type("Local note");
    leave();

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
      expect(lines()).toEqual(["text: Local note", "text: Added by Dipper"]);
    });
    fireEvent.keyDown(window, { key: "z", metaKey: true });
    expect(lines()).toEqual(["text: Local note", "text: Added by Dipper"]);
  });
});
