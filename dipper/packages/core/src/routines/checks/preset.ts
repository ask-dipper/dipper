// The preset checks (concept/alerts.md#the-check): "goes above", "falls below", and "reaches" a
// threshold, over a query that returns one row. The alert form and routine.create write the same
// plain SQL, which the person can open and change.
import Type, { type Static } from "typebox";
import { strict } from "../../strict.ts";

/** The column of the check's row that only says whether the condition is met. */
export const TRIGGERED = "triggered";

/** How a value is compared with its threshold. */
export const COMPARISONS = {
  above: { operator: ">", words: "goes above" },
  below: { operator: "<", words: "falls below" },
  reaches: { operator: ">=", words: "reaches" },
} as const;
export type Comparison = keyof typeof COMPARISONS;

export const Preset = Type.Object(
  {
    measure: Type.String({
      description: "The measure to check, one the query names, such as orders.net_revenue.",
    }),
    comparison: Type.Union(
      [Type.Literal("above"), Type.Literal("below"), Type.Literal("reaches")],
      { description: "above and below are strict. reaches also counts the threshold itself." },
    ),
    threshold: Type.Union([
      Type.Number(),
      Type.Object(
        {
          target: Type.String({
            description: "A target's measure in the same query, to compare with instead.",
          }),
        },
        strict,
      ),
    ]),
  },
  {
    ...strict,
    description:
      "A check Dipper writes the SQL for, over a query that returns one row: whether a measure goes above, falls below or reaches a threshold.",
  },
);
export type Preset = Static<typeof Preset>;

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

/** What a routine with the preset is called until the person names it. */
export function presetName({ comparison, threshold }: Preset, title: string): string {
  const limit = typeof threshold === "number" ? String(threshold) : threshold.target;
  return `${title} ${COMPARISONS[comparison].words} ${limit}`;
}
