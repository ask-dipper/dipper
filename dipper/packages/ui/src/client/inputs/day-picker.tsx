// Shared single-day calendar popover with custom month/year dropdowns for Data Health's history
// controls (HistoryForm and ExtendHistory).
import { ChevronDownIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useDayPicker, type DropdownProps } from "react-day-picker";
import { Calendar } from "../../vendor/shadcn/calendar.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../vendor/shadcn/popover.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { formatDay } from "../data/format.ts";
import { dayOf, localDateOf } from "./date-range.ts";
import { Choice, PILL } from "./fields.tsx";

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
  /** The first and last days someone may pick. */
  readonly first: Date;
  readonly last: Date;
  /** The month the calendar opens on when `day` is unset. */
  readonly defaultMonth?: Date;
  /** The pill's words, when they aren't the day or "Choose a date". */
  readonly trigger?: ReactNode;
  /** Shows the day but does not open the calendar. */
  readonly locked?: boolean;
  readonly onChange: (day: string) => void;
}

/** A pill button that opens a calendar popover to pick a single YYYY-MM-DD day. */
export function DayPopover({
  id,
  day,
  first,
  last,
  defaultMonth = last,
  trigger = day === undefined ? (
    <span className="font-normal text-fg-3">Choose a date</span>
  ) : (
    formatDay(day)
  ),
  locked = false,
  onChange,
}: DayPopoverProps): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open && !locked} onOpenChange={setOpen}>
      <PopoverTrigger
        id={id}
        disabled={locked}
        className={cn(PILL, "tabular-nums disabled:opacity-60")}
      >
        {trigger}
        <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 text-fg-3" />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={8}
        className="max-h-(--radix-popover-content-available-height) w-auto overflow-y-auto overscroll-contain p-2"
      >
        <Calendar
          mode="single"
          captionLayout="dropdown"
          components={CAPTION}
          className="p-0 [&_nav]:pointer-events-none [&_nav>button]:pointer-events-auto"
          selected={day === undefined ? undefined : localDateOf(day)}
          defaultMonth={day === undefined ? defaultMonth : localDateOf(day)}
          startMonth={first}
          endMonth={last}
          disabled={[{ before: first }, { after: last }]}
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
