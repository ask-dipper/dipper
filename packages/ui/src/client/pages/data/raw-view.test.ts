// How the Raw tables layer finds loads and tables.
import { describe, expect, it } from "bun:test";
import { rawLoads, rawPath, tableIn } from "./raw-view.ts";

const ORDERS = { name: "ORDERS", columns: { id: "NUMBER", email: "TEXT" }, sample: [] };

describe("the raw tables layer", () => {
  it("offers only the loads whose dataset Dagster names", () => {
    const load = { location: "ingestion", settings: [], schedules: [] };
    const loads = [
      { ...load, name: "shopify_orders_load", title: "Shopify orders", dataset: "SHOPIFY_RAW" },
      { ...load, name: "dbt_build", title: "dbt build" },
    ];
    expect(rawLoads({ loads })).toEqual([{ name: "shopify_orders_load", title: "Shopify orders" }]);
  });

  it("addresses a load and one of its tables", () => {
    expect(rawPath("shopify_orders_load")).toBe("/data/raw/shopify_orders_load");
    expect(rawPath("shopify_orders_load", "orders__line items")).toBe(
      "/data/raw/shopify_orders_load/orders__line%20items",
    );
  });

  it("finds a table whatever case its name is asked in", () => {
    expect(tableIn([ORDERS], "orders")).toBe(ORDERS);
    expect(tableIn([ORDERS], "refunds")).toBeUndefined();
  });
});
