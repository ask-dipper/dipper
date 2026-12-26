// The figures a page works out over a component's rows (concept/agent-runtime.md#checking-an-edit),
// as app.check returns them: a KPI's change, a chart's reference lines, a scatter plot's trendline
// or why it has none, and a table's highlighted rows and cells. The page draws with the same code.
import {
  boundOf,
  changeOf,
  columnAsSet,
  datasetGrouping,
  formatCell,
  highlightOf,
  kpi,
  scatter,
  series,
  table,
  type DataComponent,
  type Dataset,
  type DatasetResult,
  type ScatterComponent,
  type RuleAt,
  type SeriesComponent,
  type Settled,
} from "@dipper/contracts";
import type { Actual, Drawn } from "./check-result.ts";
import { referenceMarks, type ReferenceMark } from "./charts/reference-lines.ts";
import { overlaySpecOf, scatterOverlays } from "./charts/scatter-overlays.ts";
import { scatterData } from "./charts/scatter.ts";
import { LOW, withLayers, type LoadedLayer } from "./charts/layers.ts";
import { chartData, type ChartData } from "./charts/series.ts";
import { stackOf } from "./charts/stack.ts";
import type { XY } from "./charts/trendline.ts";

type Figures = Partial<
  Pick<
    Drawn,
    "change" | "lines" | "sections" | "layers" | "trend" | "note" | "highlights" | "highlighted"
  >
>;

/** The most highlighted rows, and places a trendline passes, that a check writes out. */
const MOST_HIGHLIGHTS = 50;
const MOST_PLACES = 9;

/** A KPI's change as its pill shows it, from the values the check compares. */
export function kpiChange(
  component: DataComponent,
  result: DatasetResult,
  actual: Actual | undefined,
): Figures {
  const column = result.columns.find(({ name }) => name === actual?.field);
  if (!kpi.is(component) || column === undefined || actual === undefined) {
    return {};
  }
  const change = changeOf(columnAsSet(column, component), actual.current, actual.comparison);
  return change === null ? {} : { change };
}

const lineOf = ({ text, value }: ReferenceMark) => ({ text, value });

/** What a component is drawn with besides its rows, and whether to write out every figure. */
interface Asked {
  readonly detail: boolean;
  readonly levels: Settled;
  readonly layers: readonly LoadedLayer[];
}

/** Each of the chart's layers as the page draws it, and why it leaves any out. */
function layersDrawn(data: ChartData | null, loaded: readonly LoadedLayer[]): Figures {
  const { layers = [], gaps = [], rows = [] } = withLayers(data, loaded) ?? {};
  return {
    ...(layers.length === 0
      ? {}
      : {
          layers: layers.map(({ key, label, ungoverned, line, band, markers }) => ({
            label,
            source: ungoverned ? ("not_governed" as const) : ("governed" as const),
            ...(line || band
              ? {
                  points: rows.filter((row) => typeof row[line ? key : `${key}${LOW}`] === "number")
                    .length,
                }
              : {}),
            ...(markers.length === 0 ? {} : { markers: markers.length }),
          })),
        }),
    ...(gaps.length === 0 ? {} : { note: gaps.join(" ") }),
  };
}

function seriesFigures(
  component: SeriesComponent,
  result: DatasetResult,
  dataset: Dataset | undefined,
  { detail, layers, levels: { reference_lines: lines } }: Asked,
): Figures {
  const grouping = dataset === undefined ? undefined : datasetGrouping(dataset);
  const data = chartData(component, result, {}, grouping);
  const layered = layersDrawn(data, layers);
  if (lines === undefined || data === null || !detail) {
    return layered;
  }
  const stacks = component.type === "stacked_bar" || component.type === "stacked_area";
  const marks = referenceMarks(lines, data, {
    truncated: result.current.truncated,
    stacked: stacks && stackOf(data.series).stacked,
  });
  // A split chart's lines each say only their value on the page, where their color says the rest.
  return { ...layered, lines: marks.map((mark) => ({ ...lineOf(mark), hint: mark.hint })) };
}

/** Places evenly spread along the line, its two ends among them. */
function someOf(points: readonly XY[]): XY[] {
  if (points.length <= MOST_PLACES) {
    return [...points];
  }
  return Array.from({ length: MOST_PLACES }, (_, at) => {
    const index = Math.round((at * (points.length - 1)) / (MOST_PLACES - 1));
    return points[index] ?? [];
  }).flat();
}

function scatterFigures(
  component: ScatterComponent,
  result: DatasetResult,
  detail: boolean,
  { axisLines }: Settled,
): Figures {
  const data = scatterData(component, result, {});
  if (data === null) {
    return {};
  }
  const { x, y, sections, trend, note } = scatterOverlays(
    overlaySpecOf(component, axisLines),
    data,
    result.current.truncated,
  );
  const notes = [data.note, note].filter((each) => each !== undefined);
  const said = notes.length === 0 ? {} : { note: notes.join(" ") };
  if (!detail) {
    return said;
  }
  const lines = [
    ...x.map((mark) => ({ axis: "x" as const, ...lineOf(mark) })),
    ...y.map((mark) => ({ axis: "y" as const, ...lineOf(mark) })),
  ];
  return {
    ...said,
    ...(lines.length === 0 ? {} : { lines }),
    ...(sections.length === 0
      ? {}
      : {
          sections: sections.map(({ label, points }) => ({
            label,
            ...(points === undefined ? {} : { points }),
          })),
        }),
    ...(trend === undefined ? {} : { trend: { name: trend.name, points: someOf(trend.points) } }),
  };
}

function tableFigures(
  component: DataComponent,
  highlight: readonly RuleAt<number>[],
  result: DatasetResult,
): Figures {
  const [first] = boundOf(component).shown(result.columns);
  const named = result.columns.find(({ name }) => name === first);
  const found = result.current.rows.flatMap((row, index) => {
    const { row: color, cells } = highlightOf(highlight, row);
    if (color === undefined && Object.keys(cells).length === 0) {
      return [];
    }
    return {
      row: index + 1,
      ...(named === undefined ? {} : { label: formatCell(row[named.name], named) }),
      ...(color === undefined ? {} : { color }),
      ...(Object.keys(cells).length === 0 ? {} : { cells: { ...cells } }),
    };
  });
  return { highlighted: found.length, highlights: found.slice(0, MOST_HIGHLIGHTS) };
}

/**
 * What the page works out over a chart's or a table's rows. Without `detail`, only what a chart
 * draws from other data, and what it says it left out, such as a trendline its points don't have.
 */
export function figuresOf(
  component: DataComponent,
  result: DatasetResult,
  dataset: Dataset | undefined,
  asked: Asked,
): Figures {
  const { detail, levels } = asked;
  if (scatter.is(component)) {
    return scatterFigures(component, result, detail, levels);
  }
  if (series.is(component)) {
    return seriesFigures(component, result, dataset, asked);
  }
  return detail && table.is(component) && levels.highlight !== undefined
    ? tableFigures(component, levels.highlight, result)
    : {};
}
