// The days copied from another pipeline, in a load's History dialog: the first and the last, and
// those between them that the copy holds only in part. Such days have rows, so no check finds them.
import type { HistorySpan } from "@dipper/core/browser";
import { XIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { formatDay } from "../../data/format.ts";
import { localDateOf } from "../../inputs/date-range.ts";
import { DayPopover } from "../../inputs/day-picker.tsx";

/** The copy's days as the form holds them. There is no last day until the person picks it. */
export interface CopiedDays {
  readonly from: string;
  readonly to: string | undefined;
  readonly leaveOut: readonly HistorySpan[];
}

export const inWords = ({ from, to }: HistorySpan): string =>
  from === to ? formatDay(from) : `${formatDay(from)} to ${formatDay(to)}`;

/** The spans in order, with those that share a day made one. */
export function joinedSpans(spans: readonly HistorySpan[]): HistorySpan[] {
  const joined: HistorySpan[] = [];
  for (const span of spans.toSorted((a, b) => a.from.localeCompare(b.from))) {
    const last = joined.at(-1);
    if (last !== undefined && span.from <= last.to) {
      joined[joined.length - 1] = { from: last.from, to: span.to > last.to ? span.to : last.to };
    } else {
      joined.push(span);
    }
  }
  return joined;
}

/** The days with what is left out kept inside them, as after an end moves. */
function fitted({ from, to, leaveOut }: CopiedDays): CopiedDays {
  const inside = leaveOut
    .map((span) => ({
      from: span.from < from ? from : span.from,
      to: to !== undefined && span.to > to ? to : span.to,
    }))
    .filter((span) => span.from <= span.to);
  return { from, to, leaveOut: inside };
}

interface DaysToCheckProps {
  /** The load's first day, and today. */
  readonly first: string;
  readonly today: string;
  readonly days: CopiedDays;
  readonly locked: boolean;
  /** Any change makes an earlier check stale. */
  readonly change: (days: CopiedDays) => void;
  readonly check: (days: HistorySpan) => void;
}

export function DaysToCheck(props: DaysToCheckProps): ReactNode {
  const { first, today, days, locked, change, check } = props;
  const { from, to, leaveOut } = days;
  const [part, setPart] = useState<HistorySpan>();
  const field = { first, last: today, locked };
  const copied = to === undefined || to < from || to >= today ? undefined : { from, to };
  return (
    <div className="flex flex-col items-start gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <DayField
          {...field}
          label="First day copied"
          day={from}
          onChange={(day) => {
            setPart(undefined);
            change(fitted({ ...days, from: day }));
          }}
        />
        <DayField
          {...field}
          label="Last full day copied"
          day={to}
          onChange={(day) => {
            setPart(undefined);
            change(fitted({ ...days, to: day }));
          }}
        />
      </div>
      {copied === undefined ? null : (
        <LeaveOut
          copied={copied}
          leaveOut={leaveOut}
          locked={locked}
          part={part}
          pick={(span) => {
            setPart(span);
            change(days);
          }}
          change={(spans) => {
            setPart(undefined);
            change({ ...days, leaveOut: joinedSpans(spans) });
          }}
        />
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={locked || copied === undefined || part !== undefined}
        onClick={() => {
          if (copied !== undefined) {
            check(copied);
          }
        }}
      >
        Check the copy
      </Button>
    </div>
  );
}

interface LeaveOutProps {
  readonly copied: HistorySpan;
  readonly leaveOut: readonly HistorySpan[];
  readonly locked: boolean;
  /** Days picked and not added yet. The copy can't be checked until they are added or dropped. */
  readonly part: HistorySpan | undefined;
  readonly pick: (part: HistorySpan | undefined) => void;
  readonly change: (leaveOut: readonly HistorySpan[]) => void;
}

function LeaveOut(props: LeaveOutProps): ReactNode {
  const { leaveOut, locked, pick, change } = props;
  const [open, setOpen] = useState(false);
  return (
    <>
      <LeftOut spans={leaveOut} locked={locked} change={change} />
      {open ? (
        <DaysToLeaveOut
          {...props}
          close={() => {
            pick(undefined);
            setOpen(false);
          }}
        />
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={locked}
          onClick={() => {
            setOpen(true);
          }}
        >
          Leave out days
        </Button>
      )}
    </>
  );
}

/** Picks one span to leave out. A single day needs only the first field. */
function DaysToLeaveOut({
  copied,
  leaveOut,
  locked,
  part,
  pick,
  change,
  close,
}: LeaveOutProps & { readonly close: () => void }): ReactNode {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-caption text-fg-2">
        Leave out days the copy holds only in part. They stay unloaded, so you can load them later.
      </legend>
      <div className="flex flex-wrap items-end gap-2">
        <DayField
          label="First day to leave out"
          day={part?.from}
          first={copied.from}
          last={copied.to}
          locked={locked}
          onChange={(day) => {
            pick({ from: day, to: part === undefined || part.to < day ? day : part.to });
          }}
        />
        <DayField
          label="Last day to leave out"
          day={part?.to}
          first={part?.from ?? copied.from}
          last={copied.to}
          locked={locked || part === undefined}
          onChange={(day) => {
            pick(part === undefined ? undefined : { from: part.from, to: day });
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={locked || part === undefined}
          onClick={() => {
            change(part === undefined ? leaveOut : [...leaveOut, part]);
          }}
        >
          Add
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={locked} onClick={close}>
          {part === undefined ? "Close" : "Discard"}
        </Button>
      </div>
    </fieldset>
  );
}

interface LeftOutProps {
  readonly spans: readonly HistorySpan[];
  readonly locked: boolean;
  readonly change: (spans: readonly HistorySpan[]) => void;
}

/** What is left out so far, each with a button that puts it back. */
function LeftOut({ spans, locked, change }: LeftOutProps): ReactNode {
  const id = useId();
  if (spans.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-col gap-1 text-caption text-fg-2">
      <p id={id}>Days left out</p>
      <ul aria-labelledby={id} className="flex max-h-32 flex-col overflow-y-auto tabular-nums">
        {spans.map((span) => (
          <li key={span.from} className="flex items-center gap-1">
            {inWords(span)}
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={`Put back ${inWords(span)}`}
              disabled={locked}
              onClick={() => {
                change(spans.filter((each) => each !== span));
              }}
            >
              <XIcon aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface DayFieldProps {
  readonly label: string;
  readonly day: string | undefined;
  readonly first: string;
  readonly last: string;
  readonly locked: boolean;
  readonly onChange: (day: string) => void;
}

function DayField({ label, day, first, last, locked, onChange }: DayFieldProps): ReactNode {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-caption text-fg-2">
        {label}
      </label>
      <DayPopover
        id={id}
        day={day}
        first={localDateOf(first)}
        last={localDateOf(last)}
        locked={locked}
        onChange={onChange}
      />
    </div>
  );
}
