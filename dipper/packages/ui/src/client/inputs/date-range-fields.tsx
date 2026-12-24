// The fields date rules need, from Quilt's DateOperandEditor: a count and unit, a unit, or a
// calendar for one date or a range.
import { Unit, type Weekday } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { Calendar } from "../../vendor/shadcn/calendar.tsx";
import { Checkbox } from "../../vendor/shadcn/checkbox.tsx";
import { Input } from "../../vendor/shadcn/input.tsx";
import {
  localDateOf,
  dayOf,
  endsToday,
  withToday,
  withUnit,
  type DateRangeForm,
} from "./date-range.ts";
import { Choice } from "./fields.tsx";

export interface FieldsProps {
  readonly form: DateRangeForm;
  readonly weekStart: Weekday;
  readonly today: string;
  readonly onChange: (form: DateRangeForm) => void;
}

export function Counted(props: FieldsProps): ReactNode {
  const { form, onChange } = props;
  const last = form.operator === "in_last";
  return (
    <>
      <div className="flex flex-[1_0_10.5rem] gap-2">
        <Input
          type="number"
          min={1}
          aria-label="Count"
          className="h-8 w-16 shrink-0 rounded-control bg-card px-2.5 text-[13px] tabular-nums shadow-none md:text-[13px] dark:bg-card"
          value={form.count}
          onChange={(event) => {
            onChange({ ...form, count: event.target.value });
          }}
        />
        <UnitChoice {...props} plural />
      </div>
      {last ? (
        <Tick
          checked={endsToday(form)}
          onChange={(today) => {
            onChange(withToday(form, today));
          }}
        >
          Include today
        </Tick>
      ) : null}
      {/* The last completed days are the last days without today, so that rule needs one box. */}
      {last && form.unit === "day" ? null : (
        <Tick
          checked={form.completed}
          onChange={(completed) => {
            onChange({ ...form, completed, includeToday: false });
          }}
        >
          Completed periods only
        </Tick>
      )}
    </>
  );
}

interface TickProps {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly children: string;
}

function Tick({ checked, onChange, children }: TickProps) {
  return (
    <label className="flex min-h-6 w-full cursor-pointer items-center gap-2 text-[13px]">
      <Checkbox
        className="border-fg-3"
        checked={checked}
        onCheckedChange={(next) => {
          onChange(next === true);
        }}
      />
      {children}
    </label>
  );
}

export function UnitChoice(props: FieldsProps & { readonly plural?: boolean }): ReactNode {
  const { form, weekStart, plural = false, onChange } = props;
  return (
    <Choice
      label="Unit"
      className="w-full"
      value={form.unit}
      options={Unit.enum.map((u) => ({ value: u, label: plural ? `${u}s` : u }))}
      onChange={(next) => {
        const unit = Unit.enum.find((u) => u === next);
        if (unit !== undefined) {
          onChange(withUnit(form, unit, weekStart));
        }
      }}
    />
  );
}

export function OneDate({ form, weekStart, today, onChange }: FieldsProps): ReactNode {
  return (
    <Calendar
      {...calendarOf(weekStart, today)}
      mode="single"
      selected={form.date === null ? undefined : localDateOf(form.date)}
      defaultMonth={localDateOf(form.date ?? today)}
      onSelect={(date) => {
        onChange({ ...form, date: date === undefined ? null : dayOf(date) });
      }}
    />
  );
}

export function Between({ form, weekStart, today, onChange }: FieldsProps): ReactNode {
  const from = form.start === null ? undefined : localDateOf(form.start);
  const to = form.end === null ? undefined : localDateOf(form.end);
  return (
    <Calendar
      {...calendarOf(weekStart, today)}
      mode="range"
      numberOfMonths={2}
      showOutsideDays={false}
      // Last month and this one, so the range calendar ends on today's month.
      defaultMonth={
        from ?? new Date(localDateOf(today).getFullYear(), localDateOf(today).getMonth() - 1)
      }
      selected={{ from, to }}
      onSelect={(range) => {
        const start = range?.from === undefined ? null : dayOf(range.from);
        const end = range?.to === undefined ? null : dayOf(range.to);
        onChange({ ...form, start, end });
      }}
    />
  );
}

const WEEK_STARTS_ON = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
} as const;

interface Shared {
  readonly weekStartsOn: (typeof WEEK_STARTS_ON)[Weekday];
  readonly today: Date;
  readonly className: string;
}

/** The calendar's week start and today, from the client's. */
export function calendarOf(weekStart: Weekday, today: string): Shared {
  return {
    weekStartsOn: WEEK_STARTS_ON[weekStart],
    today: localDateOf(today),
    className: "mx-auto p-0",
  };
}
