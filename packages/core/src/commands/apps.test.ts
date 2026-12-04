// app.list, app.get, dataset.run, and export.dataset over the fixture client, with a fake Cube.
import { fileURLToPath } from "node:url";
import Type from "typebox";
import { Value } from "typebox/value";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppSummary } from "../apps/schema.ts";
import { findPerson } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { coverageReply } from "../cube/fake.ts";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { testContext } from "../test/context.ts";
import { fakeCube } from "../test/fake-cube.ts";

const repoDir = fileURLToPath(new URL("../../../../fixtures/client", import.meta.url));
const fake = fakeCube();
let access: string;

beforeAll(async () => {
  access = await readAccessFile(repoDir);
});

beforeEach(() => {
  fake.cubeMeta.clear();
  fake.members.set("everyone", [
    { name: "orders.count", kind: "measure" },
    { name: "orders.average_order_value", kind: "measure" },
    { name: "orders.sales_channel", kind: "dimension" },
    { name: "orders.ordered_at", kind: "dimension" },
    { name: "sales.net_revenue", kind: "measure" },
    { name: "sales.returns", kind: "measure" },
    { name: "sales.sales_channel", kind: "dimension" },
    { name: "sales.happened_at", kind: "dimension" },
  ]);
});

function contextAs(email: string): Context {
  return testContext({ person: findPerson(access, email), cube: fake.cube, repoDir });
}

const totals = (count: string, value: string) => ({
  annotation: {
    measures: {
      "orders.count": { title: "Orders", type: "number" },
      "orders.average_order_value": { title: "Average order value", type: "number" },
    },
    dimensions: {},
    timeDimensions: {},
  },
  data: [{ "orders.count": count, "orders.average_order_value": value }],
});

const revenue = (amount: string) => ({
  annotation: {
    measures: { "sales.net_revenue": { title: "Net revenue", type: "number" } },
    dimensions: {},
    timeDimensions: {},
  },
  data: [{ "sales.net_revenue": amount }],
});

describe("app commands", () => {
  it("lists only the apps the person's groups can see", async () => {
    const listed = await runCommand("app.list", {}, contextAs("sam@acme.com"));
    // The fixture client is a folder of Dipper's own repo, so no commit says who changed it.
    const Listed = Type.Object({ result: Type.Array(AppSummary) });
    const summaries = Value.Parse(Listed, listed).result;
    expect(summaries.map(({ id }) => id)).toEqual([
      "customer-retention",
      "executive-overview",
      "inventory-health",
      "paid-acquisition",
      "products",
      "returns-exchanges",
      "storefront-funnel",
      "weekly-sales",
    ]);
    const products = summaries.find(({ id }) => id === "products");
    const weekly = summaries.find(({ id }) => id === "weekly-sales");
    expect(products).toMatchObject({ id: "products", title: "Product performance" });
    expect(weekly).toBeDefined();
    const { createdAt = "", updatedAt = "", ...sales } = weekly ?? {};
    expect(sales).toEqual({
      id: "weekly-sales",
      title: "Weekly sales",
      icon: "chart-line",
      color: "sky",
      visibility: "workspace",
      groups: [],
      locked: false,
      components: ["Order size on busier days"],
      can: {
        edit: false,
        setVisibility: false,
        setOwner: false,
        lock: false,
        archive: false,
        restore: false,
      },
    });
    expect(updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(Date.parse(createdAt)).toBeLessThanOrEqual(Date.parse(updatedAt));
    await expect(runCommand("app.list", {}, contextAs("maya@acme.com"))).resolves.toMatchObject({
      result: [
        { id: "customer-retention" },
        { id: "executive-overview" },
        { id: "inventory-health" },
        { id: "margins" },
        { id: "paid-acquisition" },
        { id: "products" },
        { id: "returns-exchanges" },
        { id: "storefront-funnel" },
        { id: "weekly-sales" },
      ],
    });
  });

  it("says how complete a dataset's data is, from the sources its cubes read", async () => {
    fake.cubeMeta.set("orders", { sources: ["shopify.orders"] });
    const coverage = coverageReply({ "shopify.orders": "2026-11-18T13:00:00Z" });
    const reply = () => totals("6", "100");
    const input = { app: "weekly-sales", dataset: "orders" };
    fake.replies.push(coverage, reply, reply);
    await expect(
      runCommand("dataset.run", input, contextAs("sam@acme.com")),
    ).resolves.toMatchObject({ ok: true, asOf: "2026-11-18T13:00:00Z" });
    fake.replies.push(coverage, reply, reply);
    await expect(
      runCommand("export.dataset", input, contextAs("sam@acme.com")),
    ).resolves.toMatchObject({ ok: true, asOf: "2026-11-18T13:00:00Z" });
  });

  it("runs and exports a derived dataset, as complete as the cubes its upstream reads", async () => {
    fake.members.set("finance", [
      { name: "margins.net_sales_with_cost", kind: "measure", aggType: "sum" },
      { name: "margins.cost_of_goods_sold", kind: "measure", aggType: "sum" },
      { name: "margins.happened_at", kind: "dimension" },
    ]);
    fake.cubeMeta.set("margins", { sources: ["shopify.orders", "shopify.costs"] });
    const coverage = coverageReply({
      "shopify.orders": "2026-11-18T13:00:00Z",
      "shopify.costs": "2026-11-17T13:00:00Z",
    });
    const number = (title: string) => ({ title, type: "number" });
    const margins = {
      annotation: {
        measures: {
          "margins.net_sales_with_cost": number("Net sales"),
          "margins.cost_of_goods_sold": number("Cost of goods sold"),
        },
        dimensions: {},
        timeDimensions: {
          "margins.happened_at.day": { title: "Day", type: "time", granularity: "day" },
        },
      },
      data: [
        {
          "margins.happened_at.day": "2025-03-01T00:00:00.000",
          "margins.net_sales_with_cost": "200",
          "margins.cost_of_goods_sold": "50",
        },
        {
          "margins.happened_at.day": "2025-03-02T00:00:00.000",
          "margins.net_sales_with_cost": "0",
          "margins.cost_of_goods_sold": "0",
        },
      ],
    };
    const input = {
      app: "margins",
      dataset: "margin_by_day",
      inputs: { range: { operator: "between", start: "2025-03-01", end: "2025-03-02" } },
    };
    fake.replies.push(coverage, margins);
    await expect(runCommand("dataset.run", input, contextAs("maya@acme.com"))).resolves.toEqual({
      ok: true,
      // The older of the two sources' times.
      asOf: "2026-11-17T13:00:00Z",
      result: {
        columns: [
          { name: "margins.happened_at.day", title: "Day", type: "time" },
          { name: "gross_margin", title: "gross_margin", type: "number" },
          { name: "margin_percent", title: "margin_percent", type: "number" },
        ],
        current: {
          dates: { match: "in", periods: [{ first: "2025-03-01", last: "2025-03-02" }] },
          rows: [
            {
              "margins.happened_at.day": "2025-03-01T00:00:00.000",
              gross_margin: 150,
              margin_percent: 75,
            },
            {
              "margins.happened_at.day": "2025-03-02T00:00:00.000",
              gross_margin: 0,
              margin_percent: null,
            },
          ],
          truncated: false,
        },
        comparison: null,
        note: null,
      },
    });
    fake.replies.push(coverage, margins);
    await expect(runCommand("export.dataset", input, contextAs("maya@acme.com"))).resolves.toEqual({
      ok: true,
      asOf: "2026-11-17T13:00:00Z",
      result: {
        filename: "margins-margin_by_day.csv",
        csv: "Day,gross_margin,margin_percent\r\n2025-03-01T00:00:00.000,150,75\r\n2025-03-02T00:00:00.000,0,\r\n",
      },
    });
  });

  it("runs a dataset with the input defaults and its comparison", async () => {
    const reply = (query: unknown) =>
      JSON.stringify(query).includes("2026-09-21") ? totals("8", "100") : totals("6", "90");
    fake.replies.push(reply, reply);
    const input = { app: "weekly-sales", dataset: "orders" };
    await expect(runCommand("dataset.run", input, contextAs("sam@acme.com"))).resolves.toEqual({
      ok: true,
      asOf: null,
      result: {
        columns: [
          { name: "orders.count", title: "Orders", type: "number" },
          { name: "orders.average_order_value", title: "Average order value", type: "number" },
        ],
        // The last 8 whole weeks before the week of November 16.
        current: {
          dates: { match: "in", periods: [{ first: "2026-09-21", last: "2026-11-15" }] },
          rows: [{ "orders.count": 8, "orders.average_order_value": 100 }],
          truncated: false,
        },
        comparison: {
          compare: "previous_period",
          dates: { match: "in", periods: [{ first: "2026-07-27", last: "2026-09-20" }] },
          rows: [{ "orders.count": 6, "orders.average_order_value": 90 }],
          truncated: false,
        },
        note: null,
      },
    });
  });

  it("applies the person's input values, and drops filters on empty inputs", async () => {
    fake.replies.push(revenue("1"));
    const input = {
      app: "weekly-sales",
      dataset: "revenue_weekly",
      inputs: { range: { operator: "in_current", unit: "year" }, channel: "web" },
    };
    await expect(
      runCommand("dataset.run", input, contextAs("sam@acme.com")),
    ).resolves.toMatchObject({ ok: true });
    // The defaults compare with the previous period, so Cube answers twice.
    fake.replies.push(revenue("1"), revenue("1"));
    await expect(
      runCommand("dataset.run", { ...input, inputs: {} }, contextAs("sam@acme.com")),
    ).resolves.toMatchObject({ ok: true });
    expect(fake.queries).toEqual([
      {
        measures: ["sales.net_revenue"],
        timeDimensions: [
          {
            dimension: "sales.happened_at",
            granularity: "week",
            dateRange: ["2026-01-01", "2026-11-18"],
          },
        ],
        filters: [{ member: "sales.sales_channel", operator: "equals", values: ["web"] }],
        limit: 10_001,
        timezone: "America/New_York",
      },
      {
        measures: ["sales.net_revenue"],
        timeDimensions: [
          {
            dimension: "sales.happened_at",
            granularity: "week",
            dateRange: ["2026-09-21", "2026-11-15"],
          },
        ],
        limit: 10_001,
        timezone: "America/New_York",
      },
      {
        measures: ["sales.net_revenue"],
        timeDimensions: [
          {
            dimension: "sales.happened_at",
            granularity: "week",
            dateRange: ["2026-07-27", "2026-09-20"],
          },
        ],
        limit: 10_001,
        timezone: "America/New_York",
      },
    ]);
  });

  it("refuses a dataset on an app the caller can't see", async () => {
    const input = { app: "margins", dataset: "totals" };
    await expect(runCommand("dataset.run", input, contextAs("sam@acme.com"))).resolves.toEqual({
      ok: false,
      error: { code: "not_found", message: "There is no app margins." },
    });
    expect(fake.queries).toEqual([]);
  });

  it("exports a dataset as CSV with a period column", async () => {
    const reply = (query: unknown) =>
      JSON.stringify(query).includes("2026-09-21") ? totals("8", "100") : totals("6", "90");
    fake.replies.push(reply, reply);
    const input = { app: "weekly-sales", dataset: "orders" };
    await expect(runCommand("export.dataset", input, contextAs("sam@acme.com"))).resolves.toEqual({
      ok: true,
      asOf: null,
      result: {
        filename: "weekly-sales-orders.csv",
        csv: "period,Orders,Average order value\r\ncurrent,8,100\r\ncomparison,6,90\r\n",
      },
    });
  });
});
