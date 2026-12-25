// "Is" and "Is not": the chosen periods as removable chips, over a calendar of days or weeks or a
// grid of months, quarters, or years, from Quilt's DatePeriodPicker.
import { startOf } from "@dipper/core/browser";
import { ChevronLeftIcon, ChevronRightIcon, XIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Calendar } from "../../vendor/shadcn/calendar.tsx";
import { cellLabel, periodName } from "./date-range-text.ts";
import { calendarOf, UnitChoice, type FieldsProps } from "./date-range-fields.tsx";
import { localDateOf, dayOf, gridCells, toggled } from "./date-range.ts";

export function Periods(props: FieldsProps): ReactNode {
  const { form, weekStart, today, onChange } = props;
  const { unit, values } = form;
  const toggle = (day: string): void => {
    onChange({ ...form, values: toggled(values, day) });
  };
  return (
    <>
      <UnitChoice {...props} />
      <div className="flex flex-wrap items-center gap-1">
        {values.length === 0 ? (
          <span className="text-label text-fg-2">Choose {unit}s below</span>
        ) : (
          values.map((day) => (
            <Button
              key={day}
              variant="secondary"
              size="xs"
              aria-label={`Remove ${periodName(day, unit)}`}
              onClick={() => {
                toggle(day);
              }}
            >
              {periodName(day, unit)}
              <XIcon />
            </Button>
          ))
        )}
      </div>
      {unit === "day" || unit === "week" ? (
        <Calendar
          {...calendarOf(weekStart, today)}
          defaultMonth={localDateOf(values[0] ?? today)}
          modifiers={{ selected: (date) => values.includes(startOf(dayOf(date), unit, weekStart)) }}
          onDayClick={(date) => {
            toggle(startOf(dayOf(date), unit, weekStart));
          }}
        />
      ) : (
        <Grid unit={unit} chosen={values} today={today} onToggle={toggle} />
      )}
    </>
  );
}

interface GridProps {
  readonly unit: "month" | "quarter" | "year";
  readonly chosen: readonly string[];
  readonly today: string;
  readonly onToggle: (day: string) => void;
}

/** A year's months or quarters, or a decade's years, with arrows to the one before or after. */
function Grid({ unit, chosen, today, onToggle }: GridProps) {
  const [year, setYear] = useState(Number((chosen[0] ?? today).slice(0, 4)));
  const step = unit === "year" ? 10 : 1;
  const cells = gridCells(year, unit);
  const title =
    unit === "year"
      ? `${cellLabel(cells[0] ?? "", unit)} – ${cellLabel(cells.at(-1) ?? "", unit)}`
      : String(year);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Earlier"
          onClick={() => {
            setYear(year - step);
          }}
        >
          <ChevronLeftIcon />
        </Button>
        <span className="text-body font-medium">{title}</span>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Later"
          onClick={() => {
            setYear(year + step);
          }}
        >
          <ChevronRightIcon />
        </Button>
      </div>
      <div className={`grid gap-1 ${unit === "quarter" ? "grid-cols-2" : "grid-cols-3"}`}>
        {cells.map((day) => (
          <Button
            key={day}
            variant={chosen.includes(day) ? "default" : "ghost"}
            size="sm"
            aria-pressed={chosen.includes(day)}
            aria-label={periodName(day, unit)}
            onClick={() => {
              onToggle(day);
            }}
          >
            {cellLabel(day, unit)}
          </Button>
        ))}
      </div>
    </div>
  );
}
