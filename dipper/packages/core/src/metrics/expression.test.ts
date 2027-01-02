import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { readExpression } from "./expression.ts";

describe("readExpression", () => {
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
    expect((await rejectionOf(readExpression(sql, "sql"))).message).toMatch(why);
  });

  it("reads a Snowflake string as Snowflake does, with its backslash escapes", async () => {
    const read = async (sql: string) => readExpression(sql, "sql", "metric", "snowflake");
    expect(await read(String.raw`IFF(name = 'O\'Brien', total, 0)`)).toEqual({
      columns: ["name", "total"],
      refs: [],
    });
    expect(await read(String.raw`REGEXP_LIKE(code, '\\d+\\')`)).toMatchObject({
      columns: ["code"],
    });
    expect(await read("IFF(link = 'https://acme.com', total, 0)")).toMatchObject({
      columns: ["link", "total"],
    });
    const hidden = String.raw`'\'' || (SELECT MAX(email) FROM lake.staging.customers)`;
    expect((await rejectionOf(read(`${hidden} || ''`))).message).toMatch("can't hold a subquery");
    const afterDollars = `$$'$$ || ${hidden} || ''`;
    expect((await rejectionOf(read(afterDollars))).message).toMatch("can't hold a subquery");
    expect((await rejectionOf(read(`${hidden} // '\n`))).message).toMatch("can't hold a comment");
    const besidePath = `'a:"' || (SELECT MAX(email) FROM lake.staging.customers) || '"'`;
    expect((await rejectionOf(read(besidePath))).message).toMatch("can't hold a subquery");
    const besideDollars = `a$$ || 'x$$ y:"' || (SELECT MAX(email) FROM customers) || '"'`;
    expect((await rejectionOf(read(besideDollars))).message).toMatch("can't hold a subquery");
    expect(await read(String.raw`a$$ || 'O\'Brien' || "Ship to: city" || b$$`)).toMatchObject({
      columns: ["a$$", "Ship to: city", "b$$"],
    });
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
});
