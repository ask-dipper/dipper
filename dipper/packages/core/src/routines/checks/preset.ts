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
      description:
        "The measure to check, one the query names, such as orders.net_revenue, or a column of data.",
    }),
    comparison: Type.Union(
      [Type.Literal("above"), Type.Literal("below"), Type.Literal("reaches")],
      { description: "above and below are strict. reaches also counts the threshold itself." },
    ),
    threshold: Type.Union([
      Type.Number({
        description:
          "In the measure's own numbers. A percent measure holds a fraction, so 2% is 0.02.",
      }),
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

/**
 * The preset a check's SQL was written from, given the measures its query names. Undefined for SQL
 * that says anything more or less.
 */
export function presetIn(sql: string, measures: readonly string[] = []): Preset | undefined {
  const limit = /^ {2}(\S+) AS threshold,$/mu.exec(sql)?.[1];
  if (limit === undefined) {
    return undefined;
  }
  const target = measures.find((name) => columnOf(name) === limit);
  const threshold = target === undefined ? Number(limit) : { target };
  return measures
    .flatMap((measure) =>
      (["above", "below", "reaches"] as const).map((comparison) => ({
        ...{ measure, comparison, threshold },
      })),
    )
    .find((preset) => presetSql(preset) === sql);
}

/** The columns a preset's SQL reads, for a check whose rows' columns only a run can say. */
export const columnsIn = (sql: string): string[] =>
  [/^SELECT (\w+) AS value,$/mu, /^ {2}([a-z_]\w*) AS threshold,$/imu].flatMap(
    (part) => part.exec(sql)?.[1] ?? [],
  );

/** A fraction as a percent's number, such as 2.3 for 0.023, without the noise of floating point. */
export const percentOf = (fraction: number): number => Number((fraction * 100).toPrecision(12));

/** The threshold as the person reads it: 0.023 of a percent measure is 2.3%. */
function limitText(threshold: Preset["threshold"], format: string | undefined): string {
  if (typeof threshold !== "number") {
    return threshold.target;
  }
  return format === "percent"
    ? `${percentOf(threshold).toLocaleString("en-US", { maximumFractionDigits: 12, useGrouping: false })}%`
    : String(threshold);
}

/** What a routine with the preset is called until the person names it. `format` is the measure's. */
export function presetName(
  { comparison, threshold }: Preset,
  title: string,
  format?: string,
): string {
  const limit = limitText(threshold, format);
  return `${title} ${COMPARISONS[comparison].words} ${limit}`;
}
