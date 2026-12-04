// Runs the app commands and the app checks against the real Cube in the local stack
// (compose.yaml). `pnpm test:stack` starts the stack first.
import Type from "typebox";
import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { runCommand } from "../registry.ts";
import { validateRepo } from "../repo/validate.ts";

const config = readTestStack();

// Acme's made-up orders (`pnpm acme`) never change once their day has passed.
const MARCH_1 = { operator: "between", start: "2025-03-01", end: "2025-03-01" };
// When `pnpm acme` last loaded the lake.
const AS_OF: unknown = expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);

async function run(email: string, name: string, input: unknown) {
  return runCommand(name, input, await contextFor(config, email, { name: "cli" }));
}

describe("app commands against Cube", () => {
  it("runs a dataset and its comparison as two labelled periods", async () => {
    const input = {
      app: "weekly-sales",
      dataset: "totals",
      inputs: { range: { ...MARCH_1, compare: "previous_period" } },
    };
    await expect(run("sam@acme.com", "dataset.run", input)).resolves.toEqual({
      ok: true,
      asOf: AS_OF,
      result: {
        columns: [
          {
            name: "sales.net_revenue",
            title: "Sales Net revenue",
            shortTitle: "Net revenue",
            type: "number",
            format: "currency",
            aggType: "sum",
            better: "higher",
          },
        ],
        current: {
          dates: { match: "in", periods: [{ first: "2025-03-01", last: "2025-03-01" }] },
          rows: [{ "sales.net_revenue": 808.65 }],
          truncated: false,
        },
        comparison: {
          compare: "previous_period",
          dates: { match: "in", periods: [{ first: "2025-02-28", last: "2025-02-28" }] },
          rows: [{ "sales.net_revenue": 1457.4 }],
          truncated: false,
        },
        note: null,
      },
    });
  });

  it("fills a filter from a select input", async () => {
    const input = {
      app: "weekly-sales",
      dataset: "totals",
      inputs: {
        range: { operator: "between", start: "2025-03-01", end: "2025-03-31" },
        channel: "pos",
      },
    };
    await expect(run("sam@acme.com", "dataset.run", input)).resolves.toMatchObject({
      result: { current: { rows: [{ "sales.net_revenue": 2156 }] } },
    });
  });

  it("buckets by week", async () => {
    const input = {
      app: "weekly-sales",
      dataset: "revenue_weekly",
      inputs: { range: { operator: "between", start: "2025-03-01", end: "2025-03-02" } },
    };
    // Saturday and Sunday fall in the Monday week of February 24.
    await expect(run("sam@acme.com", "dataset.run", input)).resolves.toMatchObject({
      result: {
        current: {
          rows: [
            { "sales.happened_at.week": "2025-02-24T00:00:00.000", "sales.net_revenue": 2483.5 },
          ],
        },
      },
    });
  });

  it("shows an app limited to a group only to its members", async () => {
    const input = { app: "margins", dataset: "totals", inputs: { range: MARCH_1 } };
    await expect(run("maya@acme.com", "dataset.run", input)).resolves.toMatchObject({
      result: {
        current: {
          rows: [
            {
              "margins.happened_at.day": "2025-03-01T00:00:00.000",
              "margins.net_sales_with_cost": 585.35,
              "margins.cost_of_goods_sold": 204.6,
            },
          ],
        },
      },
    });
    await expect(run("sam@acme.com", "dataset.run", input)).resolves.toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
  });

  it("works out a derived dataset from the dataset declared above it", async () => {
    const input = { app: "margins", dataset: "margin_by_day", inputs: { range: MARCH_1 } };
    await expect(run("maya@acme.com", "dataset.run", input)).resolves.toMatchObject({
      result: {
        current: {
          rows: [
            {
              "margins.happened_at.day": "2025-03-01T00:00:00.000",
              gross_margin: 380.75,
              margin_percent: 65,
            },
          ],
        },
      },
    });
    await expect(run("sam@acme.com", "dataset.run", input)).resolves.toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
  });

  it("works out a derived dataset with compare: true for the comparison period too", async () => {
    const range = { operator: "between", start: "2025-03-02", end: "2025-03-02" };
    const compared = { ...range, compare: "previous_period" };
    const input = { app: "margins", dataset: "margin_by_day", inputs: { range: compared } };
    await expect(run("maya@acme.com", "dataset.run", input)).resolves.toMatchObject({
      result: {
        comparison: {
          compare: "previous_period",
          dates: { match: "in", periods: [{ first: "2025-03-01", last: "2025-03-01" }] },
          rows: [
            {
              "margins.happened_at.day": "2025-03-01T00:00:00.000",
              gross_margin: 380.75,
              margin_percent: 65,
            },
          ],
        },
      },
    });
    // Totals has no compare of its own, so a component that reads it gets the one period.
    const totals = { ...input, dataset: "totals" };
    await expect(run("maya@acme.com", "dataset.run", totals)).resolves.toMatchObject({
      result: { comparison: null },
    });
  });

  it("exports a dataset as CSV", async () => {
    const input = {
      app: "weekly-sales",
      dataset: "by_channel",
      inputs: { range: { operator: "between", start: "2025-03-01", end: "2025-03-02" } },
    };
    await expect(run("sam@acme.com", "export.dataset", input)).resolves.toMatchObject({
      result: {
        filename: "weekly-sales-by_channel.csv",
        csv: "Sales Sales channel,Sales Net revenue,Sales Refunds\r\nweb,2436.5,333.75\r\npos,47,6\r\n",
      },
    });
  });

  it("runs datasets from the new demo apps", async () => {
    const DatasetRows = Type.Object({
      current: Type.Object({ rows: Type.Array(Type.Record(Type.String(), Type.Unknown())) }),
    });
    const targets = [
      ["executive-overview", "totals"],
      ["paid-acquisition", "by_platform"],
      ["returns-exchanges", "totals"],
      ["inventory-health", "totals"],
    ] as const;
    for (const [app, dataset] of targets) {
      const outcome = await run("sam@acme.com", "dataset.run", { app, dataset });
      expect(outcome).toMatchObject({ ok: true });
      const { current } = Value.Parse(DatasetRows, outcome.ok ? outcome.result : undefined);
      expect(current.rows.length).toBeGreaterThan(0);
    }
  });
});

describe("dipper validate against Cube", () => {
  it("passes the fixture client's files", async () => {
    const reports = await validateRepo(config);
    expect(reports).toEqual(
      [
        "apps/customer-retention/app.yaml",
        "apps/executive-overview/app.yaml",
        "apps/inventory-health/app.yaml",
        "apps/margins/app.yaml",
        "apps/paid-acquisition/app.yaml",
        "apps/products/app.yaml",
        "apps/returns-exchanges/app.yaml",
        "apps/storefront-funnel/app.yaml",
        "apps/weekly-sales/app.yaml",
        "hubs/marketing.yaml",
        "hubs/retention.yaml",
        "hubs/sales.yaml",
        "themes/acme.yaml",
        "colors.yaml",
        "terms.yml",
        "events.yaml",
        "context.md",
        "skills/promotion-recap/SKILL.md",
        "skills/returns-check/SKILL.md",
        "skills/weekly-review/SKILL.md",
        "dipper.config.yaml",
      ].map((file) => ({ file, problems: [] })),
    );
  });
});
