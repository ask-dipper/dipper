// The lineage behind SAMPLE_BUILDS: a frequent orders path and a daily touchpoints path that meet in
// a shared attribution table, an app on sales alone, and an app and an alert that read both.
import {
  pathOf,
  type LineageEdge,
  type LineageGraph,
  type LineageNode,
} from "@dipper/core/browser";
import { cubePath } from "../src/client/pages/data/view.ts";
import { modelPath } from "../src/client/pages/data/model-view.ts";
import { rawPath } from "../src/client/pages/data/raw-view.ts";

const raw = (table: string, title: string, when: string, builtAt: string): LineageNode => ({
  id: `raw:raw/${table}/${table}`,
  name: table,
  title,
  layer: "raw",
  group: title,
  load: `${table}_load`,
  href: rawPath(`${table}_load`, table),
  dagster: { key: `raw/${table}/${table}`, job: `${table}_load`, lastBuiltAt: builtAt },
  freshness: { status: "fresh", at: builtAt },
  refresh: { rule: "schedule", on: true, when: [when] },
});

const model = (
  name: string,
  description: string,
  more: Partial<LineageNode> = {},
): LineageNode => ({
  id: `model:${name}`,
  name,
  title: name,
  layer: "model",
  group: "Built for your workspace",
  description,
  href: modelPath({ name, layer: "models" }),
  columnCount: 12,
  refresh: { rule: "automatic", on: true, when: [] },
  ...more,
});

const cube = (name: string, title: string): LineageNode => ({
  id: `cube:${name}`,
  name,
  title,
  layer: "cube",
  group: "Cubes",
  href: cubePath(name),
  columnCount: 9,
});

const app = (name: string, title: string): LineageNode => ({
  id: `consumer:app:${name}`,
  name,
  title,
  layer: "consumer",
  consumerKind: "app",
  group: "Apps",
  href: pathOf({ page: "app", app: name }),
});

const edge = (origin: LineageEdge["origin"], from: string, to: string): LineageEdge => ({
  id: `${from}->${to}`,
  from,
  to,
  origin,
});

export const SAMPLE_REFRESH: LineageGraph = {
  dagsterConnected: true,
  nodes: [
    raw("orders", "Shopify orders", "Every 15 minutes", "2026-11-18T14:10:00.000Z"),
    raw("touchpoints", "Ad touchpoints", "Daily at 4:00 AM", "2026-11-18T09:08:00.000Z"),
    model("stg_orders", "Orders, cleaned.", {
      layer: "staging",
      href: modelPath({ name: "stg_orders", layer: "staging" }),
    }),
    model("fct_attribution", "Each order's share of credit by channel, less refunds."),
    model("fct_sales", "One row per order line."),
    model("fct_supplier_costs", "Costs from a file someone uploads."),
    model("fct_touchpoints", "One row per ad touchpoint."),
    cube("attribution", "Attribution"),
    cube("sales", "Sales"),
    app("growth", "Growth"),
    app("sales-today", "Sales today"),
    {
      id: "consumer:routine:credit-check",
      name: "credit-check",
      title: "Hourly credit check",
      layer: "consumer",
      consumerKind: "routine",
      group: "Routines",
      href: pathOf({ page: "routines", routine: "credit-check" }),
    },
  ],
  edges: [
    edge("dagster", "raw:raw/orders/orders", "model:stg_orders"),
    edge("dagster", "raw:raw/touchpoints/touchpoints", "model:fct_touchpoints"),
    edge("dbt", "model:stg_orders", "model:fct_sales"),
    edge("dbt", "model:stg_orders", "model:fct_attribution"),
    edge("dbt", "model:fct_touchpoints", "model:fct_attribution"),
    edge("cube", "model:fct_sales", "cube:sales"),
    edge("cube", "model:fct_attribution", "cube:attribution"),
    edge("consumer", "cube:sales", "consumer:app:sales-today"),
    edge("consumer", "cube:sales", "consumer:app:growth"),
    edge("consumer", "cube:attribution", "consumer:app:growth"),
    edge("consumer", "cube:attribution", "consumer:routine:credit-check"),
  ],
};
