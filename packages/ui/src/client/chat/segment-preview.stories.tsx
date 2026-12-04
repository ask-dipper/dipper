// A new segment's preview in the chat (concept/metrics.md#adding-a-segment), with made-up Acme data.
import type { SegmentPreviewResult } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { SegmentPreviewCard } from "./segment-preview.tsx";

const COUNT = {
  name: "orders.count",
  title: "Orders",
  shortTitle: "Orders",
  type: "number" as const,
};
const table = (count: number) => ({
  columns: [COUNT],
  rows: [{ "orders.count": count }],
  truncated: false,
});

const preview: SegmentPreviewResult = {
  name: "orders.big_orders",
  title: "Big orders",
  description: "Orders worth over $200, less those cancelled since.",
  sql: "{CUBE}.order_value > 200 AND NOT {CUBE}.is_cancelled",
  visibleTo: ["everyone"],
  warnings: [],
  days: { from: "2026-10-20", to: "2026-11-18" },
  metrics: ["orders.count"],
  matched: table(49),
  all: table(1253),
  share: 49 / 1253,
  version: 1,
};

const meta = {
  title: "Chat/Segment preview",
  component: SegmentPreviewCard,
  args: { preview },
  decorators: [
    (Story) => (
      <div className="w-[420px]">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof SegmentPreviewCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Numbers: Story = {};

/** For someone whose groups wouldn't see the segment: the condition, and why there are no numbers. */
export const Hidden: Story = {
  args: {
    preview: {
      ...preview,
      title: "Costly orders",
      name: "orders.costly_orders",
      description: "Orders whose goods cost Acme over $50.",
      sql: "cost > 50",
      visibleTo: ["finance"],
      hidden:
        "You can't see this segment's numbers. It would be for finance, and you aren't in that group.",
      matched: null,
      all: null,
      share: null,
    },
  },
};
