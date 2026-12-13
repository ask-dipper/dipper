import { describe, expect, it } from "bun:test";
import { parse } from "yaml";
import type { Warehouse } from "../cube/client.ts";
import type { Mart } from "../marts/dbt.ts";
import { planLookups, typeKey } from "./lookup-plan.ts";

describe("typeKey", () => {
  it.each([
    ["varchar", "TEXT"],
    ["VARCHAR(255)", "string"],
    ["int8", "bigint"],
    ["NUMBER(38, 0)", "numeric(38,0)"],
  ])("reads %s and %s as one type", (a, b) => {
    expect(typeKey(a)).toBe(typeKey(b));
  });

  it.each([
    ["integer", "varchar"],
    ["numeric(38,0)", "numeric(38,2)"],
    ["bigint", "integer"],
  ])("tells %s from %s", (a, b) => {
    expect(typeKey(a)).not.toBe(typeKey(b));
  });
});

describe("counting an untested lookup key", () => {
  const column = (name: string) => ({ name, unique: false, notNull: false });
  const mart: Mart = {
    name: "orders",
    layer: "mart",
    file: "orders.yml",
    columns: [column("shop"), column("code")],
  };
  const tags: Mart = { ...mart, name: "tags", columns: [...mart.columns, column("label")] };
  const filled = "shop IS NOT NULL AND code IS NOT NULL";

  const cases: { warehouse: Warehouse; sql: string }[] = [
    { warehouse: "duckdb", sql: `CASE WHEN ${filled} THEN (shop, code) END` },
    { warehouse: "snowflake", sql: "shop, code" },
  ];
  it.each(cases)("counts only rows with a complete key on $warehouse", ({ warehouse, sql }) => {
    const on = mart.columns.map(({ name }) => ({ column: name, to_column: name }));
    const marts = [mart, tags];
    const { counts } = planLookups([{ mart: tags.name, on, table: "lake.marts.tags" }], {
      mart,
      marts,
      known: { marts, tables: [], schemas: new Map() },
      was: [],
      warehouse,
    });
    expect(counts).toHaveLength(1);
    const draft: unknown = parse(counts[0]?.text ?? "");
    expect(draft).toMatchObject({
      cubes: [
        {
          name: "dipper_lookup_tags",
          measures: [
            { name: "dipper_rows", type: "count", filters: [{ sql: filled }] },
            { name: "dipper_keys", type: "count_distinct", sql },
          ],
        },
      ],
    });
  });
});
