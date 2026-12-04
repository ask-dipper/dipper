// @vitest-environment happy-dom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { Api } from "../../api.ts";
import { failing, fakeApi } from "../../../../test/client/fake-api.ts";
import { appRoutes } from "../../shell/routes.tsx";
import { matchRoute } from "../../shell/router.tsx";
import { RAW_LOADS, sampleRaw } from "../../../../stories/sample-raw.ts";
import { SAMPLE_LINEAGE } from "../../../../stories/sample-lineage.ts";
import { sampleSession } from "../../../../stories/sample.ts";
import { overflowPast36 } from "../../../../test/client/overflow.ts";
import { RawPage } from "./data-raw.tsx";

const acme = (commands: Partial<Api> = {}): Api => fakeApi({ ...sampleRaw(), ...commands });

test("opens on the first load that says where its rows land, and its first table's rows", async () => {
  // Without Klaviyo, which comes first and has written nothing.
  const loads = RAW_LOADS.loads.filter(({ name }) => name !== "klaviyo_load");
  render(<RawPage api={acme({ listLoads: async () => Promise.resolve({ loads }) })} />);
  expect(await screen.findByRole("heading", { level: 1, name: "ORDERS" })).toBeDefined();
  const table = await screen.findByRole("table");
  expect(within(table).getAllByRole("row")).toHaveLength(6);
  expect(within(table).getByText("dana@example.com")).toBeDefined();
  expect(screen.getByText("10 columns")).toBeDefined();
  expect(screen.getByText(/What the Shopify orders load wrote/u)).toBeDefined();
});

test("shows a cut-off value in full on hover, and nothing for one that fits", async () => {
  overflowPast36();
  try {
    render(<RawPage api={acme()} load="shopify_orders_dlt_load" />);
    const id = await screen.findByText("gid://shopify/Order/12800482738548");
    fireEvent.pointerEnter(id, { pointerType: "mouse" });
    const notes = screen.getByText(/^\[\{"name":"gift_message"/u);
    fireEvent.pointerEnter(notes, { pointerType: "mouse" });
    const card = await screen.findByRole("dialog");
    expect(card.textContent).toContain('"name": "gift_message",\n    "value": "Happy birthday');
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  } finally {
    vi.restoreAllMocks();
  }
});

test("reads a table's rows once, asking for that table alone", async () => {
  const lookAtRaw = vi.fn(sampleRaw().lookAtRaw);
  render(<RawPage api={acme({ lookAtRaw })} load="shopify_orders_dlt_load" table="orders__tags" />);
  expect(await screen.findByText("wholesale")).toBeDefined();
  expect(lookAtRaw.mock.calls).toEqual([
    ["shopify_orders_dlt_load"],
    ["shopify_orders_dlt_load", "ORDERS__TAGS"],
  ]);
});

test("switches from the rows to the columns as the warehouse has them", async () => {
  render(<RawPage api={acme()} load="shopify_orders_dlt_load" />);
  await screen.findByText("dana@example.com");
  fireEvent.click(screen.getByRole("button", { name: "columns" }));
  const rows = within(screen.getByRole("table")).getAllByRole("row");
  expect(rows).toHaveLength(11);
  expect(rows[3]?.textContent).toBe("CREATED_ATTIMESTAMP_TZ");
});

test("still shows listed columns when the row sample fails", async () => {
  const { lookAtRaw } = sampleRaw();
  const failSample = failing("The warehouse could not read the sample.");
  const api = acme({
    lookAtRaw: async (load, table) => (table === undefined ? lookAtRaw(load) : failSample()),
  });
  render(<RawPage api={api} load="shopify_orders_dlt_load" />);
  expect(await screen.findByText("The warehouse could not read the sample.")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "columns" }));
  expect(screen.getByRole("rowheader", { name: /^CREATED_AT/u })).toBeDefined();
  expect(screen.getByRole("table").textContent).toContain("TIMESTAMP_TZ");
});

test("says so for a table with no rows, a load with no tables, and no such table", async () => {
  const shown = render(
    <RawPage api={acme()} load="shopify_orders_dlt_load" table="ORDERS__LINE_ITEMS" />,
  );
  expect(await screen.findByText("The table has no rows yet.")).toBeDefined();
  shown.rerender(<RawPage api={acme()} load="klaviyo_load" />);
  expect(await screen.findByText("This load hasn’t written any tables yet.")).toBeDefined();
  shown.rerender(<RawPage api={acme()} load="shopify_orders_dlt_load" table="REFUNDS" />);
  expect(await screen.findByRole("link", { name: "Go to Shopify orders" })).toBeDefined();
});

test("says why the tables couldn't be read, and when no load names its dataset", async () => {
  const down = acme({ lookAtRaw: failing("Cube didn't answer within 2 minutes.") });
  const shown = render(<RawPage api={down} />);
  expect(await screen.findByText("Couldn’t read the tables.")).toBeDefined();
  expect(screen.getByText("Cube didn't answer within 2 minutes.")).toBeDefined();
  shown.rerender(<RawPage api={acme({ listLoads: async () => Promise.resolve({ loads: [] }) })} />);
  expect(await screen.findByText(/there are no raw tables to look at/u)).toBeDefined();
});

test("is at /data/raw for a developer, with a load and a table in the address", () => {
  const routes = appRoutes(sampleSession({ role: "developer" }));
  expect(matchRoute(routes, "/data/raw")).toBeDefined();
  expect(matchRoute(routes, "/data/raw/shopify_orders_dlt_load/ORDERS")).toBeDefined();
  expect(matchRoute(appRoutes(sampleSession({ role: "viewer" })), "/data/raw")).toBeUndefined();
});

test("keeps the layers row while the loads are read", () => {
  render(<RawPage api={acme({ listLoads: async () => new Promise(() => undefined) })} />);
  expect(screen.getByRole("status")).toBeDefined();
  expect(screen.getByRole("navigation", { name: "Layers of data" })).toBeDefined();
});

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

test("switches a raw table to lineage", async () => {
  render(
    <RawPage
      api={acme({ getLineage: async () => Promise.resolve(SAMPLE_LINEAGE) })}
      load="shopify_orders_dlt_load"
    />,
  );
  await screen.findByText("dana@example.com");
  fireEvent.click(screen.getByRole("button", { name: "lineage" }));
  expect(await screen.findByRole("region", { name: "Staging" })).toBeDefined();
  expect(window.location.search).toBe("?view=lineage");
});

test("opens Raw tables on ?view=lineage without querying sample rows until rows is clicked", async () => {
  window.history.replaceState(null, "", "/data/raw/shopify_orders_dlt_load/ORDERS?view=lineage");
  const lookAtRaw = vi.fn(sampleRaw().lookAtRaw);
  const getLineage = vi.fn(async () => Promise.resolve(SAMPLE_LINEAGE));
  render(
    <RawPage api={acme({ lookAtRaw, getLineage })} load="shopify_orders_dlt_load" table="ORDERS" />,
  );
  expect(await screen.findByRole("region", { name: "Staging" })).toBeDefined();
  expect(lookAtRaw.mock.calls).toEqual([["shopify_orders_dlt_load"]]);

  fireEvent.click(screen.getByRole("button", { name: "rows" }));
  await screen.findByText("dana@example.com");
  expect(lookAtRaw.mock.calls).toEqual([
    ["shopify_orders_dlt_load"],
    ["shopify_orders_dlt_load", "ORDERS"],
  ]);
  expect(window.location.search).toBe("");
});
