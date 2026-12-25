// Number and date labels for components, from the column's type and the model's format.
import {
  formatCell,
  formatDay,
  formatNumber,
  formatSingle,
  formatTick,
  listed,
  columnLabel,
  mapChart,
  type Column,
  type DatasetResult,
  type MapComponent,
} from "@dipper/core/browser";

export type Cell = DatasetResult["current"]["rows"][number][string];

const LOCALE = "en-US";

export { formatCell, formatDay, formatNumber, formatSingle, formatTick };

/** A count, such as "1,234". */
export const formatCount = (n: number): string => n.toLocaleString(LOCALE);

/** A number of things, such as "1 row", "1,234 rows", or with `many` "2 people". */
export const counted = (n: number, one: string, many = `${one}s`): string =>
  `${formatCount(n)} ${n === 1 ? one : many}`;

const USD = new Intl.NumberFormat(LOCALE, { style: "currency", currency: "USD" });

/** An amount of US dollars spent or allowed, such as $62.50. */
export const usd = (amount: number): string => USD.format(amount);

/**
 * A day, or the day of an ISO instant, as midnight UTC, only to write it in words with a formatter
 * set to UTC, so it reads as the same day in any time zone. A calendar that picks days uses local
 * midnight instead (dateOf in inputs/date-range.ts).
 */
export const utcDateOf = (day: string): Date => new Date(`${day.slice(0, 10)}T00:00:00Z`);

const MONTH_DAY = new Intl.DateTimeFormat(LOCALE, {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const MONTH_YEAR = new Intl.DateTimeFormat(LOCALE, {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** A day's month, such as "Nov 2026". */
export const monthWords = (day: string): string => MONTH_YEAR.format(utcDateOf(day));

/** A day within the year, such as "Nov 6". */
export const monthDayWords = (day: string): string => MONTH_DAY.format(utcDateOf(day));

/** A span of days, both YYYY-MM-DD. */
interface Span {
  readonly from: string;
  readonly to: string;
}

/** A span as "Mar 3 – 9, 2024", "Mar 3 – Apr 2, 2024", or "Jan 1, 2023 – Jul 21, 2026". */
export function spanWords({ from, to }: Span): string {
  if (from === to) {
    return formatDay(from);
  }
  if (from.slice(0, 4) !== to.slice(0, 4)) {
    return `${formatDay(from)} – ${formatDay(to)}`;
  }
  const sameMonth = from.slice(0, 7) === to.slice(0, 7);
  const end = sameMonth ? String(Number(to.slice(8, 10))) : monthDayWords(to);
  return `${monthDayWords(from)} – ${end}, ${to.slice(0, 4)}`;
}

export { columnLabel };

/**
 * The columns' labels as one title, such as "Cost of goods sold and net sales with a cost", or
 * nothing without columns. Labels after the first start in lowercase, unless they start with an
 * acronym such as AOV or are in Title Case such as "Net Revenue", Cube's default.
 */
export function titleOf(columns: readonly Column[]): string | undefined {
  const labels = columns.map((column, index) =>
    index === 0 ? columnLabel(column) : lowerFirst(columnLabel(column)),
  );
  return labels.length === 0 ? undefined : listed(labels);
}

/**
 * A table's measures, the number columns it shows that the rows aren't grouped by, as a chart's
 * title names its measures.
 */
export function tableTitle(
  shown: readonly string[] | undefined,
  grouping: readonly string[],
  fields: readonly Column[],
): string | undefined {
  const columns = fields.filter(
    (c) =>
      c.type === "number" &&
      !grouping.includes(c.name) &&
      (shown === undefined || shown.includes(c.name)),
  );
  return titleOf(columns);
}

/** Lowercases a first word such as "Net", unless the next word starts in capitals too. */
const lowerFirst = (label: string): string =>
  /^\p{Lu}\p{Ll}+(?:$|\s+[^\p{Lu}\s])/u.test(label)
    ? label.charAt(0).toLowerCase() + label.slice(1)
    : label;

/** What a map calls its areas, by level. */
export const AREAS = { metro: "metros", state: "states", county: "counties", city: "cities" };

/** A map's own title, or the one its areas give it. */
export const mapTitle = (map: MapComponent): string =>
  map.title ?? (map.states ? "US markets" : `US ${AREAS[mapChart.levelOf(map)]}`);
