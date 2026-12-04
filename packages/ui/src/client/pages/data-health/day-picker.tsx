// Shared single-day calendar popover with custom month/year dropdowns for Data Health's history
// controls (HistoryForm and ExtendHistory).
import { ChevronDownIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useDayPicker, type DropdownProps, type Matcher } from "react-day-picker";
import { Calendar } from "../../../vendor/shadcn/calendar.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../../vendor/shadcn/popover.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { dayOf, localDateOf } from "../../inputs/date-range.ts";
import { Choice, PILL } from "../../inputs/fields.tsx";

/** DayPicker supplies the allowed months and years. Its default controls use browser selects. */
function CalendarChoice(props: DropdownProps & { readonly part: "month" | "year" }): ReactNode {
  const { months, goToMonth } = useDayPicker();
  const current = months[0]?.date;
  if (current === undefined) {
    return null;
  }
  const year = current.getFullYear();
  const month = current.getMonth();
  return (
    <Choice
      label={props["aria-label"] ?? props.part}
      value={String(props.value)}
      disabled={props.disabled === true}
      options={(props.options ?? []).map(({ value, label, disabled }) => ({
        value: String(value),
        label,
        disabled,
      }))}
      onChange={(value) => {
        const next = Number(value);
        goToMonth(props.part === "month" ? new Date(year, next, 1) : new Date(next, month, 1));
      }}
    />
  );
}

const CAPTION = {
  MonthsDropdown: (props: DropdownProps) => <CalendarChoice {...props} part="month" />,
  YearsDropdown: (props: DropdownProps) => <CalendarChoice {...props} part="year" />,
};

interface DayPopoverProps {
  readonly id?: string;
  /** The currently chosen day as YYYY-MM-DD, or undefined when none is chosen yet. */
  readonly day: string | undefined;
  /** The month the calendar opens on when `day` is unset. */
  readonly defaultMonth: Date;
  readonly startMonth: Date;
  readonly endMonth: Date;
  readonly disabled?: Matcher | Matcher[];
  readonly trigger: ReactNode;
  /** Shows the day but does not open the calendar. */
  readonly locked?: boolean;
  readonly className?: string;
  readonly onChange: (day: string) => void;
}

/** A pill button that opens a calendar popover to pick a single YYYY-MM-DD day. */
export function DayPopover({
  id,
  day,
  defaultMonth,
  startMonth,
  endMonth,
  disabled,
  trigger,
  locked = false,
  className,
  onChange,
}: DayPopoverProps): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open && !locked} onOpenChange={setOpen}>
      <PopoverTrigger
        id={id}
        disabled={locked}
        className={cn(PILL, "tabular-nums disabled:opacity-60", className)}
      >
        {trigger}
        <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 text-fg-3" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-2">
        <Calendar
          mode="single"
          captionLayout="dropdown"
          components={CAPTION}
          className="p-0 [&_nav]:pointer-events-none [&_nav>button]:pointer-events-auto"
          selected={day === undefined ? undefined : localDateOf(day)}
          defaultMonth={day === undefined ? defaultMonth : localDateOf(day)}
          startMonth={startMonth}
          endMonth={endMonth}
          disabled={disabled}
          onSelect={(date) => {
            if (date !== undefined) {
              onChange(dayOf(date));
            }
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
