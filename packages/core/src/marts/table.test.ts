import { describe, expect, it } from "bun:test";
import { tableOf } from "./table.ts";

const marts = ["fct_orders", "dim_products", "fct_refunds", "dim_calendar"].map((name) => ({
  name,
}));

describe("tableOf", () => {
  it("names the table as the model's other cubes do, where dbt names no schema", () => {
    const known = { tables: ["lake.marts.fct_orders"], marts, schemas: new Map() };
    expect(tableOf(known, { mart: "fct_refunds" })).toBe("lake.marts.fct_refunds");
  });

  it("puts the mart in the schema dbt builds it in, as the other cubes do theirs", () => {
    const known = {
      tables: ["z04_marts_orders.fct_orders", "z04_marts_products.dim_products"],
      marts,
      schemas: new Map([
        ["fct_orders", "z04_marts_orders"],
        ["dim_products", "z04_marts_products"],
        ["dim_calendar", "z04_marts_utilities"],
      ]),
    };
    expect(tableOf(known, { mart: "dim_calendar" })).toBe("z04_marts_utilities.dim_calendar");
    expect(
      tableOf(known, { mart: "dim_calendar", table: "z04_marts_utilities.dim_calendar" }),
    ).toBe("z04_marts_utilities.dim_calendar");
    // A table the draft names wins, for a schema the project's files don't show.
    expect(tableOf(known, { mart: "dim_calendar", table: "custom_schema.dim_calendar" })).toBe(
      "custom_schema.dim_calendar",
    );
    expect(() => tableOf(known, { mart: "dim_calendar", table: "custom.fct_orders" })).toThrow(
      "The table must be the mart's own, ending in dim_calendar.",
    );
  });

  it("keeps what the other cubes put around the schema, such as a database", () => {
    const known = {
      tables: ["LAKE.analytics_orders.fct_orders"],
      marts,
      schemas: new Map([
        ["fct_orders", "orders"],
        ["fct_refunds", "finance"],
      ]),
    };
    expect(tableOf(known, { mart: "fct_refunds" })).toBe("LAKE.analytics_finance.fct_refunds");
  });

  it("asks for a table when the source schema name only occurs in the database name", () => {
    const known = {
      tables: ["orders_warehouse.custom_namespace.fct_orders"],
      marts,
      schemas: new Map([
        ["fct_orders", "orders"],
        ["fct_refunds", "finance"],
      ]),
    };
    expect(() => tableOf(known, { mart: "fct_refunds" })).toThrow("Name it with table");
  });

  it("spells the schema as the other cubes do, where the warehouse names it in capitals", () => {
    const known = {
      tables: ["DIPPER.DEVELOPMENT_MARTS.fct_orders"],
      marts,
      schemas: new Map([
        ["fct_orders", "marts"],
        ["fct_refunds", "marts"],
        ["dim_calendar", "utilities"],
      ]),
    };
    expect(tableOf(known, { mart: "fct_refunds" })).toBe("DIPPER.DEVELOPMENT_MARTS.fct_refunds");
    expect(
      tableOf(known, { mart: "fct_refunds", table: "DIPPER.DEVELOPMENT_MARTS.fct_refunds" }),
    ).toBe("DIPPER.DEVELOPMENT_MARTS.fct_refunds");
    expect(tableOf(known, { mart: "dim_calendar" })).toBe(
      "DIPPER.DEVELOPMENT_UTILITIES.dim_calendar",
    );
  });

  it("asks for the table where no cube's table says how to name it", () => {
    const known = {
      tables: ["lake.marts.fct_orders"],
      marts,
      schemas: new Map([["fct_refunds", "finance"]]),
    };
    expect(() => tableOf(known, { mart: "fct_refunds" })).toThrow(
      "No cube reads a mart Dipper can name this one's table from. Name it with table, such as lake.finance.fct_refunds.",
    );
    expect(tableOf(known, { mart: "fct_refunds", table: "lake.finance.fct_refunds" })).toBe(
      "lake.finance.fct_refunds",
    );
  });
});
