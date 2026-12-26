// Turns a dataset's result into a scatter plot's points: one per row with a number on both axes,
// colored by the group dimension's value when there is one and it has few enough values to tell
// apart. It shows the current period only. An axis is logarithmic when the plot asks for it and
// every point's value on it is above zero.
import {
  columnLabel,
  formatCell,
  matchesColumn,
  withLabels,
  numberFormatOf,
  type Column,
  type DatasetResult,
  type Formats,
  type NumberFormat,
  type AxisScale,
} from "@dipper/contracts";
import { assignSlots } from "../../theme/slots.ts";
import { CHART_SERIES_LIMIT } from "../answer.ts";
import { colorOf, type SeriesColors } from "./series.ts";

type Row = DatasetResult["current"]["rows"][number];
type SlotMap = Readonly<Record<string, Readonly<Record<string, number>>>>;

export interface ScatterSpec extends Formats {
  readonly x: string;
  readonly y: string;
  readonly group?: string | undefined;
  /** How each axis is spaced (concept/apps.md#components). Left out, linear. */
  readonly x_scale?: AxisScale | undefined;
  readonly y_scale?: AxisScale | undefined;
  /** Names the plot sets for its axes' fields, in place of the dataset's. */
  readonly labels?: Readonly<Record<string, string>> | undefined;
  /** Palette slots the plot sets, by group value, or with no group by its y field. */
  readonly colors?: SeriesColors | undefined;
  /** The name of its one series when it has no group, in place of y's. */
  readonly series_label?: string | undefined;
  /** More of the dataset's fields to write in a point's tooltip, under its x and y. */
  readonly tooltip?: readonly string[] | undefined;
  /** The fields that name a point, atop its tooltip, in place of every dimension left over. */
  readonly tooltip_title?: readonly string[] | undefined;
}

export interface ScatterAxis {
  readonly column: Column;
  /** The format the plot sets for the field, in place of the model's. */
  readonly format?: NumberFormat | undefined;
}

interface ScatterGroup {
  /** The key of the group's y values in each row. */
  readonly key: string;
  readonly label: string;
  readonly color: string;
}

/** A field the plot's tooltip adds. */
interface ScatterExtra {
  /** The key of the field's written value in each row. */
  readonly key: string;
  readonly label: string;
}

export interface ScatterData {
  /**
   * One row per point, in x order: `label`, `x`, y under its group's key, and each field its
   * tooltip adds, as written, under that field's key.
   */
  readonly rows: Record<string, unknown>[];
  readonly groups: readonly ScatterGroup[];
  /** The fields the tooltip adds under x and y, in the plot's order. None when left out. */
  readonly extras?: readonly ScatterExtra[] | undefined;
  readonly x: ScatterAxis;
  readonly y: ScatterAxis;
  /** Whether each axis is spaced by powers of ten. */
  readonly logX?: boolean | undefined;
  readonly logY?: boolean | undefined;
  /** Why an axis isn't logarithmic, when the plot asks for it and a point has no place on one. */
  readonly note?: string | undefined;
}

const MAX_POINTS = 2_000;
/** The most groups a plot colors apart. Past it, as with one point per state, every point takes one color. */
const MAX_GROUPS = CHART_SERIES_LIMIT;

interface Point {
  readonly row: Row;
  readonly x: number;
  readonly y: number;
}

/** Null means use a table: an axis isn't a number, or the plot has too many points. */
export function scatterData(
  spec: ScatterSpec,
  result: DatasetResult,
  slotMap: SlotMap,
): ScatterData | null {
  const columns = withLabels(result.columns, spec.labels);
  const x = axisOf(spec, spec.x, columns);
  const y = axisOf(spec, spec.y, columns);
  if (x === undefined || y === undefined) {
    return null;
  }
  const points = result.current.rows.flatMap((row) => pointOf(row, x.column, y.column));
  if (points.length > MAX_POINTS) {
    return null;
  }
  const by = groupColumn(spec.group, result.columns, points);
  const own = spec.series_label ?? columnLabel(y.column);
  const groupOf = (point: Point): string =>
    by === undefined ? own : String(point.row[by.name] ?? "–");
  const { series } = assignSlots(
    by === undefined ? [own] : points.map(groupOf),
    by === undefined ? ownSlot(spec.colors, spec.y, own) : { ...slotMap[by.name], ...spec.colors },
  );
  const groups = series.map(({ value, slot }, i) => ({
    key: `g${String(i)}`,
    label: value,
    color: colorOf(slot),
  }));
  const keys = new Map(groups.map((g) => [g.label, g.key]));
  const { named, added } = tooltipColumns(spec, columns);
  const rows = points
    .toSorted((a, b) => a.x - b.x)
    .map((point) => ({
      label: named.map((shown) => written(point.row, shown)).join(" · "),
      x: point.x,
      [keys.get(groupOf(point)) ?? "g0"]: point.y,
      ...Object.fromEntries(added.map((shown, i) => [extraKey(i), written(point.row, shown)])),
    }));
  const extras = added.map(({ column }, i) => ({ key: extraKey(i), label: columnLabel(column) }));
  return {
    rows,
    groups,
    x,
    y,
    ...(extras.length === 0 ? {} : { extras }),
    ...logOf(spec, { x, y }, points),
  };
}

const extraKey = (index: number): string => `t${String(index)}`;

const written = (row: Row, { column, format }: ScatterAxis): string =>
  formatCell(row[column.name], column, format);

/**
 * The columns that name a point and those the tooltip writes in rows of their own, under the
 * plot's labels. A column is in one or the other: a title the plot sets takes its fields first,
 * and with none set every dimension without a row names the point.
 */
function tooltipColumns(
  spec: ScatterSpec,
  columns: readonly Column[],
): { named: ScatterAxis[]; added: ScatterAxis[] } {
  const shown = (names: readonly string[] = []): ScatterAxis[] =>
    names
      .flatMap((name) => columns.find((c) => matchesColumn(c, name)) ?? [])
      .map((column) => ({ column, format: numberFormatOf(spec, column.name) }));
  const without = (fields: readonly ScatterAxis[]) => (c: Column) =>
    !fields.some(({ column }) => column.name === c.name);
  const added = shown(spec.tooltip);
  if (spec.tooltip_title === undefined) {
    const rest = columns.filter((c) => c.type !== "number").filter(without(added));
    return { named: rest.map((column) => ({ column })), added };
  }
  const named = shown(spec.tooltip_title);
  return { named, added: added.filter(({ column }) => without(named)(column)) };
}

/** A logarithmic axis has no place for zero or less, so an axis with such a point stays linear. */
function logOf(
  spec: ScatterSpec,
  axes: Pick<ScatterData, "x" | "y">,
  points: readonly Point[],
): Pick<ScatterData, "logX" | "logY" | "note"> {
  const asked = (["x", "y"] as const).filter((axis) => spec[`${axis}_scale`] === "log");
  const log = asked.filter((axis) => points.every((point) => point[axis] > 0));
  const notes = asked
    .filter((axis) => !log.includes(axis))
    .map(
      (axis) =>
        `The ${axis} axis isn't logarithmic: ${columnLabel(axes[axis].column)} has a value at or below zero.`,
    );
  return {
    ...(log.includes("x") ? { logX: true } : {}),
    ...(log.includes("y") ? { logY: true } : {}),
    ...(notes.length === 0 ? {} : { note: notes.join(" ") }),
  };
}

/** The column that colors the points, unless it has more values than a plot colors apart. */
function groupColumn(
  group: string | undefined,
  columns: readonly Column[],
  points: readonly Point[],
): Column | undefined {
  const by = group === undefined ? undefined : columns.find((c) => matchesColumn(c, group));
  if (by === undefined) {
    return undefined;
  }
  const values = new Set(points.map((point) => String(point.row[by.name] ?? "–")));
  return values.size > MAX_GROUPS ? undefined : by;
}

/** The slot a plot with no group sets for its points, by its y field, under the points' label. */
function ownSlot(colors: SeriesColors | undefined, y: string, label: string): SeriesColors {
  const slot = colors !== undefined && Object.hasOwn(colors, y) ? colors[y] : undefined;
  return slot === undefined ? {} : { [label]: slot };
}

function axisOf(spec: Formats, name: string, columns: readonly Column[]): ScatterAxis | undefined {
  const column = columns.find((c) => c.name === name && c.type === "number");
  return column === undefined ? undefined : { column, format: numberFormatOf(spec, name) };
}

function pointOf(row: Row, x: Column, y: Column): Point[] {
  const at = { x: row[x.name], y: row[y.name] };
  return typeof at.x === "number" &&
    typeof at.y === "number" &&
    Number.isFinite(at.x) &&
    Number.isFinite(at.y)
    ? [{ row, x: at.x, y: at.y }]
    : [];
}
