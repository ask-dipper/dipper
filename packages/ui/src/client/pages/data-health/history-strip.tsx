// A load's days in its History dialog: as a strip from its first day to today, loaded days filled
// and the rest marked, then in words (concept/data-stack.md#history).
import {
  addDays,
  daysBetween,
  historyDaysIn,
  historyGoing,
  intersectHistorySpans,
  type HistoryDays,
  type HistoryLoad,
  type HistorySpan,
} from "@dipper/core/browser";
import type { ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { counted, formatCount, formatDay, monthWords, spanWords } from "../../data/format.ts";

/** Where a day starts along the strip, in percent. */
function placeOf(day: string, days: HistoryDays): number {
  return (daysBetween(days.first, day) / historyDaysIn({ from: days.first, to: days.last })) * 100;
}

type Kind = "missing" | "waiting" | "failed";
type Piece = HistorySpan & { readonly kind: Kind };

/**
 * The strip's marked spans: days the history load under way is still to load, days the last one
 * failed, and the rest of the days not loaded.
 */
function piecesOf(days: HistoryDays, run: HistoryLoad | undefined): readonly Piece[] {
  const kind: Kind | undefined = historyGoing(run)
    ? "waiting"
    : run?.status === "failed"
      ? "failed"
      : undefined;
  if (run === undefined || kind === undefined) {
    return days.missing.map((span) => ({ ...span, kind: "missing" as const }));
  }
  // Each gap in three: before the history load's days, among them, and after them.
  const before = { from: days.first, to: addDays(run.from, -1) };
  const after = { from: addDays(run.to, 1), to: days.last };
  return [
    ...intersectHistorySpans(days.missing, before).map((span) => ({
      ...span,
      kind: "missing" as const,
    })),
    ...intersectHistorySpans(days.missing, run).map((span) => ({ ...span, kind })),
    ...intersectHistorySpans(days.missing, after).map((span) => ({
      ...span,
      kind: "missing" as const,
    })),
  ];
}

const HATCH = "bg-[repeating-linear-gradient(135deg,var(--hatch)_0_1.5px,transparent_1.5px_6px)]";
const PIECE: Readonly<Record<Kind, string>> = {
  missing: `bg-sunken [--hatch:var(--theme-border-strong)] ${HATCH}`,
  waiting: `bg-info-bg [--hatch:var(--theme-info)] ${HATCH}`,
  failed: "bg-bad",
};

/** A small arrow above a span too narrow to see, in its kind's color. */
const MARKER =
  "before:absolute before:-top-2 before:left-1/2 before:-translate-x-1/2 before:border-x-4 before:border-t-[5px] before:border-x-transparent";
const MARK: Readonly<Record<Kind, string>> = {
  missing: "before:border-t-fg-3",
  waiting: "before:border-t-info",
  failed: "before:border-t-bad",
};

const WORD: Readonly<Record<Kind, string>> = {
  missing: "not loaded",
  waiting: "still to load",
  failed: "failed",
};

/** The years along a strip: each January 1 after the first day. */
function yearsOf(days: HistoryDays): readonly string[] {
  const start = Number(days.first.slice(0, 4)) + 1;
  const end = Number(days.last.slice(0, 4));
  return Array.from(
    { length: Math.max(0, end - start + 1) },
    (_each, at) => `${String(start + at)}-01-01`,
  );
}

interface StripProps {
  readonly days: HistoryDays;
  /** The newest history load, whose days show as loading or failed. */
  readonly run: HistoryLoad | undefined;
  readonly label: string;
}

/** Every day the load can hold, left to right: loaded days filled, the rest marked. */
export function DaysStrip({ days, run, label }: StripProps): ReactNode {
  const years = yearsOf(days);
  return (
    <div className="flex flex-col gap-1">
      <div
        role="img"
        aria-label={`${label}: ${counted(days.loaded, "day")} loaded, ${counted(days.missingDays, "day")} not loaded`}
        className="relative h-3.5 rounded-[4px] bg-good"
      >
        {years.map((day) => (
          <span
            key={day}
            aria-hidden
            className="absolute inset-y-0 border-l border-card/70"
            style={{ left: `${String(placeOf(day, days))}%` }}
          />
        ))}
        {piecesOf(days, run).map((piece) => (
          <StripPiece key={piece.from} piece={piece} days={days} />
        ))}
      </div>
      <div aria-hidden className="relative h-4 text-[11.5px] leading-4 text-fg-3 tabular-nums">
        <span className="absolute left-0">{monthWords(days.first)}</span>
        {years.map((day) =>
          placeOf(day, days) < 8 || placeOf(day, days) > 92 ? null : (
            <span
              key={day}
              className="absolute -translate-x-1/2"
              style={{ left: `${String(placeOf(day, days))}%` }}
            >
              {day.slice(0, 4)}
            </span>
          ),
        )}
        <span className="absolute right-0">Today</span>
      </div>
    </div>
  );
}

function StripPiece({
  piece,
  days,
}: {
  readonly piece: Piece;
  readonly days: HistoryDays;
}): ReactNode {
  const left = placeOf(piece.from, days);
  const right = placeOf(addDays(piece.to, 1), days);
  return (
    <span
      aria-hidden
      title={`${spanWords(piece)}: ${counted(historyDaysIn(piece), "day")} ${WORD[piece.kind]}`}
      className={cn(
        "absolute inset-y-0 min-w-[3px]",
        left <= 0 ? "rounded-l-[4px]" : "",
        right >= 100 ? "rounded-r-[4px]" : "",
        PIECE[piece.kind],
        right - left < 2 ? [MARKER, MARK[piece.kind]] : "",
      )}
      style={{ left: `${String(left)}%`, width: `${String(right - left)}%` }}
    />
  );
}

/** The gaps the facts name one by one. The days of the rest are counted. */
const NAMED = 4;

/** What days the load holds, how many are loaded, and each span that isn't. */
export function DaysFacts({ days }: { readonly days: HistoryDays }): ReactNode {
  const all = historyDaysIn({ from: days.first, to: days.last });
  const named = days.missing.slice(0, NAMED);
  const unnamed = days.missingDays - named.reduce((total, span) => total + historyDaysIn(span), 0);
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px] tabular-nums">
      <dt className="text-fg-3">All days</dt>
      <dd className="text-foreground">
        {formatDay(days.first)} to today
        <span className="text-fg-3"> · {counted(all, "day")}</span>
      </dd>
      <dt className="text-fg-3">Loaded</dt>
      <dd className="text-foreground">
        {days.missingDays === 0 ? `All ${formatCount(all)} days` : counted(days.loaded, "day")}
      </dd>
      <dt className="text-fg-3">Not loaded</dt>
      <dd className="text-foreground">
        {days.missingDays === 0 ? (
          <span className="text-fg-2">None</span>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {named.map((span) => (
              <li key={span.from}>
                {spanWords(span)}
                <span className="text-fg-3"> · {counted(historyDaysIn(span), "day")}</span>
              </li>
            ))}
            {unnamed > 0 ? (
              <li className="text-fg-3">and {counted(unnamed, "more day")} in other gaps</li>
            ) : null}
          </ul>
        )}
      </dd>
    </dl>
  );
}
