// Shared stacking eligibility, split detection, and 100% stack rules used by both the browser
// chart renderer and server-side app.check.
import type { Column } from "../../cube/schema.ts";
import { matchesColumn } from "./parts.ts";

/** The model's aggregations whose parts add up. A distinct count's don't: its parts overlap. */
const ADDITIVE = new Set(["sum", "count"]);

function namedColumn(columns: readonly Column[], name: string): Column | undefined {
  return (
    columns.find((column) => column.name === name) ??
    columns.find((column) => matchesColumn(column, name))
  );
}

/**
 * Whether a series chart's dataset splits its measures by a second grouping dimension besides x.
 * Mirrors chartData's dimension resolution: `grouping` is `datasetGrouping(dataset)` (`[]` for a
 * derived dataset), or `undefined` for ad hoc charts that infer non-number columns as dimensions.
 */
export function hasSeriesSplit(
  columns: readonly Column[],
  grouping?: readonly string[],
  x?: string,
): boolean {
  const dimensions =
    grouping === undefined
      ? columns.filter((column) => column.type !== "number")
      : columns.filter((column) => grouping.some((name) => namedColumn(columns, name) === column));
  const xColumn =
    x !== undefined
      ? namedColumn(columns, x)
      : (dimensions.find((column) => column.type === "time") ?? dimensions[0]);
  return dimensions.some((column) => column !== xColumn);
}

/**
 * Why a stacked chart's series can't stack, or undefined when they can.
 * Model measures must be sums or counts; derived SQL columns carry no aggType (`undefined`) and
 * are allowed to stack (the SQL author is responsible for additivity).
 */
export function stackProblem(columns: readonly Column[], hasSplit: boolean): string | undefined {
  const loose = columns.find(
    (column) => column.aggType !== undefined && !ADDITIVE.has(column.aggType),
  );
  if (loose !== undefined) {
    const label = loose.shortTitle ?? loose.title;
    return `Not stacked: ${label} isn't a sum or a count, so its parts don't add up.`;
  }
  const measures = new Set(columns.map((column) => column.name));
  if (measures.size > 1 && hasSplit) {
    return "Not stacked: a stack holds one measure for each value it splits by.";
  }
  return undefined;
}

/**
 * Why a 100% stacked (`percent: true`) chart can't normalize its rows, or undefined when it can.
 * Negative values cannot be represented as shares of a 0%–100% total.
 */
export function percentStackProblem(
  rows: readonly Readonly<Record<string, unknown>>[],
  keys: readonly string[],
): string | undefined {
  for (const row of rows) {
    for (const key of keys) {
      const value = row[key];
      if (typeof value === "number" && value < 0) {
        return "Not shown as 100% stacked: negative values can't be shown as shares of a total.";
      }
    }
  }
  return undefined;
}
