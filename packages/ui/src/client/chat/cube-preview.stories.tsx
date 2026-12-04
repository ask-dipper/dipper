// A new cube's preview in the chat (concept/metrics.md#adding-a-cube), with made-up Acme data.
import type { CubePreviewResult } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { CubePreviewCard } from "./cube-preview.tsx";

const number = (name: string, title: string, format?: string) => ({
  name,
  title,
  shortTitle: title,
  type: "number" as const,
  ...(format === undefined ? {} : { format }),
});
const COLUMNS = [
  number("refunds.refund_count", "Refund count"),
  number("refunds.refunded_amount", "Refunded amount", "currency"),
];
const MONTHS = [31, 28, 35, 30, 41, 38, 44, 39, 47, 52, 49, 58];

const preview: CubePreviewResult = {
  name: "refunds",
  title: "Refunds",
  description: "One row per refund, on the day it was paid back. Exchanges aren't refunds.",
  mart: "fct_refunds",
  file: "model/cubes/refunds.yml",
  table: "lake.marts.fct_refunds",
  definition: "cubes:\n  - name: refunds\n    sql_table: lake.marts.fct_refunds\n",
  members: [
    {
      name: "refunds.refunded_at",
      title: "Refunded at",
      kind: "dimension",
      visibleTo: ["everyone"],
    },
    { name: "refunds.reason", title: "Reason", kind: "dimension", visibleTo: ["everyone"] },
    { name: "refunds.channel", title: "Channel", kind: "dimension", visibleTo: ["everyone"] },
    {
      name: "refunds.customer_email",
      title: "Customer email",
      kind: "dimension",
      visibleTo: ["pii"],
    },
    {
      name: "refunds.refund_count",
      title: "Refund count",
      kind: "metric",
      visibleTo: ["everyone"],
    },
    {
      name: "refunds.refunded_amount",
      title: "Refunded amount",
      kind: "metric",
      visibleTo: ["finance"],
    },
  ],
  key: { column: "refund_id", tested: true },
  warnings: [],
  days: { from: "2026-10-19", to: "2026-11-17" },
  months: { from: "2025-11-01", to: "2026-10-31" },
  total: {
    columns: COLUMNS,
    rows: [{ "refunds.refund_count": 58, "refunds.refunded_amount": 4210.5 }],
    truncated: false,
  },
  byMonth: {
    columns: [
      { name: "refunds.refunded_at.month", title: "Refunded at", type: "time" as const },
      ...COLUMNS,
    ],
    rows: MONTHS.map((count, index) => ({
      "refunds.refunded_at.month": `${String(index < 2 ? 2025 : 2026)}-${String(((index + 10) % 12) + 1).padStart(2, "0")}-01T00:00:00.000`,
      "refunds.refund_count": count,
      "refunds.refunded_amount": count * 71.3,
    })),
    truncated: false,
  },
  version: 1,
};

const meta = {
  title: "Chat/Cube preview",
  component: CubePreviewCard,
  args: { preview },
  decorators: [
    (Story) => (
      <div className="w-[520px]">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof CubePreviewCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Numbers: Story = {};

/** A calendar cube: one count, no date to trend by, and a key dbt doesn't test. */
export const Calendar: Story = {
  args: {
    preview: {
      ...preview,
      name: "sales_calendar",
      title: "Sales Calendar",
      description:
        "One row per calendar date with the promotion planned for that day. This is the schedule, not actual performance.",
      mart: "dim_sales_calendar",
      file: "model/cubes/sales_calendar.yml",
      table: "SAMPLE_SHOP_ANALYTICS.MARTS.DIM_SALES_CALENDAR",
      members: [
        ...["calendar_date", "campaign", "offer", "campaign_type", "discount_depth"].map(
          (name) => ({
            name: `sales_calendar.${name}`,
            title: name.replace("_", " ").replace(/^./, (first) => first.toUpperCase()),
            kind: "dimension" as const,
            visibleTo: ["everyone"],
          }),
        ),
        {
          name: "sales_calendar.calendar_dates",
          title: "Calendar dates",
          kind: "metric" as const,
          visibleTo: ["everyone"],
        },
      ],
      key: { column: "calendar_date", tested: false },
      keyCount: { rows: 30, keys: 30 },
      total: {
        columns: [number("sales_calendar.calendar_dates", "Calendar dates")],
        rows: [{ "sales_calendar.calendar_dates": 30 }],
        truncated: false,
      },
      byMonth: null,
    },
  },
};

/** For someone whose groups wouldn't see the cube: what it holds, and why there are no numbers. */
export const Hidden: Story = {
  args: {
    preview: {
      ...preview,
      hidden: "You can't see this cube's numbers. It would be for finance.",
      total: null,
      byMonth: null,
    },
  },
};
