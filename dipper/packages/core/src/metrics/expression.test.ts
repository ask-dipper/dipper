import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { readExpression } from "./expression.ts";

describe("readExpression", () => {
  it("lists the columns and the members in braces", async () => {
    expect(await readExpression("{CUBE}.quantity * COALESCE(unit_price, 0)", "sql")).toEqual({
      columns: ["quantity", "unit_price"],
      refs: [],
    });
    expect(
      await readExpression("{order_value} / NULLIF({count}, 0) + {margins.cost}", "sql"),
    ).toEqual({ columns: [], refs: ["order_value", "count", "margins.cost"] });
  });

  it("reads date arithmetic, CASE, and percentiles", async () => {
    expect(await readExpression("DATE_DIFF('day', ordered_at, shipped_at)", "sql")).toEqual({
      columns: ["ordered_at", "shipped_at"],
      refs: [],
    });
    expect(await readExpression("CASE WHEN channel = 'web' THEN total ELSE 0 END", "sql")).toEqual({
      columns: ["channel", "total"],
      refs: [],
    });
    expect(
      await readExpression("PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY order_value)", "sql"),
    ).toEqual({ columns: ["order_value"], refs: [] });
  });

  it.each([
    ["(SELECT MAX(email) FROM lake.staging.customers)", "can't hold a subquery"],
    ["total IN (SELECT total FROM lake.marts.fct_orders)", "can't hold a subquery"],
    ["SUM(total) OVER ()", "can't hold a window function"],
    ["customers.email", "customers.email names another table"],
    ["total FROM lake.staging.customers", "must be one expression"],
    ["total, email", "must be one expression"],
    ["total AS t", "must be one expression"],
    ["1; SELECT 2", "must be one expression"],
    ["1; DROP TABLE x", "isn't SQL DuckDB can read"],
    ["total +", "isn't SQL DuckDB can read"],
    [
      String.raw`'\x27 || (select max(email) from lake.marts.pii) || \x27'`,
      "can't hold a backslash",
    ],
    [String.raw`'\u0027 || (select 1) || \u0027'`, "can't hold a backslash"],
    [String.raw`regexp_replace(sku, '\d+', '')`, "such as [0-9] for a digit"],
    ["{not a name}", "{not a name} isn't a metric's or dimension's name"],
  ])("refuses %s", async (sql, why) => {
    expect((await rejectionOf(readExpression(sql, "sql"))).message).toMatch(why);
  });

  it.each(["CURRENT_TIMESTAMP", "current_timestamp", "CURRENT_DATE", "LOCALTIMESTAMP"])(
    "reads %s as the time, not a column",
    async (now) => {
      for (const warehouse of [undefined, "snowflake"] as const) {
        expect(
          await readExpression(
            `DATEDIFF('day', {CUBE}.ordered_at, ${now})`,
            "sql",
            "dimension",
            warehouse,
          ),
        ).toEqual({ columns: ["ordered_at"], refs: [] });
      }
    },
  );

  it("reads a quoted name as a column, even when it is spelled like the time", async () => {
    expect(await readExpression('"CURRENT_TIMESTAMP" + 1', "sql")).toEqual({
      columns: ["CURRENT_TIMESTAMP"],
      refs: [],
    });
    expect(await readExpression("CURRENT_USER", "sql")).toEqual({
      columns: ["CURRENT_USER"],
      refs: [],
    });
  });

  it("reads a path into a Snowflake VARIANT column as the column it starts from", async () => {
    expect(
      await readExpression(
        'payload:customer.id::string || tags[0]:"Name"',
        "sql",
        "dimension",
        "snowflake",
      ),
    ).toEqual({ columns: ["payload", "tags"], refs: [] });
    expect(
      await readExpression(
        "IFF(total::number > 0, DIV0(total, units), 0)",
        "sql",
        "metric",
        "snowflake",
      ),
    ).toEqual({ columns: ["total", "units"], refs: [] });
  });

  it("still refuses a subquery in Snowflake's SQL", async () => {
    expect(
      (
        await rejectionOf(
          readExpression(
            "(SELECT MAX(v:email) FROM lake.raw.customers)",
            "sql",
            "metric",
            "snowflake",
          ),
        )
      ).message,
    ).toMatch("can't hold a subquery");
  });
});
