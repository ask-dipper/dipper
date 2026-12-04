// @vitest-environment happy-dom
// The states every tile shares (concept/interface.md#shared-states): each loads, fails, and comes
// back empty or restricted on its own, and tells a headless export when it has drawn.
import type { App, Component, DatasetResult } from "@dipper/core/browser";
import { fireEvent, render, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Api } from "../api.ts";
import {
  FAILED_MESSAGE,
  fakeApi,
  fakeDatasets,
  type FakeDataset,
  THEME,
} from "../../../test/client/fake-api.ts";
import { AppView } from "../app-view/app-view.tsx";

import type * as Markdown from "./markdown.tsx";

/** Whether a note throws while drawing. */
const crash = vi.hoisted(() => ({ on: false }));

vi.mock("./markdown.tsx", async (original) => ({
  ...(await original<typeof Markdown>()),
  MarkdownText: ({ text }: { text: string }) => {
    if (crash.on) {
      throw new Error("A component crashed while drawing.");
    }
    return <p>{text}</p>;
  },
}));

const loaded: DatasetResult = {
  columns: [{ name: "orders.count", title: "Orders Count", type: "number" }],
  current: { dates: null, rows: [{ "orders.count": 3 }], truncated: false },
  comparison: null,
  note: null,
};

const TYPES = ["kpi", "line", "scatter", "table"] as const;
type DataType = (typeof TYPES)[number];

/** A tile of this type that reads the dataset named like it. */
function tileOf(type: DataType | "bar", id: string = type): Component {
  if (type === "kpi") {
    return { id, type, dataset: id, field: "orders.count" };
  }
  if (type === "table") {
    return { id, type, dataset: id };
  }
  if (type === "scatter") {
    return { id, type, dataset: id, x: "orders.count", y: "orders.net_revenue" };
  }
  return { id, type, dataset: id, y: ["orders.count"] };
}

function appOf(components: readonly Component[]): App {
  const datasets: NonNullable<App["datasets"]> = {};
  for (const component of components) {
    if ("dataset" in component) {
      datasets[component.dataset] = { measures: ["orders.count"] };
    }
  }
  return {
    id: "sales",
    title: "Sales",
    datasets,
    // Side by side, three columns each.
    layout: components.map((component, index) => ({
      ...component,
      at: { x: index * 3, y: 0, w: 3, h: 16 },
    })),
  };
}

/** Draws the app, and finds each tile and whether the page has told an export it is ready. */
function renderApp(components: readonly Component[], api: Partial<Api>) {
  const { container } = render(
    <AppView
      app={appOf(components)}
      theme={THEME}
      weekStart="monday"
      timezone="America/New_York"
      api={fakeApi(api)}
    />,
  );
  const tile = (id: string): HTMLElement => {
    const element = container.querySelector<HTMLElement>(`[data-component="${id}"]`);
    if (element === null) {
      throw new Error(`No tile ${id}.`);
    }
    return element;
  };
  // Components report they've drawn on an animation frame, so give them a moment.
  const readySoon = async (): Promise<boolean> =>
    waitFor(
      () => {
        expect(container.querySelector("[data-ready]")).not.toBeNull();
      },
      { timeout: 300 },
    ).then(
      () => true,
      () => false,
    );
  return { tile, readySoon };
}

const one = (type: DataType, state: FakeDataset) =>
  renderApp([tileOf(type)], { runDataset: fakeDatasets({ [type]: state }) });

describe.each(TYPES)("a %s tile", (type) => {
  it("loads as a skeleton in its own shape, and holds back the ready signal", async () => {
    const page = one(type, "loading");
    const tile = page.tile(type);
    expect(within(tile).getByRole("status", { name: "Loading" })).toBeDefined();
    expect(tile.getAttribute("aria-busy")).toBe("true");
    expect(within(tile).queryByRole("alert")).toBeNull();
    expect(await page.readySoon()).toBe(false);
  });

  it("shows an inline error with Retry when its dataset fails, and counts as drawn", async () => {
    const page = one(type, "failed");
    const alert = await within(page.tile(type)).findByRole("alert");
    expect(alert.textContent).toContain("Couldn’t load this tile.");
    expect(alert.textContent).toContain(FAILED_MESSAGE);
    expect(within(alert).getByRole("button", { name: "Retry" })).toBeDefined();
    expect(page.tile(type).getAttribute("aria-busy")).toBeNull();
    expect(await page.readySoon()).toBe(true);
  });

  it("says no data matches when its dataset has no rows, and counts as drawn", async () => {
    const page = one(type, "empty");
    const tile = page.tile(type);
    expect(await within(tile).findByText("No data matches these filters.")).toBeDefined();
    expect(within(tile).queryByRole("alert")).toBeNull();
    expect(within(tile).queryByRole("status")).toBeNull();
    expect(await page.readySoon()).toBe(true);
  });
});

describe("a markdown tile", () => {
  const notes: Component = { id: "notes", type: "markdown", text: "Read me" };

  it("shows the text the app holds without reading a dataset, and counts as drawn", async () => {
    const page = renderApp([notes], {});
    await waitFor(() => {
      expect(within(page.tile("notes")).getByText("Read me")).toBeDefined();
    });
    const tile = page.tile("notes");
    expect(within(tile).queryByRole("status")).toBeNull();
    expect(await page.readySoon()).toBe(true);
  });
});

describe("tiles on one page", () => {
  it("each show their own state, so one that fails never blanks the others", async () => {
    const tiles = [
      tileOf("kpi", "a"),
      tileOf("kpi", "b"),
      tileOf("table", "c"),
      tileOf("bar", "d"),
    ];
    const runDataset = fakeDatasets({ a: loaded, b: "failed", c: "loading", d: "restricted" });
    const page = renderApp(tiles, { runDataset });
    expect(await within(page.tile("a")).findByText("3")).toBeDefined();
    expect(await within(page.tile("b")).findByRole("alert")).toBeDefined();
    expect(within(page.tile("c")).getByRole("status", { name: "Loading" })).toBeDefined();
    expect(await within(page.tile("d")).findByText("Restricted")).toBeDefined();
    expect(within(page.tile("a")).queryByRole("alert")).toBeNull();
  });

  it("reload only the dataset of the tile whose Retry was pressed", async () => {
    const states: Record<string, FakeDataset> = { a: "failed", b: "failed" };
    const runDataset = vi.fn(fakeDatasets(states));
    const page = renderApp([tileOf("kpi", "a"), tileOf("kpi", "b")], { runDataset });
    const retry = await within(page.tile("a")).findByRole("button", { name: "Retry" });
    await within(page.tile("b")).findByRole("alert");
    states["a"] = loaded;
    fireEvent.click(retry);
    expect(within(page.tile("a")).getByRole("status", { name: "Loading" })).toBeDefined();
    expect(await within(page.tile("a")).findByText("3")).toBeDefined();
    expect(within(page.tile("b")).getByRole("alert")).toBeDefined();
    expect(runDataset.mock.calls.map(([, dataset]) => dataset)).toEqual(["a", "b", "a"]);
  });

  it("title a Markdown tile once: its text's first heading goes in the bar, not the text too", async () => {
    const notes: Component = { id: "notes", type: "markdown", text: "# Notes\n\nRead me" };
    const page = renderApp([notes], {});
    await waitFor(() => {
      expect(within(page.tile("notes")).getByText("Read me")).toBeDefined();
    });
    const headings = within(page.tile("notes")).getAllByRole("heading");
    expect(headings.map((heading) => heading.textContent)).toEqual(["Notes"]);
    expect(headings[0]?.closest("header")).not.toBeNull();
  });

  it("keep working when one crashes while drawing, and Retry draws that one again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    crash.on = true;
    const notes: Component = { id: "notes", type: "markdown", text: "Read me", title: "Notes" };
    const page = renderApp([tileOf("kpi", "a"), notes], {
      runDataset: fakeDatasets({ a: loaded }),
    });
    // The crash replaces the tile's element, so look the tile up again each time.
    const alert = await waitFor(() => within(page.tile("notes")).getByRole("alert"));
    expect(alert.textContent).toContain("Couldn’t load this tile.");
    expect(within(page.tile("notes")).getByText("Notes")).toBeDefined();
    // The other tile draws its number once its data loads, which may come after the crash.
    expect(await within(page.tile("a")).findByText("3")).toBeDefined();
    // The crashed tile counts as drawn, so an export of the page doesn't wait forever.
    expect(await page.readySoon()).toBe(true);
    crash.on = false;
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    await waitFor(() => {
      expect(within(page.tile("notes")).getByText("Read me")).toBeDefined();
    });
    expect(within(page.tile("notes")).queryByRole("alert")).toBeNull();
    expect(await page.readySoon()).toBe(true);
  });
});
