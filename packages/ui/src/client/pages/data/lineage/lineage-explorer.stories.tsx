// Layered Columns lineage explorer stories (focused trace, whole stack, freshness, Dagster off).
import type { Meta, StoryObj } from "@storybook/react-vite";
import { HEALTH_NOW } from "../../../../../stories/sample-health.ts";
import {
  SAMPLE_LINEAGE,
  SAMPLE_LINEAGE_NO_DAGSTER,
} from "../../../../../stories/sample-lineage.ts";
import { CARD } from "../../../components/card-style.ts";
import { cn } from "../../../../vendor/shadcn/utils.ts";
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
    focusId: "staging:shopify_costs:stg_shopify_costs__sale_costs",
    initialShowFreshness: true,
  },
};

export const NoDagster: Story = {
  args: {
    graph: SAMPLE_LINEAGE_NO_DAGSTER,
    focusId: "model:fct_orders",
  },
};
