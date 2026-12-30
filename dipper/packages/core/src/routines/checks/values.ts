// A check's values as a person reads them (concept/alerts.md#sending), in the form's preview, the
// alert's page and its messages alike.
import { formatNumber, MOST_DECIMALS, type Column, type NumberFormat } from "@dipper/contracts";
import { columnsIn, percentOf, presetIn, TRIGGERED } from "./preset.ts";
import type { CheckReads, CheckRun } from "./schema.ts";

type Row = NonNullable<CheckRun["row"]>;
type Written = Pick<Column, "name" | "format">;

/** The most decimals a limit is written with to show it whole, such as 2.35%. */
const WHOLE_LIMIT = 4;
const DECIMALS = Array.from({ length: MOST_DECIMALS }, (_, index) => index + 1);

const isPercent = ({ format }: Written): boolean => format === "percent";

/**
 * A preset's limit is a plain number in its SQL, so it has no format of its own. Gives it the
 * measure's when that is a percent, so 0.02 beside 2.5% reads as 2%.
 */
export function withLimitFormat(
  columns: readonly Column[],
  { sql, query }: Pick<CheckReads, "query"> & { readonly sql: string },
): Column[] {
  const percent = columns.some((column) => column.name === "value" && isPercent(column));
  return percent && presetIn(sql, query?.measures ?? columnsIn(sql)) !== undefined
    ? columns.map((column) =>
        column.name === "threshold" ? { ...column, format: "percent" } : column,
      )
    : [...columns];
}

/**
 * How many decimals the row's percents have: enough to show the threshold whole, and to keep two
 * that differ from reading the same. One, the usual, leaves out a zero.
 */
export function percentFormat(row: Row, columns: readonly Written[]): NumberFormat {
  const percents = columns.filter(isPercent).flatMap(({ name }) => {
    const value = row[name];
    return typeof value === "number" ? [{ name, value }] : [];
  });
  const limit = percentOf(percents.find(({ name }) => name === "threshold")?.value ?? 0);
  const whole = (decimals: number): boolean => Number(limit.toFixed(decimals)) === limit;
  const clear = (decimals: number): boolean => {
    const texts = percents.map(({ value }) => percentOf(value).toFixed(decimals));
    return new Set(texts).size === new Set(percents.map(({ value }) => value)).size;
  };
  const least = DECIMALS.find((each) => each <= WHOLE_LIMIT && whole(each)) ?? 1;
  const decimals = DECIMALS.find((each) => each >= least && clear(each)) ?? MOST_DECIMALS;
  return decimals === 1 ? {} : { decimals };
}

/**
 * The check's values as the app writes them, each with its column's name, without the column
 * that says true or false. A missing value is a dash.
 */
export function checkValues(
  row: Row,
  columns: readonly Written[] = [],
): [name: string, text: string][] {
  const percent = percentFormat(row, columns);
  const percents = new Set(columns.filter(isPercent).map(({ name }) => name));
  return Object.entries(row)
    .filter(([name]) => name !== TRIGGERED)
    .map(([name, value]) => {
      if (value === null) {
        return [name, "–"];
      }
      if (typeof value !== "number") {
        return [name, String(value)];
      }
      return [
        name,
        percents.has(name)
          ? formatNumber(value, "percent", percent)
          : value.toLocaleString("en-US"),
      ];
    });
}
