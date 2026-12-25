import type { App, DatasetResult } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "bun:test";
import { SETTING } from "../../../stories/sample-custom-app.ts";
import { draftView, failing, fakeApi } from "../../../test/client/fake-api.ts";
import type { Api } from "../api.ts";
import { OpenedApp } from "../pages/app/opened-app.tsx";

const REASONS = "select reason, count(*) as returns from lake.raw.returns";

const NOTEBOOK: App = {
  id: "refund-reasons",
  title: "Why do people return things?",
  notebook: true,
  datasets: {
    reasons: { source: "warehouse", sql: REASONS },
    top: { source: "derived", sql: "select * from reasons limit 1" },
  },
  layout: [
    { id: "answer", type: "markdown", text: "Mostly size.", at: { x: 0, y: 0, w: 12, h: 4 } },
    { id: "top_table", type: "table", dataset: "top", at: { x: 0, y: 4, w: 12, h: 12 } },
  ],
};

const kept = (
  rows: DatasetResult["current"]["rows"],
  ran: NonNullable<DatasetResult["ran"]>,
): DatasetResult => ({
  columns: [
    { name: "reason", title: "Reason", type: "string" },
    { name: "returns", title: "Returns", type: "number" },
  ],
  current: { dates: null, rows, truncated: false },
  comparison: null,
  note: null,
  analysis: { label: "Analysis", warnings: [] },
  ran,
});

function open(commands: Partial<Api>) {
  render(
    <OpenedApp
      id={NOTEBOOK.id}
      opened={{ app: undefined, draft: draftView(NOTEBOOK, { published: false }) }}
      api={fakeApi({ listPins: async () => Promise.resolve([]), ...commands })}
      reopen={vi.fn()}
      setting={SETTING}
    />,
  );
}

const NEVER = { at: null, changed: true };

const step = async (name: string) => within(await screen.findByRole("region", { name }));

describe("NotebookPage", () => {
  it("shows each step's code and says it hasn't run, until the person runs them all", async () => {
    let ran = false;
    const runNotebook = vi.fn(async () => {
      ran = true;
      return Promise.resolve({ ran: ["reasons", "top"] });
    });
    open({
      runNotebook,
      runDataset: async () =>
        Promise.resolve(
          ran
            ? kept([{ reason: "Too small", returns: 41 }], {
                at: new Date().toISOString(),
                changed: false,
              })
            : kept([], { at: null, changed: false }),
        ),
    });

    const reasons = await step("reasons");
    expect(await reasons.findByText("Not run yet")).toBeDefined();
    expect(reasons.getByRole("textbox", { name: "Code of reasons" })).toHaveProperty(
      "value",
      REASONS,
    );
    expect(screen.getByText("Mostly size.")).toBeDefined();
    expect(screen.queryByRole("button", { name: /Publish/ })).toBeNull();
    expect(runNotebook).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Run all" }));
    await waitFor(() => {
      expect(runNotebook).toHaveBeenCalledWith(NOTEBOOK.id, undefined);
    });
    expect(await (await step("reasons")).findByText("Too small")).toBeDefined();
    expect((await step("top")).getByText(/^1 row, ran /)).toBeDefined();
  });

  it("runs one step, and says at the step that failed why it stopped", async () => {
    const runNotebook = vi.fn(failing("Step reasons: There is no table lake.raw.returns."));
    open({
      runNotebook,
      runDataset: async () =>
        Promise.resolve(
          kept([{ reason: "Too small", returns: 41 }], {
            at: new Date().toISOString(),
            changed: true,
          }),
        ),
    });

    const top = await step("top");
    expect(await top.findByText(/Changed since\.$/)).toBeDefined();
    fireEvent.click(top.getByRole("button", { name: "Run top" }));
    await waitFor(() => {
      expect(runNotebook).toHaveBeenCalledWith(NOTEBOOK.id, "top");
    });
    const reasons = await step("reasons");
    expect(await reasons.findByText("There is no table lake.raw.returns.")).toBeDefined();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Run all" }).hasAttribute("disabled")).toBe(false);
    });
  });

  it("keeps what was typed in a step's code before it runs the step", async () => {
    const order: string[] = [];
    const sql = "select * from reasons limit 3";
    const set = { op: "dataset.update", name: "top", set: { sql } };
    const editApp = vi.fn(async () => {
      order.push("edit");
      return Promise.resolve(draftView(NOTEBOOK, { published: false, version: 2 }));
    });
    const runNotebook = vi.fn(async () => {
      order.push("run");
      return Promise.resolve({ ran: ["top"] });
    });
    open({ editApp, runNotebook, runDataset: async () => Promise.resolve(kept([], NEVER)) });

    const box = (await step("top")).getByRole("textbox", { name: "Code of top" });
    fireEvent.change(box, { target: { value: sql } });
    box.focus();
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    await waitFor(() => {
      expect(order).toEqual(["edit", "run"]);
    });
    expect(editApp).toHaveBeenCalledWith(NOTEBOOK.id, [set]);
  });

  it("keeps refused code in its box, says why, and doesn't run it", async () => {
    const runNotebook = vi.fn(async () => Promise.resolve({ ran: ["top"] }));
    open({
      editApp: failing("SQL can't read $range here."),
      runNotebook,
      runDataset: async () => Promise.resolve(kept([], NEVER)),
    });

    const top = await step("top");
    const box = top.getByRole("textbox", { name: "Code of top" });
    fireEvent.change(box, { target: { value: "select $range" } });
    box.focus();
    fireEvent.keyDown(box, { key: "Enter", metaKey: true });
    expect(await top.findByText("SQL can't read $range here.")).toBeDefined();
    expect(box).toHaveProperty("value", "select $range");
    expect(runNotebook).not.toHaveBeenCalled();
  });
});
