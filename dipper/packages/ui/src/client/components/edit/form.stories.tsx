// Interactive preview of the Edit menu beside a live chart, so hand edits (including axis bounds)
// update the chart immediately in Storybook.
import {
  placedComponents,
  settledLevels,
  combo,
  overlaySpecOf,
  scatter,
  scatterData,
  scatterOverlays,
  series,
  type App,
  type PlainOp,
  type AxisEnds,
  type Column,
  type ComboComponent,
  type DatasetResult,
  type ScatterComponent,
  type SeriesComponent,
  chartData,
} from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState, type ReactNode } from "react";
import { comboData } from "../../data/combo.ts";
import {
  CUMULATIVE,
  PARETO,
  resultOf,
  RETURN_RATE,
  REVENUE,
  REVENUE_WEEKLY,
  WEEKLY_WITH_RATE,
} from "../../../../stories/sample.ts";
import { SamplePage } from "../../../../stories/sample-page.tsx";
import { ComboChart } from "../combo-chart.tsx";
import { ScatterChart } from "../scatter-chart.tsx";
import { SeriesChart } from "../series-chart.tsx";
import { SharedScalesProvider } from "../shared-scales.tsx";
import { previewOp } from "../../layout/edit/preview.ts";
import { ComponentForm } from "./form.tsx";

const UNITS_A: Column = {
  name: "sales.small_units",
  title: "Small",
  type: "number",
  aggType: "sum",
};
const UNITS_B: Column = {
  name: "sales.large_units",
  title: "Large",
  type: "number",
  aggType: "sum",
};

const STACKED_RESULT: DatasetResult = resultOf(
  [{ name: "orders.week", title: "Week", type: "string" }, UNITS_A, UNITS_B],
  [
    { "orders.week": "W1", [UNITS_A.name]: 40, [UNITS_B.name]: 60 },
    { "orders.week": "W2", [UNITS_A.name]: 55, [UNITS_B.name]: 45 },
    { "orders.week": "W3", [UNITS_A.name]: 30, [UNITS_B.name]: 70 },
  ],
);

interface WorkbenchProps {
  readonly initial: SeriesComponent | ComboComponent | ScatterComponent;
  readonly result: DatasetResult;
  readonly scaleEnds?: AxisEnds;
}

function LiveChart({
  component,
  result,
}: {
  readonly component: SeriesComponent | ComboComponent | ScatterComponent;
  readonly result: DatasetResult;
}): ReactNode {
  const levels = settledLevels(component, () => undefined);
  const { y_axis: yAxis, right_axis: rightAxis, axisLines } = levels;
  if (scatter.is(component)) {
    const data = scatterData(component, result, {});
    return data === null ? null : (
      <ScatterChart
        id={component.id}
        data={data}
        overlays={scatterOverlays(overlaySpecOf(component, axisLines), data, false)}
      />
    );
  }
  if (combo.is(component)) {
    const data = comboData(component, result, {});
    return data === null ? null : (
      <ComboChart id={component.id} data={data} yAxis={yAxis} rightAxis={rightAxis} />
    );
  }
  const data = chartData(component, result, {});
  return data === null ? null : (
    <SeriesChart
      id={component.id}
      kind={component.type}
      data={data}
      horizontal={component.horizontal}
      percent={component.percent}
      yAxis={yAxis}
      rightAxis={rightAxis}
    />
  );
}

/** Side-by-side live chart and Edit menu, applying `component.update` ops in local state. */
function EditWorkbench({ initial, result, scaleEnds }: WorkbenchProps): ReactNode {
  const [app, setApp] = useState<App>({ id: "sample", title: "", layout: { fill: initial } });
  const edit = async (op: PlainOp): Promise<void> => {
    setApp((from) => previewOp(from, op) ?? from);
    return Promise.resolve();
  };
  const component = placedComponents(app)[0]?.component ?? initial;
  const current =
    combo.is(component) || series.is(component) || scatter.is(component) ? component : initial;
  return (
    <SamplePage datasets={{ [initial.dataset]: { state: "loaded", value: result } }}>
      <SharedScalesProvider>
        <div className="flex flex-wrap items-start gap-6">
          <div className="h-80 min-w-[26rem] flex-1 rounded-card bg-card p-4 shadow-card">
            <p className="mb-2 text-body font-medium">{current.title ?? "Chart"}</p>
            <div className="h-64">
              <LiveChart component={current} result={result} />
            </div>
          </div>
          <div className="w-96 rounded-card border bg-popover p-4 shadow-pop">
            <ComponentForm
              component={current}
              shown={current.title ?? "Chart"}
              scaleEnds={scaleEnds}
              edit={edit}
            />
          </div>
        </div>
      </SharedScalesProvider>
    </SamplePage>
  );
}

const meta = {
  title: "Components/Edit menu/Axes",
  component: EditWorkbench,
} satisfies Meta<typeof EditWorkbench>;
export default meta;

type Story = StoryObj<typeof meta>;

/** Single-axis line chart with Y axis Min/Max inputs. */
export const SingleAxisChart: Story = {
  args: {
    initial: {
      id: "rev_line",
      type: "line",
      title: "Weekly revenue",
      dataset: "weekly",
      y: [REVENUE.name],
    },
    result: { ...REVENUE_WEEKLY, comparison: null },
  },
};

/** Single-axis chart sharing a scale with a sibling that sets min: 0. */
export const SingleAxisSharedScale: Story = {
  args: {
    initial: {
      id: "rev_shared",
      type: "bar",
      title: "Channel revenue",
      dataset: "weekly",
      y: [REVENUE.name],
      y_axis: { scale: "sales" },
    },
    result: { ...REVENUE_WEEKLY, comparison: null },
    scaleEnds: { min: 0 },
  },
};

/** Pareto combo chart with Left axis ($) and Right axis (%) Min/Max controls. */
export const DualAxisCombo: Story = {
  args: {
    initial: {
      id: "pareto",
      type: "combo",
      title: "Channel revenue Pareto",
      dataset: "pareto",
      bars: [REVENUE.name],
      lines: [CUMULATIVE.name],
      right_axis: { min: 0, max: 1 },
    },
    result: PARETO,
  },
};

/** A scatter plot's lines on each axis, and a box for each section they make. */
export const ScatterSections: Story = {
  args: {
    initial: {
      id: "returns_by_revenue",
      type: "scatter",
      title: "Return rate by revenue",
      dataset: "weekly_rate",
      x: REVENUE.name,
      y: RETURN_RATE.name,
      reference_lines: { x: [{ how: "median" }], y: [{ how: "median" }] },
      sections: [{ x: 2, y: 2, label: "Look into", color: "warning" }],
    },
    result: WEEKLY_WITH_RATE,
  },
};

/** Dual-axis line chart with Left axis ($) and Right axis (%) Min/Max controls. */
export const DualAxisLine: Story = {
  args: {
    initial: {
      id: "rev_and_rate",
      type: "line",
      title: "Revenue and return rate",
      dataset: "weekly_rate",
      y: [REVENUE.name, RETURN_RATE.name],
      right: [RETURN_RATE.name],
      y_axis: { min: 0, max: 60_000 },
      right_axis: { min: 0, max: 0.2 },
    },
    result: WEEKLY_WITH_RATE,
  },
};

/** 100% stacked bar chart: Y axis bounds section is hidden because the axis is fixed to 0%–100%. */
export const PercentStackedChart: Story = {
  args: {
    initial: {
      id: "size_mix",
      type: "stacked_bar",
      title: "Weekly size mix",
      dataset: "stacked",
      y: [UNITS_A.name, UNITS_B.name],
      percent: true,
    },
    result: STACKED_RESULT,
  },
};
