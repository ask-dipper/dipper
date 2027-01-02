import { describe, expect, it } from "bun:test";
import { prepareSql, rewriteDerivedSql, sqlParameters } from "./derived.ts";
import type { Input } from "./schema.ts";

const RANGE: Input = { type: "date_range" };

describe("prepareSql", () => {
  it("picks a name no input has", () => {
    const inputs = { range: RANGE, range_start: { type: "number" as const } };
    expect(prepareSql("SELECT $range.start, $range_start FROM t", inputs)).toEqual({
      sql: "SELECT $range_start_, $range_start FROM t",
      reads: [
        { parameter: "range_start_", input: "range", bound: "start" },
        { parameter: "range_start", input: "range_start" },
      ],
    });
  });
});

describe("sqlParameters", () => {
  const inputs = {
    range: RANGE,
    channel: { type: "select" as const, options: { dimension: "orders.channel" } },
    floor: { type: "number" as const },
  };
  const prepared = prepareSql("SELECT $range.start, $range.end, $channel, $floor FROM t", inputs);

  it("types each parameter by its input, with the day after the range's last as its end", () => {
    const range = { match: "in" as const, spans: [{ start: "2026-11-01", end: "2026-11-08" }] };
    expect(sqlParameters(prepared, inputs, { range, channel: "web", floor: 2 })).toEqual({
      range_start: { type: "date", value: "2026-11-01" },
      range_end: { type: "date", value: "2026-11-08" },
      channel: { type: "string", value: "web" },
      floor: { type: "number", value: 2 },
    });
  });

  it("keeps the type of an input without a value", () => {
    expect(sqlParameters(prepared, inputs, {})).toEqual({
      range_start: { type: "date", value: null },
      range_end: { type: "date", value: null },
      channel: { type: "string", value: null },
      floor: { type: "number", value: null },
    });
  });
});

describe("rewriteDerivedSql", () => {
  const renamed = (sql: string): string =>
    rewriteDerivedSql(
      sql,
      new Map(),
      new Map([
        ["sales", "sales_2"],
        ["costs", "costs_2"],
      ]),
    );

  it("renames every table of a list, and only tables", () => {
    for (const [sql, expected] of [
      [
        "SELECT sales, costs FROM sales, costs WHERE k IN (sales, costs)",
        "SELECT sales, costs FROM sales_2, costs_2 WHERE k IN (sales, costs)",
      ],
      [
        "SELECT 1 FROM sales AS s, /* and */ costs c ORDER BY a, costs",
        "SELECT 1 FROM sales_2 AS s, /* and */ costs_2 c ORDER BY a, costs",
      ],
      [
        "SELECT 1 FROM (SELECT a, costs FROM sales) s, costs JOIN x ON f(a, costs)",
        "SELECT 1 FROM (SELECT a, costs FROM sales_2) s, costs_2 JOIN x ON f(a, costs)",
      ],
      [
        "SELECT 1 FROM (sales JOIN costs USING (k, sales)), costs",
        "SELECT 1 FROM (sales_2 JOIN costs_2 USING (k, sales)), costs_2",
      ],
      [
        "SELECT extract(year FROM sales), costs FROM costs",
        "SELECT extract(year FROM sales), costs FROM costs_2",
      ],
      [
        "(SELECT a FROM sales LIMIT 5) UNION ALL SELECT a FROM costs",
        "(SELECT a FROM sales_2 LIMIT 5) UNION ALL SELECT a FROM costs_2",
      ],
    ] as const) {
      expect(renamed(sql)).toBe(expected);
    }
  });

  it("leaves an alias or a WITH query that has a renamed table's name", () => {
    for (const [sql, expected] of [
      ["SELECT sales.x FROM sales AS sales", "SELECT sales.x FROM sales_2 AS sales"],
      ["SELECT sales.x FROM orders AS sales", "SELECT sales.x FROM orders AS sales"],
      [
        "SELECT sales.x, costs.y FROM orders sales JOIN costs ON sales.k = costs.k",
        "SELECT sales.x, costs_2.y FROM orders sales JOIN costs_2 ON sales.k = costs_2.k",
      ],
      [
        "SELECT sales.x FROM (SELECT sales.x FROM sales) AS sales",
        "SELECT sales.x FROM (SELECT sales_2.x FROM sales_2) AS sales",
      ],
      [
        "SELECT sales.x FROM orders AS sales UNION ALL SELECT sales.x FROM sales",
        "SELECT sales.x FROM orders AS sales UNION ALL SELECT sales_2.x FROM sales_2",
      ],
      [
        "SELECT 1 FROM orders AS sales WHERE EXISTS (SELECT 1 FROM costs WHERE costs.k = sales.k)",
        "SELECT 1 FROM orders AS sales WHERE EXISTS (SELECT 1 FROM costs_2 WHERE costs_2.k = sales.k)",
      ],
      [
        "WITH sales AS (SELECT * FROM sales) SELECT x FROM sales",
        "WITH sales AS (SELECT * FROM sales_2) SELECT x FROM sales",
      ],
      [
        "WITH a AS (SELECT * FROM sales), sales(x) AS (SELECT y FROM costs) SELECT sales.x FROM a, sales",
        "WITH a AS (SELECT * FROM sales_2), sales(x) AS (SELECT y FROM costs_2) SELECT sales.x FROM a, sales",
      ],
      [
        "WITH RECURSIVE sales AS (SELECT 1 AS n UNION ALL SELECT n + 1 FROM sales) SELECT n FROM sales, costs",
        "WITH RECURSIVE sales AS (SELECT 1 AS n UNION ALL SELECT n + 1 FROM sales) SELECT n FROM sales, costs_2",
      ],
      [
        "SELECT 1 FROM (WITH sales AS (SELECT 1) SELECT * FROM sales) s JOIN sales ON s.k = sales.k",
        "SELECT 1 FROM (WITH sales AS (SELECT 1) SELECT * FROM sales) s JOIN sales_2 ON s.k = sales_2.k",
      ],
    ] as const) {
      expect(renamed(sql)).toBe(expected);
    }
  });
});
