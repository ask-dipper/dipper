// Number and date labels, from the column's type and the model's format, or the format a component
// sets instead: what a component writes on the page, and what app.check says it shows. Browser
// code reads this too, so nothing here reaches a Node module.
import Type, { type Static } from "typebox";
import type { Column, QueryResult } from "../cube/schema.ts";
import { minutesOf } from "../dates/grain.ts";

export type FormatCell = QueryResult["rows"][number][string];

const LOCALE = "en-US";
/** Cube names currency formats but not the currency. Client zero reports in dollars. */
const CURRENCY = "USD";

/** The most digits after the decimal point a format asks for. */
export const MOST_DECIMALS = 6;

/** How a component writes a number, in place of the model's format (concept/apps.md#number-formats). */
export const NumberFormat = Type.Object(
  {
    style: Type.Optional(
      Type.Enum(["number", "currency", "percent"], {
        description:
          "currency writes dollars, percent writes a fraction such as 0.25 as 25%, and number writes neither. The model's format when unset.",
      }),
    ),
    decimals: Type.Optional(
      Type.Integer({
        minimum: 0,
        maximum: MOST_DECIMALS,
        description:
          "How many digits follow the decimal point, rounding to them: 0 writes $1,204, and 2 writes $1,204.00. With compact, the digits after the point of the shortened number, such as $1.2M for 1.",
      }),
    ),
    compact: Type.Optional(
      Type.Boolean({
        description:
          "True shortens thousands, millions, and billions to K, M, and B, such as $1.2M. A chart's axis is compact unless this is false.",
      }),
    ),
  },
  { additionalProperties: false, minProperties: 1 },
);
export type NumberFormat = Static<typeof NumberFormat>;

/** The formats a component sets: one for every number it shows, and others for single fields. */
export interface Formats {
  readonly format?: NumberFormat | undefined;
  readonly formats?: Readonly<Record<string, NumberFormat>> | undefined;
  /**
   * Fields the component's own format leaves alone, such as a chart's x, which isn't one of the
   * values the format is for. Only a format set for the field itself reaches them.
   */
  readonly plain?: readonly string[] | undefined;
}

/** The format a component sets for a field, with the field's own over the component's. */
export function numberFormatOf(component: Formats, field: string): NumberFormat | undefined {
  const own = component.formats?.[field];
  if (component.plain?.includes(field) === true) {
    return own;
  }
  return own === undefined ? component.format : { ...component.format, ...own };
}

/** A raw name as words, such as "Change per period" or "Customer ID". */
export function nameInWords(name: string): string {
  const words = name
    .replaceAll("_", " ")
    .trim()
    .replace(/\bid\b/gu, "ID");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Only prettify a raw field name. A chosen label or model title wins. */
export function columnLabel(column: Column): string {
  const { shortTitle, title, name } = column;
  if (
    shortTitle !== undefined ||
    title !== name ||
    !/^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/u.test(title)
  ) {
    return shortTitle ?? title;
  }
  return nameInWords(title);
}

/** A cell as a label: numbers in the column's format or the one set, times as dates. */
export function formatCell(
  value: FormatCell | undefined,
  column: Column,
  set?: NumberFormat,
): string {
  if (value === null || value === undefined) {
    return "–";
  }
  if (typeof value === "number") {
    return formatNumber(value, column.format, set);
  }
  if (column.type === "time" && typeof value === "string") {
    return hasClockTime(column) ? formatTime(value) : formatDay(value.slice(0, 10));
  }
  return String(value);
}

type Style = NonNullable<NumberFormat["style"]>;

/** The style a format from the model gives a number, which a format with no style keeps. */
export const styleOf = (format: string | undefined): Style =>
  format === "currency" || format === "percent" ? format : "number";

/** The most digits after the point when a component sets none. */
function defaultDigits(style: Style, compact: boolean): number {
  if (compact) {
    return 1;
  }
  return style === "percent" ? 1 : 2;
}

/** Thresholds for whole units when the component sets no decimal places. */
const WHOLE_DOLLARS_FROM = 100;
const WHOLE_NUMBERS_FROM = 1000;

/** Round large numbers to units and currency from $100 to dollars. */
function useWholeUnits(style: Style, compact: boolean, value: number): boolean {
  const threshold = style === "currency" ? WHOLE_DOLLARS_FROM : WHOLE_NUMBERS_FROM;
  return !compact && style !== "percent" && Math.round(Math.abs(value) * 100) >= threshold * 100;
}

/**
 * How many digits after the point a format writes at most: its own, or its style's usual. Given
 * the value, account for whole units from $100 for currency and 1,000 for plain numbers.
 */
export function decimalsOf(format?: string, set: NumberFormat = {}, value?: number): number {
  const style = set.style ?? styleOf(format);
  const compact = set.compact === true && style !== "percent";
  if (set.decimals !== undefined) {
    return set.decimals;
  }
  return value !== undefined && useWholeUnits(style, compact, value)
    ? 0
    : defaultDigits(style, compact);
}

/**
 * The formats made so far, by what sets them up. Setting a format up costs far more than using it,
 * and a table writes every cell of a column the same way, so each is made once.
 */
const FORMATTERS = new Map<string, Intl.NumberFormat>();

/**
 * Writes numbers in the model's format: currency, percent (a fraction such as 0.25), or plain.
 * What a component sets replaces that part of it. Unless it sets decimals, an amount of $100 or
 * more is written in whole dollars, and plain numbers from 1,000 in whole units.
 */
export function numberFormatter(
  format?: string,
  set: NumberFormat = {},
): (value: number) => string {
  const style = set.style ?? styleOf(format);
  // A percent is never in the thousands, so it has nothing to shorten.
  const compact = set.compact === true && style !== "percent";
  const formatter = formatterFor(style, compact, set.decimals);
  if (set.decimals !== undefined || style === "percent" || compact) {
    return (value) => formatter.format(value);
  }
  const whole = formatterFor(style, compact, 0);
  return (value) => (useWholeUnits(style, compact, value) ? whole : formatter).format(value);
}

/** The format for these settings, made once. */
function formatterFor(
  style: Style,
  compact: boolean,
  decimals: number | undefined,
): Intl.NumberFormat {
  const key = `${style} ${String(compact)} ${String(decimals)}`;
  const formatter = FORMATTERS.get(key) ?? made(style, compact, decimals);
  FORMATTERS.set(key, formatter);
  return formatter;
}

function made(style: Style, compact: boolean, decimals: number | undefined): Intl.NumberFormat {
  // A compact amount writes no trailing zero, such as $40K. Saying so outright keeps engines
  // that take the currency's two digits as the least, such as Node 22's, from writing $40.0K.
  const digits =
    decimals === undefined
      ? {
          ...(compact ? { minimumFractionDigits: 0 } : {}),
          maximumFractionDigits: defaultDigits(style, compact),
        }
      : { minimumFractionDigits: decimals, maximumFractionDigits: decimals };
  return new Intl.NumberFormat(LOCALE, {
    ...(style === "number" ? {} : { style }),
    ...(style === "currency" ? { currency: CURRENCY } : {}),
    notation: compact ? "compact" : "standard",
    // No minus on a zero, nor on a negative number that rounds to one.
    signDisplay: "negative",
    ...digits,
  });
}

/** One number in the model's format, or the one a component sets. */
export function formatNumber(value: number, format?: string, set: NumberFormat = {}): string {
  return numberFormatter(format, set)(value);
}

const TICKS = new Map<Style, Intl.NumberFormat>();

/**
 * Writes an axis's ticks. Three figures, or one decimal where that says more, tell neighboring
 * ticks apart at any size: 0.005 and 0.01, or 1.25K and 1.5K.
 */
function tickFormatter(style: Style): Intl.NumberFormat {
  const ticks =
    TICKS.get(style) ??
    new Intl.NumberFormat(LOCALE, {
      ...(style === "number" ? {} : { style }),
      ...(style === "currency" ? { currency: CURRENCY } : {}),
      notation: "compact",
      signDisplay: "negative",
      minimumFractionDigits: 0,
      maximumFractionDigits: 1,
      maximumSignificantDigits: 3,
      roundingPriority: "morePrecision",
    });
  TICKS.set(style, ticks);
  return ticks;
}

/**
 * A number on a chart's axis: compact, so labels stay short, unless the component says whether
 * to be. Its decimals count only then, since they were set for whole values, not shortened ones.
 */
export function formatTick(value: number, format?: string, set: NumberFormat = {}): string {
  if (set.compact !== undefined) {
    return formatNumber(value, format, set);
  }
  return tickFormatter(set.style ?? styleOf(format)).format(value);
}

/** Whether the column is a time bucket shorter than a day, such as orders.ordered_at.minute_30. */
function hasClockTime(column: Column): boolean {
  const grain = column.name.split(".").at(2) ?? "";
  return grain === "second" || minutesOf(grain) !== undefined;
}

/** ICU versions differ on whether a date and time are joined by " at " or a comma. */
export function formatDateTime(format: Intl.DateTimeFormat, time: Date): string {
  return format.format(time).replace(" at ", ", ").replaceAll(" ", " ");
}

const CLOCK = new Intl.DateTimeFormat(LOCALE, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
});

/**
 * A bucket's start such as 2026-11-14T13:30:00.000 as Nov 14, 1:30 PM. Cube writes it on the
 * client's clock, so the label is in the client's time zone wherever it is read.
 */
function formatTime(bucket: string): string {
  const time = new Date(`${bucket.slice(0, 19)}Z`);
  return Number.isNaN(time.getTime()) ? bucket : formatDateTime(CLOCK, time);
}

const DAY = new Intl.DateTimeFormat(LOCALE, { dateStyle: "medium", timeZone: "UTC" });

/** A day such as 2026-03-01 as Mar 1, 2026. */
export function formatDay(day: string): string {
  return DAY.format(new Date(`${day}T00:00:00Z`));
}

const STAMP = new Intl.DateTimeFormat(LOCALE, {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
});

/**
 * One date and time, such as 2026-11-22T10:29:50.000, as Nov 22, 2026, 10:29 AM, on the clock it
 * is written in. A value with no time of day, or at midnight, as a day alone has, is the day.
 */
function formatStamp(value: string): string {
  const clock = value.slice(11, 19);
  if (clock === "" || clock === "00:00:00") {
    return /^\d{4}-\d{2}-\d{2}/.test(value) ? formatDay(value.slice(0, 10)) : value;
  }
  const time = new Date(`${value.slice(0, 10)}T${clock}Z`);
  return Number.isNaN(time.getTime()) ? value : formatDateTime(STAMP, time);
}

/**
 * The one value a KPI shows large (concept/apps.md#components): a number in its format, a date
 * and time with its clock, and anything else as it is.
 */
export function formatSingle(
  value: FormatCell | undefined,
  column: Column,
  set?: NumberFormat,
): string {
  return column.type === "time" && typeof value === "string"
    ? formatStamp(value)
    : formatCell(value, column, set);
}

/** Values a KPI shows large at or above this are shortened, such as $2.3M. */
const AUTO_COMPACT_FROM = 1_000_000;

/**
 * The format a KPI writes its value in: the component's, shortened from a million up unless it sets
 * `compact` itself or the value is a percent.
 */
export function singleFormat(
  value: FormatCell | undefined,
  columnFormat: string | undefined,
  set?: NumberFormat,
): NumberFormat | undefined {
  const style = set?.style ?? columnFormat;
  return typeof value !== "number" ||
    set?.compact !== undefined ||
    style === "percent" ||
    Math.abs(value) < AUTO_COMPACT_FROM
    ? set
    : { ...(set?.style === undefined ? {} : { style: set.style }), compact: true };
}
