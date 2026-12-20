import {
  columnLabel,
  formatCell,
  formatTick,
  numberFormatOf,
  type Column,
  type MapComponent,
  type Market,
  type NumberFormat,
  type DatasetResult,
} from "@dipper/core/browser";
import { colorOf } from "../../data/series.ts";
import national from "./us-metros.svg?raw";

// Read only labels and projected paths from our own artwork. No markup or remote tiles.
export type Level = NonNullable<MapComponent["level"]>;
export const titles = { metro: "Metro", state: "State", county: "County", city: "City" };
export const plurals = { metro: "metros", state: "states", county: "counties", city: "cities" };
export const states = new Map<string, Shape & { fips: string }>();
for (const [, code, fips, name, path] of national.matchAll(
  /<path id="s([A-Z]+)" data-fips="(\d+)" aria-label="([^"]+)" d="([^"]+)"\/>/g,
)) {
  if (code !== undefined && fips !== undefined && name !== undefined && path !== undefined) {
    states.set(code, { name, full: name, path, fips });
  }
}
export const statePaths = [...states.values()].map((state) => state.path);
export interface Shape {
  transform?: string;
  full: string;
  name: string;
  path: string;
}
export const shapes = new Map<string, Shape>();
for (const [, code, title, path] of national.matchAll(
  /<path id="m(\d+)" aria-label="([^"]+)" d="([^"]+)"\/>/g,
)) {
  if (code !== undefined && title !== undefined && path !== undefined) {
    const full = title.replaceAll("&#x27;", "'");
    const [places = "", abbreviations = ""] = full.split(", ");
    const first = places.split(places.includes("--") ? "--" : "-")[0] ?? places;
    const name = `${first}, ${abbreviations.split("-")[0] ?? abbreviations}`;
    shapes.set(code, { full, name, path });
  }
}
export type Metro = Market & Shape;
export function withShape(m: Market, artwork: ReadonlyMap<string, Shape>): Metro {
  const shape = artwork.get(m.code);
  if (!shape) {
    throw new Error("Missing checked metro shape.");
  }
  return { ...m, ...shape };
}

export interface Metric {
  key: string;
  title: string;
  label: string;
  column: Column;
  format: NumberFormat;
  read: (m: Market) => number;
  write: (m: Market) => string;
}

function measure(c: MapComponent, columns: Column[], key: string, i: number, level: Level): Metric {
  const column = columns.find((col) => col.name === key);
  if (!column) {
    throw new Error("Missing checked map measure.");
  }
  const format = numberFormatOf(c, key) ?? {};
  const label = c.labels?.[key] ?? columnLabel(column);
  const read = (m: Market) => {
    const n = i === 0 ? m.value : m.extra[i - 1];
    if (n === undefined) {
      throw new Error("Missing checked metric value.");
    }
    return n;
  };
  return {
    key,
    label,
    title: `${label} by ${level}`,
    column: { ...column, shortTitle: label },
    format,
    read,
    write: (m) => formatCell(read(m), column, format),
  };
}

export function mapMetrics(c: MapComponent, columns: Column[], level: Level): Metric[] {
  const values = [c.value, ...(c.metrics ?? [])].map((name, i) =>
    measure(c, columns, name, i, level),
  );
  if (c.population !== undefined) {
    const primary = values[0]?.label ?? c.value;
    values.unshift({
      key: "$index",
      title: `${primary} relative to population`,
      label: "Index",
      column: { name: "$index", title: `${primary} index (×)`, type: "number" },
      format: { decimals: 2 },
      read: (m) => m.score,
      write: (m) => `${m.score.toFixed(2)}×`,
    });
  }
  return values;
}

export interface Selection {
  code: string;
  source: "map" | "row";
}
export interface Linked {
  artwork: ReadonlyMap<string, Shape>;
  level: Level;
  state: string | undefined;
  drill: ((code: string) => void) | undefined;
  active: Selection | undefined;
  pinned: string | undefined;
  clear: () => void;
  show: (selection: Selection | undefined) => void;
  pin: (selection: Selection) => void;
  /** Active measure first, followed by the remaining fields in their configured order. */
  fields: Metric[];
  main: Metric;
  metros: Metro[];
  fill: (m: Market) => string;
}

const shade = (slot: number, percent: number) =>
  `color-mix(in srgb,${colorOf(slot)} ${String(percent)}%,var(--theme-card))`;
const indexColors = [shade(2, 100), shade(2, 58), shade(1, 48), shade(1, 75), shade(1, 100)];
const sequence = [30, 46, 62, 81, 100].map((n) => shade(1, n));

export function scaleOf(
  main: Metric,
  markets: Market[],
): { colors: string[]; ticks: string[]; fill: (m: Market) => string } {
  const values = markets.map(main.read);
  const lo = Math.min(...values),
    hi = Math.max(...values);
  const indexed = main.key === "$index";
  const stops = indexed ? [0.75, 1, 1.25, 2] : [1, 2, 3, 4].map((i) => lo + ((hi - lo) * i) / 5);
  const ticks = stops.map((n) =>
    indexed ? `${String(n)}×` : formatTick(n, main.column.format, main.format),
  );
  const colors = indexed ? indexColors : sequence;
  const fill = (m: Market) => colors[stops.filter((n) => main.read(m) >= n).length] ?? colorOf(1);
  // Very small ranges may format to identical tick labels. Use endpoints rather than repeat them.
  const ends = [lo, hi].map((v) => formatTick(v, main.column.format, main.format));
  return {
    fill,
    colors: lo === hi && !indexed ? [colorOf(1)] : colors,
    ticks: new Set(ticks).size === ticks.length ? ticks : [...new Set(ends)],
  };
}

export function tableData(
  metros: Metro[],
  metrics: Metric[],
  population: Column | undefined,
  level: Level,
): DatasetResult {
  const name: Column = { name: "$name", title: titles[level], type: "string" };
  const rows = metros.map((m) => ({
    [name.name]: m.full,
    ...Object.fromEntries(metrics.map((field) => [field.key, field.read(m)])),
    ...(population && m.population !== undefined ? { [population.name]: m.population } : {}),
  }));
  return {
    columns: [name, ...metrics.map((field) => field.column), ...(population ? [population] : [])],
    current: { rows, dates: null, truncated: false },
    comparison: null,
    note: null,
  };
}
