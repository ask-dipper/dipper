// An answer the agent showed in the chat: a chart, a table, and one number, each with its line,
// "as of" time, and "..." menu, and one followed by the agent's reply. Made-up Acme data.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { AnswerCard } from "./answer-card.tsx";
import { AgentAnswer } from "./messages.tsx";
import type { ShownAnswer } from "@dipper/agent/browser";

const REVENUE = "sales.net_revenue";
const WEEK = "sales.happened_at.week";

const WEEKS = ["2026-09-14", "2026-09-21", "2026-09-28", "2026-10-05", "2026-10-12", "2026-10-19"];
const AMOUNTS = [36_400, 38_100, 35_900, 39_800, 36_800, 41_200];

const answer: ShownAnswer = {
  line: "Net revenue by week, last 6 weeks, all channels.",
  app: {
    id: "answer",
    title: "Net revenue by week, last 6 weeks, all channels.",
    inputs: {
      period: {
        type: "date_range",
        default: { operator: "in_last", count: 6, unit: "week", completed: true },
      },
    },
    datasets: {
      answer: {
        limit: 500,
        measures: [REVENUE],
        timeDimension: {
          dimension: "sales.happened_at",
          granularity: "week",
          dateRange: "$period",
        },
      },
    },
    layout: { fill: { type: "line", id: "answer", dataset: "answer", x: WEEK, y: [REVENUE] } },
  },
  result: {
    columns: [
      { name: WEEK, title: "Week", type: "time" },
      { name: REVENUE, title: "Net revenue", type: "number", aggType: "sum" },
    ],
    current: {
      dates: null,
      rows: WEEKS.map((week, index) => ({ [WEEK]: week, [REVENUE]: AMOUNTS[index] ?? 0 })),
      truncated: false,
    },
    comparison: null,
    note: null,
  },
  asOf: "2026-11-06T11:00:00.000Z",
};

const shownAs = (component: ShownAnswer["app"]["layout"]): ShownAnswer => ({
  ...answer,
  app: { ...answer.app, layout: component },
});

const meta = {
  title: "Chat/Answer card",
  component: AnswerCard,
  args: { answer, callId: "a1" },
  decorators: [
    (Story) => (
      <div className="w-[420px]">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof AnswerCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Chart: Story = {};

export const Table: Story = {
  args: { answer: shownAs({ fill: { type: "table", id: "answer", dataset: "answer" } }) },
};

/** Two rows: the card is only as tall as they are. */
export const ShortTable: Story = {
  args: {
    answer: {
      ...shownAs({ fill: { type: "table", id: "answer", dataset: "answer" } }),
      result: {
        ...answer.result,
        current: { ...answer.result.current, rows: answer.result.current.rows.slice(0, 2) },
      },
    },
  },
};

/** More rows than fit: the card stops growing and the rows scroll. */
export const LongTable: Story = {
  args: {
    answer: {
      ...shownAs({ fill: { type: "table", id: "answer", dataset: "answer" } }),
      result: {
        ...answer.result,
        current: {
          ...answer.result.current,
          rows: Array.from({ length: 60 }, (_, index) => ({
            [WEEK]: `2026-0${String(1 + (index % 9))}-1${String(index % 10)}`,
            [REVENUE]: 30_000 + index * 517,
          })),
        },
      },
    },
  },
};

/** In the full-page view, where there is nothing left to expand. */
export const Expanded: Story = {
  render: (args) => <AnswerCard answer={args.answer} callId={args.callId} />,
};

const CUSTOMERS = "customers.new_count";

/** One number, with no "as of" time, so nothing sits between the card and the reply. */
const number: ShownAnswer = {
  ...answer,
  line: "New customers, last week",
  app: {
    ...answer.app,
    datasets: { answer: { limit: 500, measures: [CUSTOMERS] } },
    layout: {
      fill: {
        type: "kpi",
        id: "answer",
        dataset: "answer",
        field: CUSTOMERS,
        title: "New customers",
      },
    },
  },
  result: {
    columns: [{ name: CUSTOMERS, title: "New customers", type: "number", aggType: "sum" }],
    current: { dates: null, rows: [{ [CUSTOMERS]: 21_824 }], truncated: false },
    comparison: null,
    note: null,
  },
  asOf: null,
};

export const Number: Story = { args: { answer: number } };

/** As in the chat: the card, then the agent's reply, as far apart as any two rows. */
export const WithTheReply: Story = {
  args: { answer: number },
  render: (args) => (
    <div className="flex flex-col gap-4">
      <AnswerCard answer={args.answer} callId={args.callId} />
      <AgentAnswer text="Here is New customers for last week." />
    </div>
  ),
};
