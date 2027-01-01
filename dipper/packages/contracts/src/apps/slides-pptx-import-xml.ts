// OOXML extraction helpers for PowerPoint (.pptx) import: theme, rels, text, shapes, charts, tables.
import {
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  type ComponentElement,
  type ShapeElement,
  type SlideBox,
  type SlideTheme,
  type TextElement,
} from "./slides.ts";
import type { SqlDataset } from "./schema.ts";
import { LONGEST_TITLE } from "./kinds/parts.ts";

export interface SlideScale {
  readonly cx: number;
  readonly cy: number;
}

function xmlUnescape(text: string): string {
  return text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

export function attrOf(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
  return match === null ? undefined : xmlUnescape(match[1] ?? "");
}

export function parseRels(xml: string | undefined): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  if (xml === undefined) {
    return map;
  }
  for (const match of xml.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attrOf(match[0], "Id");
    const target = attrOf(match[0], "Target");
    if (id !== undefined && target !== undefined) {
      map.set(id, target);
    }
  }
  return map;
}

export function resolveRelPath(basePart: string, target: string): string {
  if (target.startsWith("/")) {
    return target.slice(1);
  }
  const dir = basePart.split("/").slice(0, -1);
  for (const part of target.split("/")) {
    if (part === "..") {
      dir.pop();
    } else if (part !== "." && part !== "") {
      dir.push(part);
    }
  }
  return dir.join("/");
}

function colorInBlock(block: string | undefined): string | undefined {
  if (block === undefined) {
    return undefined;
  }
  const srgb = /<a:srgbClr\b[^>]*\bval="([0-9A-Fa-f]{6})"/.exec(block);
  if (srgb?.[1] !== undefined) {
    return `#${srgb[1].toLowerCase()}`;
  }
  const sys = /<a:sysClr\b[^>]*\blastClr="([0-9A-Fa-f]{6})"/.exec(block);
  return sys?.[1] === undefined ? undefined : `#${sys[1].toLowerCase()}`;
}

function schemeColor(themeXml: string, tag: string): string | undefined {
  const match = new RegExp(`<a:${tag}>([\\s\\S]*?)</a:${tag}>`).exec(themeXml);
  return colorInBlock(match?.[1]);
}

function schemeFont(themeXml: string, tag: "majorFont" | "minorFont"): string | undefined {
  const block = new RegExp(`<a:${tag}>([\\s\\S]*?)</a:${tag}>`).exec(themeXml)?.[1];
  const face =
    block === undefined ? undefined : /<a:latin\b[^>]*\btypeface="([^"]+)"/.exec(block)?.[1];
  return face === undefined || face.trim() === "" || face.startsWith("+") ? undefined : face;
}

/** Extracts colors and major/minor fonts from ppt/theme/theme1.xml. */
export function parseThemeXml(themeXml: string | undefined): SlideTheme {
  if (themeXml === undefined) {
    return { showSlideNumbers: true };
  }
  const theme: {
    background?: string;
    surface?: string;
    ink?: string;
    muted?: string;
    accent?: string;
    titleFont?: string;
    bodyFont?: string;
    showSlideNumbers: boolean;
  } = { showSlideNumbers: true };
  const setIf = (key: keyof Omit<typeof theme, "showSlideNumbers">, val: string | undefined) => {
    if (val !== undefined) {
      theme[key] = val;
    }
  };
  setIf("background", schemeColor(themeXml, "lt1"));
  setIf("surface", schemeColor(themeXml, "lt2"));
  setIf("ink", schemeColor(themeXml, "dk1"));
  setIf("muted", schemeColor(themeXml, "dk2"));
  setIf("accent", schemeColor(themeXml, "accent1"));
  setIf("titleFont", schemeFont(themeXml, "majorFont"));
  setIf("bodyFont", schemeFont(themeXml, "minorFont"));
  return theme;
}

function numAttr(tag: string, name: string): number {
  return Number(attrOf(tag, name) ?? 0);
}

/** Parses <a:xfrm> or <p:xfrm> into a 1600x900 logical SlideBox. */
export function parseBox(xml: string, scale: SlideScale, z: number): SlideBox | undefined {
  const off = /<a:off\b[^>]*>/.exec(xml)?.[0];
  const ext = /<a:ext\b[^>]*>/.exec(xml)?.[0];
  if (off === undefined || ext === undefined) {
    return undefined;
  }
  const rcx = numAttr(ext, "cx");
  const rcy = numAttr(ext, "cy");
  if (rcx <= 0 || rcy <= 0) {
    return undefined;
  }
  const w = Math.max(24, Math.min(SLIDE_WIDTH, Math.round((rcx / scale.cx) * SLIDE_WIDTH)));
  const h = Math.max(16, Math.min(SLIDE_HEIGHT, Math.round((rcy / scale.cy) * SLIDE_HEIGHT)));
  const x = Math.max(
    0,
    Math.min(SLIDE_WIDTH - w, Math.round((numAttr(off, "x") / scale.cx) * SLIDE_WIDTH)),
  );
  const y = Math.max(
    0,
    Math.min(SLIDE_HEIGHT - h, Math.round((numAttr(off, "y") / scale.cy) * SLIDE_HEIGHT)),
  );
  return { x, y, w, h, z };
}

export function extractParagraphText(xml: string): string {
  const lines: string[] = [];
  for (const pMatch of xml.matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g)) {
    const body = pMatch[1] ?? "";
    const parts: string[] = [];
    for (const tMatch of body.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)) {
      parts.push(xmlUnescape(tMatch[1] ?? ""));
    }
    const joined = parts.join("");
    if (joined !== "") {
      lines.push(joined);
    }
  }
  return lines.join("\n").trim();
}

function inferTextRole(fontPx: number, bold: boolean, y: number): TextElement["role"] {
  if (fontPx >= 34) {
    return "title";
  }
  if (fontPx >= 24 && bold) {
    return "heading";
  }
  if (fontPx <= 17 && y < 120 && bold) {
    return "eyebrow";
  }
  return fontPx <= 16 ? "footnote" : "body";
}

function parseAlign(xml: string): "left" | "center" | "right" | undefined {
  const algn = /<a:pPr\b[^>]*\balgn="(l|ctr|r)"/.exec(xml)?.[1];
  return algn === "ctr" ? "center" : algn === "r" ? "right" : undefined;
}

function shapeKindFor(prst: string | undefined, h: number): ShapeElement["shape"] {
  if (h <= 12) {
    return "divider";
  }
  if (prst === "roundRect") {
    return h <= 56 ? "pill" : "rounded";
  }
  return "rect";
}

function buildTextStyle(
  spXml: string,
  fontSize: number,
  at: SlideBox,
  fill: string | undefined,
): Partial<TextElement> {
  const rPr = /<a:rPr\b[^>]*>/.exec(spXml)?.[0] ?? "";
  const bold = attrOf(rPr, "b") === "1";
  const italic = attrOf(rPr, "i") === "1";
  const color = colorInBlock(/<a:rPr\b[^>]*>([\s\S]*?)<\/a:rPr>/.exec(spXml)?.[1]);
  const align = parseAlign(spXml);
  const role = inferTextRole(fontSize, bold, at.y);
  const out: {
    role?: NonNullable<TextElement["role"]>;
    bold?: boolean;
    italic?: boolean;
    align?: NonNullable<TextElement["align"]>;
    color?: string;
    background?: string;
  } = {};
  if (role !== undefined) {
    out.role = role;
  }
  if (bold) {
    out.bold = true;
  }
  if (italic) {
    out.italic = true;
  }
  if (align !== undefined) {
    out.align = align;
  }
  if (color !== undefined) {
    out.color = color;
  }
  if (fill !== undefined) {
    out.background = fill;
  }
  return out;
}

function buildTextEl(
  spXml: string,
  id: string,
  at: SlideBox,
  text: string,
  fill: string | undefined,
): TextElement {
  const rPr = /<a:rPr\b[^>]*>/.exec(spXml)?.[0] ?? "";
  const fontSize = Math.max(12, Math.min(120, Math.round(Number(attrOf(rPr, "sz") ?? 1400) / 60)));
  return {
    id,
    kind: "text",
    at,
    content: text,
    fontSize,
    ...buildTextStyle(spXml, fontSize, at, fill),
  };
}

function solidFillOf(spPr: string): string | undefined {
  if (/<a:noFill\s*\/>/.test(spPr)) {
    return undefined;
  }
  return colorInBlock(/<a:solidFill>([\s\S]*?)<\/a:solidFill>/.exec(spPr)?.[1]);
}

function isShapeOnly(text: string, fill: string | undefined, h: number): boolean {
  return text === "" || (fill !== undefined && text.length < 36 && h <= 64);
}

/** Parses a <p:sp> shape into either a TextElement or ShapeElement. */
export function parseShapeElement(
  spXml: string,
  id: string,
  scale: SlideScale,
  z: number,
): TextElement | ShapeElement | undefined {
  const at = parseBox(spXml, scale, z);
  if (at === undefined) {
    return undefined;
  }
  const text = extractParagraphText(spXml);
  const spPr = /<p:spPr>([\s\S]*?)<\/p:spPr>/.exec(spXml)?.[1] ?? "";
  const fill = solidFillOf(spPr);
  if (isShapeOnly(text, fill, at.h)) {
    const prst = /<a:prstGeom\b[^>]*\bprst="([^"]+)"/.exec(spPr)?.[1];
    return {
      id,
      kind: "shape",
      shape: shapeKindFor(prst, at.h),
      at,
      ...(fill === undefined ? {} : { fill }),
      ...(text === "" ? {} : { label: text }),
    };
  }
  return buildTextEl(spXml, id, at, text, fill);
}

/** A chart or a table from the file, over rows copied from it. */
export interface ImportedComponent {
  readonly element: ComponentElement;
  readonly dataset: SqlDataset;
}

type Cell = string | number | null;

const COPIED = "Copied from the PowerPoint file it was brought in with. It isn't live data.";
/** SqlDataset's own limit on its SQL. */
const LONGEST_SQL = 20_000;

const sqlText = (text: string): string => `'${text.replaceAll("'", "''")}'`;
const sqlCell = (cell: Cell): string =>
  cell === null ? "NULL" : typeof cell === "number" ? String(cell) : sqlText(cell);

/**
 * The rows as SQL that only holds them, so they are saved with the deck. Undefined when there are
 * too many to hold.
 */
function valuesDataset(
  columns: readonly string[],
  rows: readonly Cell[][],
): SqlDataset | undefined {
  const values = rows.map((row) => `(${row.map(sqlCell).join(", ")})`).join(", ");
  const sql = `SELECT * FROM (VALUES ${values}) AS copied(${columns.join(", ")})`;
  return rows.length === 0 || sql.length > LONGEST_SQL
    ? undefined
    : { source: "derived", sql, how: COPIED };
}

/** A name from the file as a component takes one: on one line, and not too long. */
function labelOf(text: string, fallback: string): string {
  const line = text.replace(/\s+/g, " ").trim().slice(0, LONGEST_TITLE).trim();
  return line === "" ? fallback : line;
}

/** Labels for columns that are named c1, c2 and on, since a file's own names are any text. */
const labelsFor = (names: readonly string[], prefix: string): Record<string, string> =>
  Object.fromEntries(names.map((name, i) => [`${prefix}${String(i + 1)}`, name]));

/** Parses an OOXML <a:tbl> graphicFrame into a table component over its rows. */
export function parseTableFrame(
  frameXml: string,
  id: string,
  datasetId: string,
  scale: SlideScale,
  z: number,
): ImportedComponent | undefined {
  const at = parseBox(frameXml, scale, z);
  const [header = [], ...body] = [...frameXml.matchAll(/<a:tr\b[^>]*>([\s\S]*?)<\/a:tr>/g)].map(
    (tr) =>
      [...(tr[1] ?? "").matchAll(/<a:tc\b[^>]*>([\s\S]*?)<\/a:tc>/g)].map((tc) =>
        extractParagraphText(tc[1] ?? ""),
      ),
  );
  const labels = labelsFor(
    header.map((name, i) => labelOf(name, `Column ${String(i + 1)}`)),
    "c",
  );
  const columns = Object.keys(labels);
  const dataset = valuesDataset(
    columns,
    body.map((cells) => columns.map((_, i) => cells[i] ?? "")),
  );
  return at === undefined || columns.length === 0 || dataset === undefined
    ? undefined
    : {
        element: {
          id,
          kind: "component",
          at,
          component: { type: "table", dataset: datasetId, columns, labels },
        },
        dataset,
      };
}

function parseChartValues(block: string): string[] {
  const pts: string[] = [];
  for (const ptMatch of block.matchAll(
    /<c:pt\b[^>]*>[\s\S]*?<c:v>([\s\S]*?)<\/c:v>[\s\S]*?<\/c:pt>/g,
  )) {
    pts.push(xmlUnescape(ptMatch[1] ?? ""));
  }
  return pts;
}

function inferChartType(chartXml: string): "line" | "bar" | "stacked_bar" | "area" {
  if (/<c:barChart\b/.test(chartXml)) {
    return /<c:grouping\b[^>]*\bval="stacked"/.test(chartXml) ? "stacked_bar" : "bar";
  }
  return /<c:areaChart\b/.test(chartXml) ? "area" : "line";
}

const partOf = (xml: string, tag: string): string =>
  new RegExp(`<c:${tag}>([\\s\\S]*?)</c:${tag}>`).exec(xml)?.[1] ?? "";

/** Parses an OOXML ppt/charts/chartN.xml part into a chart component over its points. */
export function parseChartPart(
  frameXml: string,
  chartXml: string,
  id: string,
  datasetId: string,
  scale: SlideScale,
  z: number,
): ImportedComponent | undefined {
  const at = parseBox(frameXml, scale, z);
  const series = [...chartXml.matchAll(/<c:ser>([\s\S]*?)<\/c:ser>/g)].map((m) => m[1] ?? "");
  if (at === undefined || series.length === 0) {
    return undefined;
  }
  // A scatter plot has x values in place of categories.
  const scatter = /<c:scatterChart\b/.test(chartXml);
  const [first = ""] = series;
  const categories = parseChartValues(partOf(first, scatter ? "xVal" : "cat"));
  const points = series.map((ser) => parseChartValues(partOf(ser, scatter ? "yVal" : "val")));
  const labels = labelsFor(
    series.map((ser, i) => labelOf(parseNameOf(partOf(ser, "tx")), `Series ${String(i + 1)}`)),
    "s",
  );
  const number = (text: string | undefined): number | null => {
    const value = text === undefined || text.trim() === "" ? Number.NaN : Number(text);
    return Number.isFinite(value) ? value : null;
  };
  const count = Math.max(categories.length, ...points.map((each) => each.length));
  const rows = Array.from({ length: count }, (_, i): Cell[] => [
    scatter ? number(categories[i]) : (categories[i] ?? String(i + 1)),
    ...points.map((each) => number(each[i])),
  ]);
  const y = Object.keys(labels);
  const dataset = valuesDataset(["category", ...y], rows);
  if (dataset === undefined) {
    return undefined;
  }
  const title = labelOf(extractParagraphText(partOf(chartXml, "title")), "");
  const shared = { dataset: datasetId, labels, ...(title === "" ? {} : { title }) };
  return {
    element: {
      id,
      kind: "component",
      at,
      component: scatter
        ? { ...shared, type: "scatter", x: "category", y: "s1" }
        : { ...shared, type: inferChartType(chartXml), x: "category", y },
    },
    dataset,
  };
}

/** A series' name, which is a value on its own or one point of the sheet it was read from. */
function parseNameOf(tx: string): string {
  return xmlUnescape(/<c:v>([\s\S]*?)<\/c:v>/.exec(tx)?.[1] ?? "");
}
