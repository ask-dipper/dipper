// The row under the top bar: the app's inputs, and how complete its data is.
import type { App } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "../../vendor/shadcn/button.tsx";
import { PageProvider, type Page } from "../page.ts";
import { sampleApi, WEEKLY_SALES } from "../../../stories/sample.ts";
import { FilterBar } from "./filter-bar.tsx";

const TIMEZONE = "America/New_York";

/** Two hours ago, so the story reads as this morning's data whenever it is drawn. */
const EARLIER = new Date(Date.now() - 2 * 3_600_000).toISOString();

const page: Page = {
  app: WEEKLY_SALES,
  inputs: {},
  api: sampleApi(),
  slotMap: {},
  datasets: new Map(),
  weekStart: "monday",
  timezone: TIMEZONE,
};

const meta = {
  title: "Pages/App/Filter bar",
  component: FilterBar,
  args: { app: WEEKLY_SALES, onChange: () => undefined, asOf: EARLIER, timezone: TIMEZONE },
  render: (args) => (
    <PageProvider value={page}>
      <div className="bg-background p-6">
        <FilterBar {...args} />
      </div>
    </PageProvider>
  ),
} satisfies Meta<typeof FilterBar>;
export default meta;

type Story = StoryObj<typeof meta>;

/** The inputs on the left, and "As of" on the right. */
export const WithInputs: Story = {
  args: {
    app: {
      ...WEEKLY_SALES,
      inputs: {
        channel: {
          type: "select",
          label: "Channel",
          options: ["Online", "In store"],
          default: "Online",
        },
        range: {
          type: "date_range",
          label: "Dates",
          default: { operator: "in_last", count: 7, unit: "day" },
        },
      },
    },
  },
};

/** Data from before today names the day. */
export const AsOfYesterday: Story = {
  args: { asOf: new Date(Date.now() - 30 * 3_600_000).toISOString() },
};

/** No dataset knows how complete it is, so the bar says nothing about it. */
export const Unknown: Story = { args: { asOf: undefined } };

/** An app with no inputs shows only "As of". */
export const NoInputs: Story = {
  args: { app: { id: "plain", title: "Plain", layout: [] } },
};

/** Two compared date filters and a select, as on a sales page, with long names to wrap. */
const CROWDED: App = {
  ...WEEKLY_SALES,
  inputs: {
    trend: {
      type: "date_range",
      label: "Trend period",
      default: {
        operator: "in_last",
        count: 13,
        unit: "week",
        completed: true,
        compare: "same_period_last_year",
      },
    },
    kpi: {
      type: "date_range",
      label: "KPI period",
      default: { operator: "in_current", unit: "month", compare: "previous_period" },
    },
    channel: { type: "select", label: "Channel", options: ["web", "pos"] },
  },
};

/**
 * Each filter shows its name beside its value. The buttons keep their place on the right.
 * At narrow widths, filters wrap below the buttons.
 */
export const LongFilters: Story = {
  args: {
    app: CROWDED,
    actions: (
      <>
        <Button variant="ghost" size="sm">
          Edit
        </Button>
        <Button variant="ghost" size="sm">
          Download
        </Button>
      </>
    ),
  },
};
