// A KPI whose value isn't a number: one date, time, or piece of text from its dataset's first row,
// shown large as it is, such as the latest order's time (concept/apps.md#components). It has no
// change to show. A time can say how long ago it was beneath, which keeps itself current.
import { clockIn, type Column } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { useRefreshedAt } from "../data/refresh.ts";
import { formatSingle, type Cell } from "../data/format.ts";
import { sinceText } from "../data/when.ts";

/** How often "12 minutes ago" is worked out again. */
const STEP_MS = 30_000;

interface KpiSingleProps {
  readonly column: Column;
  /** The first row's value, or null when the row has none. */
  readonly cell: Cell;
  /** The client's time zone, given when the tile says how long ago its time was. */
  readonly ago?: string | undefined;
}

export function KpiSingle({ column, cell, ago }: KpiSingleProps): ReactNode {
  const text = formatSingle(cell, column);
  return (
    <div className="flex h-full flex-col justify-end gap-2">
      <p
        title={text}
        className="line-clamp-2 text-headline leading-tight font-bold tracking-tight break-words tabular-nums"
      >
        {text}
      </p>
      {ago === undefined || column.type !== "time" || typeof cell !== "string" ? null : (
        <Ago value={cell} timezone={ago} />
      )}
    </div>
  );
}

/** How long ago the time was, worked out again as time passes. Nothing for a day with no time. */
function Ago({
  value,
  timezone,
}: {
  readonly value: string;
  readonly timezone: string;
}): ReactNode {
  const now = new Date(useRefreshedAt(STEP_MS));
  const text = agoText(value, now, timezone);
  return text === null ? null : <p className="text-caption text-fg-2">{text}</p>;
}

/**
 * How long before `now` a time was, such as "12 minutes ago". Null for a day with no time of day,
 * a time still to come, or text that isn't a time.
 */
function agoText(value: string, now: Date, timezone: string): string | null {
  if (value.length <= "2026-11-22".length) {
    return null;
  }
  const then = instantOf(value, now, timezone);
  return then === null || then.getTime() > now.getTime()
    ? null
    : sinceText(then.toISOString(), now, timezone);
}

/**
 * The moment a time names. One with no offset is on the client's clock, as Cube writes times.
 */
function instantOf(value: string, now: Date, timezone: string): Date | null {
  const zoned = /(?:Z|[+-]\d{2}:?\d{2})$/.test(value);
  const then = Date.parse(zoned ? value : `${value.slice(0, 19)}Z`);
  if (Number.isNaN(then)) {
    return null;
  }
  if (zoned) {
    return new Date(then);
  }
  // Read by the offset at now first, then by the offset at that moment, since the client's clocks
  // may have changed in between.
  const near = new Date(now.getTime() - (clockAt(timezone, now) - then));
  return new Date(near.getTime() - (clockAt(timezone, near) - then));
}

/** The time zone's clock at a moment, read as if it were UTC, as a time with no offset is. */
function clockAt(timezone: string, moment: Date): number {
  return Date.parse(`${clockIn(timezone, moment)}Z`);
}
