import { chartData } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { BarChip } from "../chat/selection-chip.tsx";
import type { BarSelection } from "@dipper/agent/browser";
import { BY_CHANNEL, CHANNEL, REVENUE } from "../../../stories/sample.ts";
import { AskAboutBar } from "./kinds/ask-about-bar.tsx";
import { barSelection } from "./kinds/bar-selection.ts";
import { SeriesChart } from "./series-chart.tsx";

const cube = { measures: [REVENUE.name], dimensions: [CHANNEL.name] };
const data = chartData({ y: cube.measures }, BY_CHANNEL, {}, cube.dimensions);

function Example() {
  const [selected, setSelected] = useState<BarSelection>();
  if (data === null) {
    return null;
  }
  const context = {
    app: "weekly-sales",
    component: "revenue",
    dataset: "revenue_by_channel",
    inputs: {},
    cube,
    result: BY_CHANNEL,
    data,
  };
  return (
    <div className="grid max-w-4xl gap-4 md:grid-cols-2">
      <div className="h-80 rounded-card bg-card p-4 shadow-card">
        <AskAboutBar
          choose={setSelected}
          selectionFor={(index, key) => barSelection(context, index, key)}
        >
          <SeriesChart kind="bar" data={data} />
        </AskAboutBar>
      </div>
      <div className="rounded-card bg-card p-4 shadow-card">
        <h2 className="mb-4 font-medium">Chat</h2>
        <div className="rounded-lg border p-3">
          {selected === undefined ? null : (
            <BarChip
              bar={selected}
              onRemove={() => {
                setSelected(undefined);
              }}
            />
          )}
          <p className="mt-2 text-sm text-fg-3">Ask Dipper…</p>
        </div>
      </div>
    </div>
  );
}

const meta = { title: "Components/Ask about a bar", component: Example } satisfies Meta<
  typeof Example
>;
export default meta;
export const PublishedChart: StoryObj<typeof meta> = {};
