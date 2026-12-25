// A series chart on the page: its dataset as a chart of its type, or as a table when it has more
// series than a chart can hold. How each type is drawn is in series-types.tsx.
import type { BarSelection } from "@dipper/agent/browser";
import {
  formatsOf,
  type DatasetResult,
  type SeriesComponent,
  chartData,
  withLayers,
  measuresOf,
  type ChartData,
  isDerived,
} from "@dipper/core/browser";
import { useCallback, useMemo, type ReactNode } from "react";
import { useReadingChat } from "../../page-chat.ts";
import { titleOf } from "../../data/format.ts";
import { datesLabel } from "../../data/periods.ts";
import { usePage } from "../../page.ts";
import { ChartSkeleton } from "../../states/skeleton.tsx";
import { TileEmpty } from "../../states/tile-states.tsx";
import { ChartTable } from "../lazy-chart-table.ts";
import { Frame } from "../frame.tsx";
import { Loaded } from "../../states/loaded.tsx";
import { SeriesChart } from "../series-chart.tsx";
import { AskAboutPoint } from "../ask-about-point.tsx";
import { AskAboutBar } from "./ask-about-bar.tsx";
import { barSelection, chartCanSelect, derivedInputs, pointSelection } from "./bar-selection.ts";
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
                  referenceLines={levels.reference_lines}
                  truncated={loaded.current.truncated}
                  yAxis={levels.y_axis}
                  rightAxis={levels.right_axis}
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
  const { app, inputs: current, changed } = usePage();
  const askAbout = useReadingChat()?.askAbout;
  const cube = app.datasets?.[component.dataset];
  const { dataset, id } = component;
  const selection = useMemo(() => {
    if (cube === undefined || !chartCanSelect(cube)) {
      return undefined;
    }
    const inputs = isDerived(cube) ? derivedInputs(app, dataset, current, result) : current;
    return inputs === undefined ? undefined : { cube, inputs };
  }, [app, cube, dataset, current, result]);
  const select = component.type === "line" ? pointSelection : barSelection;
  const selectionFor = useCallback(
    (index: number, key: string) =>
      selection === undefined
        ? undefined
        : select({ app: app.id, dataset, component: id, ...selection, result, data }, index, key),
    [app.id, dataset, id, selection, result, data, select],
  );
  if (selection === undefined || askAbout === undefined || changed !== undefined) {
    return undefined;
  }
  return {
    choose: (bar: BarSelection, question?: string) => {
      askAbout({ bar, question });
    },
    selectionFor,
    dated: isDerived(selection.cube) || selection.cube.timeDimension?.granularity !== undefined,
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
