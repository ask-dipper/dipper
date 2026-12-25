// A chart's layers as it draws them (concept/apps.md#chart-layers): each one's values beside the
// chart's own on the same x, the rows a forecast adds past the chart's last date, and the dates it
// marks. The page and app.check draw the same ones.
import {
  columnLabel,
  formatCell,
  isUngoverned,
  namedColumn,
  type App,
  type Column,
  type DatasetResult,
  type Layer,
  type SeriesComponent,
} from "@dipper/contracts";
import { themeColor } from "./reference-lines.ts";
import type { ChartData, ChartLayer, ChartSeries, LayerMarker } from "./series.ts";

type Row = DatasetResult["current"]["rows"][number];

/** The suffixes of the keys that hold a band's two edges in each chart row. */
export const LOW = "_low";
export const HIGH = "_high";

/** The most dates one layer marks. */
const MOST_MARKERS = 100;

/** A layer's dataset as it stands: read, or why there is none. */
export type LayerRead = Pick<DatasetResult, "columns" | "current"> | { readonly problem: string };

/** A layer with its data, once that has been read. */
export interface LoadedLayer {
  readonly layer: Layer;
  readonly ungoverned: boolean;
  readonly read: LayerRead;
}

/** The chart's layers whose data `readOf` has. Those still on their way are left out. */
export function loadedLayers(
  { layers = [], dataset: own }: SeriesComponent,
  datasets: App["datasets"] = {},
  readOf: (dataset: string) => LayerRead | undefined,
): LoadedLayer[] {
  return layers.flatMap((layer) => {
    const dataset = layer.dataset ?? own;
    const read = readOf(dataset);
    return read === undefined ? [] : [{ layer, ungoverned: isUngoverned(datasets, dataset), read }];
  });
}

/** What each layer adds: its values by the raw x they are at, its marks, or why it adds none. */
interface Placed {
  readonly drawn?: ChartLayer;
  readonly values: ReadonlyMap<string, Record<string, unknown>>;
  readonly gaps: readonly string[];
}

const nothing = (gap: string): Placed => ({ values: new Map(), gaps: [gap] });

/** The layer's column that lines up with the chart's x. */
function xOf(columns: readonly Column[], layer: Layer, x: Column): Column | undefined {
  if (layer.x !== undefined) {
    return namedColumn(columns, layer.x);
  }
  return (
    namedColumn(columns, x.name) ??
    columns.find(({ type }) => (x.type === "time" ? type === "time" : type !== "number"))
  );
}

/** The columns the layer draws, or a sentence on the first it doesn't have or can't draw. */
function columnsOf(columns: readonly Column[], { line, band, markers }: Layer) {
  const numbers = [line, band?.low, band?.high].filter((name) => name !== undefined);
  const found = new Map<string, Column>();
  for (const name of [...numbers, ...(markers === undefined ? [] : [markers])]) {
    const column = namedColumn(columns, name);
    if (column === undefined) {
      const has = columns.map((each) => each.name).join(", ");
      return `its data has no ${name}. Its columns are: ${has}.`;
    }
    if (name !== markers && column.type !== "number") {
      return `${columnLabel(column)} isn't a number.`;
    }
    found.set(name, column);
  }
  return found;
}

/** Each x's row, or undefined when an x has several, which one line can't draw. */
function byX(rows: readonly Row[], x: string): Map<string, Row> | undefined {
  const found = new Map<string, Row>();
  for (const row of rows) {
    const at = String(row[x] ?? "");
    if (found.has(at)) {
      return undefined;
    }
    found.set(at, row);
  }
  return found;
}

/** The line's and the band's values at each x, under the layer's keys. */
function valuesOf(
  rows: readonly Row[],
  { layer, key, at }: { layer: Layer; key: string; at: string },
  columns: ReadonlyMap<string, Column>,
): Map<string, Record<string, unknown>> | undefined {
  const fields = [
    [key, layer.line],
    [`${key}${LOW}`, layer.band?.low],
    [`${key}${HIGH}`, layer.band?.high],
  ].flatMap(([into, name]) => {
    const column = name === undefined ? undefined : columns.get(name);
    return column === undefined || into === undefined ? [] : [{ into, from: column.name }];
  });
  if (fields.length === 0) {
    return new Map();
  }
  const found = byX(rows, at);
  return (
    found &&
    new Map(
      [...found].map(([x, row]) => [
        x,
        Object.fromEntries(fields.map(({ into, from }) => [into, row[from] ?? null])),
      ]),
    )
  );
}

function markersOf(rows: readonly Row[], at: string, text: Column | undefined): LayerMarker[] {
  return text === undefined
    ? []
    : rows.flatMap((row) => {
        const day = row[at];
        return typeof day === "string"
          ? [{ day: day.slice(0, 10), text: formatCell(row[text.name], text) }]
          : [];
      });
}

/** The layer's own color, or the chart's one series', so a forecast reads as more of it. */
const colorOf = ({ color }: Layer, series: readonly ChartSeries[]): string =>
  (color === undefined && series.length === 1 ? series[0]?.color : undefined) ??
  themeColor(color ?? "neutral");

/** What the layer's numbers are written as: its own format, or its chart's when it has none. */
function writtenAs(
  column: Column | undefined,
  first: ChartSeries,
): Pick<ChartLayer, "column" | "format"> {
  if (column?.format !== undefined) {
    return { column };
  }
  return { column: first.column, ...(first.format === undefined ? {} : { format: first.format }) };
}

/** What a layer is drawn from: its rows, the column its x is in, and the columns it draws. */
interface Source {
  readonly rows: readonly Row[];
  readonly at: Column;
  readonly columns: ReadonlyMap<string, Column>;
  readonly first: ChartSeries;
}

/** What the layer is drawn from, or why it can't be drawn on this chart. */
function sourceOf({ layer, read }: LoadedLayer, data: ChartData): Source | string {
  const x = data.buckets?.x;
  const [first] = data.series;
  if ("problem" in read) {
    return read.problem;
  }
  if (x === undefined || first === undefined) {
    return "the chart has no x to line it up with.";
  }
  if (layer.markers !== undefined && !data.time) {
    return "markers need a chart over time.";
  }
  const at = xOf(read.columns, layer, x);
  if (at === undefined) {
    return "its data has no column to line up with the chart's x.";
  }
  const columns = columnsOf(read.columns, layer);
  return typeof columns === "string" ? columns : { rows: read.current.rows, at, columns, first };
}

function placed(loaded: LoadedLayer, index: number, data: ChartData): Placed {
  const { layer, ungoverned } = loaded;
  const { label, line, band, markers } = layer;
  const source = sourceOf(loaded, data);
  if (typeof source === "string") {
    return nothing(`${label} isn't drawn: ${source}`);
  }
  const { rows, at, columns, first } = source;
  const key = `layer${String(index)}`;
  const values = valuesOf(rows, { layer, key, at: at.name }, columns);
  if (values === undefined) {
    return nothing(`${label} isn't drawn: it has several rows for one ${columnLabel(at)}.`);
  }
  const marked = markersOf(rows, at.name, columns.get(markers ?? ""));
  return {
    drawn: {
      ...{ key, label, ungoverned, color: colorOf(layer, data.series) },
      ...writtenAs(columns.get(line ?? band?.low ?? ""), first),
      line: line !== undefined,
      band: band !== undefined,
      markers: marked.slice(0, MOST_MARKERS),
    },
    values,
    gaps:
      marked.length > MOST_MARKERS
        ? [`${label} marks its first ${String(MOST_MARKERS)} dates only.`]
        : [],
  };
}

/** Each layer's x that isn't one of the chart's: a later date, which the chart adds, or one it can't place. */
function strays(values: Placed["values"], own: ReadonlySet<string>, data: ChartData) {
  const others = [...values.keys()].filter((x) => x !== "" && !own.has(x));
  if (!data.time) {
    return { later: [], between: others.length };
  }
  const dates = [...own].toSorted();
  const [first = ""] = dates;
  const last = dates.at(-1) ?? "";
  return {
    later: others.filter((x) => x > last),
    between: others.filter((x) => x > first && x < last).length,
  };
}

function missed({ drawn, values }: Placed, own: ReadonlySet<string>, data: ChartData): string[] {
  if (drawn === undefined || values.size === 0) {
    return [];
  }
  const { later, between } = strays(values, own, data);
  if (later.length === 0 && ![...values.keys()].some((x) => own.has(x))) {
    return [`${drawn.label} has no values at this chart's ${data.time ? "dates" : "categories"}.`];
  }
  return between === 0
    ? []
    : [
        `${String(between)} of ${drawn.label}'s rows aren't at one of this chart's ${data.time ? "dates" : "categories"}, so they aren't drawn.`,
      ];
}

/**
 * The chart's data with its layers: their values in its rows, and a row for each date they hold
 * past its last. A layer never adds a date before the chart's first or between two of its own, so
 * the chart keeps the dates its page asks for.
 */
export function withLayers(
  data: ChartData | null,
  layers: readonly LoadedLayer[],
): ChartData | null {
  const { buckets, rows } = data ?? {};
  if (data === null || layers.length === 0 || rows === undefined || rows.length === 0) {
    return data;
  }
  const all = layers.map((layer, index) => placed(layer, index, data));
  const xs = (buckets?.current ?? []).map(([x]) => String(x ?? ""));
  const own = new Set(xs);
  const later = [
    ...new Set(all.flatMap(({ values }) => strays(values, own, data).later)),
  ].toSorted();
  const x = buckets?.x;
  const valuesAt = (at: string | undefined): Record<string, unknown> =>
    Object.fromEntries(all.flatMap(({ values }) => Object.entries(values.get(at ?? "") ?? {})));
  return {
    ...data,
    rows: [
      ...rows.map((row, index) => ({ ...row, ...valuesAt(xs[index]) })),
      ...later.map((at) => ({
        date: new Date(at),
        label: x === undefined ? "" : formatCell(at, x),
        ...valuesAt(at),
      })),
    ],
    layers: all.flatMap(({ drawn }) => drawn ?? []),
    gaps: all.flatMap((each) => [...each.gaps, ...missed(each, own, data)]),
  };
}
