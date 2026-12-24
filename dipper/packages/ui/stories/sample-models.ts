// Acme's made-up dbt models and the tables Dipper Connectors cleans for its sources, as mart.list,
// mart.get, and source.tables answer, for the Data page's Models and Staging layers in stories and
// tests.
import type { CleanedTables, ModelColumn, ModelDetail, ModelSummary } from "@dipper/core/browser";
import type { Api } from "../src/client/api.ts";

const SALES_COLUMNS: ModelColumn[] = [
  {
    name: "sale_id",
    type: "varchar",
    description: "One sale or return line of an order.",
    unique: true,
    notNull: true,
  },
  {
    name: "order_id",
    type: "bigint",
    description: "The order the line belongs to.",
    unique: false,
    notNull: true,
    references: { mart: "fct_orders", column: "order_id" },
  },
  {
    name: "sold_at",
    type: "timestamp",
    description: "When the line sold or was returned, in UTC.",
    unique: false,
    notNull: true,
  },
  {
    name: "customer_email",
    type: "varchar",
    description: "The buyer's email, where the order has one.",
    unique: false,
    notNull: false,
    pii: true,
  },
  {
    name: "net_revenue",
    type: "decimal(18,2)",
    description:
      "Product price times quantity, less the line's discounts. A return line is negative, so a day's total already has that day's returns taken off. Shipping and tax are left out.",
    unique: false,
    notNull: false,
  },
  { name: "is_return", type: "boolean", unique: false, notNull: false },
];

const about = (name: string, more: Partial<ModelSummary>): ModelSummary => ({
  name,
  file: `transform/models/marts/shopify/_shopify__marts.yml`,
  layer: "mart",
  columns: 0,
  cubes: [],
  models: [],
  sources: [],
  readBy: [],
  ...more,
});

const ACME_MODELS: ModelSummary[] = [
  about("dim_customers", {
    description: "One row per customer who has placed an order.",
    columns: 5,
    models: ["fct_orders"],
  }),
  about("fct_orders", {
    description: "One row per non-test order, cancelled orders included, with money as placed.",
    columns: 14,
    models: ["fct_sales"],
    sources: ["acme_staging.stg_shopify_orders__orders"],
    readBy: ["dim_customers"],
    cubes: ["orders"],
  }),
  about("fct_sales", {
    description: "One row per sale or return line, on the day it happened.",
    columns: SALES_COLUMNS.length,
    sources: [
      "acme_staging.stg_shopify_costs__sale_costs",
      "acme_staging.stg_shopify_orders__agreement_sales",
      "acme_staging.stg_shopify_orders__agreements",
      "acme_staging.stg_shopify_orders__order_lines",
      "acme_staging.stg_shopify_orders__orders",
    ],
    readBy: ["fct_orders"],
    cubes: ["sales", "margins"],
  }),
  about("fct_returns", { file: "transform/models/marts/shopify/fct_returns.sql" }),
];

const ORDER_COLUMNS = [
  { name: "shop_id", type: "bigint" },
  { name: "order_id", type: "bigint" },
  { name: "order_name", type: "varchar" },
  { name: "ordered_at", type: "timestamp with time zone" },
  { name: "is_test", type: "boolean" },
  { name: "currency_code", type: "varchar" },
];

const table = (name: string, columnCount: number) => ({
  name,
  dbtRef: `ref('${name}')`,
  columnCount,
});

const ACME_CLEANED: CleanedTables = {
  schema: "acme_staging",
  sources: [
    { source: "klaviyo", added: false, tables: [table("stg_klaviyo__metrics", 9)] },
    {
      source: "shopify_costs",
      added: true,
      tables: [table("stg_shopify_costs__sale_costs", 7)],
    },
    {
      source: "shopify_orders",
      added: true,
      tables: [
        table("stg_shopify_orders__agreement_sales", 22),
        table("stg_shopify_orders__agreements", 9),
        table("stg_shopify_orders__order_lines", 31),
        table("stg_shopify_orders__order_tags", 4),
        table("stg_shopify_orders__orders", ORDER_COLUMNS.length),
        table("stg_shopify_orders__refunds", 12),
      ],
    },
  ],
};

/** One model as mart.get answers: fct_sales has its columns, and the others have none described. */
async function getSampleModel(model: string): Promise<ModelDetail> {
  const found = ACME_MODELS.find(({ name }) => name === model) ?? about(model, {});
  return Promise.resolve({
    ...found,
    dbtRef: `ref('${model}')`,
    columns: model === "fct_sales" ? SALES_COLUMNS : [],
  });
}

/** The cleaned tables as source.tables answers: by name, or one source's with their columns. */
async function listSampleTables(source?: string): Promise<CleanedTables> {
  if (source === undefined) {
    return Promise.resolve(ACME_CLEANED);
  }
  const sources = ACME_CLEANED.sources
    .filter((each) => each.source === source)
    .map((each) => ({
      ...each,
      tables: each.tables.map((one) => ({ ...one, columns: ORDER_COLUMNS })),
    }));
  return Promise.resolve({ ...ACME_CLEANED, sources });
}

/** A model's first rows as the warehouse has them: made up for fct_sales, none for the rest. */
const getSampleRows: Api["getModelRows"] = async (model) =>
  Promise.resolve({
    mart: model,
    table: `acme_marts.${model}`,
    columns: { sale_id: "VARCHAR", order_id: "VARCHAR", sold_at: "TIMESTAMP", net_sales: "DOUBLE" },
    rows:
      model === "fct_sales"
        ? [
            {
              sale_id: "s-90412",
              order_id: "o-51877",
              sold_at: "2026-11-21 18:02:44",
              net_sales: "64.00",
            },
            {
              sale_id: "s-90411",
              order_id: "o-51877",
              sold_at: "2026-11-21 18:02:44",
              net_sales: "28.50",
            },
            {
              sale_id: "s-90410",
              order_id: "o-51876",
              sold_at: "2026-11-21 17:49:10",
              net_sales: "-28.50",
            },
          ]
        : [],
  });

export const sampleModels = (): Pick<
  Api,
  "listModels" | "getModel" | "listCleanedTables" | "getModelRows"
> => ({
  listModels: async () => Promise.resolve(ACME_MODELS),
  getModel: getSampleModel,
  listCleanedTables: listSampleTables,
  getModelRows: getSampleRows,
});
