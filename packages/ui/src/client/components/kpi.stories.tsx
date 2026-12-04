import type { Meta, StoryObj } from "@storybook/react-vite";
import { ORDER_TOTALS, ORDERS, resultOf, REVENUE, TOTALS } from "../../../stories/sample.ts";
import { Kpi } from "./kpi.tsx";

const meta = {
  title: "Components/KPI",
  component: Kpi,
  decorators: [
    (Story) => (
      <div className="h-36 w-80 rounded-card bg-card p-4 shadow-card">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof Kpi>;
export default meta;

type Story = StoryObj<typeof meta>;

/** Up, and higher is better: good. */
export const Up: Story = { args: { field: REVENUE.name, result: TOTALS } };

/** Down, and higher is better: bad. */
export const Down: Story = { args: { field: ORDERS.name, result: ORDER_TOTALS } };

const RETURN_RATE = {
  name: "sales.return_rate",
  title: "Sales Return rate",
  shortTitle: "Return rate",
  type: "number" as const,
  format: "percent",
  better: "lower" as const,
};

/** Down, and lower is better: good. A percent changes in points. */
export const DownIsGood: Story = {
  args: {
    field: RETURN_RATE.name,
    result: resultOf(
      [RETURN_RATE],
      [{ [RETURN_RATE.name]: 0.041 }],
      [{ [RETURN_RATE.name]: 0.047 }],
    ),
  },
};

/** A measure with no direction in the model: neither good nor bad. */
export const NoDirection: Story = {
  args: {
    field: ORDERS.name,
    result: resultOf(
      [{ name: ORDERS.name, title: "Orders Count", type: "number" }],
      [{ [ORDERS.name]: 4_212 }],
      [{ [ORDERS.name]: 4_530 }],
    ),
  },
};

/** A derived dataset's column, whose direction the component sets: down, and lower is better. */
export const DirectionSet: Story = {
  args: {
    field: "refund_share",
    better: "lower",
    format: { style: "percent", decimals: 1 },
    result: resultOf(
      [{ name: "refund_share", title: "refund_share", type: "number" }],
      [{ refund_share: 0.041 }],
      [{ refund_share: 0.047 }],
    ),
  },
};

export const Unchanged: Story = {
  args: {
    field: ORDERS.name,
    result: resultOf([ORDERS], [{ [ORDERS.name]: 4_212 }], [{ [ORDERS.name]: 4_212 }]),
  },
};

export const NoComparison: Story = {
  args: {
    field: REVENUE.name,
    result: { ...TOTALS, comparison: null, note: "The dates have no previous period." },
  },
};

/** A period with no rows shows a dash, never a 0. */
export const NoValue: Story = {
  args: { field: REVENUE.name, result: resultOf([REVENUE], [], [{ [REVENUE.name]: 301_150 }]) },
};

export const LongNumber: Story = {
  args: {
    field: REVENUE.name,
    result: resultOf(
      [REVENUE],
      [{ [REVENUE.name]: 1_328_400_250.75 }],
      [{ [REVENUE.name]: 987_654_321.5 }],
    ),
  },
};

/** A large Home-style tile with compact explicitly disabled still scales to fit its barrier. */
export const LongNumberUncompacted: Story = {
  decorators: [
    (Story) => (
      <div className="h-40 w-52 overflow-hidden rounded-card bg-card p-4 shadow-card">
        <Story />
      </div>
    ),
  ],
  args: {
    field: REVENUE.name,
    large: true,
    format: { compact: false },
    result: resultOf([REVENUE], [{ [REVENUE.name]: 2_290_226 }], [{ [REVENUE.name]: 16_780 }]),
  },
};

/** A query's result, whose dates aren't known. */
export const PeriodUnknown: Story = {
  args: { field: REVENUE.name, result: TOTALS, periodUnknown: true },
};

export const MissingField: Story = { args: { field: "sales.gross_margin", result: TOTALS } };

const plain = (name: string, value: number, format?: string) => ({
  ...resultOf(
    [{ name, title: name, type: "number" as const, ...(format === undefined ? {} : { format }) }],
    [{ [name]: value }],
  ),
  comparison: null,
});

/**
 * A component's `compare` names any value to compare with: here the usual amount by this hour,
 * where the date filter's comparison would leave today out.
 */
export const ComparedWithAnotherColumn: Story = {
  args: {
    field: "net_revenue_today",
    result: plain("net_revenue_today", 518_917, "currency"),
    format: { decimals: 0 },
    better: "higher",
    compareNamed: false,
    compared: { label: "usual by 10 AM", value: 531_677 },
  },
};

/** Against a fixed number, such as a target. */
export const ComparedWithATarget: Story = {
  args: {
    field: "orders_today",
    result: plain("orders_today", 1_920),
    better: "higher",
    compared: { label: "target", value: 1_800 },
  },
};

/** A value of 0 has no percent to change by, so the line writes it instead. */
export const ComparedWithZero: Story = {
  args: {
    field: "orders_today",
    result: plain("orders_today", 1_920),
    compared: { label: "budget", value: 0 },
  },
};
