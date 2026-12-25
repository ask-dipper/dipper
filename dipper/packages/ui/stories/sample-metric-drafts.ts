// Made-up drafts of Acme's metrics, for the chat's preview card and the Metrics page's stories and
// tests (concept/interface.md#drafts-in-the-app).
import type { ListedDraft, MetricPreviewResult } from "@dipper/core/browser";

const number = (name: string, title: string) => ({
  name,
  title,
  shortTitle: title,
  type: "number" as const,
});
export const BIG = number("orders.big_orders", "Big orders");
const COUNT = number("orders.count", "Orders");
export const MONTH = { name: "orders.ordered_at.month", title: "Month", type: "time" as const };

/** Twelve months of orders, a few of them big. */
export const months = Array.from({ length: 12 }, (_, index) => {
  const month = new Date(Date.UTC(2025, 10 + index, 1)).toISOString().slice(0, 10);
  return {
    "orders.ordered_at.month": `${month}T00:00:00.000`,
    "orders.big_orders": 44 + ((index * 7) % 19),
    "orders.count": 1180 + ((index * 53) % 240),
  };
});

export const BIG_ORDERS_PREVIEW: MetricPreviewResult = {
  name: "orders.big_orders",
  title: "Big orders",
  description: "Orders worth over $200, less those cancelled since.",
  filter: "{CUBE}.order_value > 200 AND NOT {CUBE}.is_cancelled",
  visibleTo: ["everyone"],
  warnings: [],
  comparedWith: ["orders.count"],
  days: { from: "2026-10-20", to: "2026-11-18" },
  months: { from: "2025-11-01", to: "2026-10-31" },
  total: {
    columns: [BIG, COUNT],
    rows: [{ "orders.big_orders": 50, "orders.count": 1253 }],
    truncated: false,
  },
  byMonth: { columns: [MONTH, BIG, COUNT], rows: months, truncated: false },
  version: 1,
};

/** A new metric's draft, as draft.list lists it. */
export const BIG_ORDERS_DRAFT: ListedDraft = {
  kind: "metric",
  name: "orders.big_orders",
  title: "Big orders",
  by: "omar@acme.com",
  at: "2026-11-18T13:00:00.000Z",
  version: 1,
};

/** A draft that changes the published orders.count. */
export const ORDERS_COUNT_DRAFT: ListedDraft = {
  kind: "metric",
  name: "orders.count",
  title: "Orders",
  by: "sam@acme.com",
  at: "2026-11-17T09:30:00.000Z",
  version: 3,
};

/** The preview of the change to orders.count: fewer orders once wholesale ones are left out. */
export const ORDERS_COUNT_PREVIEW: MetricPreviewResult = {
  name: "orders.count",
  title: "Orders",
  description: "Orders placed, not counting test, cancelled, or wholesale orders.",
  filter: "NOT {CUBE}.is_test AND NOT {CUBE}.is_cancelled AND {CUBE}.channel <> 'wholesale'",
  visibleTo: ["everyone"],
  warnings: [
    "orders.count is used by the app weekly-sales. Publishing changes the numbers there, so check with the people who rely on them first.",
  ],
  comparedWith: [],
  days: { from: "2026-10-20", to: "2026-11-18" },
  months: { from: "2025-11-01", to: "2026-10-31" },
  total: { columns: [COUNT], rows: [{ "orders.count": 1190 }], truncated: false },
  byMonth: {
    columns: [MONTH, COUNT],
    rows: months.map((row) => ({
      "orders.ordered_at.month": row["orders.ordered_at.month"],
      "orders.count": row["orders.count"] - 60,
    })),
    truncated: false,
  },
  before: {
    total: { columns: [COUNT], rows: [{ "orders.count": 1253 }], truncated: false },
    byMonth: {
      columns: [MONTH, COUNT],
      rows: months.map((row) => ({
        "orders.ordered_at.month": row["orders.ordered_at.month"],
        "orders.count": row["orders.count"],
      })),
      truncated: false,
    },
  },
  version: 3,
};
