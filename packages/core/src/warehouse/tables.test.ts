import { describe, expect, it } from "bun:test";
import { columnsCube, rawSample, rowsCube } from "./tables.ts";

describe("the draft cube a look reads", () => {
  it("lists a dataset's columns whatever case the warehouse keeps names in", () => {
    const { file, text } = columnsCube({ dataset: "SHOPIFY_ORDERS_RAW" });
    expect(file).toBe("model/cubes/dipper_raw_look.yml");
    expect(text).toContain(
      "from information_schema.columns where lower(table_schema) = 'shopify_orders_raw'",
    );
  });

  it("lists the tables by one name, whichever dataset holds them", () => {
    expect(columnsCube({ table: "fct_orders" }).text).toContain(
      "where lower(table_name) = 'fct_orders'",
    );
  });

  it("can list columns from a named database", () => {
    expect(columnsCube({ table: "fct_orders", catalog: "REPORTING" }).text).toContain(
      `from "REPORTING".information_schema.columns where lower(table_name) = 'fct_orders'`,
    );
  });

  it("refuses a dataset whose name could hold SQL", () => {
    expect(() => columnsCube({ dataset: "raw' or 1=1 --" })).toThrow(/holds only letters/u);
  });

  it("reads a few rows of the table by its quoted name, every column as text", () => {
    const table = {
      catalog: "lake",
      schema: "shopify_raw",
      name: 'odd"name',
      columns: { id: "BIGINT", "has space": "VARCHAR", "{braced}": "VARCHAR" },
    };
    const { text } = rowsCube(rawSample(table, { rows: 5 })).draft;
    expect(text).toContain('select * from "lake"."shopify_raw"."odd""name" limit 5');
    expect(text).toContain('left(cast("id" as varchar), 201)');
    expect(text).toContain('left(cast("has space" as varchar), 201)');
    expect(text).not.toContain("braced");
  });

  it("reads one character past the most asked for, so a cut value can be told", () => {
    const table = {
      catalog: "lake",
      schema: "shopify_raw",
      name: "orders",
      columns: { id: "TEXT" },
    };
    expect(rowsCube(rawSample(table, { rows: 5, longest: 4000 })).draft.text).toContain(
      'left(cast("id" as varchar), 4001)',
    );
  });
});
