import type { DatasetResult } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { BarChip } from "../chat/selection-chip.tsx";
import type { BarSelection } from "@dipper/agent/browser";
import { chartData } from "../data/series.ts";
import { BY_CHANNEL, CHANNEL, REVENUE, REVENUE_WEEKLY } from "../../../stories/sample.ts";
import { AskAboutBar } from "./kinds/ask-about-bar.tsx";
import { barSelection } from "./kinds/bar-selection.ts";
import { SeriesChart } from "./series-chart.tsx";

const cube = { measures: [REVENUE.name], dimensions: [CHANNEL.name] };

function chartOf(kind: "bar" | "stacked_bar", result: DatasetResult, dated = {}) {
  const data = chartData({ y: cube.measures }, result, {});
  if (data === null) {
    throw new Error("The sample data is too large for a chart.");
  }
  const context = {
    app: "weekly-sales",
    component: "revenue",
    dataset: "revenue_by_channel",
    inputs: {},
    cube: { ...cube, ...dated },
    result,
    data,
  };
  return {
    kind,
    data,
    selectionFor: (index: number, key: string) => barSelection(context, index, key),
  };
}

const SHARES = { "Online store": 0.7, Wholesale: 0.3 };

type Rows = DatasetResult["current"]["rows"];

/** A period's weekly revenue, split across two channels. */
const split = <Period extends { rows: Rows }>(period: Period): Period => ({
  ...period,
  rows: period.rows.flatMap((row) =>
    Object.entries(SHARES).map(([channel, share]) => ({
      ...row,
      [CHANNEL.name]: channel,
      [REVENUE.name]: Math.round(Number(row[REVENUE.name]) * share),
    })),
  ),
});

const BY_WEEK: DatasetResult = {
  ...REVENUE_WEEKLY,
  columns: [...REVENUE_WEEKLY.columns, CHANNEL],
  current: split(REVENUE_WEEKLY.current),
  comparison: REVENUE_WEEKLY.comparison === null ? null : split(REVENUE_WEEKLY.comparison),
};
const WEEK = {
  dimension: REVENUE_WEEKLY.columns[0]?.name.replace(/\.week$/, "") ?? "",
  granularity: "week",
};

function Example({ kind, data, selectionFor }: ReturnType<typeof chartOf>) {
  const [asked, setAsked] = useState<{ selection: BarSelection; question: string | undefined }>();
  return (
    <div className="grid max-w-4xl gap-4 md:grid-cols-2">
      <div className="h-80 rounded-card bg-card p-4 shadow-card">
        <AskAboutBar
          choose={(selection, question) => {
            setAsked({ selection, question });
          }}
          selectionFor={selectionFor}
        >
          <SeriesChart kind={kind} data={data} />
        </AskAboutBar>
      </div>
      <div className="rounded-card bg-card p-4 shadow-card">
        <h2 className="mb-4 font-medium">Chat</h2>
        <div className="rounded-lg border p-3">
          {asked === undefined ? null : (
            <BarChip
              bar={asked.selection}
              onRemove={() => {
                setAsked(undefined);
              }}
            />
          )}
          <p className="mt-2 text-sm text-fg-2">{asked?.question ?? "Ask Dipper…"}</p>
        </div>
      </div>
    </div>
  );
}

const meta = { title: "Components/Ask about a bar", component: Example } satisfies Meta<
  typeof Example
>;
export default meta;
type Story = StoryObj<typeof meta>;
export const PublishedChart: Story = { args: chartOf("bar", BY_CHANNEL) };
export const StackedByWeek: Story = {
  args: chartOf("stacked_bar", BY_WEEK, { timeDimension: WEEK }),
};
