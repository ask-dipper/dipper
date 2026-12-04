// @vitest-environment happy-dom
import type { ListedCube, QueryInput } from "@dipper/core/browser";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi, afterEach } from "vitest";
import type { Api } from "../../api.ts";
import { PageChatProvider } from "../../page-chat.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { failing, fakeApi } from "../../../../test/client/fake-api.ts";
import { ACME_CUBES, sampleQuery } from "../../../../stories/sample-data.ts";
import { SAMPLE_LINEAGE } from "../../../../stories/sample-lineage.ts";
import { overflowPast36 } from "../../../../test/client/overflow.ts";
import { DataPage } from "./data.tsx";

/** Acme's cubes, and every query the page ran. */
function acme(commands: Partial<Api> = {}): { api: Api; asked: QueryInput[] } {
  const asked: QueryInput[] = [];
  const api = fakeApi({
    listCubes: async () => Promise.resolve(ACME_CUBES),
    runQuery: async (query) => {
      asked.push(query);
      return sampleQuery(query);
    },
    ...commands,
  });
  return { api, asked };
}

/** The cubes, which the cube's title in the heading opens. */
async function openCubes(title: string): Promise<HTMLElement> {
  const heading = await screen.findByRole("heading", { level: 1, name: title });
  fireEvent.click(within(heading).getByRole("button"));
  return screen.findByRole("navigation", { name: "Cubes" });
}

/** Every column of the cube, which the Columns button opens. */
async function openColumns(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole("button", { name: /^\d+ columns?$/u }));
  return screen.findByRole("complementary", { name: "Columns" });
}

const cells = (row: HTMLElement) =>
  within(row)
    .getAllByRole("cell")
    .map((cell) => cell.textContent);

test("opens on the first cube, with its newest rows and what each adds to its metrics", async () => {
  const { api, asked } = acme();
  render(<DataPage api={api} />);
  const table = await screen.findByRole("table");
  expect(document.title).toBe("Data · Dipper");
  expect(screen.getByRole("heading", { level: 1, name: "Orders" })).toBeDefined();
  expect(screen.getByText("Newest 4 of 20,163 rows")).toBeDefined();
  const [, first, , , last] = within(table).getAllByRole("row");
  expect(first === undefined ? [] : cells(first)).toEqual([
    "web",
    "new",
    "Nov 18, 2026, 9:12 AM",
    "No",
    "1",
    "$55.55",
  ]);
  expect(last === undefined ? [] : cells(last).slice(1, 3)).toEqual(["–", "Nov 17, 2026"]);
  const rows = asked.find((query) => query.ungrouped === true);
  expect(rows?.order).toEqual([["orders.ordered_at", "desc"]]);
  // One query of rows, for the last 30 days, is all the page asks: no metric is totaled.
  const recent = [{ dimension: "orders.ordered_at", dateRange: "last 30 days" }];
  expect(asked.map((query) => query.timeDimensions)).toEqual([recent]);
  expect(asked.every((query) => query.ungrouped === true)).toBe(true);
  expect(
    screen.getByRole("button", { name: /Remove filter: Order date is in last 30 days/u }),
  ).toBeDefined();
});

test("shows a cut-off text value in full on hover, and nothing for one that fits", async () => {
  const long = "web, then the mobile app, then a store pickup at Market Street";
  const { api } = acme({
    runQuery: async (query) => {
      const result = await sampleQuery(query);
      const [first, ...rest] = result.rows;
      const channel = result.columns[0]?.name ?? "";
      return {
        ...result,
        rows: first === undefined ? [] : [{ ...first, [channel]: long }, ...rest],
      };
    },
  });
  overflowPast36();
  try {
    render(<DataPage api={api} />);
    const table = await screen.findByRole("table");
    const [, first, second] = within(table).getAllByRole("row");
    const fits = second === undefined ? [] : within(second).getAllByRole("cell");
    // A text value that fits opens no card, and a number is plain text, with nothing to open.
    fireEvent.pointerEnter(fits[0]?.firstElementChild ?? table, { pointerType: "mouse" });
    expect(fits.at(-2)?.textContent).toBe("1");
    expect(fits.at(-2)?.children).toHaveLength(0);
    fireEvent.pointerEnter(within(first ?? table).getByText(long), { pointerType: "mouse" });
    const card = await screen.findByRole("dialog");
    expect(card.textContent).toContain(long);
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  } finally {
    vi.restoreAllMocks();
  }
});

test("an admin without the developer role sees the icon and can't change it", async () => {
  render(<DataPage api={acme().api} cube="visits" changesIcons={false} />);
  await openCubes("Visits");
  expect(screen.queryByRole("button", { name: "Change the icon of Visits" })).toBeNull();
});

test("lists the cubes and counts, without naming, those for other groups", async () => {
  render(<DataPage api={acme().api} cube="visits" />);
  const rail = within(await openCubes("Visits"));
  expect(rail.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
    "/data/orders",
    "/data/visits",
  ]);
  expect(rail.getByRole("link", { current: "page" }).textContent).toContain("Visits");
  expect(rail.getByText("1 more cube for other groups")).toBeDefined();
  fireEvent.change(rail.getByRole("searchbox"), { target: { value: "channel" } });
  expect(rail.getAllByRole("link").length).toBe(1);
});

test("shows each cube's icon, and the heading's icon changes it", async () => {
  const set: [string, string][] = [];
  const listCubes = vi.fn(async () => Promise.resolve(ACME_CUBES));
  const { api } = acme({
    listCubes,
    setCubeIcon: async (cube, icon) => {
      set.push([cube, icon]);
      return Promise.resolve(icon);
    },
  });
  render(<DataPage api={api} cube="visits" />);
  const rail = await openCubes("Visits");
  await waitFor(() => {
    expect(rail.querySelector('[data-icon="shopping-cart"]')).not.toBeNull();
  });
  expect(rail.querySelectorAll('[data-icon="box"]').length).toBe(1);
  fireEvent.click(screen.getByRole("button", { name: "Change the icon of Visits" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Icon for Visits" }));
  expect(dialog.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
  fireEvent.click(dialog.getByRole("radio", { name: "Users" }));
  fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  expect(set).toEqual([["visits", "users"]]);
  await waitFor(() => {
    expect(document.querySelectorAll('[data-icon="users"]').length).toBe(1);
  });
  // Beside the cube in the list too, once it opens again.
  const again = await openCubes("Visits");
  expect(again.querySelector('[data-icon="users"]')).not.toBeNull();
  listCubes.mockResolvedValue({
    ...ACME_CUBES,
    cubes: ACME_CUBES.cubes.map((cube) =>
      cube.name === "visits" ? { ...cube, icon: "star" } : cube,
    ),
  });
  act(reportWrote);
  await waitFor(() => {
    expect(document.querySelector('[data-icon="star"]')).not.toBeNull();
    expect(document.querySelector('[data-icon="users"]')).toBeNull();
  });
});

test("lists each column on a line that opens to what it means, with no numbers", async () => {
  render(<DataPage api={acme().api} />);
  const columns = within(await openColumns());
  const metrics = within(columns.getByRole("region", { name: "Metrics" }));
  // Closed, a column is its name and the start of what it means.
  expect(metrics.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
    "OrdersOrders placed, less those cancelled since.",
    "Order valueProduct sales after discounts, plus shipping, before tax.",
  ]);
  const value = metrics.getByRole("button", { name: /^Order value/u });
  expect(value.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(value);
  expect(value.getAttribute("aria-expanded")).toBe("true");
  expect(metrics.getByLabelText("How it is worked out").textContent).toBe(
    "Sum of order_valueRolling window: trailing 7 day",
  );
  expect(metrics.getByRole("link", { name: "Open on Metrics" }).getAttribute("href")).toBe(
    "/metrics#orders.order_value",
  );
  // One column is open at a time.
  fireEvent.click(metrics.getByRole("button", { name: /^Orders/u }));
  expect(value.getAttribute("aria-expanded")).toBe("false");
  expect(metrics.getByLabelText("How it is worked out").textContent).toContain(
    "Where NOT {CUBE}.is_cancelled",
  );
  expect(columns.getByText(/such as web or pos/u)).toBeDefined();
  expect(columns.queryByText("Customer email")).toBeNull();
  expect(columns.getByText("3 more columns for other groups")).toBeDefined();
});

test("finds a column by its name or what it means, across every group", async () => {
  render(<DataPage api={acme().api} />);
  const columns = within(await openColumns());
  const box = columns.getByRole("searchbox", { name: "Find a column" });
  fireEvent.change(box, { target: { value: "shipping" } });
  expect(columns.getAllByRole("region").map((region) => region.getAttribute("aria-label"))).toEqual(
    ["Metrics"],
  );
  expect(columns.getByRole("button", { name: /^Order value/u })).toBeDefined();
  fireEvent.change(box, { target: { value: "returning" } });
  expect(columns.getAllByRole("region").map((region) => region.getAttribute("aria-label"))).toEqual(
    ["Dimensions", "Segments"],
  );
  fireEvent.change(box, { target: { value: " VISITS " } });
  expect(columns.getByRole("link", { name: "Visits" }).getAttribute("href")).toBe("/data/visits");
  expect(columns.queryByText("3 more columns for other groups")).toBeNull();
  fireEvent.change(box, { target: { value: "zebra" } });
  expect(columns.getByText("Nothing matches “zebra”.")).toBeDefined();
  fireEvent.change(box, { target: { value: "   " } });
  expect(columns.queryByText(/Nothing matches/u)).toBeNull();
  expect(columns.getByText("3 more columns for other groups")).toBeDefined();
});

test("a heading says what its column means, and sorts by it either way", async () => {
  const { api, asked } = acme();
  render(<DataPage api={api} />);
  const table = within(await screen.findByRole("table"));
  fireEvent.click(table.getByRole("button", { name: "Sales channel" }));
  const peek = within(await screen.findByRole("dialog", { name: "Sales channel" }));
  expect(peek.getByText(/such as web or pos/u)).toBeDefined();
  expect(peek.getByText("Text")).toBeDefined();
  fireEvent.click(peek.getByRole("button", { name: "Z to A" }));
  await screen.findByText("Top 4 of 20,163 rows by Sales channel");
  expect(asked.at(-1)?.order).toEqual([["orders.sales_channel", "desc"]]);
  const sorted = screen.getByRole("columnheader", { name: "Sales channel" });
  expect(sorted.getAttribute("aria-sort")).toBe("descending");
  // The direction the rows are in is pressed, and pressing it again stops sorting.
  fireEvent.click(within(screen.getByRole("table")).getByRole("button", { name: "Sales channel" }));
  const again = within(await screen.findByRole("dialog", { name: "Sales channel" }));
  const pressed = again.getByRole("button", { name: "Z to A" });
  expect(pressed.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(pressed);
  await waitFor(() => {
    expect(asked.at(-1)?.order).toBeUndefined();
  });
});

test("a metric's heading says how it is worked out, sorts by it, and opens it on Metrics", async () => {
  const { api, asked } = acme();
  render(<DataPage api={api} />);
  const table = within(await screen.findByRole("table"));
  fireEvent.click(table.getByRole("button", { name: "Order value" }));
  const peek = within(await screen.findByRole("dialog", { name: "Order value" }));
  expect(peek.getByText("Metric")).toBeDefined();
  expect(peek.getByLabelText("How it is worked out").textContent).toContain("Sum of order_value");
  expect(peek.getByRole("link", { name: "Open on Metrics" }).getAttribute("href")).toBe(
    "/metrics#orders.order_value",
  );
  fireEvent.click(peek.getByRole("button", { name: "Largest first" }));
  await screen.findByText("Top 4 of 20,163 rows by Order value");
  expect(asked.at(-1)?.order).toEqual([["orders.order_value", "desc"]]);
});

test("a filter narrows the rows and the metrics, and its pill removes it", async () => {
  const { api, asked } = acme();
  render(<DataPage api={api} />);
  fireEvent.click(await screen.findByRole("button", { name: "Filter" }));
  fireEvent.change(await screen.findByRole("textbox", { name: "Value" }), {
    target: { value: "web" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add filter" }));
  const pill = await screen.findByRole("button", {
    name: "Remove filter: Sales channel is web",
  });
  const filters = [{ member: "orders.sales_channel", operator: "equals", values: ["web"] }];
  expect(asked.at(-1)?.filters).toEqual(filters);
  fireEvent.click(pill);
  await waitFor(() => {
    expect(asked.at(-1)?.filters).toBeUndefined();
  });
  // Without the date filter, nothing counts the rows that match.
  fireEvent.click(screen.getByRole("button", { name: /Remove filter: Order date/u }));
  await waitFor(() => {
    expect(asked.at(-1)?.timeDimensions).toBeUndefined();
  });
  expect(asked.at(-1)?.total).toBeUndefined();
  expect(await screen.findByText("All 4 rows")).toBeDefined();
});

test("lists the cube's segments, and Filter keeps the rows in one", async () => {
  const { api, asked } = acme();
  render(<DataPage api={api} />);
  const columns = within(await openColumns());
  const segments = within(columns.getByRole("region", { name: "Segments" }));
  expect(segments.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
    "Returning customersKnown customers' later orders, after their first one that wasn't cancelled.",
    "Big orders",
  ]);
  fireEvent.click(screen.getByRole("button", { name: "Filter" }));
  const menu = within(await screen.findByRole("dialog", { name: "Filter" }));
  fireEvent.click(menu.getByRole("button", { name: "Returning customers" }));
  const pill = await screen.findByRole("button", {
    name: "Remove filter: In Returning customers",
  });
  expect(asked.at(-1)?.segments).toEqual(["orders.returning_customers"]);
  fireEvent.click(pill);
  await waitFor(() => {
    expect(asked.at(-1)?.segments).toBeUndefined();
  });
});

test("a segment's name in Columns keeps its rows, and takes them back out", async () => {
  const { api, asked } = acme();
  render(<DataPage api={api} />);
  const columns = within(await openColumns());
  const segments = within(columns.getByRole("region", { name: "Segments" }));
  const returning = segments.getByRole("button", { name: "Returning customers" });
  expect(returning.getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(returning);
  await screen.findByRole("button", { name: "Remove filter: In Returning customers" });
  expect(asked.at(-1)?.segments).toEqual(["orders.returning_customers"]);
  expect(returning.getAttribute("aria-pressed")).toBe("true");
  // Filter no longer offers a segment already kept.
  fireEvent.click(screen.getByRole("button", { name: "Filter" }));
  const offered = within(await screen.findByRole("dialog", { name: "Filter" }));
  expect(offered.queryByRole("button", { name: "Returning customers" })).toBeNull();
  expect(offered.getByRole("button", { name: "Big orders" })).toBeDefined();
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  const reopened = within(await openColumns());
  fireEvent.click(reopened.getByRole("button", { name: "Returning customers", pressed: true }));
  await waitFor(() => {
    expect(asked.at(-1)?.segments).toBeUndefined();
  });
});

test("a cube with no segments shows none", async () => {
  render(<DataPage api={acme().api} cube="visits" />);
  const columns = within(await openColumns());
  expect(columns.queryByRole("region", { name: "Segments" })).toBeNull();
});

test("lists the cubes joined to the cube, either way round, and each opens its cube", async () => {
  render(<DataPage api={acme().api} />);
  const columns = within(await openColumns());
  const joins = within(columns.getByRole("region", { name: "Joins" }));
  expect(joins.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
    "VisitsMany rows to one",
  ]);
  expect(joins.getByRole("link", { name: "Visits" }).getAttribute("href")).toBe("/data/visits");
});

test("a cube another cube joins says so, from its own side", async () => {
  render(<DataPage api={acme().api} cube="visits" />);
  const columns = within(await openColumns());
  const joins = within(columns.getByRole("region", { name: "Joins" }));
  expect(joins.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
    "OrdersOne row to manyJoins this cube, so its queries can read these columns.",
  ]);
});

test("a cube that isn't there, or is for other groups, reads the same", async () => {
  render(<DataPage api={acme().api} cube="payroll" />);
  expect(await screen.findByRole("heading", { name: "This page isn’t available" })).toBeDefined();
  expect(screen.queryByText(/payroll/u)).toBeNull();
});

test("says so when the cubes or the rows can't load", async () => {
  const { unmount } = render(<DataPage api={acme({ listCubes: failing("Cube is down.") }).api} />);
  expect((await screen.findByRole("alert")).textContent).toContain("Couldn’t load the data.");
  unmount();
  render(<DataPage api={acme({ runQuery: failing("Cube is down.") }).api} />);
  expect(await screen.findByText("Couldn’t load the rows.")).toBeDefined();
  expect(screen.getByRole("heading", { level: 1, name: "Orders" })).toBeDefined();
});

test("the rows take the page, with the cubes and the columns a press away", async () => {
  render(<DataPage api={acme().api} />);
  expect(await screen.findByRole("table")).toBeTruthy();
  expect(screen.queryByRole("navigation", { name: "Cubes" })).toBeNull();
  expect(screen.queryByRole("complementary", { name: "Columns" })).toBeNull();
  expect(screen.getByRole("button", { name: "6 columns" })).toBeTruthy();
});

test("a metric calculated from other metrics has no column in the rows, and Columns says so", async () => {
  const [orders, ...others] = ACME_CUBES.cubes;
  if (orders === undefined) {
    throw new Error("Acme has no cubes.");
  }
  const rate = {
    name: "orders.average_order_value",
    kind: "metric",
    title: "Average order value",
    type: "number",
    calculation: { aggregation: "number", sql: "{order_value} / NULLIF({count}, 0)" },
  } as const;
  const cubes = [{ ...orders, columns: [...orders.columns, rate] }, ...others];
  const { api, asked } = acme({
    listCubes: async () => Promise.resolve({ ...ACME_CUBES, cubes }),
  });
  render(<DataPage api={api} />);
  await screen.findByRole("table");
  expect(asked.at(-1)?.measures).toEqual(["orders.count", "orders.order_value"]);
  expect(screen.queryByRole("columnheader", { name: "Average order value" })).toBeNull();
  const columns = within(await openColumns());
  const calculated = within(columns.getByRole("region", { name: "Calculated metrics" }));
  expect(calculated.getByText(/not shown in the rows/u)).toBeDefined();
  expect(calculated.getByRole("button", { name: "Average order value" })).toBeDefined();
  expect(
    within(columns.getByRole("region", { name: "Metrics" })).queryByText("Average order value"),
  ).toBeNull();
});

test("keeps the layers row when there are no cubes yet, so a developer can reach the raw tables", async () => {
  const api = fakeApi({
    listCubes: async () => Promise.resolve({ cubes: [], restrictedCubes: 0 }),
  });
  render(<DataPage api={api} layers />);
  expect(
    await screen.findByRole("heading", {
      name: "No cubes yet",
    }),
  ).toBeDefined();
  expect(screen.queryByRole("button", { name: "Ask Dipper" })).toBeNull();
  const layers = screen.getByRole("navigation", { name: "Layers of data" });
  expect(within(layers).getByRole("link", { name: "Raw tables" }).getAttribute("href")).toBe(
    "/data/raw",
  );
});

test("opens chat from an empty developer workspace without sending the example", async () => {
  const ask = vi.fn();
  const api = fakeApi({
    listCubes: async () => Promise.resolve({ cubes: [], restrictedCubes: 0 }),
  });
  render(
    <PageChatProvider value={{ conversations: [], ask, open: vi.fn() }}>
      <DataPage api={api} layers />
    </PageChatProvider>,
  );
  expect(await screen.findByText("Try “Show orders by discount code.”")).toBeDefined();
  expect(ask).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Ask Dipper" }));
  expect(ask).toHaveBeenCalledExactlyOnceWith({ text: "" });
});

test("does not offer to make data chartable to an admin who only browses cubes", async () => {
  const api = fakeApi({
    listCubes: async () => Promise.resolve({ cubes: [], restrictedCubes: 0 }),
  });
  render(
    <PageChatProvider value={{ conversations: [], ask: vi.fn(), open: vi.fn() }}>
      <DataPage api={api} changesIcons={false} />
    </PageChatProvider>,
  );
  expect(await screen.findByRole("heading", { name: "No cubes yet" })).toBeDefined();
  expect(screen.queryByText(/discount code/u)).toBeNull();
  expect(screen.queryByRole("button", { name: "Ask Dipper" })).toBeNull();
});

test("says the cubes are for other groups when there are cubes the person can't see", async () => {
  const api = fakeApi({
    listCubes: async () => Promise.resolve({ cubes: [], restrictedCubes: 2 }),
  });
  render(<DataPage api={api} />);
  expect(await screen.findByText("Your groups can’t see any of the cubes here yet.")).toBeDefined();
});

test("keeps the layers row while the cubes load, so switching layers doesn't blank the page", () => {
  const api = fakeApi({ listCubes: async () => new Promise(() => undefined) });
  render(<DataPage api={api} layers />);
  expect(screen.getByRole("status")).toBeDefined();
  expect(screen.getByRole("navigation", { name: "Layers of data" })).toBeDefined();
});

test("excludes one-fact splitsOnly dimensions from the Filter menu and rowsQuery on a multi-fact view", async () => {
  const scorecard: ListedCube = {
    name: "scorecard",
    title: "Scorecard",
    icon: "box",
    date: "scorecard.day",
    columns: [
      {
        name: "scorecard.platform",
        kind: "dimension",
        title: "Platform",
        type: "string",
        splitsOnly: ["scorecard.total_ad_spend"],
      },
      { name: "scorecard.day", kind: "dimension", title: "Date", type: "time" },
      { name: "scorecard.net_revenue", kind: "metric", title: "Net revenue", type: "number" },
      { name: "scorecard.total_ad_spend", kind: "metric", title: "Ad spend", type: "number" },
    ],
    segments: [],
    joins: [],
    restrictedColumns: 0,
  };
  const { api, asked } = acme({
    listCubes: async () => Promise.resolve({ cubes: [scorecard], restrictedCubes: 0 }),
    runQuery: async (query) => {
      asked.push(query);
      return Promise.resolve({
        columns: [
          { name: "scorecard.day", title: "Date", type: "time" },
          { name: "scorecard.net_revenue", title: "Net revenue", type: "number" },
          { name: "scorecard.total_ad_spend", title: "Ad spend", type: "number" },
        ],
        rows: [
          {
            "scorecard.day": "2026-11-18T00:00:00.000",
            "scorecard.net_revenue": 100,
            "scorecard.total_ad_spend": 20,
          },
        ],
        truncated: false,
      });
    },
  });
  render(<DataPage api={api} cube="scorecard" />);
  await screen.findByRole("table");
  expect(asked.at(-1)?.dimensions).toEqual(["scorecard.day"]);
  fireEvent.click(screen.getByRole("button", { name: "Filter" }));
  const columnSelect = await screen.findByRole("combobox", { name: "Column" });
  fireEvent.keyDown(columnSelect, { key: "Enter" });
  const options = within(screen.getByRole("listbox"))
    .getAllByRole("option")
    .map((option) => option.textContent);
  expect(options).toEqual(["Date"]);
});

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

test("shows the lineage switch on Cubes only when layers are enabled", async () => {
  window.history.replaceState(null, "", "/data/orders?view=lineage");
  const { api, asked } = acme();
  const { unmount } = render(<DataPage api={api} />);
  await screen.findByRole("table");
  expect(screen.queryByRole("button", { name: "lineage" })).toBeNull();
  expect(asked).toHaveLength(1);
  unmount();

  window.history.replaceState(null, "", "/data/orders");
  render(<DataPage api={api} layers />);
  expect(await screen.findByRole("button", { name: "rows" })).toBeDefined();
  expect(screen.getByRole("button", { name: "lineage" })).toBeDefined();
});

test("opens Cubes on ?view=lineage without querying rows until rows is chosen", async () => {
  window.history.replaceState(null, "", "/data/orders?view=lineage");
  const getLineage = vi.fn(async () => Promise.resolve(SAMPLE_LINEAGE));
  const { api, asked } = acme({ getLineage });
  render(<DataPage api={api} cube="orders" layers />);
  expect(await screen.findByRole("button", { name: /fct_orders/u })).toBeDefined();
  expect(getLineage).toHaveBeenCalledOnce();
  expect(asked).toHaveLength(0);

  fireEvent.click(screen.getByRole("button", { name: "rows" }));
  await screen.findByRole("table");
  expect(asked).toHaveLength(1);
  expect(window.location.search).toBe("");
});
