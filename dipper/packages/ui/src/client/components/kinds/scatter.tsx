// A scatter plot on the page: its dataset's rows as points, an error when an axis isn't a number,
// or a table when it has more points than a plot can hold.
import {
  scatter,
  type DatasetResult,
  type ScatterComponent,
  scatterOverlays,
  scatterData,
} from "@dipper/core/browser";
import { useCallback, type ReactNode } from "react";
import { columnLabel } from "../../data/format.ts";
import { usePage } from "../../page.ts";
import { ChartSkeleton, DotsPlot } from "../../states/skeleton.tsx";
import { TileEmpty, TileError } from "../../states/tile-states.tsx";
import { ChartTable } from "../lazy-chart-table.ts";
import { Frame } from "../frame.tsx";
import { Loaded } from "../../states/loaded.tsx";
import { ScatterChart } from "../scatter-chart.tsx";
import {
  hasNoRows,
  loadedValue,
  useChartDrawn,
  useDataset,
  useDrawn,
  useLevels,
} from "../dataset.ts";
import type { Drawing } from "./drawing.ts";

function ScatterView({ component }: { component: ScatterComponent }): ReactNode {
  const load = useDataset(component.dataset);
  const { slotMap } = usePage();
  const { axisLines, waiting } = useLevels(component);
  const draw = useCallback(
    (result: DatasetResult) => {
      const data = scatterData(component, result, slotMap);
      const overlays =
        data === null
          ? undefined
          : scatterOverlays(
              { lines: axisLines, trendline: component.trendline },
              data,
              result.current.truncated,
            );
      return { result, data, overlays };
    },
    [component, slotMap, axisLines],
  );
  const drawn = useDrawn(load, draw);
  const plotted = loadedValue(drawn)?.data ?? null;
  const empty = plotted === null || plotted.rows.length === 0;
  const box = useChartDrawn(component.id, load.state !== "loading" && !waiting, empty);
  const title =
    component.title ??
    (empty ? undefined : `${columnLabel(plotted.y.column)} by ${columnLabel(plotted.x.column)}`);
  return (
    <Frame id={component.id} title={title} dataset={component.dataset}>
      <div ref={box} className="h-full">
        <Loaded load={drawn} tile={{ skeleton: <ChartSkeleton plot={<DotsPlot />} /> }}>
          {({ result: loaded, data, overlays }) => {
            const problems = scatter.unreadable(component, loaded.columns);
            return hasNoRows(loaded) ? (
              <TileEmpty />
            ) : problems.length > 0 ? (
              <TileError message={problems.join(" ")} />
            ) : data === null ? (
              <ChartTable result={loaded} formats={component} />
            ) : (
              <ScatterChart id={component.id} data={data} overlays={overlays} />
            );
          }}
        </Loaded>
      </div>
    </Frame>
  );
}

export const drawScatter = (component: ScatterComponent): Drawing => ({
  view: <ScatterView component={component} />,
  answerHeight: "h-72",
});
