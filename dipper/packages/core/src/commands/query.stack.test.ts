// Runs query.run against the real Cube in the local stack (compose.yaml). `pnpm test:stack`
// starts the stack first.
import Type from "typebox";
import { Value } from "typebox/value";
import { describe, expect, it } from "bun:test";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { runCommand } from "../registry.ts";

const config = readTestStack();

// Acme's made-up orders (`pnpm acme`) never change once their day has passed.
const MARCH_1_2025 = { dimension: "margins.happened_at", dateRange: ["2025-03-01", "2025-03-01"] };
const COGS = "margins.cost_of_goods_sold";
// When `pnpm acme` last loaded the lake.
const AS_OF: unknown = expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);

async function query(email: string, input: unknown) {
  return runCommand(
    "query.run",
    input,
    await contextFor(config, email, { name: "cli", via: "process", scope: "write" }),
  );
}

describe("query.run against Cube", () => {
  it("finds the order date in chat and compares days in one labelled result", async () => {
    const context = await contextFor(config, "sam@acme.com", { name: "chat" });
    const found = await runCommand("discover", { text: "orders" }, context);
    const definitions: unknown = expect.arrayContaining([
      expect.objectContaining({ name: "orders.ordered_at" }),
    ]);
    expect(found).toMatchObject({ ok: true, result: { definitions } });
    const input = {
      measures: ["orders.count"],
      timeDimensions: [
        {
          dimension: "orders.ordered_at",
          compareDateRange: [
            ["2025-03-02", "2025-03-02"],
            ["2025-03-01", "2025-03-01"],
          ],
        },
      ],
    };
    expect(await runCommand("query.run", input, context)).toMatchObject({
      ok: true,
      asOf: AS_OF,
      result: {
        rows: [
          { compareDateRange: "2025-03-02 to 2025-03-02", "orders.count": 26 },
          { compareDateRange: "2025-03-01 to 2025-03-01", "orders.count": 19 },
        ],
      },
    });
  });

  it("groups days by the client's time zone, not UTC", async () => {
    const input = {
      measures: ["orders.count"],
      timeDimensions: [
        {
          dimension: "orders.ordered_at",
          granularity: "day",
          dateRange: ["2025-03-01", "2025-03-02"],
        },
      ],
    };
    // In UTC, the same two days hold 16 and 23 orders.
    expect(await query("sam@acme.com", input)).toEqual<unknown>({
      ok: true,
      asOf: AS_OF,
      result: {
        columns: [
          {
            name: "orders.ordered_at.day",
            title: "Orders Order date",
            shortTitle: "Order date",
            type: "time",
          },
          {
            name: "orders.count",
            title: "Orders Orders",
            shortTitle: "Orders",
            type: "number",
            aggType: "count",
            better: "higher",
          },
        ],
        rows: [
          { "orders.ordered_at.day": "2025-03-01T00:00:00.000", "orders.count": 19 },
          { "orders.ordered_at.day": "2025-03-02T00:00:00.000", "orders.count": 26 },
        ],
        truncated: false,
      },
    });
  });

  it("counts visits on the client's days, with Shopify's conversion rate", async () => {
    const input = {
      measures: [
        "visits.sessions",
        "visits.sessions_that_completed_checkout",
        "visits.conversion_rate",
      ],
      timeDimensions: [
        {
          dimension: "visits.visited_at",
          granularity: "day",
          dateRange: ["2025-03-01", "2025-03-02"],
        },
      ],
    };
    // Completed checkouts include the web orders cancelled since, which orders.count leaves out.
    expect(await query("sam@acme.com", input)).toMatchObject({
      ok: true,
      asOf: AS_OF,
      result: {
        rows: [
          {
            "visits.visited_at.day": "2025-03-01T00:00:00.000",
            "visits.sessions": 888,
            "visits.sessions_that_completed_checkout": 19,
            "visits.conversion_rate": 19 / 888,
          },
          {
            "visits.visited_at.day": "2025-03-02T00:00:00.000",
            "visits.sessions": 1124,
            "visits.sessions_that_completed_checkout": 25,
            "visits.conversion_rate": 25 / 1124,
          },
        ],
      },
    });
  });

  it("groups sales by the catalog's product types", async () => {
    const input = {
      measures: ["sales.units"],
      dimensions: ["products.product_type"],
      timeDimensions: [{ dimension: "sales.happened_at", dateRange: ["2025-03-01", "2025-03-01"] }],
      order: [["sales.units", "desc"]],
      limit: 2,
    };
    expect(await query("sam@acme.com", input)).toMatchObject({
      ok: true,
      asOf: AS_OF,
      result: {
        rows: [
          { "products.product_type": "Apparel", "sales.units": 11 },
          { "products.product_type": "Bags", "sales.units": 7 },
        ],
      },
    });
  });

  it("counts landing pages by the day in the client's time zone, adding up to its visits", async () => {
    const input = {
      measures: ["landing_pages.sessions"],
      dimensions: ["landing_pages.landing_page_type"],
      timeDimensions: [
        {
          dimension: "landing_pages.visited_at",
          granularity: "day",
          dateRange: ["2025-03-02", "2025-03-02"],
        },
      ],
      order: [["landing_pages.sessions", "desc"]],
      limit: 2,
    };
    // Landing pages' coverage builds with them each night, in its own cube.
    expect(await query("sam@acme.com", input)).toMatchObject({
      ok: true,
      asOf: AS_OF,
      result: {
        rows: [
          {
            "landing_pages.visited_at.day": "2025-03-02T00:00:00.000",
            "landing_pages.landing_page_type": "Product",
            "landing_pages.sessions": 490,
          },
          {
            "landing_pages.visited_at.day": "2025-03-02T00:00:00.000",
            "landing_pages.landing_page_type": "Homepage",
            "landing_pages.sessions": 348,
          },
        ],
      },
    });
  });

  it("splits US orders between new and returning customers", async () => {
    const input = {
      measures: ["orders.count"],
      dimensions: ["orders.customer_type"],
      filters: [{ member: "orders.shipping_country", operator: "equals", values: ["US"] }],
      timeDimensions: [{ dimension: "orders.ordered_at", dateRange: ["2025-03-01", "2025-03-31"] }],
      order: [["orders.customer_type", "asc"]],
    };
    // A known customer's cancelled order has no customer type, and orders.count leaves it out.
    expect(await query("sam@acme.com", input)).toMatchObject({
      ok: true,
      asOf: AS_OF,
      result: {
        rows: [
          { "orders.customer_type": "new", "orders.count": 435 },
          { "orders.customer_type": "returning", "orders.count": 178 },
          { "orders.customer_type": null, "orders.count": 0 },
        ],
      },
    });
  });

  it("filters by a segment the model saves", async () => {
    const input = {
      measures: ["orders.count"],
      segments: ["orders.returning_customers"],
      filters: [{ member: "orders.shipping_country", operator: "equals", values: ["US"] }],
      timeDimensions: [{ dimension: "orders.ordered_at", dateRange: ["2025-03-01", "2025-03-31"] }],
    };
    // The same orders as the returning customer type above.
    expect(await query("sam@acme.com", input)).toMatchObject({
      ok: true,
      result: { rows: [{ "orders.count": 178 }] },
    });
  });

  it("returns one row per order when ungrouped, with the total", async () => {
    const input = {
      measures: ["orders.order_value"],
      dimensions: ["orders.shipping_region"],
      timeDimensions: [{ dimension: "orders.ordered_at", dateRange: ["2025-03-01", "2025-03-01"] }],
      order: [["orders.order_value", "desc"]],
      ungrouped: true,
      limit: 2,
      total: true,
    };
    // The day's 19 orders, and the 2 cancelled since, which have no order value.
    expect(await query("sam@acme.com", input)).toMatchObject({
      ok: true,
      result: {
        rows: [
          { "orders.shipping_region": "North Carolina", "orders.order_value": 120.7 },
          { "orders.shipping_region": "New York", "orders.order_value": 96 },
        ],
        total: 21,
      },
    });
  });

  it("sorts by a date at one of two granularities", async () => {
    const input = {
      measures: ["orders.order_value"],
      timeDimensions: [
        {
          dimension: "orders.ordered_at",
          granularity: "month",
          dateRange: ["2025-03-01", "2025-04-30"],
        },
        { dimension: "orders.ordered_at", granularity: "day" },
      ],
      order: [
        ["orders.ordered_at.month", "desc"],
        ["orders.order_value", "desc"],
      ],
      limit: 1,
    };
    expect(await query("sam@acme.com", input)).toMatchObject({
      ok: true,
      result: {
        rows: [
          {
            "orders.ordered_at.month": "2025-04-01T00:00:00.000",
            "orders.ordered_at.day": "2025-04-01T00:00:00.000",
          },
        ],
      },
    });
  });

  it("compares date ranges and runs SQL over the stacked rows", async () => {
    const input = {
      measures: ["orders.order_value"],
      timeDimensions: [
        {
          dimension: "orders.ordered_at",
          compareDateRange: [
            ["2025-03-01", "2025-03-31"],
            ["2025-04-01", "2025-04-30"],
          ],
        },
      ],
      sql: "SELECT compareDateRange, ROUND(orders_order_value) AS orders_order_value FROM result",
    };
    expect(await query("sam@acme.com", input)).toMatchObject({
      ok: true,
      asOf: AS_OF,
      result: {
        columns: [{ name: "compareDateRange" }, { name: "orders.order_value", format: "currency" }],
        rows: [
          { compareDateRange: "2025-03-01 to 2025-03-31", "orders.order_value": 45398 },
          { compareDateRange: "2025-04-01 to 2025-04-30", "orders.order_value": 49544 },
        ],
      },
    });
  });

  it.each([
    ["measures", { measures: [COGS] }],
    ["an ungrouped query", { measures: [COGS], ungrouped: true }],
    // Cube itself would sort by it and reveal its ranking.
    ["order", { measures: ["orders.count"], order: [[COGS, "desc"]] }],
    // Cube itself would answer with no rows, as if nothing matched.
    [
      "filters",
      {
        measures: ["orders.count"],
        filters: [{ member: COGS, operator: "gt", values: ["100"] }],
      },
    ],
  ])("refuses a measure hidden from the person's groups in %s", async (_part, input) => {
    expect(await query("sam@acme.com", input)).toEqual({
      ok: false,
      error: {
        code: "restricted",
        message: "You can't query margins.cost_of_goods_sold. It is hidden from your groups.",
      },
    });
  });

  it("refuses a segment hidden from the person's groups", async () => {
    const input = { measures: ["orders.count"], segments: ["margins.with_cost"] };
    expect(await query("sam@acme.com", input)).toMatchObject({
      ok: false,
      error: { code: "restricted" },
    });
  });

  it("shows the measure to people in its group", async () => {
    const input = { measures: [COGS], timeDimensions: [MARCH_1_2025] };
    expect(await query("maya@acme.com", input)).toMatchObject({
      ok: true,
      result: { rows: [{ [COGS]: 204.6 }] },
    });
  });

  it("queries blended performance through query.run", async () => {
    const ResultRows = Type.Object({
      rows: Type.Array(Type.Record(Type.String(), Type.Unknown())),
    });
    const outcome = await query("sam@acme.com", {
      measures: [
        "blended_performance.net_revenue",
        "blended_performance.total_ad_spend",
        "blended_performance.mer",
      ],
      timeDimensions: [
        { dimension: "blended_performance.day", dateRange: ["2025-03-01", "2025-03-31"] },
      ],
    });
    expect(outcome).toMatchObject({ ok: true });
    const { rows } = Value.Parse(ResultRows, outcome.ok ? outcome.result : undefined);
    expect(rows).toHaveLength(1);
    expect(Number(rows[0]?.["blended_performance.net_revenue"])).toBeGreaterThan(0);
    expect(Number(rows[0]?.["blended_performance.total_ad_spend"])).toBeGreaterThan(0);
    expect(Number(rows[0]?.["blended_performance.mer"])).toBeGreaterThan(0);
  });

  it.each([
    ["paid_ads", ["paid_ads.spend"], "paid_ads.platform", ["Google", "Meta", "TikTok"]],
    [
      "loop_returns",
      ["loop_returns.count"],
      "loop_returns.return_outcome",
      ["exchange", "gift_card", "refund"],
    ],
    [
      "store_inventory",
      ["store_inventory.sku_count"],
      "store_inventory.stock_status",
      ["Healthy", "Low Stock (<14d)", "Out of Stock", "Overstock (>120d)"],
    ],
  ])("groups %s across its expected categories", async (_cube, measures, dimension, expected) => {
    expect(
      await query("sam@acme.com", {
        measures,
        dimensions: [dimension],
        order: [[dimension, "asc"]],
      }),
    ).toMatchObject({
      ok: true,
      result: { rows: expected.map((value) => ({ [dimension]: value })) },
    });
  });

  it("reports a member that isn't in the model as an error, not as restricted", async () => {
    for (const email of ["maya@acme.com", "sam@acme.com"]) {
      expect(await query(email, { measures: ["orders.nope"] })).toEqual({
        ok: false,
        error: { code: "invalid_input", message: "orders.nope isn't in the Cube model." },
      });
    }
  });

  it("passes on Cube's reason for a query it can't run", async () => {
    const input = {
      measures: ["orders.count"],
      timeDimensions: [{ dimension: "orders.ordered_at", dateRange: "not a date" }],
    };
    expect(await query("sam@acme.com", input)).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  });
});
