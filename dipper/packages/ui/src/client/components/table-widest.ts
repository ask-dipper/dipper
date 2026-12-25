// The widest values of each column a table shows, across every row it has, as the page writes
// them (concept/apps.md#components). The table sizes its columns to these instead of to the rows
// in view, so the columns keep their widths while it sorts and scrolls.
import {
  decimalsOf,
  formatCell,
  formatDay,
  numberFormatOf,
  numberFormatter,
  styleOf,
  type Column,
  type DatasetResult,
  type Formats,
} from "@dipper/core/browser";
import { isPictured, type Settled } from "./table-display.ts";

type Row = DatasetResult["current"]["rows"][number];

/** How many of a text column's longest values count: the longest isn't always the widest. */
const LONGEST = 3;
/** More characters than any cell shows before it is cut, so a huge value isn't copied whole. */
const MOST_CHARACTERS = 200;

/** Up to the last whole number with this many digits, the integer part and its grouping
 * can't get longer. Below one (especially for percentages) or past exact powers of ten,
 * keep only the bound we've actually seen. */
function throughSameDigits(amount: number): number {
  if (amount < 1) {
    return amount;
  }
  const digits = String(Math.trunc(amount)).length;
  const next = 10 ** digits;
  return Number.isSafeInteger(next) ? Math.max(amount, next - 1) : amount;
}

/** Intl writes the minus sign on negative zero too. */
const hasMinus = (value: number): boolean => value < 0 || Object.is(value, -0);

/**
 * Once a label uses all its decimal places, no smaller magnitude with the same sign and
 * precision can beat it. Track each separately: $100 is shorter than $99.99, and a plain
 * 12 doesn't rule out 11.23. Compact labels change units, so always write those in full.
 */
function numberCandidates(column: Column, formats: Formats): (value: number) => string {
  const set = numberFormatOf(formats, column.name);
  const format = numberFormatter(column.format, set);
  if (set?.compact === true) {
    return format;
  }
  const style = set?.style ?? styleOf(column.format);
  const fixed = set?.decimals !== undefined || style === "currency";
  // In the page's en-US format the decimal places end at the last digit, before any %.
  const end = style === "percent" ? 2 : 1;
  const positive: number[] = [];
  const negative: number[] = [];
  return (value) => {
    if (!Number.isFinite(value)) {
      return format(value);
    }
    const digits = !fixed && Number.isInteger(value) ? 0 : decimalsOf(column.format, set, value);
    const limits = hasMinus(value) ? negative : positive;
    const amount = Math.abs(value);
    if (amount <= (limits[digits] ?? -1)) {
      return "";
    }
    const text = format(value);
    if (fixed || digits === 0 || text.at(-digits - end) === ".") {
      limits[digits] = throughSameDigits(amount);
    }
    return text;
  };
}

/** The longest text among the column's numbers, in the format the table writes them in. */
function widestNumber(column: Column, rows: readonly Row[], formats: Formats): string[] {
  const format = numberCandidates(column, formats);
  let widest = "";
  for (const row of rows) {
    const value = row[column.name];
    const text = typeof value === "number" ? format(value) : "";
    if (text.length > widest.length) {
      widest = text;
    }
  }
  return widest === "" ? [] : [widest];
}

/**
 * The longest label among the column's dates. A label's length depends on its month, its year,
 * and whether its day has two digits, so one date stands for all that share those.
 */
function widestDay(column: Column, rows: readonly Row[]): string[] {
  const kinds = new Set<string>();
  for (const row of rows) {
    const value = row[column.name];
    if (typeof value === "string" && value.length >= 10) {
      kinds.add(`${value.slice(0, 8)}${value.slice(8, 10) < "10" ? "08" : "28"}`);
    }
  }
  const labels = [...kinds].map(formatDay).toSorted((a, b) => b.length - a.length);
  return labels.slice(0, 1);
}

/** The column's few longest values as text. */
function longestTexts(column: Column, rows: readonly Row[]): string[] {
  const longest: string[] = [];
  for (const row of rows) {
    const value = row[column.name];
    if (value === null || value === undefined) {
      continue;
    }
    const text = formatCell(value, column);
    if (longest.length < LONGEST || text.length > (longest.at(-1)?.length ?? 0)) {
      if (!longest.includes(text)) {
        longest.push(text);
        longest.sort((a, b) => b.length - a.length);
        longest.length = Math.min(longest.length, LONGEST);
      }
    }
  }
  return longest.map((text) => text.slice(0, MOST_CHARACTERS));
}

export interface Widest {
  /** The dataset's rows for the current period, all of them. */
  readonly rows: readonly Row[];
  readonly formats: Formats;
  readonly cells?: Settled | undefined;
}

/** For each column the table shows, in order, the texts its width has to fit. */
export function widestTexts(
  shown: readonly Column[],
  { rows, formats, cells }: Widest,
): string[][] {
  return shown.map((column) => {
    if (isPictured(cells, column)) {
      return [];
    }
    if (column.type === "number") {
      return widestNumber(column, rows, formats);
    }
    return column.type === "time" ? widestDay(column, rows) : longestTexts(column, rows);
  });
}
