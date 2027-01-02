// Native OOXML charts and tables for PowerPoint (.pptx) export, from the same rows, series, names,
// colors and formats the page draws a component with (apps/charts/).
import {
  datasetGrouping,
  formatCell,
  formatsOf,
  columnLabel,
  numberFormatOf,
  percentStackProblem,
  settledLevels,
  styleOf,
  withLabels,
  type AxisEnds,
  type Column,
  type Dataset,
  type DatasetResult,
  type NumberFormat,
  type SlideBox,
  type SlideComponent,
  type SlideResults,
} from "@dipper/contracts";
import { referenceMarks } from "../charts/reference-lines.ts";
import { scatterData } from "../charts/scatter.ts";
import { chartData, measuresOf, type ChartData, type ChartSeries } from "../charts/series.ts";
import { stackOf } from "../charts/stack.ts";
import type { SlotMap } from "../../theme/result.ts";
import { EMU_PER_PX, xfrmXml, xmlEscape, type PptxPalette } from "./scaffold.ts";

/** An element with its place on the slide. */
export interface PlacedElement {
  readonly id: string;
  readonly at: SlideBox;
}

type Drawable = Exclude<SlideComponent, { readonly type: "kpi" }>;
type Row = Readonly<Record<string, unknown>>;

/** What a component on a slide is drawn with. */
export interface ChartReads {
  readonly result: DatasetResult;
  readonly results: SlideResults;
  readonly dataset: Dataset | undefined;
  /** The workspace's fixed colors for a dimension's values (colors.yaml). */
  readonly slotMap: SlotMap;
}

interface PlotSeries {
  readonly key: string;
  readonly label: string;
  /** Six hex digits. */
  readonly color: string;
  readonly kind: "line" | "area" | "bar" | "points";
  readonly dash?: "dash" | "sysDot" | undefined;
  readonly secondary?: boolean | undefined;
  /** A reference line holds one value all along, and draws no points. */
  readonly level?: number | undefined;
}

/** A chart as PowerPoint draws it: rows of labelled points, its series, and its axes. */
export interface PlotSpec {
  readonly title: string | undefined;
  readonly rows: readonly Row[];
  readonly series: readonly PlotSeries[];
  readonly grouping: "clustered" | "stacked" | "percentStacked";
  readonly horizontal: boolean;
  readonly format: string;
  readonly secondaryFormat?: string | undefined;
  readonly ends?: AxisEnds | undefined;
  readonly secondaryEnds?: AxisEnds | undefined;
  /** Set on a scatter plot, whose x is a number. */
  readonly x?: { readonly format: string; readonly log: boolean } | undefined;
  readonly logY?: boolean | undefined;
}

/** A PowerPoint number format that writes an axis as the page would. */
function formatCode(column: Column | undefined, set: NumberFormat | undefined): string {
  const { style = styleOf(column?.format), decimals: places = 0, compact = true } = set ?? {};
  const decimals = places === 0 ? "" : `.${"0".repeat(places)}`;
  if (style === "percent") {
    return `0${decimals}%`;
  }
  const money = style === "currency" ? "$" : "";
  return !compact
    ? `${money}#,##0${decimals}`
    : `[>=1000000]${money}0.0,,"M";[>=1000]${money}0.0,"K";${money}#,##0${decimals}`;
}

/** The color a chart gives a series, which it names as a palette variable, as six hex digits. */
function hexOfSlot(color: string, pal: PptxPalette): string {
  const slot = /^var\(--chart-(\d)\)$/.exec(color)?.[1];
  return (slot === undefined ? undefined : pal.series[Number(slot) - 1]) ?? pal.other;
}

const DASHES = { dashed: "dash", dotted: "sysDot" } as const;

const plotted = (
  { key, label, color, stroke, axis }: ChartSeries,
  kind: PlotSeries["kind"],
  pal: PptxPalette,
): PlotSeries => ({
  key,
  label,
  color: hexOfSlot(color, pal),
  kind,
  ...(stroke === undefined ? {} : { dash: DASHES[stroke] }),
  ...(axis === "right" ? { secondary: true } : {}),
});

/** The same series over the comparison period, in the palette's gray. */
const comparisons = (data: ChartData, kind: PlotSeries["kind"], pal: PptxPalette): PlotSeries[] =>
  data.series.flatMap(({ comparisonKey, label, axis }) =>
    comparisonKey === undefined
      ? []
      : [
          {
            key: comparisonKey,
            label: `${label} (comparison)`,
            color: pal.other,
            kind,
            ...(kind === "bar" ? {} : { dash: "dash" as const }),
            ...(axis === "right" ? { secondary: true } : {}),
          },
        ],
  );

const levelsIn = (component: SlideComponent, results: SlideResults) =>
  settledLevels({ ...component, id: "chart" }, (name) => {
    const rows = results[name]?.current.rows;
    return rows === undefined ? undefined : { rows };
  });

type SeriesChart = Exclude<Drawable, { readonly type: "combo" | "scatter" | "table" }>;

function seriesKind(type: SeriesChart["type"]): "line" | "area" | "bar" {
  if (type === "line") {
    return "line";
  }
  return type.endsWith("area") ? "area" : "bar";
}

/**
 * The chart as its page draws it. One whose series don't add up isn't stacked, but drawn as bars
 * side by side or as lines, and one with a value below zero shows no shares of a total.
 */
function drawnAs(
  { type, percent }: SeriesChart,
  { series, rows }: ChartData,
): Pick<PlotSpec, "grouping"> & Pick<PlotSeries, "kind"> {
  if (type !== "stacked_bar" && type !== "stacked_area") {
    return { kind: seriesKind(type), grouping: "clustered" };
  }
  if (!stackOf(series).stacked) {
    return { kind: type === "stacked_area" ? "line" : "bar", grouping: "clustered" };
  }
  const shares =
    percent === true &&
    percentStackProblem(
      rows,
      series.map(({ key }) => key),
    ) === undefined;
  return { kind: seriesKind(type), grouping: shares ? "percentStacked" : "stacked" };
}

/** A chart's reference lines, each drawn as a series that holds one value all along. */
function levelSeries(
  lines: Parameters<typeof referenceMarks>[0],
  data: ChartData,
  {
    grouping,
    horizontal,
    truncated,
  }: Pick<PlotSpec, "grouping" | "horizontal"> & { readonly truncated: boolean },
  pal: PptxPalette,
): PlotSeries[] {
  if (horizontal || grouping === "percentStacked") {
    return [];
  }
  const stacked = grouping === "stacked";
  return referenceMarks(lines, data, { truncated, stacked }).map(({ text, value }, at) => ({
    key: `level${String(at)}`,
    label: text,
    color: pal.muted,
    kind: "line" as const,
    dash: "dash" as const,
    level: value,
  }));
}

function rightFormat(series: readonly ChartSeries[]): Pick<PlotSpec, "secondaryFormat"> {
  const right = series.find(({ axis }) => axis === "right");
  return right === undefined ? {} : { secondaryFormat: formatCode(right.column, right.format) };
}

function seriesPlot(
  component: SeriesChart,
  { result, results, dataset, slotMap }: ChartReads,
  pal: PptxPalette,
): PlotSpec | null {
  const grouping = dataset === undefined ? undefined : datasetGrouping(dataset);
  const data = chartData(component, result, slotMap, grouping);
  if (data === null) {
    return null;
  }
  const { kind, grouping: stack } = drawnAs(component, data);
  const horizontal = kind === "bar" && component.horizontal === true;
  const percent = stack === "percentStacked";
  const levels = levelsIn(component, results);
  const drawn = { grouping: stack, horizontal, truncated: result.current.truncated };
  const [first] = data.series;
  return {
    title: component.title ?? titleOfMeasures(component.y, result, component.labels),
    rows: data.rows,
    series: [
      ...data.series.map((each) => plotted(each, kind, pal)),
      ...(stack === "clustered" ? comparisons(data, kind, pal) : []),
      ...levelSeries(levels.reference_lines, data, drawn, pal),
    ],
    grouping: stack,
    horizontal,
    format: percent ? "0%" : formatCode(first?.column, first?.format),
    ends: percent ? undefined : levels.y_axis,
    ...rightFormat(data.series),
    secondaryEnds: levels.right_axis,
  };
}

function comboPlot(
  component: Extract<Drawable, { readonly type: "combo" }>,
  { result, results, dataset, slotMap }: ChartReads,
  pal: PptxPalette,
): PlotSpec | null {
  const grouping = dataset === undefined ? undefined : datasetGrouping(dataset);
  const y = [...component.bars, ...component.lines];
  const data = chartData({ ...component, y }, { ...result, comparison: null }, slotMap, grouping);
  if (data === null || data.series.some(({ splitValue }) => splitValue !== undefined)) {
    return null;
  }
  const isBar = ({ column }: ChartSeries): boolean => component.bars.includes(column.name);
  const bar = data.series.find(isBar);
  const line = data.series.find((each) => !isBar(each));
  const levels = levelsIn(component, results);
  return {
    title: component.title ?? titleOfMeasures(y, result, component.labels),
    rows: data.rows,
    series: data.series.map((each) =>
      isBar(each) ? plotted(each, "bar", pal) : { ...plotted(each, "line", pal), secondary: true },
    ),
    grouping: "clustered",
    horizontal: false,
    format: formatCode(bar?.column, bar?.format),
    secondaryFormat: formatCode(line?.column, line?.format),
    ends: levels.y_axis,
    secondaryEnds: levels.right_axis,
  };
}

function scatterPlot(
  component: Extract<Drawable, { readonly type: "scatter" }>,
  { result, slotMap }: ChartReads,
  pal: PptxPalette,
): PlotSpec | null {
  const data = scatterData(component, result, slotMap);
  return data === null
    ? null
    : {
        title: component.title ?? `${columnLabel(data.y.column)} by ${columnLabel(data.x.column)}`,
        rows: data.rows,
        series: data.groups.map(({ key, label, color }) => ({
          key,
          label,
          color: hexOfSlot(color, pal),
          kind: "points",
        })),
        grouping: "clustered",
        horizontal: false,
        format: formatCode(data.y.column, data.y.format),
        x: { format: formatCode(data.x.column, data.x.format), log: data.logX === true },
        logY: data.logY,
      };
}

const titleOfMeasures = (
  names: readonly string[],
  result: DatasetResult,
  labels: Readonly<Record<string, string>> | undefined,
): string =>
  measuresOf({ y: names }, withLabels(result.columns, labels)).map(columnLabel).join(" and ");

/** The chart as PowerPoint draws it. Null for a table, and a chart too large to draw as one. */
export function plotOf(component: Drawable, reads: ChartReads, pal: PptxPalette): PlotSpec | null {
  if (component.type === "combo") {
    return comboPlot(component, reads, pal);
  }
  if (component.type === "scatter") {
    return scatterPlot(component, reads, pal);
  }
  return component.type === "table" ? null : seriesPlot(component, reads, pal);
}

const numberAt = (row: Row, key: string): string | undefined => {
  const value = row[key];
  return typeof value === "number" && Number.isFinite(value) ? String(value) : undefined;
};

/** A series' points. A missing value has none, so the chart leaves a gap as the page does. */
function numbersXml(rows: readonly Row[], value: (row: Row) => string | undefined): string {
  const points = rows.flatMap((row, index) => {
    const text = value(row);
    return text === undefined ? [] : [`<c:pt idx="${String(index)}"><c:v>${text}</c:v></c:pt>`];
  });
  return `<c:numLit><c:formatCode>General</c:formatCode><c:ptCount val="${String(rows.length)}"/>${points.join("")}</c:numLit>`;
}

const labelsXml = (rows: readonly Row[]): string =>
  `<c:strLit><c:ptCount val="${String(rows.length)}"/>${rows
    .map(
      (row, index) =>
        `<c:pt idx="${String(index)}"><c:v>${xmlEscape(typeof row["label"] === "string" ? row["label"] : "")}</c:v></c:pt>`,
    )
    .join("")}</c:strLit>`;

const solid = (color: string): string => `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>`;

function styleXml({ kind, color, dash, level }: PlotSeries): string {
  if (kind === "points") {
    return `<c:spPr><a:ln w="19050"><a:noFill/></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="7"/><c:spPr>${solid(color)}<a:ln><a:noFill/></a:ln></c:spPr></c:marker>`;
  }
  if (kind === "line") {
    const style = dash === undefined ? "" : `<a:prstDash val="${dash}"/>`;
    const width = level === undefined ? "28575" : "12700";
    return `<c:spPr><a:ln w="${width}" cap="rnd">${solid(color)}${style}</a:ln></c:spPr><c:marker><c:symbol val="none"/></c:marker>`;
  }
  if (kind === "area") {
    return `<c:spPr><a:solidFill><a:srgbClr val="${color}"><a:alpha val="55000"/></a:srgbClr></a:solidFill><a:ln w="25400">${solid(color)}</a:ln></c:spPr>`;
  }
  return `<c:spPr>${solid(color)}<a:ln><a:noFill/></a:ln></c:spPr><c:invertIfNegative val="0"/>`;
}

function seriesXml(series: PlotSeries, index: number, { rows, x }: PlotSpec): string {
  const { key, label, level, kind } = series;
  const value = (row: Row): string | undefined =>
    level === undefined ? numberAt(row, key) : String(level);
  const head = `<c:ser><c:idx val="${String(index)}"/><c:order val="${String(index)}"/><c:tx><c:v>${xmlEscape(label)}</c:v></c:tx>${styleXml(series)}`;
  if (x !== undefined) {
    // A row belongs to one group, so each group's series holds its own points alone.
    const own = rows.filter((row) => numberAt(row, key) !== undefined);
    return `${head}<c:xVal>${numbersXml(own, (row) => numberAt(row, "x"))}</c:xVal><c:yVal>${numbersXml(own, value)}</c:yVal><c:smooth val="0"/></c:ser>`;
  }
  const smooth = kind === "line" ? `<c:smooth val="0"/>` : "";
  return `${head}<c:cat>${labelsXml(rows)}</c:cat><c:val>${numbersXml(rows, value)}</c:val>${smooth}</c:ser>`;
}

const AXES = { primary: ["1001", "1002"], secondary: ["1003", "1004"] } as const;

/** One plot for each kind of series on each axis, since PowerPoint draws one kind at a time. */
function plotsXml(spec: PlotSpec): string {
  const indexed = spec.series.map((series, index) => ({ series, index }));
  const part = (kind: PlotSeries["kind"], secondary: boolean): string => {
    const own = indexed.filter(
      ({ series }) => series.kind === kind && (series.secondary === true) === secondary,
    );
    if (own.length === 0) {
      return "";
    }
    const body = own.map(({ series, index }) => seriesXml(series, index, spec)).join("");
    const axes = AXES[secondary ? "secondary" : "primary"]
      .map((id) => `<c:axId val="${id}"/>`)
      .join("");
    const colors = `<c:varyColors val="0"/>`;
    if (kind === "points") {
      return `<c:scatterChart><c:scatterStyle val="lineMarker"/>${colors}${body}${axes}</c:scatterChart>`;
    }
    if (kind === "bar") {
      const overlap = spec.grouping === "clustered" ? "" : `<c:overlap val="100"/>`;
      return `<c:barChart><c:barDir val="${spec.horizontal ? "bar" : "col"}"/><c:grouping val="${spec.grouping}"/>${colors}${body}<c:gapWidth val="80"/>${overlap}${axes}</c:barChart>`;
    }
    const grouping = kind === "line" || spec.grouping === "clustered" ? "standard" : spec.grouping;
    return kind === "area"
      ? `<c:areaChart><c:grouping val="${grouping}"/>${colors}${body}${axes}</c:areaChart>`
      : `<c:lineChart><c:grouping val="${grouping}"/>${colors}${body}<c:marker val="1"/>${axes}</c:lineChart>`;
  };
  return [false, true]
    .flatMap((secondary) =>
      (["area", "bar", "line", "points"] as const).map((kind) => part(kind, secondary)),
    )
    .join("");
}

function axisTextPr(colorHex: string, font: string, sizeHundredths: number): string {
  return `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${String(sizeHundredths)}"><a:solidFill><a:srgbClr val="${colorHex}"/></a:solidFill><a:latin typeface="${xmlEscape(font)}"/></a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>`;
}

interface AxisSpec {
  readonly id: string;
  readonly crosses: string;
  readonly position: "b" | "l" | "r";
  readonly format?: string | undefined;
  readonly ends?: AxisEnds | undefined;
  readonly log?: boolean | undefined;
  readonly grid?: boolean | undefined;
  readonly hidden?: boolean | undefined;
  /** Whether it runs from the top down, as a horizontal chart's names do. */
  readonly down?: boolean | undefined;
  /** Whether it crosses the other axis at its far end, as the right axis does. */
  readonly far?: boolean | undefined;
}

const endXml = (tag: "max" | "min", end: unknown): string =>
  typeof end === "number" ? `<c:${tag} val="${String(end)}"/>` : "";

const scalingXml = ({ log, ends, down }: AxisSpec): string =>
  `<c:scaling>${log === true ? `<c:logBase val="10"/>` : ""}<c:orientation val="${down === true ? "maxMin" : "minMax"}"/>${endXml("max", ends?.max)}${endXml("min", ends?.min)}</c:scaling>`;

/** The end of an axis, which differs between one of names and one of numbers. */
function axisTailXml(tag: "catAx" | "valAx", { position, log }: AxisSpec): string {
  if (tag === "catAx") {
    return `<c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/>`;
  }
  // Only a scatter plot's axes say whether they are log scales, and its points sit on the ticks.
  const between = position === "b" || log !== undefined ? "midCat" : "between";
  return `<c:crossBetween val="${between}"/>`;
}

function axisXml(tag: "catAx" | "valAx", axis: AxisSpec, pal: PptxPalette): string {
  const line = `<a:ln w="9525">${solid(pal.grid)}</a:ln>`;
  const grid =
    axis.grid === true ? `<c:majorGridlines><c:spPr>${line}</c:spPr></c:majorGridlines>` : "";
  const format =
    axis.format === undefined
      ? ""
      : `<c:numFmt formatCode="${xmlEscape(axis.format)}" sourceLinked="0"/>`;
  const edge = tag === "catAx" ? line : "<a:ln><a:noFill/></a:ln>";
  return [
    `<c:${tag}><c:axId val="${axis.id}"/>${scalingXml(axis)}`,
    `<c:delete val="${axis.hidden === true ? "1" : "0"}"/><c:axPos val="${axis.position}"/>${grid}${format}`,
    `<c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="${tag === "catAx" ? "low" : "nextTo"}"/>`,
    `<c:spPr><a:noFill/>${edge}</c:spPr>${axisTextPr(pal.muted, pal.numberFont, 1000)}`,
    `<c:crossAx val="${axis.crosses}"/><c:crosses val="${axis.far === true ? "max" : "autoZero"}"/>${axisTailXml(tag, axis)}</c:${tag}>`,
  ].join("");
}

function axesXml(spec: PlotSpec, pal: PptxPalette): string {
  const [x, y] = AXES.primary;
  const value = { id: y, crosses: x, format: spec.format, ends: spec.ends, grid: true };
  if (spec.x !== undefined) {
    return [
      axisXml("valAx", { id: x, crosses: y, position: "b", ...spec.x }, pal),
      axisXml("valAx", { ...value, position: "l", log: spec.logY === true }, pal),
    ].join("");
  }
  const names = { id: x, crosses: y };
  // PowerPoint puts a horizontal chart's first name at the bottom, and the page at the top. Turned
  // around, the names end at the bottom, which is where the values' labels then go.
  const main = spec.horizontal
    ? [
        axisXml("catAx", { ...names, position: "l", down: true }, pal),
        axisXml("valAx", { ...value, position: "b", far: true }, pal),
      ]
    : [
        axisXml("catAx", { ...names, position: "b" }, pal),
        axisXml("valAx", { ...value, position: "l" }, pal),
      ];
  if (!spec.series.some(({ secondary }) => secondary === true)) {
    return main.join("");
  }
  const [x2, y2] = AXES.secondary;
  return [
    ...main,
    axisXml("catAx", { id: x2, crosses: y2, position: "b", hidden: true }, pal),
    axisXml(
      "valAx",
      {
        id: y2,
        crosses: x2,
        position: "r",
        format: spec.secondaryFormat,
        ends: spec.secondaryEnds,
        far: true,
      },
      pal,
    ),
  ].join("");
}

/** Builds a native editable OOXML chart part (ppt/charts/chartN.xml). */
export function buildChartPartXml(spec: PlotSpec, pal: PptxPalette): string {
  const title =
    spec.title === undefined
      ? `<c:autoTitleDeleted val="1"/>`
      : `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="1400" b="1">${solid(pal.ink)}<a:latin typeface="${xmlEscape(pal.titleFont)}"/></a:rPr><a:t>${xmlEscape(spec.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>`;
  const legend =
    spec.series.length < 2
      ? ""
      : `<c:legend><c:legendPos val="b"/><c:overlay val="0"/>${axisTextPr(pal.muted, pal.bodyFont, 1000)}</c:legend>`;
  return [
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`,
    `<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`,
    `<c:date1904 val="0"/><c:lang val="en-US"/><c:roundedCorners val="0"/><c:chart>${title}<c:plotArea><c:layout/>`,
    plotsXml(spec),
    axesXml(spec, pal),
    `<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr></c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>`,
    `<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr></c:chartSpace>`,
  ].join("");
}

/** A chart or a table in its place on a slide. */
function graphicFrameXml(
  shapeId: number,
  { id, at }: PlacedElement,
  kind: "chart" | "table",
  content: string,
): string {
  return [
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${String(shapeId)}" name="${xmlEscape(id)}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>`,
    `${xfrmXml("p", at)}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/${kind}">`,
    `${content}</a:graphicData></a:graphic></p:graphicFrame>`,
  ].join("");
}

/** Builds a slide graphicFrame referencing a chart relationship ID. */
export const buildChartFrameXml = (
  shapeId: number,
  element: PlacedElement,
  relId: string,
): string =>
  graphicFrameXml(
    shapeId,
    element,
    "chart",
    `<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="${relId}"/>`,
  );

function tableCellXml(
  text: string,
  bold: boolean,
  fillHex: string | undefined,
  align: "l" | "r",
  pal: PptxPalette,
): string {
  const fill =
    fillHex === undefined
      ? `<a:noFill/>`
      : `<a:solidFill><a:srgbClr val="${fillHex}"/></a:solidFill>`;
  const borders = `<a:lnL><a:noFill/></a:lnL><a:lnR><a:noFill/></a:lnR><a:lnT><a:noFill/></a:lnT><a:lnB w="9525"><a:solidFill><a:srgbClr val="${pal.border}"/></a:solidFill></a:lnB>`;
  return [
    `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr algn="${align}"/><a:r>`,
    `<a:rPr lang="en-US" sz="1200" b="${bold ? "1" : "0"}"><a:solidFill><a:srgbClr val="${pal.ink}"/></a:solidFill><a:latin typeface="${xmlEscape(pal.numberFont)}"/></a:rPr>`,
    `<a:t>${xmlEscape(text)}</a:t></a:r></a:p></a:txBody>`,
    `<a:tcPr marL="114300" marR="114300" marT="76200" marB="76200" anchor="ctr">${borders}${fill}</a:tcPr></a:tc>`,
  ].join("");
}

/** The most rows a slide's table shows, since a slide can't scroll. */
const TABLE_ROWS = 20;
const ROW_PX = 40;

/** Builds a native editable PowerPoint table, its cells written as the page writes them. */
export function buildTableFrameXml(
  shapeId: number,
  element: PlacedElement,
  component: Drawable,
  result: DatasetResult,
  pal: PptxPalette,
): string {
  const all = withLabels(result.columns, component.labels);
  const named = component.type === "table" ? component.columns : undefined;
  const columns = named?.flatMap((name) => all.find((column) => column.name === name) ?? []) ?? all;
  const formats = component.type === "table" ? component : formatsOf({ ...component, id: "" });
  const fits = Math.max(1, Math.min(TABLE_ROWS, Math.floor(element.at.h / ROW_PX) - 1));
  const rows = result.current.rows.slice(0, fits);
  const cx = Math.round(element.at.w * EMU_PER_PX);
  const cy = Math.round(element.at.h * EMU_PER_PX);
  const colW = Math.max(100000, Math.round(cx / Math.max(1, columns.length)));
  const rowH = Math.round(Math.min(ROW_PX * 1.5 * EMU_PER_PX, cy / (rows.length + 1)));
  const sideOf = (column: Column): "l" | "r" => (column.type === "number" ? "r" : "l");
  const rowXml = (cells: readonly string[]): string =>
    `<a:tr h="${String(rowH)}">${cells.join("")}</a:tr>`;
  const header = columns.map((column) =>
    tableCellXml(columnLabel(column), true, pal.surface, sideOf(column), pal),
  );
  const body = rows.map((row) =>
    columns.map((column) =>
      tableCellXml(
        formatCell(row[column.name], column, numberFormatOf(formats, column.name)),
        false,
        undefined,
        sideOf(column),
        pal,
      ),
    ),
  );
  return graphicFrameXml(
    shapeId,
    element,
    "table",
    `<a:tbl><a:tblPr firstRow="1"/><a:tblGrid>${columns.map(() => `<a:gridCol w="${String(colW)}"/>`).join("")}</a:tblGrid>${[header, ...body].map(rowXml).join("")}</a:tbl>`,
  );
}
