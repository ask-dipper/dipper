// A date_range input's pill shows its name and rule. It opens a form, laid
// out like Quilt's DateRangeFilter, that gives the rule's exact dates and comparison and reaches
// the page only on Apply.
import {
  todayIn,
  type DateRangeValue,
  type Weekday,
  ruleText,
  COMPARES,
  RULE_LABELS,
} from "@dipper/core/browser";
import { CalendarDaysIcon, ChevronDownIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Popover, PopoverTrigger } from "../../vendor/shadcn/popover.tsx";
import { Between, Counted, OneDate, UnitChoice, type FieldsProps } from "./date-range-fields.tsx";
import { Periods } from "./date-range-periods.tsx";
import { datesText } from "./date-range-text.ts";
import {
  ALL_DATES_ICON,
  formOf,
  KINDS,
  RULE_GROUPS,
  RULE_ICONS,
  ruleOf,
  withCompare,
  type DateRangeForm,
} from "./date-range.ts";
import { Choice, PILL, PillName } from "./fields.tsx";
import { FilterPopover } from "./filter-popover.tsx";

interface DateRangeControlProps {
  readonly label: string;
  readonly value: DateRangeValue | null;
  readonly weekStart: Weekday;
  /** The client's time zone, which sets today, so the dates match the data's. */
  readonly timezone: string;
  readonly onChange: (value: DateRangeValue | null) => void;
}

export function DateRangeControl(props: DateRangeControlProps): ReactNode {
  const { label, value, weekStart, timezone, onChange } = props;
  // The form while the popover is open; null while it is closed.
  const [form, setForm] = useState<DateRangeForm | null>(null);
  const today = todayIn(timezone, new Date());
  // The dates and comparison show only in the open form, so a closed filter keeps to its rule.
  const rule = ruleText(value);
  return (
    <Popover
      open={form !== null}
      onOpenChange={(open) => {
        setForm(open ? formOf(value) : null);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className={`${PILL} min-w-0 cursor-pointer text-left data-[state=open]:bg-hover`}
        >
          <PillName>{label}</PillName>
          <span className="min-w-0 truncate">{rule}</span>
          <ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0 text-fg-3" />
        </button>
      </PopoverTrigger>
      {form === null ? null : (
        <Editor
          label={label}
          form={form}
          weekStart={weekStart}
          today={today}
          onChange={setForm}
          onDone={(next) => {
            if (next !== undefined) {
              onChange(next);
            }
            setForm(null);
          }}
        />
      )}
    </Popover>
  );
}

type EditorProps = FieldsProps & {
  readonly label: string;
  /** Apply passes the new value; Cancel passes nothing. */
  readonly onDone: (value?: DateRangeValue | null) => void;
};

export function DateRule(props: FieldsProps): ReactNode {
  const { form, onChange } = props;
  const rule = ruleOf(form);
  const counted = form.operator !== null && KINDS[form.operator] === "counted";
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className={counted ? "flex flex-wrap items-center gap-2" : "flex flex-col gap-2"}>
        <RuleChoice form={form} onChange={onChange} />
        <Fields {...props} />
      </div>
      <p
        className={`flex items-center gap-1.5 text-caption tabular-nums ${rule.ok ? "text-fg-3" : "text-destructive"}`}
      >
        <CalendarDaysIcon aria-hidden="true" className="size-4 shrink-0" />
        {rule.ok ? datesText(rule.value, props.today, props.weekStart) : rule.missing}
      </p>
      {form.operator === null ? null : <CompareChoice form={form} onChange={onChange} />}
    </div>
  );
}
function Editor(props: EditorProps) {
  const { form, onDone } = props;
  const rule = ruleOf(form);
  return (
    <FilterPopover
      label={props.label}
      wide={form.operator === "between"}
      footer={
        <footer className="flex shrink-0 justify-end gap-1 border-t px-4 py-2.5">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              onDone();
            }}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={!rule.ok}
            onClick={() => {
              if (rule.ok) {
                onDone(rule.value);
              }
            }}
          >
            Apply
          </Button>
        </footer>
      }
    >
      <h2 className="text-body font-semibold">{props.label}</h2>
      <DateRule {...props} />
    </FilterPopover>
  );
}

const ALL = "";

type ChoiceProps = Pick<FieldsProps, "form" | "onChange">;

/** The rules in Quilt's five groups, after "All dates". */
function RuleChoice({ form, onChange }: ChoiceProps) {
  return (
    <Choice
      label="Rule"
      className="min-w-32 grow"
      value={form.operator ?? ALL}
      options={[
        { value: ALL, label: "All dates", icon: ALL_DATES_ICON },
        ...RULE_GROUPS.map(({ title, rules }) => ({
          label: title,
          options: rules.map((rule) => ({
            value: rule,
            label: RULE_LABELS[rule],
            icon: RULE_ICONS[rule],
          })),
        })),
      ]}
      onChange={(value) => {
        const operator = RULE_GROUPS.flatMap((group) => group.rules).find((rule) => rule === value);
        // Only "in the last" shows whether it includes today, so another rule doesn't keep it unseen.
        onChange({ ...form, operator: operator ?? null, includeToday: false });
      }}
    />
  );
}

const NONE = "";

function CompareChoice({ form, onChange }: ChoiceProps) {
  return (
    <div className="flex items-center justify-between gap-3 text-label text-fg-2">
      Compare to
      <Choice
        label="Compare to"
        className="text-foreground"
        value={form.compare ?? NONE}
        options={[{ value: NONE, label: "No comparison" }, ...COMPARES]}
        onChange={(next) => {
          const compare = COMPARES.find((c) => c.value === next)?.value ?? null;
          onChange(withCompare(form, compare));
        }}
      />
    </div>
  );
}

/** What the chosen rule needs. */
function Fields(props: FieldsProps) {
  switch (props.form.operator === null ? null : KINDS[props.form.operator]) {
    case "counted":
      return <Counted {...props} />;
    case "current":
      return <UnitChoice {...props} />;
    case "periods":
      return <Periods {...props} />;
    case "dated":
      return <OneDate {...props} />;
    case "between":
      return <Between {...props} />;
    case "missing":
    case null:
      return null;
  }
}
