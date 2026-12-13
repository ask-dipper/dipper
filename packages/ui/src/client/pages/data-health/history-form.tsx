// The Load history form in a load's History dialog, for developers: the days to load, whether to
// load loaded days again, and what loading them does, before it starts
// (concept/data-stack.md#history).
import {
  firstHistorySpan,
  historyPlan,
  type HistoryDays,
  type HistoryPlan,
  type HistorySpan,
  type LoadList,
} from "@dipper/core/browser";
import { useId, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Checkbox } from "../../../vendor/shadcn/checkbox.tsx";
import { localDateOf } from "../../inputs/date-range.ts";
import { DayPopover } from "../../inputs/day-picker.tsx";
import { counted, formatCount, formatDay } from "../../data/format.ts";

type OneLoad = LoadList["loads"][number];

interface DayPillProps {
  readonly name: string;
  readonly day: string;
  readonly days: HistoryDays;
  readonly onChange: (day: string) => void;
}

/** One end of the span, as a pill that opens a calendar of the days the load can hold. */
function DayPill({ name, day, days, onChange }: DayPillProps): ReactNode {
  const first = localDateOf(days.first);
  const last = localDateOf(days.last);
  return (
    <DayPopover
      day={day}
      defaultMonth={localDateOf(day)}
      startMonth={first}
      endMonth={last}
      disabled={[{ before: first }, { after: last }]}
      onChange={onChange}
      trigger={
        <>
          <span className="font-normal text-fg-3">{name}:</span>
          {day === days.last ? "Today" : formatDay(day)}
        </>
      }
    />
  );
}

/** The load's schedules that are on, which skip their refreshes while a history load runs. */
export function skipsWords(load: OneLoad, ends: string): string {
  const on = load.schedules.filter((schedule) => schedule.on).map(({ title }) => title);
  if (on.length === 0) {
    return "";
  }
  const names = on.join(" and ");
  return on.length === 1
    ? `The ${names} schedule skips its refreshes ${ends}.`
    : `The ${names} schedules skip their refreshes ${ends}.`;
}

/** What else the history load does with days already loaded, before it starts. */
function alreadyWords(plan: HistoryPlan): string {
  if (plan.skipped === undefined) {
    return "Skips days already loaded. ";
  }
  if (plan.again === undefined) {
    return "Loads days again even if already loaded. ";
  }
  if (plan.skipped > 0) {
    return `Skips the ${counted(plan.skipped, "day")} already loaded. `;
  }
  if (plan.again > 0) {
    const are = plan.again === 1 ? "is" : "are";
    return `${counted(plan.again, "day")} of them ${are} loaded already and load again. `;
  }
  return "";
}

/** The days and runs a plan loads, as "1,298 days in about 186 runs". */
function sizeWords(plan: HistoryPlan): string {
  if (plan.approximate) {
    return `at least ${counted(plan.days, "day")} in at least ${counted(plan.runs, "run")}`;
  }
  const runs = plan.runs === 1 ? "in 1 run" : `in about ${formatCount(plan.runs)} runs`;
  return `${counted(plan.days, "day")} ${runs}`;
}

interface PlanWordsProps {
  readonly load: OneLoad;
  readonly days: HistoryDays;
  readonly span: HistorySpan;
  readonly plan: HistoryPlan;
}

/** What loading the span will do, before anything starts. */
function PlanWords({ load, days, span, plan }: PlanWordsProps): ReactNode {
  if (plan.days === 0 && !plan.approximate) {
    return (
      <p className="text-[12.5px] text-fg-2">
        Every day from {formatDay(span.from)} to {formatDay(span.to)} is loaded already. To load
        them again, check Load again.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <p className="text-[13px] font-medium text-foreground tabular-nums">
        Loads {sizeWords(plan)}, {counted(days.perRun, "day")} per run.
      </p>
      <p className="text-[12.5px] text-fg-2 tabular-nums">
        {alreadyWords(plan)}Runs wait their turn. {skipsWords(load, "while it runs")}
      </p>
    </div>
  );
}

/** The button's words, which name what it loads. */
const startWords = (plan: HistoryPlan): string =>
  plan.approximate
    ? `Load at least ${counted(plan.days, "day")}`
    : `Load ${counted(plan.days, "day")}`;

interface HistoryFormProps {
  readonly load: OneLoad;
  readonly days: HistoryDays;
  readonly start: (span: HistorySpan, reload: boolean) => void;
  /** Whether a start is under way, which the button waits for. */
  readonly starting: boolean;
  readonly close: () => void;
}

/** Asks for the days to load, says what loading them does, and starts it. */
export function HistoryForm({ load, days, start, starting, close }: HistoryFormProps): ReactNode {
  const [span, setSpan] = useState(() => firstHistorySpan(days));
  const [reload, setReload] = useState(false);
  const plan = historyPlan(days, span, reload);
  const id = useId();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <DayPill
          name="From"
          day={span.from}
          days={days}
          onChange={(from) => {
            setSpan((now) => ({ from, to: from > now.to ? from : now.to }));
          }}
        />
        <DayPill
          name="To"
          day={span.to}
          days={days}
          onChange={(to) => {
            setSpan((now) => ({ from: to < now.from ? to : now.from, to }));
          }}
        />
      </div>
      <label htmlFor={id} className="flex items-center gap-2 text-[13px] text-foreground">
        <Checkbox
          id={id}
          checked={reload}
          onCheckedChange={(checked) => {
            setReload(checked === true);
          }}
        />
        Load again days already loaded
      </label>
      <PlanWords load={load} days={days} span={span} plan={plan} />
      <div className="flex items-center justify-end gap-2">
        <Button variant="ghost" onClick={close}>
          Close
        </Button>
        <Button
          disabled={starting || (plan.days === 0 && !plan.approximate)}
          onClick={() => {
            start(span, reload);
          }}
        >
          {starting ? "Starting…" : startWords(plan)}
        </Button>
      </div>
    </div>
  );
}
