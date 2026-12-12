import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { runCommand } from "../registry.ts";
import { testContext } from "../test/context.ts";

let cube: FakeCube;
let context: Context;
const tempDirs: string[] = [];

beforeEach(async () => {
  cube = await startFakeCube();
  cube.members.set("everyone", [
    { name: "orders.count", kind: "measure", type: "number", aggType: "count" },
    { name: "orders.order_value", kind: "measure", type: "number", aggType: "sum" },
    { name: "orders.sales_channel", kind: "dimension", type: "string" },
    { name: "orders.shipping_region", kind: "dimension", type: "string" },
    { name: "orders.ordered_at", kind: "dimension", type: "time" },
    { name: "orders.returning_customers", kind: "segment" },
  ]);
  cube.members.set("finance", [
    { name: "margins.cogs", kind: "measure", type: "number" },
    { name: "margins.wholesale", kind: "segment" },
  ]);
  context = testContext({
    person: {
      email: "sam@acme.com",
      role: "viewer",
      groups: ["everyone"],
      admin: false,
      support: false,
    },
    cube: cube.cube,
    repoDir: resolve("fixtures/client"),
  });
});
afterEach(async () => {
  cube.close();
  await Promise.all(
    tempDirs.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })),
  );
});

const valueColumn = { type: "number", title: "Orders Order value", format: "currency" };

function reply(rows: Record<string, unknown>[], extra: Record<string, unknown> = {}) {
  return {
    annotation: {
      measures: { "orders.order_value": valueColumn },
      dimensions: { "orders.sales_channel": { type: "string", title: "Orders Sales channel" } },
      timeDimensions: {},
    },
    data: rows,
    ...extra,
  };
}

const byChannel = {
  measures: ["orders.order_value"],
  dimensions: ["orders.sales_channel"],
};

describe("query.run", () => {
  it("sends segments, nested filters, ungrouped, and a sort by granularity to Cube", async () => {
    cube.replies.push(reply([]));
    const query = {
      ...byChannel,
      segments: ["orders.returning_customers"],
      timeDimensions: [{ dimension: "orders.ordered_at", granularity: "month" }],
      filters: [
        {
          and: [
            {
              or: [{ member: "orders.shipping_region", operator: "equals", values: ["NY", "NJ"] }],
            },
            { member: "orders.order_value", operator: "gt", values: ["100"] },
          ],
        },
      ],
      order: [["orders.ordered_at.month", "asc"]],
      ungrouped: true,
    };
    const result = await runCommand("query.run", query, context);
    expect(result.ok).toBe(true);
    expect(cube.queries.at(-1)).toMatchObject({ ...query, timezone: "America/New_York" });
  });

  it.each([
    ["a segment", { segments: ["margins.wholesale"] }],
    [
      "a filter nested in and/or",
      { filters: [{ or: [{ and: [{ member: "margins.cogs", operator: "set" }] }] }] },
    ],
  ])("refuses %s the person's groups can't see", async (_, part) => {
    const result = await runCommand("query.run", { ...byChannel, ...part }, context);
    expect(result).toMatchObject({ ok: false, error: { code: "restricted" } });
    expect(cube.queries).toEqual([]);
  });

  it("says how many rows the query has when asked for its total", async () => {
    cube.replies.push(
      reply([{ "orders.sales_channel": "web", "orders.order_value": "5" }], { total: 3214 }),
    );
    const result = await runCommand("query.run", { ...byChannel, limit: 1, total: true }, context);
    expect(result).toMatchObject({ ok: true, result: { total: 3214, truncated: false } });
    expect(cube.queries.at(-1)).toMatchObject({ total: true });
  });

  /** More rows than a result returns, one a channel. */
  const manyRows = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      "orders.sales_channel": `c${String(index)}`,
      "orders.order_value": "2",
    }));

  it("runs sql over every row of a query with more rows than it returns", async () => {
    const rows = manyRows(12_000);
    // The first 10,001 as a result reads them, then every row a page at a time.
    cube.replies.push(reply(rows.slice(0, 10_001)), reply(rows));
    const sql = "SELECT count(*) AS n, sum(orders_order_value) AS value FROM result";
    const result = await runCommand("query.run", { ...byChannel, sql }, context);
    expect(result).toMatchObject({
      ok: true,
      result: { rows: [{ n: 12_000, value: 24_000 }], truncated: false },
    });
    expect(cube.queries.at(-1)).toMatchObject({
      offset: 0,
      order: [["orders.sales_channel", "asc"]],
    });
  });

  it("returns the first 10,000 rows of such a query without sql", async () => {
    cube.replies.push(reply(manyRows(10_001)));
    const plain = await runCommand("query.run", byChannel, context);
    expect(plain).toMatchObject({ ok: true, result: { truncated: true } });
  });

  it("runs each compared date range at once and stacks them with the range on each row", async () => {
    // The first range's answer is held, so the second range is asked before it comes only when
    // the two run at once.
    let firstAnswered = false;
    let askedTogether = false;
    const byRange = (query: unknown) => {
      if (JSON.stringify(query).includes('"dateRange":"this month"')) {
        setTimeout(() => (firstAnswered = true), 100);
        return {
          ...reply([{ "orders.sales_channel": "web", "orders.order_value": "10" }]),
          delayMs: 100,
        };
      }
      askedTogether = !firstAnswered;
      return reply([{ "orders.sales_channel": "web", "orders.order_value": "7" }]);
    };
    cube.replies.push(byRange, byRange);
    const query = {
      ...byChannel,
      timeDimensions: [
        {
          dimension: "orders.ordered_at",
          compareDateRange: ["this month", ["2026-10-01", "2026-10-31"]],
        },
      ],
    };
    const result = await runCommand("query.run", query, context);
    expect(askedTogether).toBe(true);
    expect(result).toMatchObject({
      ok: true,
      result: {
        columns: [{ name: "compareDateRange", title: "Date range", type: "string" }, {}, {}],
        rows: [
          { compareDateRange: "this month", "orders.order_value": 10 },
          { compareDateRange: "2026-10-01 to 2026-10-31", "orders.order_value": 7 },
        ],
      },
    });
  });

  it("counts both ranges and runs SQL with every row labelled by its own date range", async () => {
    const byRange = (query: unknown) =>
      JSON.stringify(query).includes("this month")
        ? reply(manyRows(3), { total: 12 })
        : reply(manyRows(5), { total: 21 });
    cube.replies.push(byRange, byRange);
    const input = {
      ...byChannel,
      total: true,
      timeDimensions: [
        { dimension: "orders.ordered_at", compareDateRange: ["this month", "last month"] },
      ],
      sql: "SELECT compareDateRange, count(*) AS n FROM result GROUP BY 1 ORDER BY 1",
    };
    const result = await runCommand("query.run", input, context);
    expect(result).toMatchObject({
      ok: true,
      result: {
        total: 33,
        rows: [
          { compareDateRange: "last month", n: 5 },
          { compareDateRange: "this month", n: 3 },
        ],
      },
    });
  });

  it("keeps a paged range before its faster comparison, including the boundary rows", async () => {
    const byRange = (query: unknown) => {
      const request = JSON.stringify(query);
      if (request.includes("yesterday")) {
        return reply(manyRows(2), { total: 2 });
      }
      const count = request.includes('"offset":') ? 12_000 : 10_001;
      return reply(manyRows(count), { total: 12_000, delayMs: 15 });
    };
    cube.replies.push(byRange, byRange, byRange);
    const result = await runCommand(
      "query.run",
      {
        ...byChannel,
        total: true,
        timeDimensions: [
          { dimension: "orders.ordered_at", compareDateRange: ["today", "yesterday"] },
        ],
        sql: "SELECT compareDateRange, orders_sales_channel FROM result LIMIT 3 OFFSET 11999",
      },
      context,
    );
    expect(result).toMatchObject({
      ok: true,
      result: {
        total: 12_002,
        rows: [
          { compareDateRange: "today", "orders.sales_channel": "c11999" },
          { compareDateRange: "yesterday", "orders.sales_channel": "c0" },
          { compareDateRange: "yesterday", "orders.sales_channel": "c1" },
        ],
      },
    });
    expect(cube.queries).toHaveLength(3);
  });

  it("refuses SQL if a compared range has different columns", async () => {
    cube.replies.push(
      reply(manyRows(1)),
      reply(manyRows(1), {
        annotation: {
          measures: { "orders.order_value": valueColumn },
          dimensions: {},
          timeDimensions: {},
        },
      }),
    );
    const result = await runCommand(
      "query.run",
      {
        ...byChannel,
        timeDimensions: [
          { dimension: "orders.ordered_at", compareDateRange: ["today", "yesterday"] },
        ],
        sql: "SELECT count(*) AS n FROM result",
      },
      context,
    );
    expect(result).toMatchObject({ ok: false, error: { code: "upstream" } });
  });

  it("stops a pending first range if a comparison fails while it is still reading", async () => {
    const closed = Promise.withResolvers<boolean>();
    let first: ServerResponse | undefined;
    let second: ServerResponse | undefined;
    const held = await startFakeCube({
      load: (query, response) => {
        if (JSON.stringify(query).includes("yesterday")) {
          second = response;
        } else {
          first = response;
          first.once("close", () => {
            closed.resolve(response.writableEnded);
          });
        }
        // Answer only once both reads are in flight. The first would otherwise wait indefinitely.
        if (first !== undefined && second !== undefined) {
          second.writeHead(500, { "content-type": "application/json" });
          second.end(JSON.stringify({ error: "Comparison failed" }));
        }
      },
    });
    try {
      held.members.set("everyone", cube.members.get("everyone") ?? []);
      const result = await runCommand(
        "query.run",
        {
          ...byChannel,
          timeDimensions: [
            { dimension: "orders.ordered_at", compareDateRange: ["today", "yesterday"] },
          ],
          sql: "SELECT count(*) AS n FROM result",
        },
        { ...context, cube: held.cube },
      );
      expect(result).toMatchObject({ ok: false, error: { code: "upstream" } });
      expect(await closed.promise).toBe(false);
    } finally {
      held.close();
    }
  });

  it("refuses a time dimension with both dateRange and compareDateRange", async () => {
    const time = {
      dimension: "orders.ordered_at",
      dateRange: "today",
      compareDateRange: ["today", "yesterday"],
    };
    const result = await runCommand("query.run", { ...byChannel, timeDimensions: [time] }, context);
    expect(result).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });

  it("runs SQL over the rows, keeping a kept column's title and format", async () => {
    cube.replies.push(
      reply([
        { "orders.sales_channel": "web", "orders.order_value": "1234.56" },
        { "orders.sales_channel": "pos", "orders.order_value": "99.4" },
      ]),
    );
    const sql =
      "SELECT orders_sales_channel, ROUND(orders_order_value) AS orders_order_value, RANK() OVER (ORDER BY orders_order_value DESC) AS place FROM result ORDER BY place";
    const result = await runCommand("query.run", { ...byChannel, sql }, context);
    expect(result).toMatchObject({
      ok: true,
      result: {
        columns: [
          { name: "orders.sales_channel" },
          { name: "orders.order_value", format: "currency" },
          { name: "place", type: "number" },
        ],
        rows: [
          { "orders.sales_channel": "web", "orders.order_value": 1235, place: 1 },
          { "orders.sales_channel": "pos", "orders.order_value": 99, place: 2 },
        ],
      },
    });
  });

  async function multiFactRepo(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), "dipper-query-join-"));
    tempDirs.push(dir);
    await mkdir(join(dir, "model/cubes"), { recursive: true });
    await mkdir(join(dir, "model/views"), { recursive: true });
    await writeFile(
      join(dir, "access.yaml"),
      "people:\n  - { email: sam@acme.com, role: viewer }\n",
    );
    await writeFile(
      join(dir, "model/cubes/calendar.yml"),
      `cubes:
  - name: calendar
    dimensions:
      - { name: day, type: time }
      - { name: day_of_week, type: string }
`,
    );
    await writeFile(
      join(dir, "model/cubes/sales.yml"),
      `cubes:
  - name: sales
    joins: [{ name: calendar, relationship: many_to_one }]
    measures: [{ name: net_revenue, type: sum }]
`,
    );
    await writeFile(
      join(dir, "model/cubes/paid_ads.yml"),
      `cubes:
  - name: paid_ads
    joins: [{ name: calendar, relationship: many_to_one }]
    measures: [{ name: spend, type: sum }]
    dimensions: [{ name: platform, type: string }]
`,
    );
    await writeFile(
      join(dir, "model/views/scorecard.yml"),
      `views:
  - name: scorecard
    cubes:
      - join_path: sales
        includes: [net_revenue]
      - join_path: paid_ads
        includes:
          - { name: spend, alias: total_ad_spend }
          - platform
      - join_path: calendar
        includes: [day, day_of_week]
    measures:
      - name: mer
        type: number
        multi_stage: true
        sql: "{CUBE.net_revenue} / NULLIF({CUBE.total_ad_spend}, 0)"
`,
    );
    cube.members.set("everyone", [
      { name: "scorecard.net_revenue", kind: "measure", type: "number" },
      { name: "scorecard.total_ad_spend", kind: "measure", type: "number" },
      { name: "scorecard.mer", kind: "measure", type: "number" },
      { name: "scorecard.platform", kind: "dimension", type: "string" },
      { name: "scorecard.day", kind: "dimension", type: "time" },
      { name: "scorecard.day_of_week", kind: "dimension", type: "string" },
    ]);
    return dir;
  }

  it.each([400, 500])(
    "turns Cube HTTP %i join-path errors when grouping a multi-fact view by a one-fact field into plain words",
    async (status) => {
      const repoDir = await multiFactRepo();
      cube.replies.push({
        status,
        error: "Error: Can't find join path to join 'paid_ads', 'calendar', 'sales'",
      });
      const result = await runCommand(
        "query.run",
        {
          measures: ["scorecard.net_revenue", "scorecard.total_ad_spend"],
          dimensions: ["scorecard.platform"],
          timeDimensions: [{ dimension: "scorecard.day", granularity: "day" }],
        },
        { ...context, repoDir },
      );
      expect(result).toMatchObject({ ok: false, error: { code: "invalid_input" } });
      const message = result.ok ? "" : result.error.message;
      expect(message).toContain("scorecard.platform");
      expect(message).toContain("scorecard.net_revenue");
      expect(message).toContain("scorecard.day");
      expect(message).not.toContain("Can't find join path");
    },
  );

  it("turns join-path errors when filtering a derived multi-fact measure by a one-fact field into plain words", async () => {
    const repoDir = await multiFactRepo();
    cube.replies.push({
      status: 400,
      error: "Error: Can't find join path to join 'paid_ads', 'calendar', 'sales'",
    });
    const result = await runCommand(
      "query.run",
      {
        measures: ["scorecard.mer"],
        filters: [{ member: "scorecard.platform", operator: "equals", values: ["Meta"] }],
      },
      { ...context, repoDir },
    );
    expect(result).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    const message = result.ok ? "" : result.error.message;
    expect(message).toContain("Can't filter scorecard.mer by scorecard.platform");
    expect(message).toContain("scorecard.day");
    expect(message).not.toContain("Can't find join path");
  });
});
