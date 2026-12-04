import { ArrowLeftToLine, CalendarDays, CalendarSync, Check, ChevronDown, CircleSlash } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { cn } from "@/lib/utils";
import { Pill } from "@/ui/primitives";

/** "Label: value" with the label muted, as in Quilt. */
function PillText({ label, value }: { label: string; value: string }) {
  return (
    <span>
      <span className="text-fg-3">{label}:</span> <span className="text-fg">{value}</span>
    </span>
  );
}

const popover =
  "z-50 rounded-xl border border-line bg-popover p-1.5 text-popover-foreground shadow-pop";

/** An icon and a plain line for each comparison, so the two "last year" choices are easy to tell apart. */
const comparisonDetails: Record<string, { hint: string; icon: LucideIcon }> = {
  "previous period": { hint: "The same length of time, just before", icon: ArrowLeftToLine },
  "same period last year": { hint: "The same calendar dates, one year earlier", icon: CalendarSync },
  "same weekdays last year": { hint: "Lines up Mondays with Mondays, one year earlier", icon: CalendarDays },
};

export const comparisons = [
  ["previous period", "Previous period", "Jul 13 – Sep 6"],
  ["same period last year", "Same period last year", "Sep 7 – Nov 1, 2025"],
  ["same weekdays last year", "Same weekdays last year", "Sep 8 – Nov 2, 2025"],
] as const;

export function CompareFilter({
  value,
  onChange,
  defaultOpen,
}: {
  value: string | null;
  onChange?: (v: string | null) => void;
  defaultOpen?: boolean;
}) {
  const current = comparisons.find(([v]) => v === value)?.[1] ?? "None";
  const choices: { v: string | null; label: string; dates?: string; hint: string; icon: LucideIcon }[] = [
    ...comparisons.map(([v, label, dates]) => ({ v, label, dates, ...comparisonDetails[v] })),
    { v: null, label: "No comparison", hint: "Show this period's numbers only", icon: CircleSlash },
  ];
  return (
    <DropdownMenu.Root defaultOpen={defaultOpen}>
      <DropdownMenu.Trigger asChild>
        <Pill>
          <PillText label="Compare" value={current} />
          <ChevronDown className="text-fg-3" />
        </Pill>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={6} className={cn(popover, "w-[360px]")}>
          {choices.map(({ v, label, dates, hint, icon: Icon }) => (
            <div key={label}>
              {v === null && <DropdownMenu.Separator className="mx-1 my-1 h-px bg-line" />}
              <DropdownMenu.Item
                onSelect={() => onChange?.(v)}
                className={cn(
                  "flex items-start gap-2.5 rounded-lg px-2.5 py-2 text-[13px] outline-none data-[highlighted]:bg-hover",
                  v === value && "bg-selected",
                )}
              >
                <Icon className="mt-0.5 size-4 shrink-0 text-fg-3" />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex items-baseline gap-2">
                    <span className={cn("flex-1 whitespace-nowrap text-fg", v === value && "font-semibold")}>{label}</span>
                    {dates && <span className="text-[12px] whitespace-nowrap text-fg-3 tabular-nums">{dates}</span>}
                  </span>
                  <span className="text-[12px] text-fg-3">{hint}</span>
                </span>
                <Check className={cn("mt-0.5 size-4 shrink-0 text-fg", v !== value && "invisible")} />
              </DropdownMenu.Item>
            </div>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function ChannelFilter() {
  return (
    <Pill>
      <PillText label="Channel" value="All" />
      <ChevronDown className="text-fg-3" />
    </Pill>
  );
}
