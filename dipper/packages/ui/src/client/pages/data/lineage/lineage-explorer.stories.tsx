// Layered Columns lineage explorer stories (focused trace, whole stack, freshness, Dagster off).
import type { Meta, StoryObj } from "@storybook/react-vite";
import { HEALTH_NOW } from "../../../../../stories/sample-health.ts";
import {
  SAMPLE_LINEAGE,
  SAMPLE_LINEAGE_NO_DAGSTER,
} from "../../../../../stories/sample-lineage.ts";
import { BUSY_DAY, NO_BUILDS, SAMPLE_BUILDS } from "../../../../../stories/sample-builds.ts";
import {
  SAMPLE_CHOICES,
  sampleRules,
  WAITING,
  WAITING_BUILDS,
} from "../../../../../stories/sample-rule.ts";
import { SAMPLE_REFRESH } from "../../../../../stories/sample-refresh.ts";
import { CARD } from "../../../components/card-style.ts";
import { cn } from "../../../../vendor/shadcn/utils.ts";
import { DAY_RANGE } from "./builds.ts";
import { LineageExplorer } from "./lineage-explorer.tsx";

const ignore = (): undefined => undefined;
const CLOCK = { now: HEALTH_NOW, timezone: "America/New_York" };

const meta = {
  title: "Pages/Data/Lineage",
  component: LineageExplorer,
  parameters: { layout: "fullscreen" },
  args: {
    graph: SAMPLE_LINEAGE,
    focusId: "model:fct_sales",
    clock: CLOCK,
    onFocusNode: ignore,
    onOpenNode: ignore,
  },
  render: (args) => (
    <div className="flex min-h-screen flex-col bg-background p-6">
      <div className={cn(CARD, "flex min-h-[540px] flex-1 flex-col p-4")}>
        <LineageExplorer {...args} />
      </div>
    </div>
  ),
} satisfies Meta<typeof LineageExplorer>;
export default meta;

type Story = StoryObj<typeof meta>;

export const ConnectedModel: Story = {};

export const WholeStack: Story = {
  args: { focusId: "cube:margins", initialScope: "all" },
};

export const FreshnessIssue: Story = {
  args: {
    focusId: "model:stg_shopify_costs__sale_costs",
    initialShow: "freshness",
  },
};

const refresh = {
  graph: SAMPLE_REFRESH,
  focusId: "model:fct_attribution",
  builds: {
    load: { state: "loaded", value: SAMPLE_BUILDS },
    range: DAY_RANGE,
    setRange: ignore,
  },
} as const;

export const Refresh: Story = { args: { ...refresh, initialShow: "refresh" } };

export const ExecutionTime: Story = { args: { ...refresh, initialShow: "time" } };

/** A build picked, with the loads whose data it was the first to include marked on the timeline. */
export const OneBuild: Story = {
  args: { ...refresh, initialShow: "refresh" },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: /^fct_attribution, model/ }));
    const [newest] = canvas.getAllByRole("button", { name: /^Built 4:30 AM/ });
    if (newest !== undefined) {
      await userEvent.click(newest);
    }
  },
};

/** Attribution built once a day, after touchpoints: what follows it, and what that does to each. */
export const RulePreview: Story = {
  args: { ...refresh, initialShow: "refresh", rules: sampleRules() },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: /^fct_attribution, model/ }));
    await userEvent.click(await canvas.findByRole("button", { name: "Change what makes it due" }));
    await userEvent.click(canvas.getByLabelText(/^After the loads you pick/));
    await userEvent.click(canvas.getByLabelText("Ad touchpoints"));
    await userEvent.click(canvas.getByRole("button", { name: "See what would change" }));
    await canvas.findByRole("region", { name: "What would change" });
  },
};

/** The rule saved, and the day's touchpoints late: attribution waits while sales goes on. */
export const RuleWaiting: Story = {
  args: {
    ...refresh,
    initialShow: "refresh",
    builds: { ...refresh.builds, load: { state: "loaded", value: WAITING_BUILDS } },
    rules: {
      ...sampleRules(),
      getRefreshRule: async () =>
        Promise.resolve({
          ...SAMPLE_CHOICES,
          ...{ rule: WAITING.rule, words: WAITING.words, standing: WAITING },
        }),
    },
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: /^fct_attribution, model/ }));
    await canvas.findByText(/^It waits for the scheduled refresh of Ad touchpoints/);
  },
};

/** A stated limit the rule can't keep, which stops it. */
export const RuleRefused: Story = {
  args: { ...refresh, initialShow: "refresh", rules: sampleRules() },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: /^fct_attribution, model/ }));
    await userEvent.click(await canvas.findByRole("button", { name: "Change what makes it due" }));
    await userEvent.click(canvas.getByLabelText(/^After the loads you pick/));
    await userEvent.click(canvas.getByLabelText("Ad touchpoints"));
    await userEvent.type(canvas.getByLabelText("Its data may be at most"), "12");
    await userEvent.click(canvas.getByRole("button", { name: "See what would change" }));
    await canvas.findByText("Can’t be used");
  },
};

/** On the Data page, whose card is as tall as the window leaves and doesn't grow. */
export const OneBuildInShortWindow: Story = {
  ...OneBuild,
  render: (args) => (
    <div className="bg-background p-6">
      <div className={cn(CARD, "flex h-[520px] flex-col overflow-hidden p-4")}>
        <LineageExplorer {...args} />
      </div>
    </div>
  ),
};

/** Fifteen-minute builds, too close together to draw one by one. */
export const BusyDay: Story = {
  args: {
    ...refresh,
    focusId: "model:fct_sales",
    initialShow: "refresh",
    builds: { ...refresh.builds, load: { state: "loaded", value: BUSY_DAY } },
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: /^fct_sales, model/ }));
  },
};

/** An older Dipper Connectors, whose builds don't say what they did. */
export const BuildsUnknown: Story = {
  args: {
    ...refresh,
    initialShow: "refresh",
    builds: {
      ...refresh.builds,
      load: { state: "loaded", value: NO_BUILDS },
    },
  },
};

export const NoDagster: Story = {
  args: {
    graph: SAMPLE_LINEAGE_NO_DAGSTER,
    focusId: "model:fct_orders",
  },
};
