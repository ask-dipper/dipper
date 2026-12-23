// A combo chart on the page: its dataset as bars and lines on two axes, or as a table when it has
// more than a chart can hold.
import { formatsOf, type ComboComponent } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { comboData, seriesSpecOf } from "../../data/combo.ts";
import { titleOf } from "../../data/format.ts";
import { measuresOf } from "../../data/series.ts";
import { BarsPlot, ChartSkeleton } from "../../states/skeleton.tsx";
import { TileEmpty } from "../../states/tile-states.tsx";
import { ChartTable } from "../lazy-chart-table.ts";
import { ComboChart } from "../combo-chart.tsx";
import { Frame } from "../frame.tsx";
import { Loaded } from "../../states/loaded.tsx";
import { useBucketChart } from "./buckets.ts";
import { hasNoRows } from "../dataset.ts";
import type { Drawing } from "./drawing.ts";

function ComboView({ component }: { component: ComboComponent }): ReactNode {
  const { drawn, result, box, events } = useBucketChart(component, comboData);
  const title =
    component.title ?? titleOf(measuresOf(seriesSpecOf(component), result?.columns ?? []));
  return (
    <Frame id={component.id} title={title} dataset={component.dataset}>
      <div ref={box} className="h-full">
        <Loaded load={drawn} tile={{ skeleton: <ChartSkeleton plot={<BarsPlot />} /> }}>
          {({ result: loaded, data }) =>
            hasNoRows(loaded) ? (
              <TileEmpty />
            ) : data === null ? (
              <ChartTable result={loaded} formats={formatsOf(component)} />
            ) : (
              <ComboChart
                id={component.id}
                data={data}
                events={events}
                dates={loaded.current.dates}
                yAxis={component.y_axis}
                rightAxis={component.right_axis}
              />
            )
          }
        </Loaded>
      </div>
    </Frame>
  );
}

export const drawCombo = (component: ComboComponent): Drawing => ({
  view: <ComboView component={component} />,
  answerHeight: "h-72",
});
