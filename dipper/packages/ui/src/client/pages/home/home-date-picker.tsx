// Home's Dates: an app's date filter over every number on Home (concept/interface.md#home), with
// the default one click away.
import {
  DEFAULT_HOME_RANGE,
  listed,
  todayIn,
  type CalendarResult,
  type HomeMetrics,
  type HomeRange,
} from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { Value } from "typebox/value";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Popover, PopoverTrigger } from "../../../vendor/shadcn/popover.tsx";
import { useAction } from "../../data/action.ts";
import { DateRule } from "../../inputs/date-range-control.tsx";
import { formOf, ruleOf } from "../../inputs/date-range.ts";
import { FilterPopover } from "../../inputs/filter-popover.tsx";
import { Problem } from "../../states/problem.tsx";
import { useDesk } from "./desk.ts";

interface PickerProps {
  readonly title: string;
  readonly children: ReactNode;
  readonly calendar: CalendarResult;
  /** What Home shows now. */
  readonly home: HomeMetrics;
  /** Told what Home shows once the person saves a choice or goes back to the default. */
  readonly onChange: (home: HomeMetrics) => void;
}

export function HomeDatePicker(props: PickerProps): ReactNode {
  const { title, children, onChange } = props;
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="min-w-28 max-w-[19rem] shrink gap-2 text-label"
          title={title}
        >
          {children}
        </Button>
      </PopoverTrigger>
      {open ? (
        <DateForm
          {...props}
          onChange={(changed) => {
            onChange(changed);
            setOpen(false);
          }}
        />
      ) : null}
    </Popover>
  );
}

function DateForm({ home, calendar, onChange }: PickerProps): ReactNode {
  const { api, desktop, now } = useDesk();
  const [expected] = useState({ version: desktop.version, starterVersion: desktop.starterVersion });
  const [form, setForm] = useState(() => formOf(home.range));
  const { busy, problem, run } = useAction();
  const rule = ruleOf(form);
  const ignored = desktop.bindings
    .filter((each) => each.ignored.includes("Dates"))
    .map((each) => each.title);
  const save = (range: HomeRange): void => {
    run(async () => {
      onChange(await api.setHome({ range }, expected));
    });
  };
  return (
    <FilterPopover
      label="Dates"
      wide={form.operator === "between"}
      footer={
        <footer className="flex shrink-0 items-center justify-end gap-2 border-t px-4 py-2.5">
          <Button
            variant="ghost"
            size="sm"
            disabled={busy || Value.Equal(home.range, DEFAULT_HOME_RANGE)}
            onClick={() => {
              save(DEFAULT_HOME_RANGE);
            }}
          >
            Use default
          </Button>
          <Button
            size="sm"
            disabled={busy || !rule.ok || Value.Equal(rule.value, home.range)}
            onClick={() => {
              if (rule.ok) {
                save(rule.value);
              }
            }}
          >
            Save
          </Button>
        </footer>
      }
    >
      <h2 className="text-body font-semibold">Dates</h2>
      <DateRule
        form={form}
        weekStart={calendar.weekStart}
        today={todayIn(calendar.timezone, now)}
        onChange={setForm}
      />
      {ignored.length > 0 ? (
        <p className="text-caption text-fg-2">These dates don’t affect {listed(ignored)}.</p>
      ) : null}
      <Problem text={problem} className="text-caption text-bad" />
    </FilterPopover>
  );
}
