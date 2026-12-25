// A new metric's preview in the chat (concept/metrics.md#adding-a-metric), with made-up Acme data.
import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  BIG,
  BIG_ORDERS_PREVIEW as preview,
  MONTH,
  months,
} from "../../../stories/sample-metric-drafts.ts";
import { MetricPreviewCard } from "./metric-preview.tsx";

const { filter: _filter, ...unfiltered } = preview;

const meta = {
  title: "Chat/Metric preview",
  component: MetricPreviewCard,
  args: { preview },
  decorators: [
    (Story) => (
      <div className="w-[420px]">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof MetricPreviewCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Numbers: Story = {};

/** A draft that changes a metric the model has: the metric as it is now sits beside it. */
export const Changed: Story = {
  args: {
    preview: {
      ...preview,
      title: "Big orders",
      description: "Orders worth over $250, less those cancelled since.",
      filter: "{CUBE}.order_value > 250 AND NOT {CUBE}.is_cancelled",
      warnings: [
        "orders.big_orders is used by the app weekly-sales. Publishing changes the numbers there, so check with the people who rely on them first.",
      ],
      before: {
        total: { columns: [BIG], rows: [{ "orders.big_orders": 63 }], truncated: false },
        byMonth: {
          columns: [MONTH, BIG],
          rows: months.map((row) => ({
            "orders.ordered_at.month": row["orders.ordered_at.month"],
            "orders.big_orders": row["orders.big_orders"] + 11,
          })),
          truncated: false,
        },
      },
    },
  },
};

/** For someone whose groups wouldn't see the metric: the definition, and why there are no numbers. */
export const Hidden: Story = {
  args: {
    preview: {
      ...unfiltered,
      title: "Unit cost",
      name: "margins.unit_cost",
      description: "What an item cost Acme, on average.",
      sql: "cost",
      visibleTo: ["finance"],
      hidden:
        "You can't see this metric's numbers. It would be for finance, and you aren't in that group.",
      total: null,
      byMonth: null,
    },
  },
};
