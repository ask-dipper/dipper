// Native OOXML chart and table XML builders for PowerPoint (.pptx) export.
import type { ChartElement, TableElement } from "./slides.ts";
import { EMU_PER_PX, xmlEscape, type PptxPalette } from "./slides-pptx-scaffold.ts";

export interface PptxDataset {
  readonly columns: readonly string[];
  readonly rows: readonly Readonly<Record<string, string | number>>[];
}

const SERIES_LIGHT = ["337AD4", "D9574F", "0C736A", "DB640E", "7B5BCD", "545B69"];
const SERIES_DARK = ["38BDF8", "F87171", "34D399", "FBBF24", "A78BFA", "94A3B8"];

function seriesPointsXml(
  rows: readonly Readonly<Record<string, string | number>>[],
  key: string,
  numeric: boolean,
): string {
  return rows
    .map((row, idx) => {
      const raw = row[key];
      const val = numeric
        ? String(Number.isFinite(Number(raw)) ? Number(raw) : 0)
        : xmlEscape(String(raw ?? ""));
      return `<c:pt idx="${String(idx)}"><c:v>${val}</c:v></c:pt>`;
    })
    .join("");
}

function seriesColorsOf(pal: PptxPalette): readonly string[] {
  const base = pal.isDark ? SERIES_DARK : SERIES_LIGHT;
  return [pal.accent, ...base.filter((c) => c !== pal.accent)];
}

function seriesStyleXml(chartType: ChartElement["chartType"], color: string, idx: number): string {
  if (chartType === "line") {
    return `<c:spPr><a:ln w="28575" cap="rnd"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="5"/><c:spPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr></c:marker>`;
  }
  if (chartType === "area") {
    const alpha = idx === 0 ? "55000" : "28000";
    return `<c:spPr><a:solidFill><a:srgbClr val="${color}"><a:alpha val="${alpha}"/></a:srgbClr></a:solidFill><a:ln w="25400"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></a:ln></c:spPr>`;
  }
  return `<c:spPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr>`;
}

function chartSeriesXml(
  element: ChartElement,
  rows: readonly Readonly<Record<string, string | number>>[],
  xKey: string,
  pal: PptxPalette,
): string {
  const palette = seriesColorsOf(pal);
  const catPts = seriesPointsXml(rows, xKey, false);
  const count = String(rows.length);
  const isLine = element.chartType === "line";
  const isBar = element.chartType === "bar" || element.chartType === "stacked_bar";
  return element.y
    .map((yKey, idx) => {
      const color = palette[idx % palette.length] ?? "337AD4";
      const valPts = seriesPointsXml(rows, yKey, true);
      const spPr = seriesStyleXml(element.chartType, color, idx);
      const invert = isBar ? `<c:invertIfNegative val="0"/>` : "";
      const smooth = isLine ? `<c:smooth val="0"/>` : "";
      return [
        `<c:ser><c:idx val="${String(idx)}"/><c:order val="${String(idx)}"/>`,
        `<c:tx><c:v>${xmlEscape(yKey)}</c:v></c:tx>${spPr}${invert}`,
        `<c:cat><c:strLit><c:ptCount val="${count}"/>${catPts}</c:strLit></c:cat>`,
        `<c:val><c:numLit><c:formatCode>General</c:formatCode><c:ptCount val="${count}"/>${valPts}</c:numLit></c:val>${smooth}</c:ser>`,
      ].join("");
    })
    .join("");
}

function plotKindXml(element: ChartElement, seriesXml: string): string {
  const axes = `<c:axId val="1001"/><c:axId val="1002"/>`;
  if (element.chartType === "bar" || element.chartType === "stacked_bar") {
    const stacked = element.chartType === "stacked_bar";
    const grouping = stacked ? "stacked" : "clustered";
    const overlap = stacked ? `<c:overlap val="100"/>` : "";
    return `<c:barChart><c:barDir val="col"/><c:grouping val="${grouping}"/><c:varyColors val="0"/>${seriesXml}<c:gapWidth val="80"/>${overlap}${axes}</c:barChart>`;
  }
  if (element.chartType === "area") {
    return `<c:areaChart><c:grouping val="standard"/><c:varyColors val="0"/>${seriesXml}${axes}</c:areaChart>`;
  }
  return `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${seriesXml}${axes}</c:lineChart>`;
}

function axisTextPr(colorHex: string, font: string, sizeHundredths: number): string {
  return `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${String(sizeHundredths)}"><a:solidFill><a:srgbClr val="${colorHex}"/></a:solidFill><a:latin typeface="${xmlEscape(font)}"/></a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>`;
}

function axesXml(pal: PptxPalette): string {
  const txPr = axisTextPr(pal.muted, pal.bodyFont, 1000);
  const catAx = `<c:catAx><c:axId val="1001"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:noFill/><a:ln w="9525"><a:solidFill><a:srgbClr val="${pal.grid}"/></a:solidFill></a:ln></c:spPr>${txPr}<c:crossAx val="1002"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/></c:catAx>`;
  const valAx = `<c:valAx><c:axId val="1002"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="${pal.grid}"/></a:solidFill></a:ln></c:spPr></c:majorGridlines><c:numFmt formatCode="#,##0" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>${txPr}<c:crossAx val="1001"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>`;
  return `${catAx}${valAx}`;
}

/** Builds a native editable OOXML chart XML part (ppt/charts/chartN.xml). */
export function buildChartPartXml(
  element: ChartElement,
  data: PptxDataset | undefined,
  pal: PptxPalette,
): string {
  const rows = data?.rows ?? [];
  const xKey = element.x ?? data?.columns[0] ?? "x";
  const seriesXml = chartSeriesXml(element, rows, xKey, pal);
  const titleXml =
    element.title === undefined
      ? `<c:autoTitleDeleted val="1"/>`
      : `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="1400" b="1"><a:solidFill><a:srgbClr val="${pal.ink}"/></a:solidFill><a:latin typeface="${xmlEscape(pal.titleFont)}"/></a:rPr><a:t>${xmlEscape(element.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>`;
  const legendXml =
    element.showLegend === false
      ? ""
      : `<c:legend><c:legendPos val="b"/><c:overlay val="0"/>${axisTextPr(pal.muted, pal.bodyFont, 1000)}</c:legend>`;
  return [
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`,
    `<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`,
    `<c:date1904 val="0"/><c:lang val="en-US"/><c:roundedCorners val="0"/><c:chart>${titleXml}<c:plotArea><c:layout/>`,
    plotKindXml(element, seriesXml),
    axesXml(pal),
    `<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr></c:plotArea>${legendXml}<c:plotVisOnly val="1"/><c:dispBlanksAs val="zero"/></c:chart>`,
    `<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr></c:chartSpace>`,
  ].join("");
}

/** Builds a slide graphicFrame referencing a chart relationship ID. */
export function buildChartFrameXml(shapeId: number, element: ChartElement, relId: string): string {
  const x = Math.round(element.at.x * EMU_PER_PX);
  const y = Math.round(element.at.y * EMU_PER_PX);
  const cx = Math.round(element.at.w * EMU_PER_PX);
  const cy = Math.round(element.at.h * EMU_PER_PX);
  return [
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${String(shapeId)}" name="${xmlEscape(element.id)}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>`,
    `<p:xfrm><a:off x="${String(x)}" y="${String(y)}"/><a:ext cx="${String(cx)}" cy="${String(cy)}"/></p:xfrm>`,
    `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">`,
    `<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="${relId}"/>`,
    `</a:graphicData></a:graphic></p:graphicFrame>`,
  ].join("");
}

function isNumericCell(value: string): boolean {
  return /^[-+$€£]?\d[\d,.]*[kKmMbB%]?$/.test(value.trim());
}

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
    `<a:rPr lang="en-US" sz="1200" b="${bold ? "1" : "0"}"><a:solidFill><a:srgbClr val="${pal.ink}"/></a:solidFill><a:latin typeface="${xmlEscape(pal.bodyFont)}"/></a:rPr>`,
    `<a:t>${xmlEscape(text)}</a:t></a:r></a:p></a:txBody>`,
    `<a:tcPr marL="114300" marR="114300" marT="76200" marB="76200" anchor="ctr">${borders}${fill}</a:tcPr></a:tc>`,
  ].join("");
}

/** Builds a native editable PowerPoint table graphicFrame. */
export function buildTableFrameXml(
  shapeId: number,
  element: TableElement,
  data: PptxDataset | undefined,
  pal: PptxPalette,
): string {
  const columns = element.columns ?? data?.columns ?? [];
  const rows = (data?.rows ?? []).slice(0, element.maxRows ?? 8);
  const x = Math.round(element.at.x * EMU_PER_PX);
  const y = Math.round(element.at.y * EMU_PER_PX);
  const cx = Math.round(element.at.w * EMU_PER_PX);
  const cy = Math.round(element.at.h * EMU_PER_PX);
  const colW = Math.max(100000, Math.round(cx / Math.max(1, columns.length)));
  const rowH = Math.max(280000, Math.round(cy / Math.max(1, rows.length + 1)));
  const numericCols = new Set(
    columns.filter(
      (col) => rows.length > 0 && rows.every((row) => isNumericCell(String(row[col] ?? ""))),
    ),
  );
  const gridCols = columns.map(() => `<a:gridCol w="${String(colW)}"/>`).join("");
  const headerRow = `<a:tr h="${String(rowH)}">${columns.map((col) => tableCellXml(col, true, pal.surface, numericCols.has(col) ? "r" : "l", pal)).join("")}</a:tr>`;
  const bodyRows = rows
    .map((row, idx) => {
      const fill = element.highlightRow === idx ? pal.highlight : undefined;
      return `<a:tr h="${String(rowH)}">${columns.map((col) => tableCellXml(String(row[col] ?? ""), false, fill, numericCols.has(col) ? "r" : "l", pal)).join("")}</a:tr>`;
    })
    .join("");
  return [
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${String(shapeId)}" name="${xmlEscape(element.id)}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>`,
    `<p:xfrm><a:off x="${String(x)}" y="${String(y)}"/><a:ext cx="${String(cx)}" cy="${String(cy)}"/></p:xfrm>`,
    `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">`,
    `<a:tbl><a:tblPr firstRow="1"/><a:tblGrid>${gridCols}</a:tblGrid>${headerRow}${bodyRows}</a:tbl>`,
    `</a:graphicData></a:graphic></p:graphicFrame>`,
  ].join("");
}
