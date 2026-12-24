// Wall-clock windows are editable separately. A disabled window stays in the
// calendar so that enabling it again doesn't require retyping it.
import type { CalendarWindow } from "@dipper/core/browser";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { Choice } from "../../inputs/fields.tsx";

export const LABEL = "flex min-w-0 flex-col gap-1.5 text-[13px] text-fg-2";
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const WEEKDAYS = [1, 2, 3, 4, 5];

type WindowChange = (value: CalendarWindow) => void;
interface Editor {
  readonly value: CalendarWindow;
  readonly change: WindowChange;
}

function dayMode(value: CalendarWindow): string {
  if (value.monthDay === "firstWeekday") {
    return "first";
  }
  if (value.monthDay !== undefined) {
    return "monthly";
  }
  if (value.weekdays === undefined) {
    return "daily";
  }
  return value.weekdays.join("") === "12345" ? "weekdays" : "weekly";
}

function forDays(value: CalendarWindow, mode: string): CalendarWindow {
  const { monthDay: _day, weekdays: _days, ...base } = value;
  switch (mode) {
    case "weekly":
      return { ...base, weekdays: [1] };
    case "weekdays":
      return { ...base, weekdays: WEEKDAYS };
    case "monthly":
      return { ...base, monthDay: 1 };
    case "first":
      return { ...base, monthDay: "firstWeekday" };
    default:
      return base;
  }
}

function Days({ value, change }: Editor): ReactNode {
  const selected = value.weekdays ?? [];
  const toggle = (day: number) => {
    const next = selected.includes(day)
      ? selected.filter((d) => d !== day)
      : [...selected, day].toSorted((a, b) => a - b);
    if (next.length > 0) {
      change({ ...value, weekdays: next });
    }
  };
  return (
    <div className="flex flex-wrap gap-1" role="group" aria-label="Days of the week">
      {DAYS.map((day, i) => (
        <Button
          type="button"
          size="sm"
          key={day}
          aria-pressed={selected.includes(i + 1)}
          variant={selected.includes(i + 1) ? "default" : "outline"}
          onClick={() => {
            toggle(i + 1);
          }}
        >
          {day}
        </Button>
      ))}
    </div>
  );
}

function repeat(value: CalendarWindow, minutes: string): CalendarWindow {
  const { everyMinutes: _minutes, end: _end, ...once } = value;
  if (!minutes) {
    return once;
  }
  return { ...value, everyMinutes: Number(minutes) };
}

const STEPS = [5, 15, 30, 60, 120, 240, 360, 720];
const REPEATS = [
  { value: "", label: "Once" },
  ...STEPS.map((m) => ({
    value: String(m),
    label:
      m === 60 ? "Hourly" : m < 60 ? `Every ${String(m)} min` : `Every ${String(m / 60)} hours`,
  })),
  { value: "other", label: "Custom interval" },
];
function Frequency({ value, change }: Editor): ReactNode {
  const every = value.everyMinutes;
  const [custom, setCustom] = useState(every !== undefined && !STEPS.includes(every));
  const other = every !== undefined && (custom || !STEPS.includes(every));
  return (
    <>
      <label className={LABEL}>
        Repeat
        <Choice
          label="Repeat"
          className="h-9"
          value={other ? "other" : String(every ?? "")}
          options={REPEATS}
          onChange={(minutes) => {
            setCustom(minutes === "other");
            change(repeat(value, minutes === "other" ? "90" : minutes));
          }}
        />
      </label>
      {other ? (
        <label className={LABEL}>
          Every (minutes)
          <Input
            type="number"
            min={1}
            max={1440}
            value={every || ""}
            onChange={(event) => {
              change({ ...value, everyMinutes: Number(event.target.value) });
            }}
          />
        </label>
      ) : null}
    </>
  );
}

function OnDays({ value, change }: Editor): ReactNode {
  const mode = dayMode(value);
  return (
    <label className={LABEL}>
      On
      <Choice
        label="On"
        className="h-9"
        value={mode}
        onChange={(next) => {
          change(forDays(value, next));
        }}
        options={[
          { value: "daily", label: "Every day" },
          { value: "weekdays", label: "Weekdays" },
          { value: "weekly", label: "Choose days" },
          { value: "monthly", label: "Monthly" },
          { value: "first", label: "First weekday of the month" },
        ]}
      />
    </label>
  );
}

function EndTime({ value, change }: Editor): ReactNode {
  const endAt = (end: string) => {
    const { end: _end, ...rest } = value;
    change(end ? { ...rest, end } : rest);
  };

  return (
    <label className={LABEL}>
      End before
      <Input
        placeholder="24:00"
        maxLength={5}
        value={value.end === "24:00" ? "" : (value.end ?? "")}
        onChange={(event) => {
          endAt(event.target.value);
        }}
      />
      <span className="text-xs text-fg-3">Blank means midnight.</span>
    </label>
  );
}

function Details({ value, change }: Editor): ReactNode {
  const every = value.everyMinutes;
  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <label className={LABEL}>
          Start at
          <Input
            placeholder="08:17"
            maxLength={5}
            value={value.start}
            onChange={(event) => {
              change({ ...value, start: event.target.value });
            }}
          />
        </label>
        <Frequency value={value} change={change} />
        <OnDays value={value} change={change} />
        {every === undefined ? null : <EndTime value={value} change={change} />}
        {typeof value.monthDay === "number" ? (
          <label className={LABEL}>
            Day of month
            <Input
              type="number"
              min={1}
              max={31}
              value={value.monthDay || ""}
              onChange={(event) => {
                change({ ...value, monthDay: Number(event.target.value) });
              }}
            />
          </label>
        ) : null}
      </div>
      {value.weekdays ? <Days value={value} change={change} /> : null}
    </>
  );
}

function WindowHeader({
  rule,
  i,
  change,
  remove,
}: {
  readonly rule: CalendarWindow;
  readonly i: number;
  readonly change: WindowChange;
  readonly remove: () => void;
}): ReactNode {
  return (
    <div className="flex items-center justify-between gap-2">
      <label className="inline-flex items-center gap-2 text-[13px] font-medium">
        <input
          type="checkbox"
          checked={rule.enabled !== false}
          onChange={(event) => {
            change({ ...rule, enabled: event.target.checked });
          }}
        />
        Window {i + 1}
      </label>
      <Button
        type="button"
        size="xs"
        variant="ghost"
        aria-label={`Remove window ${String(i + 1)}`}
        onClick={remove}
      >
        <Trash2Icon aria-hidden />
        Remove
      </Button>
    </div>
  );
}

export function ScheduleWindows({
  rules,
  set,
}: {
  readonly rules: readonly CalendarWindow[];
  readonly set: (value: CalendarWindow[]) => void;
}): ReactNode {
  return (
    <div className="flex flex-col gap-3">
      {!rules.length ? (
        <p className="text-[13px] text-fg-2">
          No time windows. This schedule won’t start any runs.
        </p>
      ) : null}
      {rules.map((rule, i) => {
        const change: WindowChange = (next) => {
          set(rules.with(i, next));
        };
        return (
          <fieldset
            key={i}
            className="flex min-w-0 flex-col gap-3 border-t pt-3 first:border-0 first:pt-0"
          >
            <WindowHeader
              rule={rule}
              i={i}
              change={change}
              remove={() => {
                set(rules.filter((_, index) => index !== i));
              }}
            />
            <Details value={rule} change={change} />
          </fieldset>
        );
      })}
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="self-start"
        disabled={rules.length >= 32}
        onClick={() => {
          set([...rules, { start: "18:00" }]);
        }}
      >
        <PlusIcon aria-hidden />
        {rules.length ? "Add another time window" : "Add a time window"}
      </Button>
    </div>
  );
}
