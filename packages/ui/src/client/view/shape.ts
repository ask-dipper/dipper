// The component a query's rows draw as in a chat (concept/external-mcp.md): measures over a date
// as a line, a single number as a KPI, measures by one category as bars, and anything else as a
// table.
import type { Column, DataComponent, QueryResult } from "@dipper/core/browser";

/** One of the types of component that draw rows. Rows never pick a scatter plot or a combo chart on their own. */
export type Shape = Exclude<DataComponent["type"], "scatter" | "combo" | "sankey" | "map">;

export function shapeOf({ columns, rows }: QueryResult): Shape {
  const numbers = columns.filter((c) => c.type === "number");
  const others = columns.filter((c) => c.type !== "number");
  const [other, ...more] = others;
  if (rows.length === 0 || numbers.length === 0 || more.length > 0) {
    return "table";
  }
  if (other === undefined) {
    return rows.length === 1 && numbers.length === 1 ? "kpi" : "table";
  }
  if (other.type === "time") {
    return isBucketed(other) ? "line" : "table";
  }
  return other.type === "string" ? "bar" : "table";
}

/**
 * Cube names a date grouped by a granularity after it, such as orders.ordered_at.week. Without
 * one, the dates are raw timestamps rather than buckets.
 */
function isBucketed(column: Column): boolean {
  return column.name.split(".").length > 2;
}
