import type { DynamicSummary } from "@dipper/core/browser";
import {
  CalendarClockIcon,
  CalendarDaysIcon,
  ClockIcon,
  DatabaseIcon,
  MousePointerClickIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { Choice } from "../../inputs/fields.tsx";
import { WEEKDAYS } from "../alert/schedule.tsx";

type Refresh = NonNullable<DynamicSummary["refresh"]>;
const schedules = [
  { value: "freshness", label: "When data changes", icon: DatabaseIcon },
  { value: "interval", label: "At intervals", icon: ClockIcon },
  { value: "daily", label: "Daily", icon: CalendarClockIcon },
  { value: "weekly", label: "Weekly", icon: CalendarDaysIcon },
  { value: "manual", label: "Manual only", icon: MousePointerClickIcon },
];

function initial(kind: string, current: Refresh): Refresh {
  const time = "time" in current ? current.time : "08:00";
  switch (kind) {
    case "weekly":
      return { kind, time, weekday: 1 };
    case "daily":
      return { kind, time };
    case "interval":
      return { kind, unit: "days", time, every: 2 };
    case "manual":
      return { kind };
    default:
      return { kind: "freshness" };
  }
}

interface Props {
  readonly value: Refresh;
  readonly change: (refresh: Refresh) => void;
}

function Interval({
  value,
  change,
}: Props & { value: Extract<Refresh, { kind: "interval" }> }): ReactNode {
  const { every } = value;
  return (
    <div className="flex items-center gap-2">
      Every
      <Input
        aria-label="Interval"
        type="number"
        className="w-20 tabular-nums"
        min={1}
        max={365}
        step={1}
        value={every || ""}
        onChange={(event) => {
          change({ ...value, every: Number(event.target.value) });
        }}
      />
      <Choice
        label="Interval unit"
        value={value.unit}
        options={[
          { value: "hours", label: every === 1 ? "hour" : "hours" },
          { value: "days", label: every === 1 ? "day" : "days" },
        ]}
        onChange={(unit) => {
          change(
            unit === "hours"
              ? { kind: "interval", unit, every }
              : { kind: "interval", unit: "days", every, time: "08:00" },
          );
        }}
      />
    </div>
  );
}

function clockOptions(length: number) {
  return Array.from({ length }, (_, index) => {
    const value = String(index).padStart(2, "0");
    return { value, label: value };
  });
}
const hours = clockOptions(24);
const minutes = clockOptions(60);

function At({ value, change }: Props & { value: Extract<Refresh, { time: string }> }): ReactNode {
  const hour = value.time.slice(0, 2);
  const minute = value.time.slice(3);
  return (
    <div className="flex flex-wrap items-center gap-2 tabular-nums">
      At
      <Choice
        label="Hour"
        value={hour}
        options={hours}
        onChange={(next) => {
          change({ ...value, time: `${next}:${minute}` });
        }}
      />
      :
      <Choice
        label="Minute"
        value={minute}
        options={minutes}
        onChange={(next) => {
          change({ ...value, time: `${hour}:${next}` });
        }}
      />
      <span className="text-caption text-fg-2">Workspace time</span>
    </div>
  );
}

export function SummaryRefresh({ value, change }: Props): ReactNode {
  return (
    <div className="grid gap-2">
      Refresh
      <Choice
        label="Refresh"
        options={schedules}
        value={value.kind}
        onChange={(kind) => {
          change(initial(kind, value));
        }}
      />
      {value.kind === "interval" ? <Interval value={value} change={change} /> : null}
      {value.kind === "weekly" ? (
        <Choice
          label="Day of the week"
          value={String(value.weekday)}
          options={WEEKDAYS}
          onChange={(weekday) => {
            change({ ...value, weekday: Number(weekday) });
          }}
        />
      ) : null}
      {"time" in value ? <At value={value} change={change} /> : null}
      {value.kind === "manual" ? (
        <p className="text-caption text-fg-2">
          Each new view gets a summary when it opens. Use Refresh to update it.
        </p>
      ) : null}
    </div>
  );
}
