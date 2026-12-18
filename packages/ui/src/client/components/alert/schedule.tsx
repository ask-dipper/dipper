// The alert form's schedule (concept/alerts.md#schedule): hourly, daily, or weekly choices that
// write the cron expression, which the person can also type under Advanced.
import { clockTime } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { Choice } from "../../inputs/fields.tsx";

export interface Timing {
  readonly every: "hour" | "day" | "week";
  /** The hour of the day, 0 to 23, for a daily or weekly schedule. */
  readonly hour: number;
  /** The day of the week, 0 for Sunday, for a weekly schedule. */
  readonly weekday: number;
}

export const DEFAULT_TIMING: Timing = { every: "day", hour: 9, weekday: 1 };

/** The cron expression the choices write, on the hour. */
export function cronOf({ every, hour, weekday }: Timing): string {
  if (every === "hour") {
    return "0 * * * *";
  }
  return every === "day" ? `0 ${String(hour)} * * *` : `0 ${String(hour)} * * ${String(weekday)}`;
}

const EVERY = [
  { value: "hour", label: "Every hour" },
  { value: "day", label: "Every day" },
  { value: "week", label: "Every week" },
];

export const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
].map((label, index) => ({ value: String(index), label }));

const HOURS = Array.from({ length: 24 }, (_, hour) => ({
  value: String(hour),
  label: clockTime(hour, 0),
}));

const everyOf = (value: string): Timing["every"] =>
  value === "hour" || value === "week" ? value : "day";

export function ScheduleChoices({
  timing,
  onChange,
}: {
  readonly timing: Timing;
  readonly onChange: (timing: Timing) => void;
}): ReactNode {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Choice
        label="How often"
        value={timing.every}
        options={EVERY}
        onChange={(value) => {
          onChange({ ...timing, every: everyOf(value) });
        }}
      />
      {timing.every === "week" ? (
        <Choice
          label="Day of the week"
          value={String(timing.weekday)}
          options={WEEKDAYS}
          onChange={(value) => {
            onChange({ ...timing, weekday: Number(value) });
          }}
        />
      ) : null}
      {timing.every === "hour" ? null : (
        <Choice
          label="Time of day"
          value={String(timing.hour)}
          options={HOURS}
          onChange={(value) => {
            onChange({ ...timing, hour: Number(value) });
          }}
        />
      )}
    </div>
  );
}
