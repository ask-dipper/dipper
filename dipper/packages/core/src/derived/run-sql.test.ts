import { describe, expect, it } from "bun:test";
import { failure } from "../test/command-error.ts";
import type { Column, QueryResult } from "../cube/schema.ts";
import { runSql } from "../test/sql.ts";

const weeks: QueryResult & { columns: [Column, Column, Column] } = {
  columns: [
    { name: "sales.channel", title: "Sales Channel", type: "string" },
    { name: "sales.ordered_at.week", title: "Sales Order date", type: "time" },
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
  rows: [
    {
      "sales.channel": "web",
      "sales.ordered_at.week": "2026-11-02T00:00:00.000",
      "sales.net_revenue": 1200.456,
    },
    {
      "sales.channel": "web",
      "sales.ordered_at.week": "2026-11-09T00:00:00.000",
      "sales.net_revenue": 900.5,
    },
    {
      "sales.channel": "pos",
      "sales.ordered_at.week": "2026-11-02T00:00:00.000",
      "sales.net_revenue": null,
    },
  ],
  truncated: false,
};

describe("runSql", () => {
  it("inherits units for aliases but not ratios or unrelated expressions", async () => {
    const result = await runSql(
      weeks,
      `SELECT sales_net_revenue AS net_amount,
      sales_net_revenue / 100 AS share, COUNT(sales_net_revenue) AS n FROM result GROUP BY ALL`,
    );
    expect(result.columns.map((c) => c.format)).toEqual(["currency", undefined, undefined]);
    expect(result.rows[0]).toHaveProperty("net_amount");
  });
  it("keeps a column's title and format when the SQL keeps its name", async () => {
    const result = await runSql(
      weeks,
      "SELECT sales_channel, ROUND(sales_net_revenue) AS sales_net_revenue FROM result ORDER BY 1, 2",
    );
    expect(result.columns).toEqual([weeks.columns[0], weeks.columns[2]]);
    expect(result.rows).toEqual([
      { "sales.channel": "pos", "sales.net_revenue": null },
      { "sales.channel": "web", "sales.net_revenue": 901 },
      { "sales.channel": "web", "sales.net_revenue": 1200 },
    ]);
    expect(result.truncated).toBe(false);
  });

  it("names and types a column the SQL makes, such as a rank or a running total", async () => {
    const result = await runSql(
      weeks,
      `SELECT sales_ordered_at_week,
         RANK() OVER (ORDER BY sales_net_revenue DESC NULLS LAST) AS revenue_rank,
         SUM(sales_net_revenue) OVER (ORDER BY sales_ordered_at_week, sales_channel) AS running,
         sales_net_revenue > 1000 AS big
       FROM result ORDER BY revenue_rank`,
    );
    expect(result.columns).toEqual([
      weeks.columns[1],
      { name: "revenue_rank", title: "revenue_rank", type: "number" },
      { name: "running", title: "running", type: "number", format: "currency" },
      { name: "big", title: "big", type: "boolean" },
    ]);
    expect(result.rows[0]).toEqual({
      "sales.ordered_at.week": "2026-11-02T00:00:00.000",
      revenue_rank: 1,
      running: 1200.456,
      big: true,
    });
  });

  it("reads time columns as timestamps and returns times as Cube writes them", async () => {
    const result = await runSql(
      weeks,
      "SELECT DISTINCT date_trunc('month', sales_ordered_at_week) AS month, DATE '2026-11-30' AS day FROM result",
    );
    expect(result.columns.map((column) => column.type)).toEqual(["time", "time"]);
    expect(result.rows).toEqual([
      { month: "2026-11-01T00:00:00.000", day: "2026-11-30T00:00:00.000" },
    ]);
  });

  it("formats all timestamp precisions across chunks without rounding into the next day", async () => {
    const result = await runSql(
      weeks,
      `
      SELECT i, DATE '2000-02-29' AS leap,
        TIMESTAMP_S '1900-03-01 01:02:03' AS seconds,
        TIMESTAMP_MS '1969-12-31 23:59:59.999' AS millis,
        CASE WHEN i % 3 = 1 THEN NULL ELSE make_timestamp((i-1)::BIGINT) END AS micros,
        make_timestamp_ns((i-1)::BIGINT) AS nanos
      FROM range(10001) x(i) ORDER BY i`,
    );
    expect(result.rows).toHaveLength(10_000);
    expect(result.truncated).toBe(true);
    expect(result.rows[0]).toEqual({
      i: 0,
      leap: "2000-02-29T00:00:00.000",
      seconds: "1900-03-01T01:02:03.000",
      millis: "1969-12-31T23:59:59.999",
      micros: "1969-12-31T23:59:59.999",
      nanos: "1969-12-31T23:59:59.999",
    });
    expect(result.rows[1]?.["micros"]).toBeNull();
    expect(result.rows[2048]?.["micros"]).toBe("1970-01-01T00:00:00.002");
    expect(result.rows.at(-1)?.["micros"]).toBe("1970-01-01T00:00:00.009");
    expect(result.rows.at(-1)?.["nanos"]).toBe("1970-01-01T00:00:00.000");
  });

  it("returns no number for a division by zero", async () => {
    const result = await runSql(
      weeks,
      "SELECT sales_net_revenue / 0 AS up, -sales_net_revenue / 0 AS down, 0 / 0 AS none FROM result LIMIT 1",
    );
    expect(result.rows).toEqual([{ up: null, down: null, none: null }]);
  });

  it("refuses SQL over rows Cube left out, since the answer would be wrong", async () => {
    const error = await failure(runSql({ ...weeks, truncated: true }, "SELECT * FROM result"));
    expect(error.code).toBe("invalid_input");
    expect(error.message).toMatch(/more than 1,000,000 rows/);
  });

  it.each([
    ["a mistake", "SELECT missing FROM result", /missing/],
    ["a column type results can't hold", "SELECT [1, 2] AS list", /list.*INTEGER\[\]/],
  ])("refuses %s", async (_, sql, message) => {
    const error = await failure(runSql(weeks, sql));
    expect(error.code).toBe("invalid_input");
    expect(error.message).toMatch(message);
  });

  it("runs SQL over a result with no columns", async () => {
    const result = await runSql({ columns: [], rows: [], truncated: false }, "SELECT 1 AS n");
    expect(result.rows).toEqual([{ n: 1 }]);
  });
});
