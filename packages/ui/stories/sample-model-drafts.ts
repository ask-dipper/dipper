// A made-up draft of Acme's fct_sales, for the Models layer's stories and tests
// (concept/interface.md#drafts-in-the-app): it adds discount_code, drops is_return, and takes the
// order's share of discounts off net_revenue.
import type {
  DbtColumn,
  DbtModelPreview,
  KeptModelDraft,
  ListedDraft,
  ModelColumn,
} from "@dipper/core/browser";
import type { Api } from "../src/client/api.ts";
import { CALENDAR } from "../test/client/fake-api.ts";

export const SALES_DRAFT: ListedDraft = {
  kind: "dbt",
  name: "fct_sales",
  title: "One sale or return line of an order.",
  by: "maya@acme.com",
  at: "2026-11-18T14:48:00.000Z",
  version: 3,
};

const COLUMNS: DbtColumn[] = [
  {
    name: "sale_id",
    type: "varchar",
    description: "One sale or return line of an order.",
    pii: false,
    unique: true,
    notNull: true,
  },
  {
    name: "order_id",
    type: "bigint",
    description: "The order the line belongs to.",
    pii: false,
    notNull: true,
    references: { model: "fct_orders", column: "order_id" },
  },
  {
    name: "sold_at",
    type: "timestamp",
    description: "When the line sold or was returned, in UTC.",
    pii: false,
    notNull: true,
  },
  {
    name: "customer_email",
    type: "varchar",
    description: "The buyer's email, where the order has one.",
    pii: true,
  },
  {
    name: "discount_code",
    type: "varchar",
    description: "The first discount code on the order, if any.",
    pii: false,
  },
  {
    name: "net_revenue",
    type: "decimal(18,2)",
    description:
      "Product price times quantity, less the line's discounts and its share of the order's. A return line is negative. Shipping and tax are left out.",
    pii: false,
    notNull: true,
  },
];

const SALES_KEPT: KeptModelDraft = {
  name: "fct_sales",
  by: "maya@acme.com",
  at: "2026-11-18T14:05:00.000Z",
  version: 3,
  definition: {
    model: "fct_sales",
    description: "One sale or return line of an order.",
    sql: "select …",
    columns: COLUMNS,
  },
};

const SQL_BEFORE = `select
    lines.sale_id,
    lines.order_id,
    lines.sold_at,
    orders.customer_email,
    lines.price * lines.quantity - lines.discount as net_revenue,
    lines.is_return
from {{ ref('stg_shopify_orders__lines') }} as lines
join {{ ref('stg_shopify_orders__orders') }} as orders using (order_id)
`;
const SQL_AFTER = `select
    lines.sale_id,
    lines.order_id,
    lines.sold_at,
    orders.customer_email,
    orders.discount_code,
    lines.price * lines.quantity - lines.discount - lines.order_discount_share as net_revenue
from {{ ref('stg_shopify_orders__lines') }} as lines
join {{ ref('stg_shopify_orders__orders') }} as orders using (order_id)
`;

/** The check passed on this version, 4 minutes before the stories' now. */
export const SALES_PREVIEW: DbtModelPreview = {
  model: "fct_sales",
  with: [],
  changes: true,
  version: 3,
  files: [
    { file: "transform/models/marts/shopify/fct_sales.sql", before: SQL_BEFORE, text: SQL_AFTER },
  ],
  readers: { models: ["fct_orders"], cubes: ["sales", "margins"] },
  check: {
    run: {
      id: "run-41",
      status: "succeeded",
      startedAt: "2026-11-18T14:52:00.000Z",
      endedAt: "2026-11-18T14:56:00.000Z",
    },
    version: 3,
    current: true,
    failed: 0,
    problems: [],
    nodes: [
      { node: "model.acme.fct_sales", status: "success", rows: 48210 },
      ...Array.from({ length: 9 }, (_, index) => ({
        node: `test.acme.fct_sales_${String(index)}`,
        status: "pass",
      })),
    ],
  },
  unflagged: [],
};

/** A file-based (dbt.edit) version of the same fct_sales draft, for stories and tests. */
export const SALES_EDIT_KEPT: KeptModelDraft = {
  name: "fct_sales",
  by: "maya@acme.com",
  at: "2026-11-18T14:05:00.000Z",
  version: 3,
  definition: {
    edit: true,
    model: "fct_sales",
    description: "One sale or return line of an order.",
    sqlFile: "transform/models/marts/shopify/fct_sales.sql",
    sql: SQL_AFTER,
    sqlBase: "published-sql-hash",
  },
};

const EDIT_MODEL_COLUMNS: ModelColumn[] = COLUMNS.map(({ references, ...column }) => ({
  name: column.name,
  description: column.description,
  type: column.type,
  ...(column.pii ? { pii: true as const } : {}),
  unique: column.unique === true,
  notNull: column.notNull === true,
  ...(references === undefined
    ? {}
    : { references: { mart: references.model, column: references.column } }),
}));

/** Preview for the file-based dbt.edit draft, with columns derived on the server. */
export const SALES_EDIT_PREVIEW: DbtModelPreview = {
  ...SALES_PREVIEW,
  columns: EDIT_MODEL_COLUMNS,
};

/** The commands a developer's Models layer runs for fct_sales's draft. */
export function sampleModelDrafts(more: Partial<Api> = {}): Partial<Api> {
  return {
    calendar: async () => Promise.resolve(CALENDAR),
    listKeptDrafts: async () => Promise.resolve([SALES_DRAFT]),
    getModelDraft: async () => Promise.resolve(SALES_KEPT),
    previewModelDraft: async () => Promise.resolve(SALES_PREVIEW),
    keptDraftSummary: async () => Promise.resolve(null),
    ...more,
  };
}
