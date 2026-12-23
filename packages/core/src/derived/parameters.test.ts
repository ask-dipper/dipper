import { describe, expect, it } from "bun:test";
import { failure } from "../test/command-error.ts";
import type { QueryResult } from "../cube/schema.ts";
import type { SqlParameters } from "@dipper/contracts";
import { runSqlOver } from "../test/sql.ts";
import type { SqlTable } from "./tables.ts";

const weeks: QueryResult = {
  columns: [
    { name: "sales.channel", title: "Sales Channel", type: "string" },
    { name: "sales.ordered_at.week", title: "Sales Order date", type: "time" },
    { name: "sales.net_revenue", title: "Sales Net revenue", type: "number" },
    { name: "sales.is_gift", title: "Sales Gift", type: "boolean" },
  ],
  rows: [
    {
      "sales.channel": "web",
      "sales.ordered_at.week": "2026-11-02T00:00:00.000",
      "sales.net_revenue": 1200,
      "sales.is_gift": true,
    },
    {
      "sales.channel": "web",
      "sales.ordered_at.week": "2026-11-09T00:00:00.000",
      "sales.net_revenue": 900,
      "sales.is_gift": false,
    },
    {
      "sales.channel": "pos",
      "sales.ordered_at.week": "2026-11-02T00:00:00.000",
      "sales.net_revenue": 300,
      "sales.is_gift": false,
    },
  ],
  truncated: false,
};
const tables: SqlTable[] = [{ name: "weeks", result: weeks }];

async function revenues(where: string, parameters: SqlParameters): Promise<unknown[]> {
  const result = await runSqlOver({
    tables,
    parameters,
    sql: `SELECT sales_net_revenue AS revenue FROM weeks WHERE ${where} ORDER BY 1`,
  });
  return result.rows.map((row) => row["revenue"]);
}

describe("runSqlOver with parameters", () => {
  it("binds a number, and math on it is math on a number", async () => {
    const result = await runSqlOver({
      tables,
      parameters: { rate: { type: "number", value: 0.5 } },
      sql: "SELECT sales_net_revenue * $rate AS half, $rate AS rate FROM weeks ORDER BY 1",
    });
    expect(result.columns.map((column) => column.type)).toEqual(["number", "number"]);
    expect(result.rows).toEqual([
      { half: 150, rate: 0.5 },
      { half: 450, rate: 0.5 },
      { half: 600, rate: 0.5 },
    ]);
  });

  it("binds true and false", async () => {
    expect(
      await revenues("sales_is_gift = $gift", { gift: { type: "boolean", value: true } }),
    ).toEqual([1200]);
    expect(
      await revenues("sales_is_gift = $gift", { gift: { type: "boolean", value: false } }),
    ).toEqual([300, 900]);
  });

  it("binds a date as a date, not as text", async () => {
    const result = await runSqlOver({
      tables,
      parameters: {
        start: { type: "date", value: "2026-11-09" },
        end: { type: "date", value: "2026-11-16" },
      },
      sql: `SELECT sales_net_revenue AS revenue, $start AS first, $end - $start AS days,
              typeof($start) AS kind
            FROM weeks WHERE sales_ordered_at_week >= $start AND sales_ordered_at_week < $end`,
    });
    expect(result.rows).toEqual([
      { revenue: 900, first: "2026-11-09T00:00:00.000", days: 7, kind: "DATE" },
    ]);
  });

  it.each([
    ["with a time", "2026-11-02T09:30:00.250", "2026-11-02T09:30:00.250"],
    ["with a space before the time", "2026-11-02 09:30:00", "2026-11-02T09:30:00.000"],
    ["without a time", "2026-11-09", "2026-11-09T00:00:00.000"],
  ])("binds a timestamp %s, in no time zone", async (_, value, read) => {
    const result = await runSqlOver({
      tables,
      parameters: { at: { type: "timestamp", value } },
      sql: "SELECT $at AS at, typeof($at) AS kind",
    });
    expect(result.rows).toEqual([{ at: read, kind: "TIMESTAMP" }]);
  });

  it.each([
    ["number", "DOUBLE", "number"],
    ["date", "DATE", "time"],
  ] as const)("keeps the type of a %s that has no value", async (type, kind, column) => {
    const result = await runSqlOver({
      tables,
      parameters: { open: { type, value: null } },
      sql: "SELECT typeof($open) AS kind, $open AS raw",
    });
    expect(result.rows).toEqual([{ kind, raw: null }]);
    expect(result.columns.map((each) => each.type)).toEqual(["string", column]);
  });

  it("runs SQL written for a date when the date has no value", async () => {
    const result = await runSqlOver({
      tables,
      parameters: {
        end: { type: "date", value: null },
        label: { type: "string", value: null },
      },
      sql: `SELECT date_trunc('month', $end) AS month, upper($label) AS said,
              COUNT(*) AS n
            FROM weeks WHERE $end IS NULL OR sales_ordered_at_week < $end`,
    });
    expect(result.rows).toEqual([{ month: null, said: null, n: 3 }]);
    expect(result.columns.map((each) => each.type)).toEqual(["time", "string", "number"]);
  });

  it.each([
    ["text with a quote in it", "'it''s $open'", "it's $open"],
    ["text between named dollar signs", "$open$ $open $open$", " $open "],
    ["text after comments", "/* $open /* $open */ ' */ -- $open '\n '$open'", "$open"],
  ])("leaves $open alone in %s when it has no value", async (_, text, read) => {
    const result = await runSqlOver({
      tables,
      parameters: { open: { type: "date", value: null } },
      sql: `SELECT ${text} AS said, typeof($open) AS kind`,
    });
    expect(result.rows).toEqual([{ said: read, kind: "DATE" }]);
  });

  it("leaves a column alone whose name holds a parameter's name", async () => {
    const result = await runSqlOver({
      tables,
      parameters: { open: { type: "date", value: null } },
      sql: 'SELECT 1 AS a$open, 2 AS "$open", typeof($open) AS kind',
    });
    expect(result.rows).toEqual([{ a$open: 1, $open: 2, kind: "DATE" }]);
  });

  it.each([
    ["closes the string", "pos' OR '1'='1"],
    ["names another parameter", "$other"],
  ])("treats a value that %s as text to compare, not as SQL", async (_, value) => {
    const parameters: SqlParameters = { channel: { type: "string", value } };
    expect(await revenues("sales_channel = $channel", parameters)).toEqual([]);
    const echoed = await runSqlOver({
      tables,
      parameters,
      sql: "SELECT $channel AS said, (SELECT COUNT(*) FROM weeks) AS still",
    });
    expect(echoed.rows).toEqual([{ said: value, still: 3 }]);
  });

  it("reads one parameter in several places and leaves out one the SQL doesn't name", async () => {
    const result = await runSqlOver({
      tables,
      parameters: {
        channel: { type: "string", value: "web" },
        unused: { type: "number", value: 1 },
      },
      sql: "SELECT $channel AS a, COUNT(*) AS n FROM weeks WHERE sales_channel = $channel",
    });
    expect(result.rows).toEqual([{ a: "web", n: 2 }]);
  });

  it.each([
    ["a parameter with no value", "SELECT $missing AS n", /\$missing, which has no value/],
    ["a parameter named like part of every object", "SELECT $toString AS n", /\$toString/],
    ["a parameter without a name", "SELECT ? AS n", /\$1, which has no value/],
  ])("refuses %s", async (_, sql, message) => {
    const error = await failure(
      runSqlOver({ tables, sql, parameters: { channel: { type: "string", value: "web" } } }),
    );
    expect(error.code).toBe("invalid_input");
    expect(error.message).toMatch(message);
  });

  it.each([
    ["date", "2026-02-30", /\$day is 2026-02-30, not a date/],
    ["date", "2026-11-02T00:00:00.000", /not a date/],
    ["timestamp", "2026-11-02T25:00:00", /not a time/],
    ["timestamp", "next week", /not a time/],
  ] as const)("refuses a %s that reads %s", async (type, value, message) => {
    const error = await failure(
      runSqlOver({ tables, sql: "SELECT $day AS day", parameters: { day: { type, value } } }),
    );
    expect(error.code).toBe("invalid_input");
    expect(error.message).toMatch(message);
  });
});
