// The component a query's rows draw as in a chat (concept/external-mcp.md): measures over a date
// as a line (dual-axis when two unit styles are mixed), a single number as a KPI, measures by one
// category as bars (or a combo chart when two unit styles are mixed), and anything else (including
// three or more unit styles) as a table.
import { styleOf, type Column, type DataComponent, type QueryResult } from "@dipper/core/browser";

/** One of the types of component that draw rows. Rows never pick a scatter plot, sankey, or map. */
export type Shape = Exclude<DataComponent["type"], "scatter" | "sankey" | "map">;

export type UnitSplit =
  | { readonly kind: "single" }
  | { readonly kind: "dual"; readonly left: string[]; readonly right: string[] }
  | { readonly kind: "many" };

const nameOf = (column: Column): string => column.name;

/**
 * Splits numeric columns by effective unit style (currency, percent, number). When two styles are
 * mixed and one is percent, percent moves to the right axis so rates never flatten currency bars/lines.
 */
export function unitSplit(columns: readonly Column[]): UnitSplit {
  const numbers = columns.filter((column) => column.type === "number");
  const [first, second, ...more] = Map.groupBy(numbers, ({ format }) => styleOf(format));
  if (first === undefined || second === undefined) {
    return { kind: "single" };
  }
  if (more.length > 0) {
    return { kind: "many" };
  }
  const [left, right] = first[0] === "percent" ? [second, first] : [first, second];
  return { kind: "dual", left: left[1].map(nameOf), right: right[1].map(nameOf) };
}

function axisShape(other: Column, units: UnitSplit): Shape {
  if (units.kind === "many") {
    return "table";
  }
  if (other.type === "time") {
    return isBucketed(other) ? "line" : "table";
  }
  if (other.type === "string") {
    return units.kind === "dual" ? "combo" : "bar";
  }
  return "table";
}

export function shapeOf({ columns, rows }: QueryResult): Shape {
  const numbers = columns.filter((c) => c.type === "number");
  const [other, ...more] = columns.filter((c) => c.type !== "number");
  if (rows.length === 0 || numbers.length === 0 || more.length > 0) {
    return "table";
  }
  if (other === undefined) {
    return rows.length === 1 && numbers.length === 1 ? "kpi" : "table";
  }
  return axisShape(other, unitSplit(columns));
}

/**
 * Cube names a date grouped by a granularity after it, such as orders.ordered_at.week. Without
 * one, the dates are raw timestamps rather than buckets.
 */
function isBucketed(column: Column): boolean {
  return column.name.split(".").length > 2;
}
