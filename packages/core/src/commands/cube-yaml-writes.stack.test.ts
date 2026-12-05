// Live Acme Cube stack tests for Cube YAML authoring: edits reordering + custom granularity +
// rolling_window, live beforeNumbers on calculation changes, new dated cube with auto-synced
// calendar join, and repeating primary-key refusal.
import { existsSync } from "node:fs";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Value } from "typebox/value";
import { afterEach, describe, expect, it } from "vitest";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { QueryResult } from "../cube/schema.ts";
import { CubeList } from "../cubes/listed.ts";
import { CubeYamlPreviewResult } from "../cubes/yaml-preview-result.ts";
import { commitFile, git } from "../repo/git.ts";
import { runCommand } from "../registry.ts";

const ORDERS_FILE = "model/cubes/orders.yml";
const NEW_CUBE = "stack_test_orders";
const NEW_FILE = `model/cubes/${NEW_CUBE}.yml`;
const BAD_CUBE = "stack_test_bad_key";
const BAD_FILE = `model/cubes/${BAD_CUBE}.yml`;

const config = readTestStack();
const REPO = config.repoDir;
const RANGE: [string, string] = ["2026-01-01", "2026-01-31"];

async function run(email: string, command: string, input: unknown) {
  return runCommand(command, input, await contextFor(config, email, { name: "cli" }));
}

async function mustRun(email: string, command: string, input: unknown): Promise<unknown> {
  const outcome = await run(email, command, input);
  if (!outcome.ok) {
    throw new Error(`${command} failed (${outcome.error.code}): ${outcome.error.message}`);
  }
  return outcome.result;
}

const ordersNow = async () => readFile(join(REPO, ORDERS_FILE), "utf8");
const lastCommit = async () => (await git(REPO, ["log", "-1", "--format=%s"])).trim();

let beforeOrders: string | undefined;

afterEach(async () => {
  if (beforeOrders !== undefined && (await ordersNow()) !== beforeOrders) {
    await writeFile(join(REPO, ORDERS_FILE), beforeOrders);
    await commitFile(REPO, ORDERS_FILE, {
      author: "setup@acme.com",
      message: "Restore orders.yml",
    });
  }
  beforeOrders = undefined;
  for (const file of [NEW_FILE, BAD_FILE]) {
    if (existsSync(join(REPO, file))) {
      await unlink(join(REPO, file));
      await commitFile(REPO, file, { author: "setup@acme.com", message: `Remove ${file}` });
    }
  }
  for (const name of ["orders", NEW_CUBE, BAD_CUBE]) {
    await run("dev@acme.com", "draft.discard", { kind: "cube.yaml", name });
  }
});

function orderValueOf(
  result: { readonly rows: readonly Record<string, unknown>[] } | null | undefined,
): number {
  return Number(result?.rows[0]?.["orders.order_value"] ?? 0);
}

describe("cube.yaml against live Acme Cube", () => {
  it("edits orders.yml to reorder metrics, add custom granularity and rolling_window, previews, publishes, and queries Cube", async () => {
    beforeOrders = await ordersNow();
    const countSnippet = `      - name: count
        title: Orders
        description: Orders placed, less those cancelled since.
        type: count
        filters:
          - sql: "NOT {CUBE}.is_cancelled"
        meta:
          icon: shopping-cart
          aliases: [order count, number of orders]
          better: higher`;
    const valueSnippet = `      - name: order_value
        title: Order value
        description: >-
          Net revenue of the orders placed, less those cancelled since: product sales after
          discounts and refunds, plus shipping, before tax, counted on the day each order was
          placed. A later refund or edit changes it.
        sql: net_revenue_amount
        type: sum
        format: currency
        filters:
          - sql: "NOT {CUBE}.is_cancelled"
        meta: { better: higher }`;
    const rollingSnippet = `      - name: trailing_7d_orders
        title: Trailing 7d orders
        description: Rolling 7-day order count.
        type: count
        rolling_window: { trailing: "7 day" }`;

    const edits = [
      {
        old: `${countSnippet}\n${valueSnippet}`,
        new: `${valueSnippet}\n${countSnippet}\n${rollingSnippet}`,
      },
      {
        old: `        granularities:
          - name: week_sunday
            interval: 1 week
            origin: "2024-01-07"`,
        new: `        granularities:
          - name: week_sunday
            interval: 1 week
            origin: "2024-01-07"
          - name: week_wednesday
            interval: 1 week
            origin: "2024-01-03"`,
      },
    ];

    const drafted = await run("dev@acme.com", "cube.yaml.draft", { cube: "orders", edits });
    if (!drafted.ok) {
      throw new Error(`draft failed: ${drafted.error.code} ${drafted.error.message}`);
    }
    expect(drafted.result).toMatchObject({
      summary: {
        measures: { added: ["trailing_7d_orders"], reordered: true },
        dimensions: { changed: ["ordered_at"] },
      },
    });

    const previewed = await run("dev@acme.com", "draft.preview", {
      kind: "cube.yaml",
      name: "orders",
    });
    if (!previewed.ok) {
      throw new Error(`preview failed: ${previewed.error.code} ${previewed.error.message}`);
    }
    expect(previewed.result).toMatchObject({ kind: "cube.yaml", drifted: false });

    const published = await run("dev@acme.com", "draft.publish", {
      kind: "cube.yaml",
      name: "orders",
      version: 1,
    });
    if (!published.ok) {
      throw new Error(`publish failed: ${published.error.code} ${published.error.message}`);
    }
    expect(published.result).toMatchObject({ name: "orders", file: ORDERS_FILE });

    const listRes = await run("dev@acme.com", "cube.list", {});
    if (!listRes.ok) {
      throw new Error(listRes.error.message);
    }
    const { cubes } = Value.Parse(CubeList, listRes.result);
    const colNames = cubes.find((c) => c.name === "orders")?.columns.map((c) => c.name) ?? [];
    expect(colNames.indexOf("orders.order_value")).toBeGreaterThanOrEqual(0);
    expect(colNames.indexOf("orders.order_value")).toBeLessThan(colNames.indexOf("orders.count"));

    const rollingRes = await run("sam@acme.com", "query.run", {
      measures: ["orders.trailing_7d_orders"],
      timeDimensions: [{ dimension: "orders.ordered_at", granularity: "day", dateRange: RANGE }],
      limit: 10,
    });
    if (!rollingRes.ok) {
      throw new Error(rollingRes.error.message);
    }
    expect(Value.Parse(QueryResult, rollingRes.result).rows.length).toBeGreaterThan(0);

    const grainRes = await run("sam@acme.com", "query.run", {
      measures: ["orders.count"],
      timeDimensions: [
        { dimension: "orders.ordered_at", granularity: "week_wednesday", dateRange: RANGE },
      ],
      limit: 10,
    });
    if (!grainRes.ok) {
      throw new Error(grainRes.error.message);
    }
    expect(Value.Parse(QueryResult, grainRes.result).rows.length).toBeGreaterThan(0);
  }, 120_000);

  it("returns real live beforeNumbers on calculation edits without publishing", async () => {
    beforeOrders = await ordersNow();
    await mustRun("dev@acme.com", "cube.yaml.draft", {
      cube: "orders",
      edits: [
        { old: "        sql: net_revenue_amount", new: "        sql: net_revenue_amount * 2" },
      ],
    });
    const rawPreview = await mustRun("dev@acme.com", "draft.preview", {
      kind: "cube.yaml",
      name: "orders",
    });
    const parsed = Value.Parse(CubeYamlPreviewResult, rawPreview);
    expect(parsed.byMonth?.rows.length).toBeGreaterThan(0);
    expect(parsed.beforeNumbers?.byMonth?.rows.length).toBeGreaterThan(0);
    const prevVal = orderValueOf(parsed.beforeNumbers?.total);
    const nextVal = orderValueOf(parsed.total);
    expect(prevVal).toBeGreaterThan(0);
    expect(nextVal).toBeGreaterThan(prevVal);
  }, 120_000);

  it("authors a new dated cube with auto-synced calendar join, publishes, and queries across calendar", async () => {
    const yaml = `cubes:
  - name: ${NEW_CUBE}
    title: Stack test orders
    description: Orders copy for cube.yaml stack test.
    sql_table: lake.marts.fct_orders
    meta: { date: ordered_at }
    measures:
      - name: order_count
        title: Stack test orders count
        type: count
    dimensions:
      - name: order_id
        sql: shopify_order_id
        type: string
        primary_key: true
        public: false
      - name: ordered_at
        sql: ordered_at
        type: time
    access_policy:
      - group: everyone
        member_level: { includes: "*" }
`;
    const drafted = await run("dev@acme.com", "cube.yaml.draft", { cube: NEW_CUBE, yaml });
    if (!drafted.ok) {
      throw new Error(`draft failed: ${drafted.error.code} ${drafted.error.message}`);
    }
    expect(JSON.stringify(drafted.result)).toContain("{calendar}.date_key");

    const previewed = await run("dev@acme.com", "draft.preview", {
      kind: "cube.yaml",
      name: NEW_CUBE,
    });
    if (!previewed.ok) {
      throw new Error(`preview failed: ${previewed.error.code} ${previewed.error.message}`);
    }
    const published = await run("dev@acme.com", "draft.publish", {
      kind: "cube.yaml",
      name: NEW_CUBE,
      version: 1,
    });
    if (!published.ok) {
      throw new Error(`publish failed: ${published.error.code} ${published.error.message}`);
    }
    expect(existsSync(join(REPO, NEW_FILE))).toBe(true);

    const across = await run("sam@acme.com", "query.run", {
      measures: [`${NEW_CUBE}.order_count`],
      dimensions: ["calendar.day_of_week"],
      timeDimensions: [{ dimension: "calendar.day", dateRange: RANGE }],
    });
    if (!across.ok) {
      throw new Error(across.error.message);
    }
    expect(Value.Parse(QueryResult, across.result).rows.length).toBeGreaterThan(0);
  }, 120_000);

  it("reports repeating primary key in preview keyCount and refuses publish", async () => {
    const commitBefore = await lastCommit();
    const yaml = `cubes:
  - name: ${BAD_CUBE}
    title: Stack test bad key
    description: Repeating key test.
    sql_table: lake.marts.dim_products
    measures:
      - name: bad_cnt
        title: Stack test bad key count
        type: count
    dimensions:
      - name: product_type
        sql: product_type
        type: string
        primary_key: true
    access_policy:
      - group: everyone
        member_level: { includes: "*" }
`;
    const drafted = await run("dev@acme.com", "cube.yaml.draft", { cube: BAD_CUBE, yaml });
    if (!drafted.ok) {
      throw new Error(`draft failed: ${drafted.error.code} ${drafted.error.message}`);
    }
    const previewed = await run("dev@acme.com", "draft.preview", {
      kind: "cube.yaml",
      name: BAD_CUBE,
    });
    if (!previewed.ok) {
      throw new Error(`preview failed: ${previewed.error.code} ${previewed.error.message}`);
    }
    const parsed = Value.Parse(CubeYamlPreviewResult, previewed.result);
    expect(parsed.keyCount).toBeDefined();
    expect(parsed.keyCount?.rows).toBeGreaterThan(parsed.keyCount?.keys ?? 0);
    const published = await run("dev@acme.com", "draft.publish", {
      kind: "cube.yaml",
      name: BAD_CUBE,
      version: 1,
    });
    expect(published.ok).toBe(false);
    expect(existsSync(join(REPO, BAD_FILE))).toBe(false);
    await expect(lastCommit()).resolves.toBe(commitBefore);
  }, 120_000);
});
