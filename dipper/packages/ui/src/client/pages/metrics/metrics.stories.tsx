// The Metrics page, drawn from Acme's made-up metrics and terms through a fake API
// (stories/sample.ts).
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { failing, never } from "../../../../test/client/fake-api.ts";
import { atAddress } from "../../../../stories/address.ts";
import { sampleApi } from "../../../../stories/sample.ts";
import {
  BIG_ORDERS_DRAFT,
  BIG_ORDERS_PREVIEW,
  ORDERS_COUNT_DRAFT,
  ORDERS_COUNT_PREVIEW,
} from "../../../../stories/sample-metric-drafts.ts";
import { ACME_METRICS } from "../../../../stories/sample-metrics.ts";
import { MetricsPage } from "./metrics.tsx";

const meta = {
  title: "Pages/Metrics",
  component: MetricsPage,
  parameters: { layout: "fullscreen" },
  args: { api: sampleApi() },
  render: (args) => (
    <div className="min-h-screen bg-background">
      <MetricsPage {...args} />
    </div>
  ),
} satisfies Meta<typeof MetricsPage>;
export default meta;

type Story = StoryObj<typeof meta>;

/** Every metric, with the first shown in full, and the terms under them. */
export const AllMetrics: Story = {};

/** Opened from search at /metrics#customers.repeat_rate: no direction, no apps, an unknown icon. */
export const HighlightedFromAddress: Story = {
  beforeEach: atAddress("#customers.repeat_rate"),
};

/** A metric with a long description and a line of its own under it. */
export const LongDescription: Story = {
  beforeEach: atAddress("#sales.returns"),
};

/** A developer, who gets the Edit wording button. Saving shows the new words. */
export const MayEditWording: Story = {
  args: {
    api: sampleApi({
      listMetrics: async () =>
        Promise.resolve({ ...ACME_METRICS, can: { ...ACME_METRICS.can, editWording: true } }),
      setMetricWording: async (wording) =>
        Promise.resolve({
          ...wording,
          aliases: [...wording.aliases],
          file: "model/cubes/sales.yml",
          warnings: [],
        }),
    }),
  },
};

/** A developer's view with two drafts in Orders: a new metric, and a change to Orders. */
const withDrafts = sampleApi({
  listMetrics: async () =>
    Promise.resolve({
      ...ACME_METRICS,
      can: { ...ACME_METRICS.can, addMetric: true, draftMetric: true },
    }),
  listKeptDrafts: async () => Promise.resolve([BIG_ORDERS_DRAFT, ORDERS_COUNT_DRAFT]),
  previewMetricDraft: async (name) =>
    Promise.resolve(name === "orders.count" ? ORDERS_COUNT_PREVIEW : BIG_ORDERS_PREVIEW),
  keptDraftSummary: async () =>
    Promise.resolve({
      summary:
        'Adds the metric "Big orders" to orders, for everyone to query. Orders worth over $200, less those cancelled since.',
      details:
        "Calculated as a count of rows, where {CUBE}.order_value > 200 AND NOT {CUBE}.is_cancelled.",
    }),
});

/** Drafts show in their cube's group, each with the Draft mark. */
export const WithDrafts: Story = { args: { api: withDrafts } };

/** A new metric's draft, opened to its preview. */
export const DraftOpened: Story = {
  args: { api: withDrafts },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await userEvent.click(await page.findByRole("button", { name: /Big orders.*Draft/ }));
  },
};

/** The same draft for an editor with the warehouse scope, who leaves publishing to a developer. */
export const OwnDraftOpened: Story = {
  args: {
    api: sampleApi({
      listMetrics: async () =>
        Promise.resolve({ ...ACME_METRICS, can: { ...ACME_METRICS.can, draftMetric: true } }),
      listKeptDrafts: async () => Promise.resolve([BIG_ORDERS_DRAFT]),
      previewMetricDraft: async () => Promise.resolve(BIG_ORDERS_PREVIEW),
    }),
  },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await userEvent.click(await page.findByRole("button", { name: /Big orders.*Draft/ }));
    await page.findByText("A developer publishes it from this page.");
    await expect(page.queryByRole("button", { name: "Publish" })).toBeNull();
  },
};

/** A draft that changes Orders, opened: the number now beside the draft's. */
export const ChangeOpened: Story = {
  args: { api: withDrafts },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await userEvent.click(await page.findByRole("button", { name: /Orders.*Draft.*Changes/ }));
  },
};

/** The search matches nothing. */
export const NoMatches: Story = {
  play: async ({ canvasElement }) => {
    const box = within(canvasElement).getByRole("searchbox", { name: "Search metrics" });
    await userEvent.type(box, "subscriptions");
  },
};

/** The person's groups can query no metrics. */
export const NoMetrics: Story = {
  args: {
    api: sampleApi({
      listMetrics: async () => Promise.resolve({ metrics: [], can: ACME_METRICS.can }),
    }),
  },
};

/** The terms fail, and the metrics still show. */
export const TermsFail: Story = {
  args: { api: sampleApi({ listTerms: failing("Dipper couldn't read terms.yml.") }) },
};

/** Nothing has answered yet. */
export const Loading: Story = {
  args: { api: sampleApi({ listMetrics: never, listTerms: never }) },
};

/** The metrics fail, with Retry, and the terms still show. */
export const MetricsFail: Story = {
  args: { api: sampleApi({ listMetrics: failing("Cube didn't answer within 2 minutes.") }) },
};
