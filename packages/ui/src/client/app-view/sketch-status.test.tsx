import type { App } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "bun:test";
import { pageOf } from "../../../test/client/components/page.tsx";
import type { SendOp } from "../data/app-edit.ts";
import { PageChatProvider, type PageChat } from "../page-chat.ts";
import { PageProvider } from "../page.ts";
import { SketchStatus } from "./sketch-status.tsx";

const at = { x: 0, y: 0, w: 4, h: 8 };

const SKETCH: App = {
  id: "weekly-sales",
  title: "Weekly sales",
  sketch: true,
  layout: [
    { id: "rev", type: "kpi", at, placeholder: { wants: ["sales.net_revenue"] } },
    { id: "ret", type: "kpi", at: { ...at, x: 4 }, placeholder: { wants: ["returns.rate"] } },
  ],
};

const REAL = { id: "note", type: "markdown", at: { ...at, y: 8 }, text: "Real." } as const;

const layoutOf = (app: App) => (Array.isArray(app.layout) ? app.layout : []);

/** The sketch with one real component beside its placeholders. */
const MOSTLY: App = { ...SKETCH, layout: [...layoutOf(SKETCH), REAL] };

interface Options {
  readonly gaps?: Record<string, string[]>;
  readonly edit?: SendOp;
  readonly canEdit?: boolean;
}

function show(app: App, { gaps = {}, edit, canEdit = false }: Options = {}) {
  const chat: PageChat = { conversations: [], ask: vi.fn(), open: vi.fn() };
  const view = render(
    <PageChatProvider value={chat}>
      <PageProvider value={{ ...pageOf(app), gaps, canEdit }}>
        <SketchStatus edit={edit} />
      </PageProvider>
    </PageChatProvider>,
  );
  return { ...view, ask: chat.ask };
}

describe("a sketch's label in the heading", () => {
  it("wears the Sketch badge and says no number is real while every card is a placeholder", () => {
    show(SKETCH);
    expect(screen.getByText("Sketch")).toBeTruthy();
    expect(screen.getByRole("button").textContent).toBe("SketchNo numbers on this page are real.");
  });

  it("counts the placeholders left once any card is real, and says the rest when opened", () => {
    show(MOSTLY, { gaps: { ret: ["returns.rate"] } });
    const chip = screen.getByRole("button", { name: "2 placeholders" });
    expect(screen.queryByText("Sketch")).toBeNull();
    fireEvent.click(chip);
    const menu = screen.getByRole("dialog");
    expect(within(menu).getByText("2 cards are still placeholders.")).toBeTruthy();
    expect(within(menu).getByText("1 ready")).toBeTruthy();
    expect(within(menu).getByText("1 needs a metric")).toBeTruthy();
    // A viewer can't promote, and nobody adds a callout outside editing.
    expect(within(menu).queryByRole("button")).toBeNull();
  });

  it("offers an editor Promote all, which asks Dipper and closes", () => {
    const { ask } = show(MOSTLY, { canEdit: true });
    fireEvent.click(screen.getByRole("button", { name: "2 placeholders" }));
    fireEvent.click(screen.getByRole("button", { name: "Promote all" }));
    expect(ask).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("adds a callout to the page while editing, even once no placeholder is left", async () => {
    const edit = vi.fn<SendOp>().mockResolvedValue(undefined);
    show({ ...SKETCH, layout: [REAL] }, { edit, canEdit: true });
    fireEvent.click(screen.getByRole("button", { name: "Sketch" }));
    fireEvent.click(screen.getByRole("button", { name: "Add page callout" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Callout text"), {
      target: { value: "For the Monday meeting." },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(edit.mock.calls[0]?.[0]).toMatchObject({
      op: "callout.add",
      callout: { text: "For the Monday meeting." },
    });
  });

  it("is not there on an app that isn't a sketch, or a finished sketch outside editing", () => {
    const { container, rerender } = show({ ...SKETCH, sketch: false });
    expect(container.textContent).toBe("");
    rerender(
      <PageProvider value={pageOf({ ...SKETCH, layout: [REAL] })}>
        <SketchStatus />
      </PageProvider>,
    );
    expect(container.textContent).toBe("");
  });
});
