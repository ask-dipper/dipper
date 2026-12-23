import { DuckDBAppender, DuckDBConnection, DuckDBIntegerVector } from "@duckdb/node-api";
import { describe, expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { failure } from "../test/command-error.ts";
import type { Column, QueryResult } from "../cube/schema.ts";
import { runSql, runSqlOver } from "../test/sql.ts";
import type { SqlTable } from "./run-sql.ts";
import { sqlTime, TIME_LIMIT_MS } from "./sql-time.ts";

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

async function* pagesOf(...results: QueryResult[]) {
  for (const page of results) {
    yield await Promise.resolve(page);
  }
}

describe("runSqlOver several tables", () => {
  it("keeps every SQL alias as a separate own field, including names found on objects", async () => {
    const { rows } = await runSqlOver({
      tables: [],
      sql: 'SELECT i AS "__proto__", i = 1 AS "toString", NULL::VARCHAR AS "constructor" FROM range(2) r(i) ORDER BY i',
    });
    expect(rows).toStrictEqual([
      { ["__proto__"]: 0, toString: false, constructor: null },
      { ["__proto__"]: 1, toString: true, constructor: null },
    ]);
  });

  it("loads directly into the named table when no timestamps need casting", async () => {
    const appender = vi.spyOn(DuckDBConnection.prototype, "createAppender");
    const result = await runSqlOver({
      tables: [{ name: "spend.daily", result: spendByChannel }],
      sql: 'SELECT SUM(ads_spend) AS total FROM "spend.daily"',
    });
    expect(result.rows).toEqual([{ total: 800 }]);
    expect(appender).toHaveBeenCalledExactlyOnceWith("spend.daily", "main");
  });

  it("closes the appender if writing a row fails", async () => {
    const close = vi.spyOn(DuckDBAppender.prototype, "closeSync");
    vi.spyOn(DuckDBAppender.prototype, "appendVarchar").mockImplementationOnce(() => {
      throw new Error("Write failed");
    });
    expect(
      (
        await rejectionOf(
          runSqlOver({
            tables: [{ name: "spend", result: spendByChannel }],
            sql: "SELECT * FROM spend",
          }),
        )
      ).message,
    ).toMatch("Write failed");
    expect(close).toHaveBeenCalledOnce();
  });

  it("appends a page before reading the next and closes on a read failure without running SQL", async () => {
    const append = vi.spyOn(DuckDBAppender.prototype, "endRow");
    const close = vi.spyOn(DuckDBAppender.prototype, "closeSync");
    const prepare = vi.spyOn(DuckDBConnection.prototype, "extractStatements");
    async function* pages() {
      yield revenueWeekly;
      expect(append).toHaveBeenCalledTimes(revenueWeekly.rows.length);
      await Promise.reject(new Error("Next page unavailable"));
    }
    const input = { columns: revenueWeekly.columns, pages: pages() };
    expect((await rejectionOf(runSql(input, "SELECT * FROM result"))).message).toMatch(
      "Next page unavailable",
    );
    expect(close).toHaveBeenCalledOnce();
    expect(prepare).not.toHaveBeenCalled();
  });

  it("matches later pages by column name when Cube lists the annotations in another order", async () => {
    const input = {
      columns: revenueWeekly.columns,
      pages: pagesOf(
        { ...revenueWeekly, rows: revenueWeekly.rows.slice(0, 1) },
        { columns: [revenue, channel, week], rows: revenueWeekly.rows.slice(1), truncated: false },
      ),
    };
    const result = await runSql(input, "SELECT * FROM result");
    expect(result).toEqual(revenueWeekly);
  });

  it.each([
    { problem: "a repeated name", columns: [channel, week, week] },
    { problem: "a changed type", columns: [channel, week, { ...revenue, type: "string" }] },
  ] satisfies { problem: string; columns: Column[] }[])(
    "refuses $problem before running SQL",
    async ({ columns }) => {
      const input = {
        columns: revenueWeekly.columns,
        pages: pagesOf({ ...revenueWeekly, columns }),
      };
      expect(await rejectionOf(runSql(input, "SELECT * FROM result"))).toMatchObject({
        code: "upstream",
      });
    },
  );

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

  it("does not decode the overflow rows of the last DuckDB batch", async () => {
    const read = vi.spyOn(DuckDBIntegerVector.prototype, "getItem");
    const result = await runSqlOver({
      tables: [],
      sql: "SELECT i::INTEGER AS value FROM range(10500) r(i)",
    });
    expect(result.truncated).toBe(true);
    expect(result.rows).toHaveLength(10_000);
    expect(read).toHaveBeenCalledTimes(10_000);
  });

  it("stops SQL that runs past its time limit", async () => {
    const error = await failure(
      runSqlOver({
        tables,
        sql: "SELECT count(*) FROM revenue_weekly, range(1000000000000) a",
        time: sqlTime(50),
      }),
    );
    expect(error.message).toMatch(/0\.05 seconds/);
  });

  it("stops at the time left of the limit, and names the whole limit", async () => {
    let now = 0;
    const time = sqlTime(30_000, () => now);
    await time.spend(async () => {
      now += 29_950;
      return Promise.resolve();
    });
    const error = await failure(
      runSqlOver({
        tables,
        sql: "SELECT count(*) FROM revenue_weekly, range(1000000000000) a",
        time,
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

it("appends numeric and text vectors between buffered rows in order, including nulls and dates", async () => {
  const fields = new Map<string, Float64Array | (string | null)[]>([
    [revenue.name, new Float64Array([-3.75, Number.NaN])],
    [week.name, ["2026-11-16T00:00:00.000", null]],
    [channel.name, ['=A1,"🌙"', null]],
  ]);
  async function* pages() {
    yield await Promise.resolve({ ...revenueWeekly, rows: revenueWeekly.rows.slice(0, 1) });
    yield { columns: [revenue, week, channel], rows: { length: 2, fields }, truncated: false };
    yield { ...revenueWeekly, rows: revenueWeekly.rows.slice(2) };
  }
  const result = await runSql(
    { columns: revenueWeekly.columns, pages: pages() },
    "SELECT sales_channel AS channel, day(sales_ordered_at_week) AS d, sales_net_revenue AS amount FROM result",
  );
  expect(result.rows).toEqual([
    { channel: "web", d: 2, amount: 1200 },
    { channel: '=A1,"🌙"', d: 16, amount: -3.75 },
    { channel: null, d: null, amount: null },
    { channel: "pos", d: 2, amount: 300 },
  ]);
});
