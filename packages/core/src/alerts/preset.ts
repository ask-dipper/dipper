// The checks the alert form writes (concept/alerts.md#the-check): "goes above", "falls below",
// and "reaches" a threshold, over a query that returns one row. Each is plain SQL the person can
// open and change.
import { TRIGGERED } from "./schema.ts";

/** How a value is compared with its threshold. */
export const COMPARISONS = {
  above: { operator: ">", words: "goes above" },
  below: { operator: "<", words: "falls below" },
  reaches: { operator: ">=", words: "reaches" },
} as const;
export type Comparison = keyof typeof COMPARISONS;

export interface Preset {
  /** The measure the check reads, such as orders.net_revenue. */
  readonly measure: string;
  readonly comparison: Comparison;
  /** A number the person types, or a target's measure in the same query. */
  readonly threshold: number | { readonly target: string };
}

/** A member's column in SQL over a query's rows: its name with dots as underscores. */
const columnOf = (member: string): string => member.replaceAll(".", "_");

/**
 * The check for a preset. A value that is missing, as for a period with no rows, is never past
 * its threshold.
 */
export function presetSql({ measure, comparison, threshold }: Preset): string {
  const value = columnOf(measure);
  const limit = typeof threshold === "number" ? String(threshold) : columnOf(threshold.target);
  const { operator } = COMPARISONS[comparison];
  return [
    `SELECT ${value} AS value,`,
    `  ${limit} AS threshold,`,
    `  coalesce(${value} ${operator} ${limit}, false) AS ${TRIGGERED}`,
    "FROM result",
  ].join("\n");
}
