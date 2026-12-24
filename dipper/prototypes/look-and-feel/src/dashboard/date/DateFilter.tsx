import { Calendar1, CalendarDays, CalendarOff, CalendarRange, ChevronDown, CornerDownRight, History } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Popover } from "radix-ui";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { Button, Pill } from "@/ui/primitives";
import { SelectField } from "./controls";
import { type Draft, kindOf, type Operator, operatorLabels, rangeText, resolve, summarize, switchOperator } from "./model";
import { Operands } from "./Operands";

/** Quilt's grouping. Grouping is only for the menu; the operators are one flat list. */
const operatorGroups: { title: string; icon: LucideIcon; operators: Operator[] }[] = [
  { title: "Relative to today", icon: History, operators: ["in_last", "not_in_last", "in_next", "in_current", "not_in_current"] },
  { title: "Specific periods", icon: CalendarDays, operators: ["is", "is_not"] },
  { title: "Specific date", icon: Calendar1, operators: ["on", "before", "on_or_before", "after", "on_or_after"] },
  { title: "Date range", icon: CalendarRange, operators: ["between"] },
  { title: "Missing dates", icon: CalendarOff, operators: ["is_null", "is_not_null"] },
];

function OperatorLabel({ op }: { op: Operator }) {
  const Icon = operatorGroups.find((g) => g.operators.includes(op))?.icon ?? CalendarDays;
  return (
    <span className="inline-flex items-center gap-2">
      <Icon />
      {operatorLabels[op]}
    </span>
  );
}

const groups = operatorGroups.map((g) => ({
  title: g.title,
  options: g.operators.map((op) => ({ value: op, label: <OperatorLabel op={op} />, text: operatorLabels[op] })),
}));

/** The pill text: the rule's short name, then its dates when they add something. */
function pillValue(d: Draft): string {
  const name = summarize(d);
  const r = resolve(d);
  if ("error" in r || !r.start || !r.end || kindOf(d.operator) === "range" || kindOf(d.operator) === "date") return name;
  return `${name} · ${rangeText(r.start, r.end, true)}`;
}

export const defaultDate: Draft = { operator: "in_last", count: 8, unit: "week", completed: true };

/**
 * Quilt's date filter: pick an operator, fill in what it needs, read the exact dates it covers,
 * then Apply. Nothing changes on the page until Apply; Cancel puts the old rule back.
 */
export function DateFilter({
  label = "Order date",
  initial = defaultDate,
  defaultOpen,
}: {
  label?: string;
  initial?: Draft;
  defaultOpen?: boolean;
}) {
  const [applied, setApplied] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [open, setOpen] = useState(!!defaultOpen);
  const status = resolve(draft);
  const invalid = "error" in status;
  const wide = kindOf(draft.operator) === "range";
  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setDraft(applied);
      }}
    >
      <Popover.Trigger asChild>
        <Pill>
          <CalendarDays className="text-fg-3" />
          <span>
            <span className="text-fg-3">{label}:</span> <span className="text-fg">{pillValue(applied)}</span>
          </span>
          <ChevronDown className="text-fg-3" />
        </Pill>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          aria-label={`${label} filter`}
          className={cn(
            "z-50 flex max-h-(--radix-popover-content-available-height) flex-col overflow-y-auto rounded-xl border border-line bg-popover text-popover-foreground shadow-pop",
            wide ? "w-[560px]" : "w-[320px]",
          )}
        >
          <div className="flex flex-col gap-2.5 p-3">
            <p className="flex items-center gap-2 text-[13px] font-semibold text-fg">
              <CalendarDays className="size-4 text-fg-3" />
              {label}
            </p>
            <SelectField
              label="Rule"
              value={draft.operator}
              onChange={(op) => setDraft(switchOperator(draft, op))}
              groups={groups}
              display={<OperatorLabel op={draft.operator} />}
            />
            <Operands d={draft} onChange={setDraft} invalid={invalid} />
            <p
              role={invalid ? "alert" : undefined}
              aria-live="polite"
              className={cn("flex items-center gap-1.5 text-[12.5px] tabular-nums", invalid ? "text-bad" : "text-fg-3")}
            >
              <CornerDownRight className="size-3.5 shrink-0" />
              {"error" in status ? status.error : status.text}
            </p>
          </div>
          <footer className="flex justify-end gap-2 border-t border-line px-3 py-2.5">
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={invalid}
              onClick={() => {
                setApplied(draft);
                setOpen(false);
              }}
            >
              Apply
            </Button>
          </footer>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
