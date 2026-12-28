// End-to-end Acme lineage fixture aligned with sample-data.ts, sample-models.ts,
// sample-health.ts, and sample-raw.ts for Storybook and Data page lineage tests.
import { pathOf, type LineageGraph } from "@dipper/core/browser";
import { modelPath } from "../src/client/pages/data/model-view.ts";
import { rawPath } from "../src/client/pages/data/raw-view.ts";
import { cubePath } from "../src/client/pages/data/view.ts";

const stagingPath = (name: string): string => modelPath({ name, layer: "staging" });

const martPath = (name: string): string => modelPath({ name, layer: "models" });

type Edge = LineageGraph["edges"][number];

/** The links one tool reports, each [from, to]. */
const edges = (origin: Edge["origin"], links: readonly (readonly [string, string])[]): Edge[] =>
  links.map(([from, to]) => ({ id: `${from}->${to}`, from, to, origin }));

export const SAMPLE_LINEAGE: LineageGraph = {
  dagsterConnected: true,
  nodes: [
    // Raw tables
    {
      id: "raw:raw/shopify_orders/orders",
      name: "ORDERS",
      title: "Shopify orders",
      layer: "raw",
      group: "Shopify",
      description: "Raw Shopify order payloads synced every hour.",
      href: rawPath("shopify_orders_dlt_load", "ORDERS"),
      load: "shopify_orders_dlt_load",
      columnCount: 28,
      dagster: {
        key: "raw/shopify_orders/orders",
        job: "shopify_orders_dlt_load",
        lastBuiltAt: "2026-11-18T14:07:41.000Z",
        lastRunId: "r-1",
        rowCount: 20163,
      },
      freshness: { status: "fresh", at: "2026-11-18T14:07:41.000Z" },
    },
    {
      id: "raw:raw/shopify_costs/sale_costs",
      name: "SALE_COSTS",
      title: "Shopify costs",
      layer: "raw",
      group: "Shopify",
      description: "Daily COGS feed from Shopify.",
      href: rawPath("shopify_costs_load", "SALE_COSTS"),
      load: "shopify_costs_load",
      columnCount: 7,
      dagster: {
        key: "raw/shopify_costs/sale_costs",
        job: "shopify_costs_load",
        lastBuiltAt: "2026-11-17T05:00:00.000Z",
        lastRunId: "r-9",
        rowCount: 14820,
      },
      freshness: {
        status: "stale",
        at: "2026-11-17T05:00:00.000Z",
        note: "Last succeeded 33 hours ago.",
      },
    },
    {
      id: "raw:raw/shopify_sessions/sessions",
      name: "SESSIONS",
      title: "Shopify sessions",
      layer: "raw",
      group: "Shopify",
      description: "Storefront visit sessions loaded from Shopify analytics.",
      href: rawPath("shopify_sessions_dlt_load", "SESSIONS"),
      load: "shopify_sessions_dlt_load",
      columnCount: 14,
      dagster: {
        key: "raw/shopify_sessions/sessions",
        job: "shopify_sessions_dlt_load",
        lastBuiltAt: "2026-11-18T13:00:00.000Z",
        lastRunId: "r-3",
        rowCount: 84210,
      },
      freshness: { status: "fresh", at: "2026-11-18T13:00:00.000Z" },
    },

    // Staging
    {
      id: "model:stg_shopify_orders__orders",
      name: "stg_shopify_orders__orders",
      title: "stg_shopify_orders__orders",
      layer: "staging",
      group: "Shopify Orders",
      description: "Typed and deduplicated Shopify orders.",
      href: stagingPath("stg_shopify_orders__orders"),
      columnCount: 6,
      freshness: { status: "fresh", at: "2026-11-18T14:08:54.000Z" },
    },
    {
      id: "model:stg_shopify_orders__order_lines",
      name: "stg_shopify_orders__order_lines",
      title: "stg_shopify_orders__order_lines",
      layer: "staging",
      group: "Shopify Orders",
      description: "Order line items cleaned and typed.",
      href: stagingPath("stg_shopify_orders__order_lines"),
      columnCount: 31,
      freshness: { status: "fresh", at: "2026-11-18T14:08:54.000Z" },
    },
    {
      id: "model:stg_shopify_orders__refunds",
      name: "stg_shopify_orders__refunds",
      title: "stg_shopify_orders__refunds",
      layer: "staging",
      group: "Shopify Orders",
      description: "Refund transactions cleaned from Shopify.",
      href: stagingPath("stg_shopify_orders__refunds"),
      columnCount: 12,
      freshness: { status: "fresh", at: "2026-11-18T14:08:54.000Z" },
    },
    {
      id: "model:stg_shopify_costs__sale_costs",
      name: "stg_shopify_costs__sale_costs",
      title: "stg_shopify_costs__sale_costs",
      layer: "staging",
      group: "Shopify Costs",
      description: "Cleaned per-line cost of goods sold.",
      href: stagingPath("stg_shopify_costs__sale_costs"),
      columnCount: 7,
      freshness: {
        status: "stale",
        at: "2026-11-17T05:00:00.000Z",
        note: "Waiting on shopify_costs load.",
      },
    },

    // Intermediate
    {
      id: "model:int_order_economics",
      name: "int_order_economics",
      title: "int_order_economics",
      layer: "intermediate",
      group: "dbt Intermediate",
      description: "Combines order lines with cleaned COGS per sale line.",
      href: stagingPath("int_order_economics"),
      columnCount: 18,
      freshness: { status: "fresh", at: "2026-11-18T14:08:54.000Z" },
    },

    // Marts (Models)
    {
      id: "model:fct_sales",
      name: "fct_sales",
      title: "fct_sales",
      layer: "model",
      group: "dbt Marts",
      description: "One row per sale or return line, on the day it happened.",
      href: martPath("fct_sales"),
      columnCount: 6,
      hasDraft: true,
      freshness: { status: "fresh", at: "2026-11-18T14:08:54.000Z" },
    },
    {
      id: "model:fct_orders",
      name: "fct_orders",
      title: "fct_orders",
      layer: "model",
      group: "dbt Marts",
      description: "One row per non-test order, cancelled orders included, with money as placed.",
      href: martPath("fct_orders"),
      columnCount: 14,
      freshness: { status: "fresh", at: "2026-11-18T14:08:54.000Z" },
    },
    {
      id: "model:dim_customers",
      name: "dim_customers",
      title: "dim_customers",
      layer: "model",
      group: "dbt Marts",
      description: "One row per customer who has placed an order.",
      href: martPath("dim_customers"),
      columnCount: 5,
      freshness: { status: "fresh", at: "2026-11-18T14:08:54.000Z" },
    },
    {
      id: "model:fct_returns",
      name: "fct_returns",
      title: "fct_returns",
      layer: "model",
      group: "dbt Marts",
      description: "Returned order lines grouped by day and reason.",
      href: martPath("fct_returns"),
      columnCount: 9,
      freshness: { status: "fresh", at: "2026-11-18T14:08:54.000Z" },
    },

    // Cubes
    {
      id: "cube:orders",
      name: "orders",
      title: "Orders",
      layer: "cube",
      group: "Cube",
      description: "One row for each order, on the day it was placed.",
      href: cubePath("orders"),
      columnCount: 6,
      freshness: { status: "fresh", at: "2026-11-18T14:08:54.000Z" },
    },
    {
      id: "cube:sales",
      name: "sales",
      title: "Sales",
      layer: "cube",
      group: "Cube",
      description: "Net revenue and returns from each sale and return line.",
      href: cubePath("sales"),
      columnCount: 11,
      freshness: { status: "fresh", at: "2026-11-18T14:08:54.000Z" },
    },
    {
      id: "cube:margins",
      name: "margins",
      title: "Margins",
      layer: "cube",
      group: "Cube",
      description: "Gross margin after discounts and COGS.",
      href: cubePath("margins"),
      columnCount: 8,
      freshness: { status: "stale", at: "2026-11-17T05:00:00.000Z", note: "Upstream costs stale." },
    },
    {
      id: "cube:visits",
      name: "visits",
      title: "Visits",
      layer: "cube",
      group: "Cube",
      description: "Daily sessions by landing channel.",
      href: cubePath("visits"),
      columnCount: 5,
      freshness: { status: "fresh", at: "2026-11-18T13:00:00.000Z" },
    },

    // Consumers
    {
      id: "consumer:home",
      name: "home",
      title: "Home",
      layer: "consumer",
      group: "Home",
      consumerKind: "home",
      description: "Pinned KPIs on the Home page.",
      href: pathOf({ page: "home" }),
    },
    {
      id: "consumer:app:daily-pulse",
      name: "daily-pulse",
      title: "Daily pulse",
      layer: "consumer",
      group: "Apps",
      consumerKind: "app",
      description: "Revenue, orders, and returns for the last 8 weeks.",
      href: pathOf({ page: "app", app: "daily-pulse" }),
    },
    {
      id: "consumer:app:contribution-margin",
      name: "contribution-margin",
      title: "Contribution margin",
      layer: "consumer",
      group: "Apps",
      consumerKind: "app",
      description: "Margin after shipping, fees, and ad spend, by channel.",
      href: pathOf({ page: "app", app: "contribution-margin" }),
    },
    {
      id: "consumer:app:returns",
      name: "returns",
      title: "Returns",
      layer: "consumer",
      group: "Apps",
      consumerKind: "app",
      description: "Return rate by product and reason, with refunds.",
      href: pathOf({ page: "app", app: "returns" }),
    },
    {
      id: "consumer:routine:morning-revenue",
      name: "morning-revenue",
      title: "Morning revenue brief",
      layer: "consumer",
      group: "Routines",
      consumerKind: "routine",
      description: "Daily 8:00 AM summary of orders and net revenue.",
      href: pathOf({ page: "routines", routine: "morning-revenue" }),
    },
  ],
  edges: [
    ...edges("dagster", [
      ["raw:raw/shopify_orders/orders", "model:stg_shopify_orders__orders"],
      ["raw:raw/shopify_orders/orders", "model:stg_shopify_orders__order_lines"],
      ["raw:raw/shopify_orders/orders", "model:stg_shopify_orders__refunds"],
      ["raw:raw/shopify_costs/sale_costs", "model:stg_shopify_costs__sale_costs"],
    ]),
    ...edges("dbt", [
      ["model:stg_shopify_orders__order_lines", "model:int_order_economics"],
      ["model:stg_shopify_costs__sale_costs", "model:int_order_economics"],
      ["model:stg_shopify_orders__orders", "model:fct_orders"],
      ["model:int_order_economics", "model:fct_sales"],
      ["model:stg_shopify_orders__orders", "model:fct_sales"],
      ["model:fct_sales", "model:fct_orders"],
      ["model:fct_orders", "model:dim_customers"],
      ["model:stg_shopify_orders__refunds", "model:fct_returns"],
    ]),
    ...edges("cube", [
      ["model:fct_orders", "cube:orders"],
      ["model:fct_sales", "cube:sales"],
      ["model:fct_sales", "cube:margins"],
      ["raw:raw/shopify_sessions/sessions", "cube:visits"],
    ]),
    ...edges("consumer", [
      ["cube:orders", "consumer:home"],
      ["cube:sales", "consumer:home"],
      ["cube:orders", "consumer:app:daily-pulse"],
      ["cube:sales", "consumer:app:daily-pulse"],
      ["cube:margins", "consumer:app:contribution-margin"],
      ["cube:sales", "consumer:app:returns"],
      ["cube:sales", "consumer:routine:morning-revenue"],
    ]),
  ],
};

export const SAMPLE_LINEAGE_NO_DAGSTER: LineageGraph = {
  dagsterConnected: false,
  dagsterWarning: "Dagster isn’t reachable — showing local dbt, Dipper Connectors, and Cube links.",
  nodes: SAMPLE_LINEAGE.nodes
    .filter((node) => node.layer !== "raw")
    .map(({ dagster: _dagster, ...rest }) => rest),
  edges: SAMPLE_LINEAGE.edges.filter((edge) => edge.origin !== "dagster"),
};
