// The tile every component draws in, and the loading and error states it shows in place of the
// component.
import type { DatasetResult } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";
import { LOADING, type Load } from "../data/load.ts";
import { SamplePage } from "../../../stories/sample-page.tsx";
import { REVENUE, TOTALS } from "../../../stories/sample.ts";
import { Frame } from "./frame.tsx";
import { Loaded } from "../states/loaded.tsx";
import { Kpi } from "./kpi.tsx";

interface TileProps {
  readonly title?: string;
  readonly load: Load<DatasetResult>;
}

/** A KPI tile whose dataset is in this state. */
function Tile({ title, load }: TileProps): ReactNode {
  return (
    <SamplePage datasets={{ totals: load }}>
      <div className="h-36 w-80">
        <Frame id="rev" title={title} dataset="totals">
          <Loaded load={load}>{(result) => <Kpi field={REVENUE.name} result={result} />}</Loaded>
        </Frame>
      </div>
    </SamplePage>
  );
}

const meta = {
  title: "Components/Tile frame",
  component: Tile,
  args: { title: "Net Revenue" },
} satisfies Meta<typeof Tile>;
export default meta;

type Story = StoryObj<typeof meta>;

export const WithData: Story = { args: { load: { state: "loaded", value: TOTALS } } };

export const Loading: Story = { args: { load: LOADING } };

export const Failed: Story = {
  args: { load: { state: "failed", message: "You don't have access to sales.net_revenue." } },
};

export const FailedWithRetry: Story = {
  args: {
    load: { state: "failed", message: "Can't reach Dipper's server.", retry: () => undefined },
  },
};

export const FailedWithLongMessage: Story = {
  args: {
    load: {
      state: "failed",
      message:
        "The dataset totals reads sales.net_revenue_after_returns_and_discounts, which the model doesn't define. Ask an editor to fix the app.",
      retry: () => undefined,
    },
  },
};

export const LongTitle: Story = {
  args: {
    title: "Net revenue after returns and discounts, all channels",
    load: { state: "loaded", value: TOTALS },
  },
};

/** The dataset stopped at the row limit, so the tile says rows are left out. */
export const RowsLeftOut: Story = {
  args: {
    load: {
      state: "loaded",
      value: { ...TOTALS, current: { ...TOTALS.current, truncated: true } },
    },
  },
};

/** A Python function worked its number out, so the tile says so, with what the function warned of. */
export const WorkedOut: Story = {
  args: {
    load: {
      state: "loaded",
      value: {
        ...TOTALS,
        ungoverned: {
          how: [
            "Divides prints sold by prints made. Slow means over 5 years old and under 10% sold.",
          ],
          warnings: ["Unfinished periods were left out."],
        },
      },
    },
  },
};
