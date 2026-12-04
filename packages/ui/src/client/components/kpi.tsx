// A KPI tile: the value, and with a comparison, a pill with the change beneath it, colored good or
// bad by the component's direction or else the measure's, over the comparison's name. The pill
// always has its own row, whatever the value's length, so tiles in a row line up. The pill shows the
// previous value and its dates on hover, focus, or a tap. With no pill, as after a period of 0, the
// line names the previous value instead, and the pill's row stays empty. Without a comparison, the
// line says why there is none. The
// tile names its own dates only when the component sets `dates`, ahead of the rest of the line.
// A component's `compare` gives the tile another value to compare with in place of the period's
// (`compared`), such as a budget or the usual number by this hour: the pill shows the change
// against it, and the line always names it, since no date filter does.
// On an app's page, whose date filter names the comparison for every tile, a tile with a pill
// leaves the comparison's name out (`compareNamed`).
// The value counts up to itself once (count-up.tsx). A value that isn't a number, such as the
// latest order's time, shows as it is, with no change (kpi-single.tsx).
import type { ReactNode } from "react";
import type { Column, DatasetResult, NumberFormat } from "@dipper/core/browser";
import { columnLabel, formatNumber } from "../data/format.ts";
import { datesLabel } from "../data/periods.ts";
import { COMPARES } from "../inputs/date-range.ts";
import { ChangePill } from "./change-pill.tsx";
import { CountUp } from "./count-up.tsx";
import { FitValue } from "./fit-value.tsx";
import { KpiSingle } from "./kpi-single.tsx";

/** Values at or above this threshold auto-compact (e.g. $2.3M) unless compact is set to false. */
const AUTO_COMPACT_FROM = 1_000_000;

const LARGE_FONT_PX = 40;
const REGULAR_FONT_PX = 28;

interface KpiProps {
  /** The tile's name on its page, by which the page remembers its value has counted up. */
  readonly id?: string | undefined;
  readonly field: string;
  readonly result: DatasetResult;
  /**
   * True when the result's dates aren't known, as for a query's, so the tile shows only its value:
   * no change, comparison, or dates.
   */
  readonly periodUnknown?: boolean | undefined;
  /** Whether the tile names its dates. Left out, it doesn't. */
  readonly dates?: boolean | undefined;
  /**
   * Whether the line under a pill names the comparison, such as "vs. previous period". False on an
   * app's page, whose date filter already names it. Left out, it does.
   */
  readonly compareNamed?: boolean | undefined;
  /** The format the component sets, in place of the model's. */
  readonly format?: NumberFormat | undefined;
  /** The direction the component sets, in place of the model's. */
  readonly better?: Column["better"];
  /**
   * The client's time zone, given when the component sets `ago`, so a value that is a time says
   * how long ago it was.
   */
  readonly ago?: string | undefined;
  /** The value the component's `compare` names, which takes the comparison period's place. */
  readonly compared?: Compared | undefined;
  /** Home's tiles: the value at 40px, the loudest type on the page. Left out, it is 28px. */
  readonly large?: boolean | undefined;
}

/** A value to compare the tile's with, from anywhere, under the name the component gives it. */
export interface Compared {
  /** Such as "usual by this hour", shown after "vs.". */
  readonly label: string;
  /** Null when its dataset has no number there, and undefined until its dataset loads. */
  readonly value: number | null | undefined;
}

export function kpiTitle(field: string, result: DatasetResult | undefined): string | undefined {
  const column = result?.columns.find((c) => c.name === field);
  return column === undefined ? undefined : columnLabel(column);
}

const LARGE_STYLE = {
  baseSize: LARGE_FONT_PX,
  className: "text-[40px] leading-none font-extrabold tracking-[-0.04em] tabular-nums",
};
const REGULAR_STYLE = {
  baseSize: REGULAR_FONT_PX,
  className: "text-[28px] leading-none font-bold tracking-tight tabular-nums",
};

export function Kpi(props: KpiProps): ReactNode {
  const { field, result } = props;
  const found = result.columns.find((c) => c.name === field);
  const column = found === undefined ? undefined : asSet(found, props);
  if (column === undefined) {
    return <p className="text-sm text-fg-2">The dataset has no {field}.</p>;
  }
  if (column.type !== "number") {
    const cell = result.current.rows[0]?.[field] ?? null;
    return <KpiSingle column={column} cell={cell} ago={props.ago} />;
  }
  return <KpiNumber props={props} column={column} />;
}

function KpiNumber({
  props,
  column,
}: {
  readonly props: KpiProps;
  readonly column: Column;
}): ReactNode {
  const { id, field, result, format } = props;
  const value = numberAt(result.current.rows, field);
  const { written, exactTitle } = numberWriter(value, column.format, format);
  const { change, under, row } = beneath(props, { column, result, written }, value);
  const style = props.large === true ? LARGE_STYLE : REGULAR_STYLE;
  return (
    // Anchored to the tile's foot, so the space a short title leaves goes above the number, and
    // numbers, pills, and comparisons line up across a row.
    <div className="flex h-full min-w-0 flex-col justify-end gap-2">
      <div className="flex min-w-0 flex-col items-start gap-1.5">
        <FitValue
          text={value === null ? "–" : written(value)}
          baseSize={style.baseSize}
          title={exactTitle}
          className={style.className}
        >
          {value === null ? "–" : <CountUp id={id} value={value} written={written} />}
        </FitValue>
        {row ? <ChangeRow column={column} change={change} /> : null}
      </div>
      {under === "" ? null : <p className="text-xs text-fg-2">{under}</p>}
    </div>
  );
}

/** Formatter for a KPI value: auto-compacts millions and up unless compact is set, keeping the exact value for hover. */
function numberWriter(
  value: number | null,
  columnFormat: string | undefined,
  set: NumberFormat | undefined,
): { readonly written: (n: number) => string; readonly exactTitle: string | undefined } {
  const autoCompact = shouldAutoCompact(value, columnFormat, set);
  const effectiveFormat = autoCompact ? compactFormat(set) : set;
  return {
    written: (n: number) => formatNumber(n, columnFormat, effectiveFormat),
    exactTitle: autoCompact && value !== null ? formatNumber(value, columnFormat, set) : undefined,
  };
}

/** Whether a KPI value should auto-compact to M/B/T: millions and up, unless opted out or percent. */
function shouldAutoCompact(
  value: number | null,
  columnFormat: string | undefined,
  set: NumberFormat | undefined,
): boolean {
  if (value === null || set?.compact !== undefined) {
    return false;
  }
  const style = set?.style ?? columnFormat;
  return style !== "percent" && Math.abs(value) >= AUTO_COMPACT_FROM;
}

/** Compact format for an auto-compacted KPI, dropping whole-number decimals if set. */
function compactFormat(set: NumberFormat | undefined): NumberFormat {
  return {
    ...(set?.style === undefined ? {} : { style: set.style }),
    compact: true,
  };
}

/**
 * The column as the component sets it: its direction, and a percent where its format says so, so
 * that its change is in points, as a percent metric's is.
 */
function asSet(column: Column, { better, format }: KpiProps): Column {
  return {
    ...column,
    ...(better === undefined ? {} : { better }),
    ...(format?.style === "percent" ? { format: "percent" } : {}),
  };
}

/**
 * The pill's figures, the line under it, and whether the pill's row is kept: whenever there is a
 * change to show or a line beneath it.
 */
function beneath(props: KpiProps, shown: Shown, value: number | null) {
  if (props.periodUnknown === true) {
    return { change: null, under: "", row: false };
  }
  const dates = props.dates === true;
  if (props.compared !== undefined) {
    const { change, said } = against(props.compared, shown, value);
    const parts = [dates ? datesLabel(shown.result.current.dates) : null, said];
    return { change, under: parts.filter((part) => part !== null).join(" · "), row: true };
  }
  const change = changeOf(shown, value);
  const pill = change !== null;
  const under = underLine({ ...shown, pill, dates, named: props.compareNamed !== false });
  return { change, under, row: pill || under !== "" };
}

/**
 * The pill's figures against a value the component names, and the line's words for it: its name
 * under a pill, and its value too when there is no change to show, as from 0.
 */
function against({ label, value: other }: Compared, { written }: Shown, value: number | null) {
  if (other === undefined) {
    return { change: null, said: null };
  }
  if (other === null) {
    return { change: null, said: `No data for ${label}` };
  }
  if (value === null || other === 0) {
    return { change: null, said: `vs. ${written(other)} ${label}` };
  }
  const name = `${label.charAt(0).toUpperCase()}${label.slice(1)}`;
  const change = { value, previous: other, previousText: `${name}: ${written(other)}` };
  return { change, said: `vs. ${label}` };
}

interface ChangeRowProps {
  readonly column: Column;
  readonly change: ReturnType<typeof changeOf>;
}

/** The pill's row, which is kept, empty, when the line beneath has no pill to sit under. */
function ChangeRow({ column, change }: ChangeRowProps): ReactNode {
  return (
    <div data-slot="change" className="flex h-6 items-center">
      {change === null ? null : <ChangePill column={column} {...change} />}
    </div>
  );
}

interface Shown {
  readonly column: Column;
  readonly result: DatasetResult;
  /** A value as the tile writes it. */
  readonly written: (value: number) => string;
}

interface UnderProps extends Shown {
  /** Whether a pill shows the change, and so the previous value on hover. */
  readonly pill: boolean;
  /** Whether the line starts with the tile's dates. */
  readonly dates: boolean;
  /** Whether the line names the comparison under a pill. */
  readonly named: boolean;
}

/** The tile's dates when it shows them, then the comparison's name, or why there is none. */
function underLine({ dates, ...shown }: UnderProps): string {
  const parts = [dates ? datesLabel(shown.result.current.dates) : null, comparedWith(shown)];
  return parts.filter((part) => part !== null).join(" · ");
}

/** What the value is compared with, or why it isn't. Null when there is nothing to say. */
function comparedWith(props: Omit<UnderProps, "dates">): string | null {
  const { column, result, written, pill, named } = props;
  if (result.comparison === null) {
    return result.note;
  }
  const name = nameOf(result.comparison.compare).toLowerCase();
  if (pill) {
    return named ? `vs. ${name}` : null;
  }
  const previous = numberAt(result.comparison.rows, column.name);
  return previous === null ? `No data for the ${name}` : `vs. ${written(previous)} ${name}`;
}

/** The pill's figures, or null when there is no change to show, as from 0 or without data. */
function changeOf({ column, result, written }: Shown, value: number | null) {
  if (result.comparison === null) {
    return null;
  }
  const { compare, dates, rows } = result.comparison;
  const previous = numberAt(rows, column.name);
  if (value === null || previous === null || previous === 0) {
    return null;
  }
  const previousText = `${nameOf(compare)}: ${written(previous)} · ${datesLabel(dates)}`;
  return { value, previous, previousText };
}

/** Such as "Previous period", as the date filter names it. */
function nameOf(compare: string): string {
  return COMPARES.find((c) => c.value === compare)?.label ?? compare;
}

function numberAt(rows: DatasetResult["current"]["rows"], field: string): number | null {
  const cell = rows[0]?.[field];
  return typeof cell === "number" ? cell : null;
}
