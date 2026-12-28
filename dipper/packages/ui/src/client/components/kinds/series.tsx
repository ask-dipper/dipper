// A series chart on the page: its dataset as a chart of its type, or as a table when it has more
// series than a chart can hold. How each type is drawn is in series-types.tsx.
import {
  formatsOf,
  type DatasetResult,
  type SeriesComponent,
  chartData,
  withLayers,
  measuresOf,
} from "@dipper/core/browser";
import { useCallback, type ReactNode } from "react";
import { titleOf } from "../../data/format.ts";
import { datesLabel } from "../../data/periods.ts";
import { ChartSkeleton } from "../../states/skeleton.tsx";
import { TileEmpty } from "../../states/tile-states.tsx";
import { ChartTable } from "../lazy-chart-table.ts";
import { Frame } from "../frame.tsx";
import { Loaded } from "../../states/loaded.tsx";
import { SeriesChart } from "../series-chart.tsx";
import { useBucketChart } from "./buckets.ts";
import { hasNoRows, useLayers } from "../dataset.ts";
import type { Drawing } from "./drawing.ts";
import { SERIES_DRAWINGS } from "../series-types.tsx";

function chartTitle(
  component: SeriesComponent,
  result: DatasetResult | undefined,
): string | undefined {
  return titleOf(measuresOf(component, result?.columns ?? []));
}

function SeriesView({ component }: { component: SeriesComponent }): ReactNode {
  const { layers, waiting } = useLayers(component);
  const build = useCallback(
    (...from: Parameters<typeof chartData>) => withLayers(chartData(...from), layers),
    [layers],
  );
  const { drawn, result, box, events, levels } = useBucketChart(component, build, waiting);
  const title = component.title ?? chartTitle(component, result);
  const skeleton = <ChartSkeleton plot={SERIES_DRAWINGS[component.type].skeleton} />;
  return (
    <Frame
      id={component.id}
      title={title}
      dataset={component.dataset}
      also={component.layers?.flatMap(({ dataset }) => dataset ?? [])}
    >
      <div ref={box} className="h-full">
        <Loaded load={drawn} tile={{ skeleton }}>
          {({ result: loaded, data }) =>
            hasNoRows(loaded) ? (
              <TileEmpty />
            ) : data === null ? (
              <ChartTable result={loaded} formats={formatsOf(component)} />
            ) : (
              <SeriesChart
                id={component.id}
                kind={component.type}
                data={data}
                comparisonLabel={
                  loaded.comparison === null ? undefined : datesLabel(loaded.comparison.dates)
                }
                events={events}
                dates={loaded.current.dates}
                horizontal={component.horizontal}
                percent={component.percent}
                referenceLines={levels.reference_lines}
                truncated={loaded.current.truncated}
                yAxis={levels.y_axis}
                rightAxis={levels.right_axis}
              />
            )
          }
        </Loaded>
      </div>
    </Frame>
  );
}

export const drawSeries = (component: SeriesComponent): Drawing => ({
  view: <SeriesView component={component} />,
  answerHeight: "h-72",
});
