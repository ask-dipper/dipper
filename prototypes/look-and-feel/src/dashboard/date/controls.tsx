import { Check, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { Select } from "radix-ui";
import type { ComponentProps, ReactNode } from "react";
import { DayPicker } from "react-day-picker";
import { cn } from "@/lib/utils";

export const field =
  "flex h-9 items-center gap-2 rounded-control border border-line bg-card px-3 text-[13px] text-fg outline-none hover:border-line-strong focus-visible:border-fg-3 aria-invalid:border-bad";

export type Option<T extends string> = { value: T; label: ReactNode; text?: string };

/** A dropdown field. Pass `groups` for headed sections, as in the operator menu. */
export function SelectField<T extends string>({
  value,
  onChange,
  groups,
  label,
  display,
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  groups: { title?: string; options: Option<T>[] }[];
  label: string;
  display?: ReactNode;
  className?: string;
}) {
  return (
    <Select.Root
      value={value}
      onValueChange={(v) => {
        const hit = groups.flatMap((g) => g.options).find((o) => o.value === v);
        if (hit) onChange(hit.value);
      }}
    >
      <Select.Trigger aria-label={label} className={cn(field, "justify-between", className)}>
        <span className="flex min-w-0 items-center gap-2 [&_svg]:size-4 [&_svg]:text-fg-3">
          {display ?? <Select.Value />}
        </span>
        <ChevronDown className="size-4 text-fg-3" />
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          position="popper"
          sideOffset={4}
          className="z-[60] max-h-(--radix-select-content-available-height) min-w-(--radix-select-trigger-width) overflow-y-auto rounded-xl border border-line bg-popover p-1 text-popover-foreground shadow-pop"
        >
          <Select.Viewport>
            {groups.map((g, i) => (
              <Select.Group key={g.title ?? i}>
                {i > 0 && <Select.Separator className="mx-1 my-1 h-px bg-line" />}
                {g.title && (
                  <Select.Label className="px-2.5 pt-1.5 pb-1 text-[11.5px] font-semibold tracking-wide text-fg-3 uppercase">
                    {g.title}
                  </Select.Label>
                )}
                {g.options.map((o) => (
                  <Select.Item
                    key={o.value}
                    value={o.value}
                    textValue={o.text}
                    className="flex cursor-default items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] text-fg outline-none data-highlighted:bg-hover [&_svg]:size-4 [&_svg]:text-fg-3"
                  >
                    <Select.ItemText>{o.label}</Select.ItemText>
                    <Select.ItemIndicator className="ml-auto">
                      <Check className="text-fg!" />
                    </Select.ItemIndicator>
                  </Select.Item>
                ))}
              </Select.Group>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}

const navButton =
  "inline-flex size-8 items-center justify-center rounded-control text-fg-2 hover:bg-hover hover:text-fg disabled:opacity-40";

/** react-day-picker in the prototype's style: Monday weeks, dark selected days, pale range middle. */
export function Calendar(props: ComponentProps<typeof DayPicker>) {
  return (
    <DayPicker
      weekStartsOn={1}
      showOutsideDays={false}
      {...props}
      classNames={{
        root: "relative w-fit self-center text-[13px]",
        months: "flex gap-6",
        month: "flex flex-col gap-2",
        month_caption: "flex h-8 items-center justify-center font-semibold text-fg",
        nav: "absolute inset-x-0 top-0 flex justify-between",
        button_previous: navButton,
        button_next: navButton,
        weekdays: "flex",
        weekday: "w-9 text-center text-[11.5px] font-medium text-fg-3",
        week: "mt-0.5 flex",
        day: "group size-9 p-0 text-center",
        day_button:
          "size-9 rounded-control text-fg tabular-nums outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring",
        today: "font-bold [&>button]:underline [&>button]:underline-offset-4",
        selected: "[&>button]:bg-primary [&>button]:text-primary-foreground [&>button]:hover:bg-primary",
        range_start: "rounded-l-control bg-selected",
        range_end: "rounded-r-control bg-selected",
        range_middle: "bg-selected [&>button]:bg-transparent! [&>button]:text-fg! [&>button]:rounded-none",
        outside: "text-fg-3",
        hidden: "invisible",
        ...props.classNames,
      }}
      components={{
        Chevron: ({ orientation }) =>
          orientation === "left" ? <ChevronLeft className="size-4" /> : <ChevronRight className="size-4" />,
      }}
    />
  );
}
