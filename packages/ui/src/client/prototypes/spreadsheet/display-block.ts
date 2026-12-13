// First row + first column describe a whole block. Source cell IDs keep pins
// attached when a label changes. Missing observations are left blank.
import type { Sources } from "./display-series.ts";
import { bounds, cells } from "./ranges.ts";

export type Orientation = "Rows" | "Columns";
export interface Metric {
  id: string;
  title: string;
  values: { id: string; text: string; value: number | undefined }[];
}
export interface Block {
  name: string;
  metrics: Metric[];
  headings: string[];
  names: string;
  labels: string;
  issue: string;
}
export interface Canvas {
  id: string;
  title: string;
  pins: string[];
  orientation: Orientation;
}

export function multipleLines(selection: string[]): boolean {
  return new Set(selection.map((id) => id.slice(1))).size > 1;
}
function unit(text: string) {
  return text.includes("$") ? "$" : (/[%×]$/u.exec(text)?.[0] ?? "");
}
function point(id: string, text: string) {
  const raw = text
    .replaceAll(/[,$%×]/gu, "")
    .replace("−", "-")
    .trim();
  return { id, text, value: text ? (raw ? Number(raw) : Number.NaN) : undefined };
}
function isLabel(value: string) {
  return Boolean(value) && !Number.isFinite(point("", value).value);
}
export function includeLabels(sources: Sources, name: string, selection: string[]): string {
  const first = selection[0] ?? "";
  const row = Number(first.slice(1));
  const col = first.charCodeAt(0);
  const ref = bounds(selection);
  if (row <= 1 || col <= 65 || isLabel(sources.read(name, first))) {
    return ref;
  }
  const above = sources.read(name, first.charAt(0) + String(row - 1));
  const left = sources.read(name, String.fromCharCode(col - 1) + String(row));
  const corner = String.fromCharCode(col - 1) + String(row - 1);
  return isLabel(above) && isLabel(left) ? [corner, selection.at(-1)].join(":") : ref;
}
function duplicates(items: string[]) {
  return new Set(items.map((item) => item.toLowerCase())).size !== items.length;
}
function problem(metrics: Metric[], headings: string[]) {
  if (!metrics.length || !headings.length) {
    return "Include the metric names and a row or column of labels with your values.";
  }
  if (headings.some((heading) => !heading) || duplicates(headings)) {
    return "Each period needs a distinct label. Check for blank or repeated headings.";
  }
  if (metrics.some((row) => !isLabel(row.title)) || duplicates(metrics.map((row) => row.title))) {
    return "Include a different name for each metric. Check the first row and column.";
  }
  for (const metric of metrics) {
    const bad = metric.values.find((p) => Number.isNaN(p.value));
    if (bad) {
      return `${bad.id} needs a number or an empty cell.`;
    }
    const units = new Set(metric.values.filter((p) => p.text).map((p) => unit(p.text)));
    if (units.size > 1) {
      return `Use the same unit across ${metric.title} or switch the metric direction.`;
    }
  }
  return "";
}
export function readBlock(
  source: Sources,
  name: string,
  ref: string,
  orientation: Orientation,
): Block {
  const read = (id: string) => source.read(name, id).trim();
  const ids = cells(ref);
  const across = orientation === "Rows";
  const columns = [...new Set(ids.map((id) => id.charAt(0)))];
  const rows = [...new Set(ids.map((id) => id.slice(1)))];
  const [first = "", ...names] = across ? rows : columns;
  const [start = "", ...labels] = across ? columns : rows;
  const at = (line: string, field: string) => (across ? field + line : line + field);
  const periods = labels.filter(
    (label) => Boolean(read(at(first, label))) || names.some((line) => read(at(line, label))),
  );
  const labelIds = periods.map((label) => at(first, label));
  const metrics = names
    .map((line) => {
      const id = at(line, start);
      return {
        id,
        title: read(id),
        values: periods.map((label) => {
          const cell = at(line, label);
          return point(cell, read(cell));
        }),
      };
    })
    .filter((metric) => Boolean(metric.title) || metric.values.some((value) => value.text));
  const headings = labelIds.map(read);
  const title = read(at(first, start));
  return {
    name: isLabel(title) ? title : name,
    metrics,
    headings,
    names: bounds(metrics.map((row) => row.id)),
    labels: bounds(labelIds),
    issue: problem(metrics, headings),
  };
}
export function defaultPins(block: Block): string[] {
  return block.metrics
    .filter((metric) => metric.values.some((p) => p.value !== undefined))
    .slice(0, block.metrics.length > 4 ? 2 : 4)
    .map((metric) => metric.id);
}
