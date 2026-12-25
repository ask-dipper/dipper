import type { App, DatasetResult } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "bun:test";
import { SETTING } from "../../../stories/sample-custom-app.ts";
import { draftView, failing, fakeApi } from "../../../test/client/fake-api.ts";
import type { Api } from "../api.ts";
import { OpenedApp } from "../pages/app/opened-app.tsx";

const NOTEBOOK: App = {
  id: "refund-reasons",
  title: "Why do people return things?",
  notebook: true,
  datasets: {
    reasons: {
      source: "warehouse",
      sql: "select reason, count(*) as returns from lake.raw.returns",
    },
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
    expect(reasons.getByText(/lake/).closest("pre")?.textContent).toContain(
      "from lake.raw.returns",
    );
    expect(screen.getByText("Mostly size.")).toBeDefined();
    expect(screen.queryByRole("button", { name: /Publish/ })).toBeNull();
    expect(runNotebook).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Run all" }));
    expect(runNotebook).toHaveBeenCalledWith(NOTEBOOK.id, undefined);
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
    expect(runNotebook).toHaveBeenCalledWith(NOTEBOOK.id, "top");
    const reasons = await step("reasons");
    expect(await reasons.findByText("There is no table lake.raw.returns.")).toBeDefined();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Run all" }).hasAttribute("disabled")).toBe(false);
    });
  });
});
