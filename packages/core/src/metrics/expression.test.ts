import { describe, expect, it } from "vitest";
import { readExpression } from "./expression.ts";

describe("readExpression", () => {
  it("lists the columns and the members in braces", async () => {
    await expect(
      readExpression("{CUBE}.quantity * COALESCE(unit_price, 0)", "sql"),
    ).resolves.toEqual({ columns: ["quantity", "unit_price"], refs: [] });
    await expect(
      readExpression("{order_value} / NULLIF({count}, 0) + {margins.cost}", "sql"),
    ).resolves.toEqual({ columns: [], refs: ["order_value", "count", "margins.cost"] });
  });

  it("reads date arithmetic, CASE, and percentiles", async () => {
    await expect(
      readExpression("DATE_DIFF('day', ordered_at, shipped_at)", "sql"),
    ).resolves.toEqual({ columns: ["ordered_at", "shipped_at"], refs: [] });
    await expect(
      readExpression("CASE WHEN channel = 'web' THEN total ELSE 0 END", "sql"),
    ).resolves.toEqual({ columns: ["channel", "total"], refs: [] });
    await expect(
      readExpression("PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY order_value)", "sql"),
    ).resolves.toEqual({ columns: ["order_value"], refs: [] });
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
    ["{not a name}", "{not a name} isn't a metric's or dimension's name"],
  ])("refuses %s", async (sql, why) => {
    await expect(readExpression(sql, "sql")).rejects.toThrow(why);
  });

  it.each(["CURRENT_TIMESTAMP", "current_timestamp", "CURRENT_DATE", "LOCALTIMESTAMP"])(
    "reads %s as the time, not a column",
    async (now) => {
      for (const warehouse of [undefined, "snowflake"] as const) {
        await expect(
          readExpression(
            `DATEDIFF('day', {CUBE}.ordered_at, ${now})`,
            "sql",
            "dimension",
            warehouse,
          ),
        ).resolves.toEqual({ columns: ["ordered_at"], refs: [] });
      }
    },
  );

  it("reads a quoted name as a column, even when it is spelled like the time", async () => {
    await expect(readExpression('"CURRENT_TIMESTAMP" + 1', "sql")).resolves.toEqual({
      columns: ["CURRENT_TIMESTAMP"],
      refs: [],
    });
    await expect(readExpression("CURRENT_USER", "sql")).resolves.toEqual({
      columns: ["CURRENT_USER"],
      refs: [],
    });
  });

  it("reads a path into a Snowflake VARIANT column as the column it starts from", async () => {
    await expect(
      readExpression(
        'payload:customer.id::string || tags[0]:"Name"',
        "sql",
        "dimension",
        "snowflake",
      ),
    ).resolves.toEqual({ columns: ["payload", "tags"], refs: [] });
    await expect(
      readExpression("IFF(total::number > 0, DIV0(total, units), 0)", "sql", "metric", "snowflake"),
    ).resolves.toEqual({ columns: ["total", "units"], refs: [] });
  });

  it("still refuses a subquery in Snowflake's SQL", async () => {
    await expect(
      readExpression("(SELECT MAX(v:email) FROM lake.raw.customers)", "sql", "metric", "snowflake"),
    ).rejects.toThrow("can't hold a subquery");
  });
});
