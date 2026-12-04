// @vitest-environment happy-dom
// Hand edits on an app's page (concept/apps.md#hand-edits): while editing is on, an editor renames
// a card on the card itself and changes the rest from its Edit menu. Each change is the op the
// agent sends.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppPage } from "./app-page.tsx";
import {
  startEditing,
  menuOf,
  pageApi,
  sentOps,
  withFields,
} from "../../../../test/client/pages/hand-edit-page.tsx";
import type { Api } from "../../api.ts";
import { kpiAt } from "../../../../test/client/pages/app-page-fixtures.ts";

async function editing(api: Api): Promise<void> {
  render(<AppPage id="sales" api={api} />);
  await startEditing();
}

beforeEach(() => {
  window.history.replaceState(null, "", "/apps/sales");
});

it("shows no title box or Edit menu until editing is on", async () => {
  render(<AppPage id="sales" api={pageApi()} />);
  expect(await screen.findByRole("heading", { name: "Orders" })).toBeTruthy();
  expect(screen.queryAllByRole("textbox", { name: "Title" })).toEqual([]);
  expect(screen.queryByRole("button", { name: "Edit Orders" })).toBeNull();
});

it("renames a card on the card itself", async () => {
  const editApp = sentOps();
  await editing(pageApi({ editApp }));
  const [box] = await screen.findAllByRole("textbox", { name: "Title" });
  if (box === undefined) {
    throw new Error("No title box.");
  }
  fireEvent.change(box, { target: { value: "  Orders placed " } });
  fireEvent.keyDown(box, { key: "Enter" });
  fireEvent.blur(box);
  expect(editApp).toHaveBeenCalledExactlyOnceWith("sales", {
    op: "component.update",
    id: "orders",
    set: { title: "Orders placed" },
  });
});

it("removes a card's title when its box is cleared, so it takes its automatic one", async () => {
  const editApp = sentOps();
  await editing(pageApi({ editApp }));
  const [box] = await screen.findAllByRole("textbox", { name: "Title" });
  if (box === undefined) {
    throw new Error("No title box.");
  }
  fireEvent.change(box, { target: { value: " " } });
  fireEvent.blur(box);
  expect(editApp).toHaveBeenCalledExactlyOnceWith("sales", {
    op: "component.update",
    id: "orders",
    set: { title: null },
  });
});

it("puts a card's old title back on Escape, and keeps nothing", async () => {
  const editApp = sentOps();
  await editing(pageApi({ editApp }));
  const [box] = await screen.findAllByRole("textbox", { name: "Title" });
  if (box === undefined) {
    throw new Error("No title box.");
  }
  fireEvent.change(box, { target: { value: "Something else" } });
  fireEvent.keyDown(box, { key: "Escape" });
  fireEvent.blur(box);
  expect(box).toHaveProperty("value", "Orders");
  expect(editApp).not.toHaveBeenCalled();
});

it("gives every card but a section an Edit menu", async () => {
  await editing(pageApi());
  await waitFor(() => {
    expect(screen.getAllByRole("button", { name: /^Edit / })).toHaveLength(4);
  });
  const buttons = screen.getAllByRole("button", { name: /^Edit / });
  expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual([
    "Edit Orders",
    "Edit By status",
    "Edit Count and total",
    "Edit Notes",
  ]);
});

it("scrolls the docked menu's exact tile even when its ID contains a quote", async () => {
  const id = 'sales"total';
  const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
  await editing(
    pageApi(
      {},
      {
        id: "sales",
        title: "Sales",
        datasets: { totals: { measures: ["orders.count"] } },
        layout: [kpiAt(id, "Orders", { x: 0, y: 0, w: 4, h: 8 })],
      },
    ),
  );
  await menuOf("Orders");
  const tile = [...document.querySelectorAll("[data-tile]")].find(
    (node) => node.getAttribute("data-tile") === id,
  );
  expect(tile).toBeDefined();
  await waitFor(() => {
    expect(scrolled.mock.instances).toContain(tile);
  });
});

it("opens a card's Edit menu with focus in it, and closes it with Escape", async () => {
  await editing(pageApi());
  const button = await screen.findByRole("button", { name: "Edit Orders" });
  expect(button.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(button);
  const menu = await screen.findByRole("complementary", { name: "Edit Orders" });
  expect(button.getAttribute("aria-expanded")).toBe("true");
  expect(document.activeElement).toBe(within(menu).getByRole("textbox", { name: "Title" }));
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByRole("complementary", { name: "Edit Orders" })).toBeNull();
  // Focus goes back to where it was, for a keyboard.
  expect(document.activeElement).toBe(button);
});

it("keeps what was typed when a click outside closes the menu, but not after Escape", async () => {
  const editApp = sentOps();
  await editing(pageApi({ editApp }));
  const title = async (): Promise<HTMLElement> => {
    fireEvent.click(await screen.findByRole("button", { name: "Edit Orders" }));
    const menu = await screen.findByRole("complementary", { name: "Edit Orders" });
    return within(menu).getByRole("textbox", { name: "Title" });
  };
  const first = await title();
  fireEvent.change(first, { target: { value: "Orders placed" } });
  fireEvent.pointerDown(document.body);
  const second = await title();
  fireEvent.change(second, { target: { value: "Thrown away" } });
  fireEvent.keyDown(second, { key: "Escape" });
  expect(screen.queryByRole("complementary", { name: "Edit Orders" })).toBeNull();
  expect(editApp).toHaveBeenCalledExactlyOnceWith("sales", {
    op: "component.update",
    id: "orders",
    set: { title: "Orders placed" },
  });
});

it("closes the menu with a click outside it, and keeps it open for a click inside", async () => {
  await editing(pageApi());
  fireEvent.click(await screen.findByRole("button", { name: "Edit Orders" }));
  const menu = await screen.findByRole("complementary", { name: "Edit Orders" });
  fireEvent.pointerDown(within(menu).getByRole("textbox", { name: "Title" }));
  expect(screen.getByRole("complementary", { name: "Edit Orders" })).toBeTruthy();
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole("complementary", { name: "Edit Orders" })).toBeNull();
});

it("closes the menu when its Edit button is clicked again", async () => {
  await editing(pageApi());
  const button = await screen.findByRole("button", { name: "Edit Orders" });
  fireEvent.click(button);
  expect(await screen.findByRole("complementary", { name: "Edit Orders" })).toBeTruthy();
  fireEvent.pointerDown(button);
  fireEvent.click(button);
  expect(screen.queryByRole("complementary", { name: "Edit Orders" })).toBeNull();
});

it("closes the menu when editing goes off", async () => {
  await editing(pageApi());
  fireEvent.click(await screen.findByRole("button", { name: "Edit Orders" }));
  expect(await screen.findByRole("complementary", { name: "Edit Orders" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Done editing" }));
  expect(screen.queryByRole("complementary", { name: "Edit Orders" })).toBeNull();
});

it("keeps the page as it is when a hand edit comes back: no data runs again, and the menu stays open", async () => {
  // The server answers with the draft the edit made, as the real one does.
  const editApp = sentOps(withFields("orders", { format: { style: "currency" } }));
  const runDataset = vi.fn(pageApi().runDataset);
  await editing(pageApi({ editApp, runDataset }));
  const format = within(await menuOf("Orders")).getByRole("group", { name: "Format for Count" });
  const runs = runDataset.mock.calls.length;
  fireEvent.click(within(format).getByRole("button", { name: "Dollars" }));
  await screen.findByRole("complementary", { name: "Draft" });
  await waitFor(() => {
    expect(format.textContent).toContain("$3");
  });
  expect(format.isConnected).toBe(true);
  expect(screen.getByRole("complementary", { name: "Edit Orders" })).toBeTruthy();
  expect(runDataset).toHaveBeenCalledTimes(runs);
});

/** Opens the field's row in the menu's list, found by the name it shows, and gives the row. */
function openField(menu: HTMLElement, shown: string): HTMLElement {
  const row = within(menu).getByRole("button", { name: new RegExp(`^${shown}`) });
  fireEvent.click(row);
  const item = row.closest("li");
  if (item === null) {
    throw new Error(`No row for ${shown}.`);
  }
  return item;
}

describe("names", () => {
  it("renames a chart's measure, keeping the names it has", async () => {
    const editApp = sentOps();
    await editing(pageApi({ editApp }));
    const menu = await menuOf("By status");
    const measures = within(menu).getByRole("region", { name: "Measures" });
    // The list names each measure as the chart does.
    expect(within(measures).getByRole("button", { name: /^Sales/ })).toBeTruthy();
    const count = within(openField(measures, "Count")).getByRole("textbox", {
      name: "Name for Count",
    });
    expect(count).toHaveProperty("value", "");
    expect(count.getAttribute("placeholder")).toBe("Count");
    fireEvent.change(count, { target: { value: "Orders" } });
    fireEvent.blur(count);
    expect(editApp).toHaveBeenCalledExactlyOnceWith("sales", {
      op: "component.update",
      id: "trend",
      set: { labels: { "orders.total": "Sales", "orders.count": "Orders" } },
    });
  });

  it("removes the labels when the last name is cleared, so the model's names return", async () => {
    const editApp = sentOps();
    await editing(pageApi({ editApp }));
    const menu = await menuOf("By status");
    const sales = within(openField(menu, "Sales")).getByRole("textbox", { name: "Name for Total" });
    expect(sales).toHaveProperty("value", "Sales");
    fireEvent.change(sales, { target: { value: "" } });
    fireEvent.blur(sales);
    expect(editApp).toHaveBeenCalledExactlyOnceWith("sales", {
      op: "component.update",
      id: "trend",
      set: { labels: null },
    });
  });

  it("lists every column of a table that shows them all, and opens one at a time", async () => {
    await editing(pageApi());
    const menu = await menuOf("Count and total");
    const columns = within(menu).getByRole("region", { name: "Columns" });
    const rows = within(columns).getAllByRole("button", { expanded: false });
    expect(rows.map((row) => row.textContent)).toEqual(["Status", "Count", "Total"]);
    openField(columns, "Count");
    expect(within(columns).getByRole("textbox", { name: "Name for Count" })).toBeTruthy();
    openField(columns, "Total");
    expect(within(columns).queryByRole("textbox", { name: "Name for Count" })).toBeNull();
    expect(within(columns).getByRole("textbox", { name: "Name for Total" })).toBeTruthy();
  });

  it("names a scatter plot's two axes", async () => {
    const app = withFields("trend", { type: "scatter", x: "orders.count", y: "orders.total" });
    const editApp = sentOps(app);
    await editing(pageApi({ editApp }, app));
    const menu = await menuOf("By status");
    const axes = within(menu).getByRole("region", { name: "Axes" });
    expect(within(axes).getByRole("button", { name: /^Sales/ })).toBeTruthy();
    const count = within(openField(axes, "Count")).getByRole("textbox", {
      name: "Name for Count",
    });
    fireEvent.change(count, { target: { value: "Orders" } });
    fireEvent.blur(count);
    expect(editApp).toHaveBeenCalledExactlyOnceWith("sales", {
      op: "component.update",
      id: "trend",
      set: { labels: { "orders.total": "Sales", "orders.count": "Orders" } },
    });
  });

  it("makes a scatter plot's axes logarithmic, and linear again", async () => {
    const plot = { type: "scatter", x: "orders.count", y: "orders.total" };
    const app = withFields("trend", { ...plot, x_scale: "log" });
    const editApp = sentOps(app);
    await editing(pageApi({ editApp }, app));
    const menu = await menuOf("By status");
    const axis = within(menu).getByRole("group", { name: "X axis scale" });
    const [linear, log] = within(axis).getAllByRole("button");
    expect(log?.getAttribute("aria-pressed")).toBe("true");
    // The menu shows each change at once, so the next click starts from it.
    fireEvent.click(linear ?? axis);
    fireEvent.click(log ?? axis);
    await waitFor(() => {
      expect(editApp.mock.calls).toEqual([
        ["sales", { op: "component.update", id: "trend", set: { x_scale: null } }],
        ["sales", { op: "component.update", id: "trend", set: { x_scale: "log" } }],
      ]);
    });
    const y = within(menu).getByRole("group", { name: "Y axis scale" });
    expect(within(y).getAllByRole("button")[0]?.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(y).getAllByRole("button")[1] ?? y);
    await waitFor(() => {
      expect(editApp.mock.calls.at(-1)).toEqual([
        "sales",
        { op: "component.update", id: "trend", set: { y_scale: "log" } },
      ]);
    });
  });

  it("has no names for a KPI", async () => {
    await editing(pageApi());
    const menu = await menuOf("Orders");
    expect(within(menu).queryByRole("region", { name: "Measures" })).toBeNull();
  });
});

const update = (id: string, set: Readonly<Record<string, unknown>>) => [
  "sales",
  { op: "component.update", id, set },
];

describe("formats", () => {
  it("sets a KPI's format, writing a sample in it", async () => {
    const editApp = sentOps();
    await editing(pageApi({ editApp }));
    const format = within(await menuOf("Orders")).getByRole("group", { name: "Format for Count" });
    expect(format.textContent).toContain("3");
    fireEvent.click(within(format).getByRole("button", { name: "Dollars" }));
    expect(editApp).toHaveBeenCalledExactlyOnceWith("sales", {
      op: "component.update",
      id: "orders",
      set: { format: { style: "currency" } },
    });
  });

  it("sets one measure's format on a chart, and puts back the model's", async () => {
    const formatted = withFields("trend", { formats: { "orders.total": { decimals: 0 } } });
    const editApp = sentOps(formatted);
    await editing(pageApi({ editApp }, formatted));
    const total = within(openField(await menuOf("By status"), "Sales")).getByRole("group", {
      name: "Format for Sales",
    });
    expect(total.textContent).toContain("120");
    fireEvent.click(within(total).getByRole("button", { name: "Shorten to K, M, and B" }));
    // The second change waits for the first, and builds on it.
    fireEvent.click(within(total).getByRole("button", { name: "Use the model’s format" }));
    await waitFor(() => {
      expect(editApp.mock.calls).toEqual([
        update("trend", { formats: { "orders.total": { decimals: 0, compact: true } } }),
        update("trend", { formats: null }),
      ]);
    });
  });

  it("builds quick clicks on each other, and sends nothing for the format it already has", async () => {
    const editApp = sentOps();
    await editing(pageApi({ editApp }));
    const total = within(openField(await menuOf("By status"), "Sales")).getByRole("group", {
      name: "Format for Sales",
    });
    fireEvent.click(within(total).getByRole("button", { name: "A plain number" }));
    fireEvent.click(within(total).getByRole("button", { name: "More decimals" }));
    fireEvent.click(within(total).getByRole("button", { name: "More decimals" }));
    fireEvent.click(within(total).getByRole("button", { name: "Dollars" }));
    await waitFor(() => {
      expect(editApp.mock.calls).toEqual([
        // A plain number's usual is at most 2 decimals, so More sets 3, then 4.
        update("trend", { formats: { "orders.total": { decimals: 3 } } }),
        update("trend", { formats: { "orders.total": { decimals: 4 } } }),
        update("trend", { formats: { "orders.total": { decimals: 4, style: "currency" } } }),
      ]);
    });
  });

  it("starts each measure from the format the whole chart sets", async () => {
    const formatted = withFields("trend", { format: { style: "currency", decimals: 0 } });
    const editApp = sentOps(formatted);
    await editing(pageApi({ editApp }, formatted));
    const total = within(openField(await menuOf("By status"), "Sales")).getByRole("group", {
      name: "Format for Sales",
    });
    expect(total.textContent).toContain("$120");
    const dollars = within(total).getByRole("button", { name: "Dollars" });
    expect(dollars.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(total).getByRole("button", { name: "A plain number" }));
    fireEvent.click(within(total).getByRole("button", { name: "More decimals" }));
    await waitFor(() => {
      expect(editApp.mock.calls).toEqual([
        update("trend", { formats: { "orders.total": { style: "number" } } }),
        update("trend", { formats: { "orders.total": { style: "number", decimals: 1 } } }),
      ]);
    });
  });

  it("formats only a table's number columns", async () => {
    await editing(pageApi());
    const menu = await menuOf("Count and total");
    expect(within(openField(menu, "Status")).queryByRole("group")).toBeNull();
    expect(
      within(openField(menu, "Count")).getByRole("group", { name: "Format for Count" }),
    ).toBeTruthy();
  });

  it("sums up a measure's own format in its row", async () => {
    const formatted = withFields("trend", {
      formats: { "orders.total": { style: "currency", decimals: 0 } },
    });
    await editing(pageApi({}, formatted));
    const menu = await menuOf("By status");
    expect(within(menu).getByRole("button", { name: /^Sales/ }).textContent).toBe("Sales$ · 0 dp");
  });
});

describe("a table's columns", () => {
  it("wraps a text column unless it is turned off, and says so in its row", async () => {
    const labels = { "orders.status": "Order state" };
    const named = withFields("list", { labels });
    // The draft comes back with the column on one line.
    const editApp = sentOps(
      withFields("list", { labels, cells: { "orders.status": { wrap: false } } }),
    );
    const runDataset = vi.fn(pageApi().runDataset);
    await editing(pageApi({ editApp, runDataset }, named));
    const menu = await menuOf("Count and total");
    const runs = runDataset.mock.calls.length;
    const box = within(openField(menu, "Order state")).getByRole("checkbox", {
      name: /Wrap long text/,
    });
    expect(box.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(box);
    expect(editApp).toHaveBeenCalledExactlyOnceWith("sales", {
      op: "component.update",
      id: "list",
      set: { cells: { "orders.status": { wrap: false } } },
    });
    await waitFor(() => {
      expect(box.getAttribute("aria-checked")).toBe("false");
    });
    await waitFor(() => {
      expect(within(menu).getByRole("button", { name: /^Order state/ }).textContent).toBe(
        "Order stateOne line",
      );
    });
    expect(menu.isConnected).toBe(true);
    expect(runDataset).toHaveBeenCalledTimes(runs);
  });

  it("sets a column's width in pixels, and an empty box lets it fit again", async () => {
    const sized = withFields("list", { cells: { "orders.status": { width: 200 } } });
    const editApp = sentOps(sized);
    await editing(pageApi({ editApp }, sized));
    const menu = await menuOf("Count and total");
    const width = within(openField(menu, "Status")).getByRole("textbox", {
      name: "Width of Status in pixels",
    });
    expect(width).toHaveProperty("value", "200");
    fireEvent.change(width, { target: { value: "5000" } });
    fireEvent.blur(width);
    fireEvent.change(width, { target: { value: "" } });
    fireEvent.blur(width);
    await waitFor(() => {
      expect(editApp.mock.calls).toEqual([
        update("list", { cells: { "orders.status": { width: 960 } } }),
        update("list", { cells: null }),
      ]);
    });
  });
});
