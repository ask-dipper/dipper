// What the Models and Staging layers list and what they say feeds a model.
import { describe, expect, it } from "bun:test";
import type { CleanedTables, ModelSummary } from "@dipper/core/browser";
import { ACME_CUBES } from "../../../../stories/sample-data.ts";
import { builtFrom, groupsOf, listedModels, usedBy } from "./model-view.ts";

const model = (name: string, more: Partial<ModelSummary> = {}): ModelSummary => ({
  name,
  file: `transform/models/marts/${name}.sql`,
  layer: "mart",
  columns: 3,
  cubes: [],
  models: [],
  sources: [],
  readBy: [],
  ...more,
});

const MODELS = [
  model("fct_orders", {
    description: "One row for each order.",
    models: ["fct_sales"],
    sources: ["acme_staging.stg_shopify_orders__orders"],
    cubes: ["orders", "payroll"],
  }),
  model("fct_sales", { readBy: ["fct_orders"], sources: ["acme_staging.stg_costs__costs"] }),
  model("int_order_lines", { layer: "intermediate", models: ["stg_returns"] }),
  model("stg_returns", { layer: "staging", readBy: ["int_order_lines"] }),
];

const table = (name: string) => ({ name, dbtRef: `ref('${name}')`, columnCount: 9 });
const CLEANED: CleanedTables = {
  schema: "acme_staging",
  sources: [
    { source: "klaviyo", added: false, tables: [table("stg_klaviyo__metrics")] },
    {
      source: "shopify_orders",
      added: true,
      tables: [table("stg_shopify_orders__orders"), table("stg_shopify_orders__refunds")],
    },
    { source: "costs", added: false, tables: [table("stg_costs__costs")] },
  ],
};

const listed = listedModels(MODELS, CLEANED);
const around = {
  models: MODELS,
  listed,
  cubes: ACME_CUBES,
};

const on = (layer: string) => listed.filter((item) => item.layer === layer);

describe("the models to pick from", () => {
  it("lists only the client's marts under Models", () => {
    expect(groupsOf(on("models"), "").map(({ label, items }) => [label, items.length])).toEqual([
      ["Built for your workspace", 2],
    ]);
  });

  it("lists the client's staging, then intermediate, then each source that loads or that a model reads under Staging", () => {
    expect(groupsOf(on("staging"), "").map(({ label, items }) => [label, items.length])).toEqual([
      ["Built for your workspace", 1],
      ["Intermediate", 1],
      ["Shopify orders", 2],
      ["Costs", 1],
    ]);
  });

  it("lists only the client's own where Pipelines publishes no tables", () => {
    expect(listedModels(MODELS, undefined).map(({ name }) => name)).toEqual([
      "fct_orders",
      "fct_sales",
      "stg_returns",
      "int_order_lines",
    ]);
  });

  it("finds a model by its name or its description, whatever the case", () => {
    const names = (words: string) =>
      groupsOf(listed, words).flatMap(({ items }) => items.map(({ name }) => name));
    expect(names(" REFUND ")).toEqual(["stg_shopify_orders__refunds"]);
    expect(names("each order")).toEqual(["fct_orders"]);
    expect(names("payroll")).toEqual([]);
  });
});

describe("what feeds a model", () => {
  it("names the models and cleaned tables its SQL reads, each with its page", () => {
    expect(builtFrom("fct_orders", around)).toEqual([
      { label: "fct_sales", href: "/data/models/fct_sales" },
      { label: "stg_shopify_orders__orders", href: "/data/staging/stg_shopify_orders__orders" },
    ]);
    expect(builtFrom("stg_shopify_orders__orders", around)).toEqual([]);
  });

  it("names the models that read it, then its cubes, linking only a cube the person can open", () => {
    expect(usedBy("fct_orders", around)).toEqual([
      { label: "Orders cube", href: "/data/orders" },
      { label: "payroll cube" },
    ]);
    expect(usedBy("fct_sales", around)).toEqual([
      { label: "fct_orders", href: "/data/models/fct_orders" },
    ]);
  });

  it("links a model on the other layer to its own page", () => {
    expect(builtFrom("int_order_lines", around)).toEqual([
      { label: "stg_returns", href: "/data/staging/stg_returns" },
    ]);
  });

  it("says which of the client's models read a cleaned table", () => {
    expect(usedBy("stg_costs__costs", around)).toEqual([
      { label: "fct_sales", href: "/data/models/fct_sales" },
    ]);
  });
});
