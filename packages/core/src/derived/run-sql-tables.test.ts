import { describe, expect, it } from "vitest";
import { failure } from "../test/command-error.ts";
import type { Column, QueryResult } from "../cube/schema.ts";
import { runSqlOver, TIME_LIMIT_MS, type SqlTable } from "./run-sql.ts";

const channel: Column = { name: "sales.channel", title: "Sales Channel", type: "string" };
const week: Column = { name: "sales.ordered_at.week", title: "Sales Order date", type: "time" };
const revenue: Column = {
  name: "sales.net_revenue",
  title: "Sales Net revenue",
  shortTitle: "Net revenue",
  type: "number",
  format: "currency",
  aggType: "sum",
  better: "higher",
};
const spend: Column = { name: "ads.spend", title: "Ads Spend", type: "number", format: "currency" };

const revenueWeekly: QueryResult = {
  columns: [channel, week, revenue],
  rows: [
    {
      "sales.channel": "web",
      "sales.ordered_at.week": "2026-11-02T00:00:00.000",
      "sales.net_revenue": 1200,
    },
    {
      "sales.channel": "web",
      "sales.ordered_at.week": "2026-11-09T00:00:00.000",
      "sales.net_revenue": 900,
    },
    {
      "sales.channel": "pos",
      "sales.ordered_at.week": "2026-11-02T00:00:00.000",
      "sales.net_revenue": 300,
    },
  ],
  truncated: false,
};

const spendByChannel: QueryResult = {
  columns: [channel, spend],
  rows: [
    { "sales.channel": "web", "ads.spend": 700 },
    { "sales.channel": "pos", "ads.spend": 100 },
  ],
  truncated: false,
};

const tables: SqlTable[] = [
  { name: "revenue_weekly", result: revenueWeekly },
  { name: "spend_by_channel", result: spendByChannel },
];

describe("runSqlOver several tables", () => {
  it("joins tables by their names", async () => {
    const result = await runSqlOver({
      tables,
      sql: `SELECT r.sales_channel, SUM(r.sales_net_revenue) / MAX(s.ads_spend) AS roas
            FROM revenue_weekly r JOIN spend_by_channel s USING (sales_channel)
            GROUP BY 1 ORDER BY 1`,
    });
    expect(result.columns).toEqual([channel, { name: "roas", title: "roas", type: "number" }]);
    expect(result.rows).toEqual([
      { "sales.channel": "pos", roas: 3 },
      { "sales.channel": "web", roas: 3 },
    ]);
    expect(result.truncated).toBe(false);
  });

  it("keeps the title and format of a member several tables share", async () => {
    const result = await runSqlOver({
      tables: [
        { name: "this_year", result: revenueWeekly },
        { name: "last_year", result: revenueWeekly },
      ],
      sql: `SELECT t.sales_net_revenue, l.sales_net_revenue AS before
            FROM this_year t JOIN last_year l USING (sales_channel, sales_ordered_at_week) LIMIT 1`,
    });
    expect(result.columns).toEqual([revenue, { name: "before", title: "before", type: "number" }]);
  });

  it.each([
    [
      "the same member from two tables",
      `SELECT t.sales_channel, t.sales_net_revenue, l.sales_net_revenue
       FROM this_year t JOIN last_year l USING (sales_channel, sales_ordered_at_week)`,
      /two columns named sales\.net_revenue\. Rename one with AS/,
    ],
    ["one name given twice", "SELECT 1 AS a, 2 AS a", /two columns named a\./],
  ])("refuses %s, since a row holds one value under a name", async (_, sql, message) => {
    const error = await failure(
      runSqlOver({
        tables: [
          { name: "this_year", result: revenueWeekly },
          { name: "last_year", result: revenueWeekly },
        ],
        sql,
      }),
    );
    expect(error.code).toBe("invalid_input");
    expect(error.message).toMatch(message);
  });

  it("gives a plain column when tables hold different members under one flattened name", async () => {
    const one: QueryResult = {
      columns: [{ name: "a.b_c", title: "One", type: "number", format: "currency" }],
      rows: [{ "a.b_c": 1 }],
      truncated: false,
    };
    const two: QueryResult = {
      columns: [{ name: "a_b.c", title: "Two", type: "number", format: "percent" }],
      rows: [{ "a_b.c": 2 }],
      truncated: false,
    };
    const result = await runSqlOver({
      tables: [
        { name: "one", result: one },
        { name: "two", result: two },
      ],
      sql: "SELECT one.a_b_c FROM one, two",
    });
    expect(result.columns).toEqual([{ name: "a_b_c", title: "a_b_c", type: "number" }]);
    expect(result.rows).toEqual([{ a_b_c: 1 }]);
  });

  it.each([
    ["a quote", 'we"ird'],
    ["the name rows are staged under", "staging"],
  ])("reads a table whose name holds %s only by that name in quotes", async (_, name) => {
    const result = await runSqlOver({
      tables: [...tables, { name, result: spendByChannel }],
      sql: `SELECT (SELECT COUNT(*) FROM "${name.replaceAll('"', '""')}") AS odd,
              (SELECT COUNT(*) FROM revenue_weekly) AS weekly`,
    });
    expect(result.rows).toEqual([{ odd: 2, weekly: 3 }]);
  });

  it("leaves nothing behind for the SQL but the tables it was given", async () => {
    const result = await runSqlOver({
      tables,
      sql: `SELECT table_schema || '.' || table_name AS name FROM information_schema.tables
            UNION ALL SELECT 'schema ' || schema_name FROM information_schema.schemata
              WHERE schema_name = 'staging'
            ORDER BY 1`,
    });
    expect(result.rows).toEqual([
      { name: "main.revenue_weekly" },
      { name: "main.spend_by_channel" },
    ]);
  });

  it("refuses a table Cube left rows out of, naming it", async () => {
    const error = await failure(
      runSqlOver({
        tables: [...tables, { name: "cut", result: { ...spendByChannel, truncated: true } }],
        sql: "SELECT 1 AS n",
      }),
    );
    expect(error.code).toBe("invalid_input");
    expect(error.message).toMatch(/^cut is missing rows/);
  });

  it.each([
    ["a name that differs only by capitals", "Revenue_Weekly", /both named/],
    ["no name", " ", /needs a name/],
  ])("refuses a second table with %s", async (_, name, message) => {
    const error = await failure(
      runSqlOver({ tables: [...tables, { name, result: spendByChannel }], sql: "SELECT 1 AS n" }),
    );
    expect(error.message).toMatch(message);
  });

  it("refuses member names that flatten to the same column in one table", async () => {
    const clash: QueryResult = {
      columns: [
        { name: "a.b_c", title: "One", type: "number" },
        { name: "a_b.c", title: "Two", type: "number" },
      ],
      rows: [],
      truncated: false,
    };
    const error = await failure(
      runSqlOver({ tables: [...tables, { name: "clash", result: clash }], sql: "SELECT 1 AS n" }),
    );
    expect(error.message).toMatch(/a\.b_c and a_b\.c/);
  });

  it("refuses member names in one table that differ only by capitals, as DuckDB reads them", async () => {
    const clash: QueryResult = {
      columns: [
        { name: "a.B", title: "One", type: "number" },
        { name: "a.b", title: "Two", type: "number" },
      ],
      rows: [],
      truncated: false,
    };
    const error = await failure(
      runSqlOver({ tables: [{ name: "clash", result: clash }], sql: "SELECT 1 AS n" }),
    );
    expect(error.code).toBe("invalid_input");
    expect(error.message).toMatch(/a\.B and a\.b would both be/);
  });

  it.each([
    ["many long cells", "SELECT repeat('x', 20000) AS s FROM range(5000)"],
    ["one huge cell", "SELECT repeat('x', 30000000) AS s"],
  ])("refuses a result with %s, which the row limit doesn't bound", async (_, sql) => {
    const error = await failure(runSqlOver({ tables, sql }));
    expect(error.code).toBe("invalid_input");
    expect(error.message).toMatch(/more than 20 million characters/);
  });

  it("returns long text that stays under the size limit", async () => {
    const result = await runSqlOver({
      tables,
      sql: "SELECT repeat('x', 100000) AS s FROM range(3)",
    });
    expect(result.rows).toHaveLength(3);
    expect(result.truncated).toBe(false);
  });

  it("reads 1,000,000 rows within its memory and time limits", async () => {
    const rows = Array.from({ length: 1_000_000 }, (_, index) => ({
      "orders.channel": `channel ${String(index % 1000)}`,
      "orders.ordered_at.day": "2026-02-28T00:00:00.000",
      "orders.net_revenue": index,
    }));
    const started = performance.now();
    const result = await runSqlOver({
      tables: [
        {
          name: "orders",
          result: {
            columns: [
              { name: "orders.channel", title: "Channel", type: "string" },
              { name: "orders.ordered_at.day", title: "Day", type: "time" },
              { name: "orders.net_revenue", title: "Net revenue", type: "number" },
            ],
            rows,
            truncated: false,
          },
        },
      ],
      sql: "SELECT count(*) AS n, count(DISTINCT orders_channel) AS channels, max(orders_net_revenue) AS top FROM orders",
    });
    expect(result.rows).toEqual([{ n: 1_000_000, channels: 1000, top: 999_999 }]);
    expect(performance.now() - started).toBeLessThan(TIME_LIMIT_MS);
  }, 60_000);

  it("returns at most 10,000 rows and says when it left some out", async () => {
    const result = await runSqlOver({
      tables,
      sql: "SELECT r.sales_channel FROM revenue_weekly r, range(4000)",
    });
    expect(result.rows).toHaveLength(10_000);
    expect(result.truncated).toBe(true);
  });

  it("stops SQL that runs past its time limit", async () => {
    const error = await failure(
      runSqlOver({
        tables,
        sql: "SELECT count(*) FROM revenue_weekly, range(1000000000000) a",
        timeLimitMs: 50,
      }),
    );
    expect(error.message).toMatch(/0\.05 seconds/);
  });

  it("stops at the time left of the limit, and names the whole limit", async () => {
    const error = await failure(
      runSqlOver({
        tables,
        sql: "SELECT count(*) FROM revenue_weekly, range(1000000000000) a",
        timeLimitMs: 30_000,
        timeLeftMs: 50,
      }),
    );
    expect(error.message).toBe("The SQL took longer than 30 seconds. Simplify it.");
  });

  it.each([
    ["two statements", "SELECT 1; SELECT 2"],
    ["a statement that isn't a SELECT", "CREATE TABLE copy AS SELECT * FROM revenue_weekly"],
  ])("refuses %s", async (_, sql) => {
    const error = await failure(runSqlOver({ tables, sql }));
    expect(error.code).toBe("invalid_input");
    expect(error.message).toBe(
      "The SQL must be one SELECT over the tables revenue_weekly, spend_by_channel.",
    );
  });

  it.each([
    ["read a server file", "SELECT * FROM read_text('/etc/hosts')"],
    ["fetch a URL", "SELECT * FROM read_text('https://example.com')"],
  ])("can't %s, since file and network access are off", async (_, sql) => {
    const error = await failure(runSqlOver({ tables, sql }));
    expect(error.message).toMatch(/disabled by configuration/);
  });

  it.each([
    ["read a server file by its path", "SELECT * FROM '/etc/hosts'"],
    ["write a file", "COPY (SELECT 1) TO '/tmp/dipper-run-sql.csv'"],
    ["turn file access back on", "SET enable_external_access = true"],
    ["install an extension", "INSTALL httpfs"],
  ])("can't %s", async (_, sql) => {
    const error = await failure(runSqlOver({ tables, sql }));
    expect(error.code).toBe("invalid_input");
  });
});
