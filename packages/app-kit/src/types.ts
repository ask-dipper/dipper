// What Dipper hands a custom component (concept/custom-components.md#what-the-code-receives), and
// the messages its frame and the page send each other. Plain types with no imports, so checking a
// component's code doesn't read all of Dipper's contracts.

export type Cell = string | number | boolean | null;
export type Row = Readonly<Record<string, Cell>>;

/** A column of a dataset's result, such as orders.net_revenue. */
export interface Column {
  /**
   * Its key in each row. A date grouped by day, week or month ends in that grain, such as
   * sales.happened_at.day.
   */
  readonly name: string;
  readonly title: string;
  /** The title without the cube's name, such as Net Revenue. */
  readonly shortTitle?: string;
  readonly type: "number" | "string" | "time" | "boolean" | "geo";
  /** How the model writes it: currency, percent, or number. */
  readonly format?: string;
  /** Which way a measure is better. */
  readonly better?: "higher" | "lower";
}

interface Period {
  /** The first day, such as 2026-11-01, or null for an open start. */
  readonly first: string | null;
  readonly last: string | null;
}

export interface Dates {
  readonly match: "in" | "not_in" | "null" | "not_null";
  readonly periods: readonly Period[];
}

/** One dataset's result, as the page holds it. */
export interface Dataset {
  readonly columns: readonly Column[];
  readonly rows: readonly Row[];
  /** The days the rows cover, or null for all of them. */
  readonly dates: Dates | null;
  /** True when the dataset has more rows than the page holds. */
  readonly truncated: boolean;
  /** The comparison's rows, or null when the page compares nothing. */
  readonly comparison: {
    readonly rows: readonly Row[];
    readonly dates: Dates;
    readonly truncated: boolean;
  } | null;
  /** The instant the data is complete up to, or null when it isn't known. */
  readonly asOf: string | null;
}

export type OptionValue = string | number | boolean | null;

export interface NumberStyle {
  readonly style?: "number" | "currency" | "percent";
  readonly decimals?: number;
  /** True writes $1.2M for 1,200,000. */
  readonly compact?: boolean;
}

/** Writes numbers and dates as the rest of the app does. */
export interface Format {
  /** A cell of the column, such as $41,280 or Mar 1, 2026. */
  (value: Cell | undefined, column?: Column, style?: NumberStyle): string;
  /** A number with no column of its own, such as a ratio the code worked out. */
  readonly number: (value: number, style?: NumberStyle) => string;
  /** A number on an axis, shortened to $1.2M. */
  readonly tick: (value: number, column?: Column) => string;
}

export interface ComponentProps<
  Options extends Readonly<Record<string, OptionValue>> = Readonly<Record<string, OptionValue>>,
> {
  /** The main dataset's result. Undefined only for a card with no dataset. */
  readonly data: Dataset | undefined;
  /** The results of the datasets in the card's `also`, by name. */
  readonly datasets: Readonly<Record<string, Dataset>>;
  /**
   * The values of the inputs the card's datasets read and those it may set. They change at once,
   * and `data` follows when it arrives. A value is null when nothing is chosen, text or a number,
   * a list for an input that takes several, a date range such as
   * { operator: "between", start: "2026-11-01", end: "2026-11-30" }, or { op, args } when the
   * person picked a rule such as "is not". Check its type before you print or compare it.
   */
  readonly inputs: Readonly<Record<string, unknown>>;
  /** What each of those inputs starts as, to go back to with setInput. */
  readonly defaults: Readonly<Record<string, unknown>>;
  /** True while newer results for the current inputs are on their way. */
  readonly loading: boolean;
  /** The card's settings. One that neither the card nor a default in options.json sets is null. */
  readonly options: Options;
  /** The body's size in pixels. */
  readonly size: { readonly width: number; readonly height: number };
  readonly format: Format;
  /**
   * The color for a series, as a CSS value. Give the dimension it is a value of, such as
   * customers.channel: a value the theme maps has its color on every card, and any other takes the
   * next free one.
   */
  readonly seriesColor: (value: string, dimension?: string) => string;
}

interface OfferedColumn {
  readonly name: string;
  /** The heading in the file. The name when left out. */
  readonly title?: string;
}

/** Rows the code worked out, at most 10,000, which people download as "Export what's shown". */
export interface OfferedDownload {
  /** The file's name, without .csv. */
  readonly name: string;
  readonly columns: readonly (string | OfferedColumn)[];
  /** Undefined, NaN and Infinity are written as empty cells. */
  readonly rows: readonly Readonly<Record<string, Cell | undefined>>[];
}

/** What the page has told the frame so far. */
export interface HostProps {
  /** Counts up. The frame says which props it has drawn by it. */
  readonly seq: number;
  readonly data: Dataset | null;
  readonly datasets: Readonly<Record<string, Dataset>>;
  readonly inputs: Readonly<Record<string, unknown>>;
  readonly defaults: Readonly<Record<string, unknown>>;
  readonly loading: boolean;
  readonly options: Readonly<Record<string, OptionValue>>;
  /** Palette slots by dimension, then value. */
  readonly colors: Readonly<Record<string, Readonly<Record<string, number>>>>;
}

/**
 * What the page sends each time something the component reads changes: only the parts that did,
 * and of `datasets` only the ones that did, with undefined for one it no longer reads. The first
 * message has every part.
 */
export interface PropsMessage extends Partial<Omit<HostProps, "datasets">> {
  readonly type: "dipper:props";
  readonly seq: number;
  readonly datasets?: Readonly<Record<string, Dataset | undefined>>;
}
