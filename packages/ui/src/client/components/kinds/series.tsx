// A series chart on the page: its dataset as a chart of its type, or as a table when it has more
// series than a chart can hold. How each type is drawn is in series-types.tsx.
import type { DatasetResult, SeriesComponent } from "@dipper/core/browser";
import { useCallback, type ReactNode } from "react";
import { useReadingChat } from "../../page-chat.ts";
import { titleOf } from "../../data/format.ts";
import { datesLabel } from "../../data/periods.ts";
import { chartData, measuresOf, type ChartData } from "../../data/series.ts";
import { usePage } from "../../page.ts";
import { ChartSkeleton } from "../../states/skeleton.tsx";
import { TileEmpty } from "../../states/tile-states.tsx";
import { ChartTable } from "../lazy-chart-table.ts";
import { Frame } from "../frame.tsx";
import { Loaded } from "../../states/loaded.tsx";
import { SeriesChart } from "../series-chart.tsx";
import { AskAboutPoint } from "../ask-about-point.tsx";
import { AskAboutBar } from "./ask-about-bar.tsx";
import { barSelection, chartCanSelect, pointSelection } from "./bar-selection.ts";
import { useBucketChart } from "./buckets.ts";
import { hasNoRows } from "../dataset.ts";
import type { Drawing } from "./drawing.ts";
import { SERIES_DRAWINGS } from "../series-types.tsx";

function chartTitle(
  component: SeriesComponent,
  result: DatasetResult | undefined,
): string | undefined {
  return titleOf(measuresOf(component, result?.columns ?? []));
}

function SeriesView({ component }: { component: SeriesComponent }): ReactNode {
  const { drawn, result, box, events } = useBucketChart(component, chartData);
  const title = component.title ?? chartTitle(component, result);
  const skeleton = <ChartSkeleton plot={SERIES_DRAWINGS[component.type].skeleton} />;
  return (
    <Frame id={component.id} title={title} dataset={component.dataset}>
      <div ref={box} className="h-full">
        <Loaded load={drawn} tile={{ skeleton }}>
          {({ result: loaded, data }) =>
            hasNoRows(loaded) ? (
              <TileEmpty />
            ) : data === null ? (
              <ChartTable result={loaded} formats={component} />
            ) : (
              <SeriesActions component={component} data={data} result={loaded}>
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
                  referenceLines={component.reference_lines}
                  truncated={loaded.current.truncated}
                  yAxis={component.y_axis}
                  rightAxis={component.right_axis}
                />
              </SeriesActions>
            )
          }
        </Loaded>
      </div>
    </Frame>
  );
}

interface SeriesActionsProps {
  readonly component: SeriesComponent;
  readonly data: ChartData;
  readonly result: DatasetResult;
  readonly children: ReactNode;
}

function useSelection(component: SeriesComponent, data: ChartData, result: DatasetResult) {
  const { app, inputs, changed } = usePage();
  const choose = useReadingChat()?.askAboutBar;
  const cube = app.datasets?.[component.dataset];
  const { dataset, id } = component;
  const select = component.type === "line" ? pointSelection : barSelection;
  const selectionFor = useCallback(
    (index: number, key: string) =>
      cube === undefined || cube.source === "derived"
        ? undefined
        : select({ app: app.id, dataset, component: id, inputs, cube, result, data }, index, key),
    [app.id, dataset, id, inputs, cube, result, data, select],
  );
  if (
    choose === undefined ||
    changed !== undefined ||
    cube === undefined ||
    cube.source === "derived" ||
    !chartCanSelect(cube)
  ) {
    return undefined;
  }
  return {
    choose,
    selectionFor,
    dated: cube.timeDimension?.granularity !== undefined,
  };
}

function SeriesActions({ component, result, data, children }: SeriesActionsProps): ReactNode {
  const selection = useSelection(component, data, result);
  if (!selection) {
    return children;
  }
  const { choose, selectionFor, dated } = selection;
  if (component.type === "line" && data.time && dated) {
    return (
      <AskAboutPoint choose={choose} selectionFor={selectionFor} count={data.rows.length}>
        {children}
      </AskAboutPoint>
    );
  }
  if (component.type !== "bar" && component.type !== "stacked_bar") {
    return children;
  }
  return (
    <AskAboutBar choose={choose} selectionFor={selectionFor}>
      {children}
    </AskAboutBar>
  );
}

export const drawSeries = (component: SeriesComponent): Drawing => ({
  view: <SeriesView component={component} />,
  answerHeight: "h-72",
});
