import { describe, expect, it } from "bun:test";
import { prepareSql, rewriteDerivedSql, sqlParameters, upstreamsOf } from "./derived.ts";
import type { Dataset, Input } from "./schema.ts";

const RANGE: Input = { type: "date_range" };

describe("prepareSql", () => {
  it("gives each bound of a date range a parameter of its own", () => {
    const sql = "SELECT $range.start AS a, $RANGE.end AS b, $range.start AS c FROM t";
    expect(prepareSql(sql, { range: RANGE })).toEqual({
      sql: "SELECT $range_start AS a, $range_end AS b, $range_start AS c FROM t",
      reads: [
        { parameter: "range_start", input: "range", bound: "start" },
        { parameter: "range_end", input: "range", bound: "end" },
      ],
    });
  });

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

  it("leaves text, quoted names, and comments as they are", () => {
    const sql = `SELECT '$range.start', "$range.end" FROM t -- $range.start\n/* $range.end */`;
    expect(prepareSql(sql, { range: RANGE })).toEqual({ sql, reads: [] });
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

describe("upstreamsOf", () => {
  const datasets: Record<string, Dataset> = {
    Revenue: { measures: ["orders.net_revenue"] },
    costs: { measures: ["orders.cogs"] },
    margin: { source: "derived", sql: `SELECT * FROM "Revenue" JOIN costs USING (k) -- later` },
    later: { measures: ["orders.count"] },
  };

  it("names the datasets declared above that the SQL names", () => {
    expect(upstreamsOf(datasets, "margin")).toEqual(["Revenue", "costs"]);
    expect(upstreamsOf(datasets, "costs")).toEqual([]);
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
    ] as const) {
      expect(renamed(sql)).toBe(expected);
    }
  });
});
