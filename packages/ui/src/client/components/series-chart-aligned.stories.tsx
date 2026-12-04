import type { DatasetResult, SeriesType } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";
import { chartData } from "../data/series.ts";
import { REVENUE, REVENUE_WEEKLY, SAMPLE_EVENTS } from "../../../stories/sample.ts";
import { SeriesChart } from "./series-chart.tsx";

const WEEKS: DatasetResult = { ...REVENUE_WEEKLY, comparison: null };

/** The weeks' revenue as a chart of the kind, with the brand's events above their weeks. */
function Chart({ kind }: { readonly kind: SeriesType }): ReactNode {
  const data = chartData({ y: [REVENUE.name] }, WEEKS, {});
  if (data === null) {
    throw new Error("The sample data is too large for a chart.");
  }
  return (
    <div className="h-72 rounded-card bg-card p-4 shadow-card">
      <SeriesChart kind={kind} data={data} events={SAMPLE_EVENTS} dates={WEEKS.current.dates} />
    </div>
  );
}

/** Charts of the same weeks, one above another at the same width. */
function Stacked({ kinds }: { readonly kinds: readonly SeriesType[] }): ReactNode {
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      {kinds.map((kind) => (
        <Chart key={kind} kind={kind} />
      ))}
    </div>
  );
}

const meta = {
  title: "Components/Series chart/Aligned",
  component: Stacked,
} satisfies Meta<typeof Stacked>;
export default meta;

type Story = StoryObj<typeof meta>;

/**
 * A line chart above a bar chart of the same weeks: each week's point sits over its bar, the
 * event markers line up, and both axes label the same weeks in the same places.
 */
export const LineAboveBar: Story = { args: { kinds: ["line", "bar"] } };

/** An area chart above a bar chart of the same weeks. */
export const AreaAboveBar: Story = { args: { kinds: ["area", "bar"] } };
