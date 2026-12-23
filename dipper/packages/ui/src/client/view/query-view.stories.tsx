import type { QueryResult } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { BY_CHANNEL, REVENUE_WEEKLY } from "../../../stories/sample.ts";
import { QueryView } from "./query-view.tsx";

/** A query's answer as the tool returns it: the current period's rows, with no comparison. */
function queryOf({ columns, current }: typeof BY_CHANNEL): QueryResult {
  return { columns, rows: current.rows, truncated: current.truncated };
}

const meta = {
  title: "MCP view/Query card",
  component: QueryView,
  args: {
    result: queryOf(BY_CHANNEL),
    theme: { chart: { light: {}, dark: {} }, colors: {} },
    asOf: "2026-04-26T16:22:00.000Z",
    timezone: "America/New_York",
  },
  decorators: [
    (Story) => (
      <div className="max-w-3xl">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof QueryView>;
export default meta;

type Story = StoryObj<typeof meta>;

/** Bars for one category. Hover the bird in the bottom right corner to see its signature. */
export const Bars: Story = {};

/** A line over time. */
export const Line: Story = { args: { result: queryOf(REVENUE_WEEKLY) } };

/** Rows with nothing to plot. */
export const Table: Story = {
  args: {
    result: {
      columns: [
        { name: "orders.id", title: "Order", type: "string" },
        { name: "orders.status", title: "Status", type: "string" },
      ],
      rows: [{ "orders.id": "A1", "orders.status": "Shipped" }],
      truncated: false,
    },
  },
};

/** When the tool can't tell how current the data is. */
export const FreshnessUnknown: Story = { args: { asOf: null } };
