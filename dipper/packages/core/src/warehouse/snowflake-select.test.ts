import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { snowflakeSelect } from "./snowflake-select.ts";

describe("checking a Snowflake warehouse query", () => {
  it("names the warehouse's tables, never the query's own CTEs", async () => {
    const { tables } = await snowflakeSelect(
      "with qualifying as (select id from dev.marts.orders), summary as (select count(*) as n from qualifying) select * from summary",
    );
    expect(tables).toEqual(["dev.marts.orders"]);
  });

  it.each([
    [
      "select a.id, b.id as alt from aa a join bb b on a.ref=b.id order by b.id, a.id desc",
      'dipper_result."ALT", dipper_result."ID" DESC',
    ],
    [
      'select "Order ID", count(*) as n from t group by 1 order by 2 desc nulls first, 1 asc nulls last',
      'dipper_result."N" DESC NULLS FIRST, dipper_result."Order ID" ASC NULLS LAST',
    ],
    ['select r.id as "their id" from t r order by id', 'dipper_result."their id"'],
    ['select x as "a""b" from t order by "a""b"', 'dipper_result."a""b"'],
    ["select * from dev.stg.orders order by id", 'dipper_result."ID"'],
    ["select id from t union all select other from u order by 1", 'dipper_result."ID"'],
    [
      "select region, sum(amount) as revenue from t group by region order by revenue desc",
      'dipper_result."REVENUE" DESC',
    ],
  ])("preserves result order for %s", async (sql, order) => {
    expect((await snowflakeSelect(sql)).order).toBe(order);
  });

  it.each([
    "",
    "-- no query",
    "SELECT 1; /* still a second statement */ SELECT 2",
    "SELECT * FROM DEV.STG.ORDERS UNION SELECT * FROM @STAGE",
    "SELECT * FROM DEV.STG.ORDERS WHERE EXISTS (SELECT * FROM information_schema.query_history())",
    "SELECT (SELECT CURRENT_SESSION())",
    "SELECT t.nextval FROM t",
    'SELECT t."NEXTVAL" FROM t',
    "SELECT * FROM TABLE(GENERATOR(ROWCOUNT=>3))",
    "SELECT DB.STG.EXTERNAL_FN(name) FROM T",
    "SELECT * FROM files AT(STATEMENT => 'q')",
    "SELECT * FROM db.stg.file (FILE_FORMAT => 'CSV')",
    "SELECT * FROM t WHERE id=$1",
    "SELECT * FROM t WHERE id=?",
    "SELECT * FROM 's3://bucket/file.csv'",
    'SELECT * FROM "/tmp/data.csv"',
    "SELECT * FROM d.information_schema.functions",
    "SELECT * FROM SNOWFLAKE.ORGANIZATION_USAGE.DATABASES",
    "SELECT * FROM t FOR UPDATE",
    "WITH x AS (DELETE FROM t RETURNING *) SELECT * FROM x",
    "SELECT id FROM t ORDER BY price",
    "SELECT id FROM t ORDER BY id + 1",
    "SELECT * FROM t ORDER BY 1",
    "SELECT one FROM t ORDER BY 2",
    "SELECT a.id FROM a JOIN b ON a.id=b.id ORDER BY b.id",
    "SELECT a.* FROM a JOIN b ON a.id=b.id ORDER BY b.id",
    "SELECT a.id, b.id FROM a JOIN b ON a.id=b.id ORDER BY b.id",
    "SELECT a.id AS x, b.id AS y FROM a JOIN b ON a.id=b.id ORDER BY id",
    "SELECT COUNT(*) FROM t ORDER BY 1",
    "SELECT 'a\\b'",
    "select '{CUBE}'",
    'select "s\u0000trange"',
  ])("refuses unsupported operations and ambiguous ordering in %s", async (sql) => {
    expect(await rejectionOf(snowflakeSelect(sql))).toMatchObject({ code: "invalid_input" });
  });
});
