import {
  HIDDEN_CODE,
  type App,
  type AppCan,
  type DatasetResult,
  type OpenedApp as LiveApp,
} from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "bun:test";
import { SETTING } from "../../../stories/sample-custom-app.ts";
import { draftView, failing, fakeApi } from "../../../test/client/fake-api.ts";
import type { Api } from "../api.ts";
import type { Opened } from "../drafts/open.ts";
import { PageChatProvider } from "../page-chat.ts";
import { OpenedApp } from "../pages/app/opened-app.tsx";

const REASONS = "select reason, count(*) as returns from lake.raw.returns";

const ANALYSIS: App = {
  id: "refund-reasons",
  title: "Why do people return things?",
  analysis: true,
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
  ungoverned: { warnings: [] },
  ran,
});

const NO_CHANGES: AppCan = {
  edit: false,
  comment: true,
  settings: false,
  setVisibility: false,
  setOwner: false,
  lock: false,
  archive: false,
  restore: false,
};

const UNPUBLISHED: Opened = { app: undefined, draft: draftView(ANALYSIS, { published: false }) };

function open(commands: Partial<Api>, opened = UNPUBLISHED) {
  const ask = vi.fn();
  render(
    <PageChatProvider value={{ conversations: [], ask, open: vi.fn() }}>
      <OpenedApp
        id={ANALYSIS.id}
        opened={opened}
        api={fakeApi({ listPins: async () => Promise.resolve([]), ...commands })}
        reopen={vi.fn()}
        setting={SETTING}
      />
    </PageChatProvider>,
  );
  return ask;
}

const NEVER = { at: null, changed: true };

const step = async (name: string) => within(await screen.findByRole("region", { name }));

describe("AnalysisPage", () => {
  it("shows each step's code and says it hasn't run, until the person runs them all", async () => {
    let ran = false;
    const runAnalysis = vi.fn(async () => {
      ran = true;
      return Promise.resolve({ ran: ["reasons", "top"] });
    });
    open({
      runAnalysis,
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
    expect(screen.getByRole("button", { name: /Publish/ })).toBeDefined();
    expect(runAnalysis).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Run all" }));
    await waitFor(() => {
      expect(runAnalysis).toHaveBeenCalledWith(ANALYSIS.id, undefined, true);
    });
    expect(await (await step("reasons")).findByText("Too small")).toBeDefined();
    expect((await step("top")).getByText(/^1 row, ran /)).toBeDefined();
  });

  it("runs one step, and says at the step that failed why it stopped", async () => {
    const runAnalysis = vi.fn(failing("Step reasons: There is no table lake.raw.returns."));
    open({
      runAnalysis,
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
      expect(runAnalysis).toHaveBeenCalledWith(ANALYSIS.id, "top", true);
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
      return Promise.resolve(draftView(ANALYSIS, { published: false, version: 2 }));
    });
    const runAnalysis = vi.fn(async () => {
      order.push("run");
      return Promise.resolve({ ran: ["top"] });
    });
    open({ editApp, runAnalysis, runDataset: async () => Promise.resolve(kept([], NEVER)) });

    const box = (await step("top")).getByRole("textbox", { name: "Code of top" });
    fireEvent.change(box, { target: { value: sql } });
    box.focus();
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    await waitFor(() => {
      expect(order).toEqual(["edit", "run"]);
    });
    expect(editApp).toHaveBeenCalledWith(ANALYSIS.id, [set]);
  });

  it("keeps refused code in its box, says why, and doesn't run it", async () => {
    const runAnalysis = vi.fn(async () => Promise.resolve({ ran: ["top"] }));
    open({
      editApp: failing("SQL can't read $range here."),
      runAnalysis,
      runDataset: async () => Promise.resolve(kept([], NEVER)),
    });

    const top = await step("top");
    const box = top.getByRole("textbox", { name: "Code of top" });
    fireEvent.change(box, { target: { value: "select $range" } });
    box.focus();
    fireEvent.keyDown(box, { key: "Enter", metaKey: true });
    expect(await top.findByText("SQL can't read $range here.")).toBeDefined();
    expect(box).toHaveProperty("value", "select $range");
    expect(runAnalysis).not.toHaveBeenCalled();
  });

  it("picks the columns others see, which hide until then", async () => {
    const editApp = vi.fn(async () =>
      Promise.resolve(draftView(ANALYSIS, { published: false, version: 2 })),
    );
    open({
      editApp,
      runDataset: async () =>
        Promise.resolve(
          kept([{ reason: "Too small", returns: 41 }], { at: "2026-12-01", changed: false }),
        ),
    });
    const columns = within(
      await (await step("reasons")).findByRole("group", { name: "Columns of reasons others see" }),
    );
    const reason = columns.getByRole("button", { name: "reason" });
    expect(reason.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(reason);
    await waitFor(() => {
      expect(editApp).toHaveBeenCalledWith(ANALYSIS.id, [
        { op: "dataset.update", name: "reasons", set: { shared: ["reason"] } },
      ]);
    });
  });

  it("asks Dipper to make a step a metric", async () => {
    const ask = open({ runDataset: async () => Promise.resolve(kept([], NEVER)) });
    const button = (await step("reasons")).getByRole("button", { name: "Make a metric" });
    fireEvent.click(button);
    expect(ask).toHaveBeenCalledWith({ text: "Make the step reasons a metric." });
  });

  it("shows others the published rows, with no code and nothing to run or edit", async () => {
    const { datasets = {} } = ANALYSIS;
    const app: LiveApp = {
      ...ANALYSIS,
      datasets: Object.fromEntries(
        Object.keys(datasets).map((name) => [name, { source: "derived", sql: HIDDEN_CODE }]),
      ),
      can: NO_CHANGES,
    };
    const runDataset = vi.fn(async () =>
      Promise.resolve(
        kept([{ reason: "Too small", returns: "[hidden]" }], { at: "2026-12-01", changed: false }),
      ),
    );
    open({ runDataset }, { app, draft: undefined });
    const reasons = await step("reasons");
    expect(await reasons.findByText("Too small")).toBeDefined();
    expect(reasons.queryAllByRole("button", { name: /reasons/ })).toEqual([]);
    expect(screen.queryByText(HIDDEN_CODE)).toBeNull();
    for (const name of [/Run/, /Edit/, /Publish/, /Make a metric/]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
  });
});
