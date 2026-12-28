// Made-up drafts of Acme's Orders cube, for the Data page's stories and tests
// (concept/interface.md#drafts-in-the-app): a new dimension, a change to a segment, a review of its
// columns, an edit of its file, and who sees it.
import type {
  AudiencePreviewResult,
  CubeEditPreviewResult,
  KeptDimensionDraft,
  ListedDraft,
  ReviewPreviewResult,
  SegmentPreviewResult,
} from "@dipper/core/browser";

const listed = (kind: string, name: string, title: string, by: string): ListedDraft => ({
  kind,
  name,
  title,
  by,
  at: "2026-11-18T13:00:00.000Z",
  version: 1,
});

const DISCOUNT_CODE_DRAFT = listed(
  "dimension",
  "orders.discount_code",
  "Discount code",
  "omar@acme.com",
);
const BIG_ORDERS_SEGMENT_DRAFT = listed(
  "segment",
  "orders.big_orders",
  "Big orders",
  "li@acme.com",
);
const ORDERS_ACCESS_DRAFT = listed("cube.access", "orders", "orders", "li@acme.com");
/** A draft of another cube, which Orders never lists. */
const CUSTOMER_REGION_DRAFT = listed("dimension", "customers.region", "Region", "omar@acme.com");

/** What draft.list returns for each kind the Data page reads. */
export const CUBE_DRAFTS: Readonly<Record<string, ListedDraft[]>> = {
  dimension: [DISCOUNT_CODE_DRAFT, CUSTOMER_REGION_DRAFT],
  segment: [BIG_ORDERS_SEGMENT_DRAFT],
  "cube.review": [listed("cube.review", "orders", "orders", "omar@acme.com")],
  "cube.edit": [listed("cube.edit", "orders", "orders", "omar@acme.com")],
  "cube.access": [ORDERS_ACCESS_DRAFT],
};

export const DISCOUNT_CODE_KEPT: KeptDimensionDraft = {
  name: "orders.discount_code",
  definition: {
    cube: "orders",
    column: "discount_code",
    title: "Discount code",
    description: "The first discount code on the order, if any.",
    type: "string",
  },
  by: "omar@acme.com",
  at: "2026-11-18T13:00:00.000Z",
  version: 1,
};

const COUNT = {
  name: "orders.count",
  title: "Orders",
  shortTitle: "Orders",
  type: "number" as const,
};
const counted = (count: number) => ({
  columns: [COUNT],
  rows: [{ "orders.count": count }],
  truncated: false,
});

export const ORDERS_EDIT_PREVIEW: CubeEditPreviewResult = {
  name: "orders",
  file: "model/cubes/orders.yml",
  changes: ["Adds the metric net_orders.", "Changes the metric count.", "Moves the metric count."],
  uses: ["orders.count is used by the app Weekly sales."],
  warnings: ["Changes who can see orders: its access policy."],
  numbers: [
    {
      cube: "orders",
      change: "changed",
      metrics: ["orders.count"],
      days: { from: "2026-10-19", to: "2026-11-17" },
      before: { total: counted(1253), byMonth: null },
      after: { total: counted(1190), byMonth: null },
    },
  ],
  noNumbers: ["You can't query orders.net_orders as drafted."],
  files: [
    {
      file: "model/cubes/orders.yml",
      before: "measures:\n  - name: count\n    type: count\n",
      text: "measures:\n  - name: net_orders\n    type: count\n  - name: count\n    type: count\n    filters:\n      - sql: NOT {CUBE}.is_test\n",
    },
  ],
  version: 2,
};

export const ORDERS_REVIEW_PREVIEW: ReviewPreviewResult = {
  name: "orders",
  file: "model/cubes/orders.yml",
  columns: [
    { name: "shipping_zip", pii: true, was: null },
    { name: "shipping_city", pii: true, was: null },
    { name: "placed_on", pii: false, type: "date", was: null },
    {
      name: "invoice_id",
      pii: false,
      unique: true,
      relates_to: { cube: "invoices", column: "invoice_id" },
      was: null,
    },
  ],
  warnings: [
    "orders.shipping_city already reads shipping_city, and this review doesn't hide it. Flag a dimension with dimension.draft and pii true, and change or remove a metric or segment.",
  ],
  rows: 20163,
  counts: [
    { name: "shipping_zip", filled: 19874 },
    { name: "shipping_city", filled: 19902 },
    { name: "placed_on", filled: 20163 },
    { name: "invoice_id", filled: 18455, values: 18455 },
  ],
  version: 1,
};

export const BIG_ORDERS_SEGMENT_PREVIEW: SegmentPreviewResult = {
  name: "orders.big_orders",
  title: "Big orders",
  description: "Orders worth over $150, less those cancelled since.",
  sql: "{CUBE}.order_value > 150 AND NOT {CUBE}.is_cancelled",
  visibleTo: ["everyone"],
  warnings: [],
  days: { from: "2026-10-20", to: "2026-11-18" },
  metrics: ["orders.count"],
  matched: counted(1870),
  all: counted(20163),
  share: 1870 / 20163,
  version: 1,
};

const both = (title: string, name: string) => ({
  name,
  title,
  before: ["sales", "marketing"],
  after: ["sales", "finance"],
});

export const ORDERS_ACCESS_PREVIEW: AudiencePreviewResult = {
  name: "orders",
  file: "model/cubes/orders.yml",
  groups: ["sales", "finance"],
  gains: ["finance"],
  loses: ["marketing"],
  policy: "access_policy:\n  - group: sales\n  - group: finance\n",
  members: [
    both("Orders", "orders.count"),
    both("Order value", "orders.order_value"),
    both("Sales channel", "orders.sales_channel"),
    both("Order date", "orders.ordered_at"),
  ],
  warnings: ["finance starts seeing Orders. marketing stops seeing it."],
  uses: ["the app Campaign results", "1 routine"],
  version: 1,
};
