import {
  baseWindow,
  canPrecede,
  hasCustomTiming,
  type CalendarEdit,
  type CalendarRequest,
  type CalendarTiming,
  type CalendarWindow,
  type OneLoad,
} from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { DayPopover } from "../../inputs/day-picker.tsx";
import { Choice as FieldChoice } from "../../inputs/fields.tsx";
import { LABEL, ScheduleWindows } from "./schedule-windows.tsx";

export interface Choice {
  readonly key: string;
  readonly title: string;
  readonly load: string;
  readonly location: string;
  readonly schedule: string;
  readonly audit: boolean;
  readonly timing: CalendarTiming;
  readonly on: boolean;
  readonly when: string;
}

const MODES = ["Timing", "Pause or skip", "After loads", "Shift or stagger"] as const;
type Mode = (typeof MODES)[number];

function initialForm(first: Choice | undefined) {
  const timing = first?.timing ?? { zone: "UTC", cron: "0 8 * * *", value: {} };
  const { value } = timing;
  const rules: CalendarWindow[] = value.rules ?? [baseWindow(timing.cron)];
  return {
    rules,
    zone: value.zone ?? timing.zone,
    except: value.except?.join(", ") ?? "",
    parents: value.after ?? [],
    offset: value.offsetMinutes,
    shift: 0,
    stagger: 0,
    pause: "skip",
    day: "",
    time: "08:00",
  };
}

type Fields = ReturnType<typeof initialForm>;
type Update = (change: Partial<Fields>) => void;

function paused(row: Choice, form: Fields): CalendarEdit {
  const target = { load: row.load, schedule: row.schedule };
  if (form.pause === "until") {
    return { ...target, pauseUntil: `${form.day}T${form.time}` };
  }
  return form.pause === "resume" ? { ...target, resume: true } : { ...target, skipNext: true };
}

function request(rows: Choice[], mode: Mode, form: Fields): CalendarRequest {
  const except = form.except
    .split(",")
    .map((date) => date.trim())
    .filter(Boolean);
  return {
    changes: rows.map((row, i): CalendarEdit => {
      const target = { load: row.load, schedule: row.schedule };
      if (mode === "Pause or skip") {
        return paused(row, form);
      }
      if (mode === "Shift or stagger") {
        return { ...target, shiftMinutes: form.shift + i * form.stagger };
      }
      const { pauseUntil } = row.timing.value;
      const timing =
        mode === "After loads"
          ? { after: form.parents }
          : {
              rules: form.rules,
              ...(form.offset === undefined ? {} : { offsetMinutes: form.offset }),
            };
      return {
        ...target,
        calendar: {
          ...timing,
          zone: form.zone,
          ...(except.length ? { except } : {}),
          ...(pauseUntil !== undefined ? { pauseUntil } : {}),
        },
      };
    }),
  };
}

function TimingFields({
  form,
  update,
  multiple,
}: {
  readonly form: Fields;
  readonly update: Update;
  readonly multiple: boolean;
}): ReactNode {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <label className={LABEL}>
        Time zone
        <Input
          placeholder="America/New_York"
          value={form.zone}
          onChange={(event) => {
            update({ zone: event.target.value });
          }}
        />
      </label>
      <label className={LABEL}>
        Except dates
        <Input
          placeholder="YYYY-MM-DD, YYYY-MM-DD"
          value={form.except}
          onChange={(event) => {
            update({ except: event.target.value });
          }}
        />
      </label>
      {multiple ? (
        <p className="text-[13px] text-fg-2 sm:col-span-2">
          These settings replace the timing and exceptions for all selected schedules. Existing
          pauses stay in place.
        </p>
      ) : null}
    </div>
  );
}

function ResumeTime({
  form,
  update,
}: {
  readonly form: Fields;
  readonly update: Update;
}): ReactNode {
  const now = new Date();
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className={LABEL}>
        Resume on
        <DayPopover
          day={form.day || undefined}
          defaultMonth={now}
          first={new Date(now.getFullYear(), 0, 1)}
          last={new Date(now.getFullYear() + 10, 11, 31)}
          trigger={form.day || "Choose a day"}
          onChange={(day) => {
            update({ day });
          }}
        />
      </div>
      <label className={LABEL}>
        Time in each schedule’s zone
        <Input
          placeholder="08:00"
          maxLength={5}
          value={form.time}
          onChange={(event) => {
            update({ time: event.target.value });
          }}
        />
      </label>
    </div>
  );
}

function Pauses({ form, update }: { readonly form: Fields; readonly update: Update }): ReactNode {
  return (
    <>
      <label className={LABEL}>
        Action
        <FieldChoice
          label="Action"
          className="h-9"
          value={form.pause}
          onChange={(pause) => {
            update({ pause });
          }}
          options={[
            { value: "skip", label: "Skip the next start" },
            { value: "until", label: "Pause until…" },
            { value: "resume", label: "End a pause early" },
          ]}
        />
      </label>
      {form.pause === "until" ? <ResumeTime form={form} update={update} /> : null}
      <p className="text-[13px] text-fg-2">
        Work in progress continues. Schedules that are off stay off.
      </p>
    </>
  );
}

function Shift({ form, update }: { readonly form: Fields; readonly update: Update }): ReactNode {
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <label className={LABEL}>
          Shift by (minutes)
          <Input
            type="number"
            value={form.shift}
            onChange={(event) => {
              update({ shift: Number(event.target.value) });
            }}
          />
        </label>
        <label className={LABEL}>
          Stagger by (minutes)
          <Input
            type="number"
            value={form.stagger}
            onChange={(event) => {
              update({ stagger: Number(event.target.value) });
            }}
          />
        </label>
      </div>
      <p className="text-[13px] text-fg-2">
        Use negative minutes for earlier starts. Stagger adds the gap again for each schedule in the
        order above.
      </p>
    </>
  );
}

interface FormProps {
  readonly selected: Choice[];
  readonly loads: readonly OneLoad[];
  readonly review: (input: CalendarRequest) => void;
  readonly close: () => void;
}

function Parents({
  loads,
  form,
  update,
}: {
  readonly loads: readonly OneLoad[];
  readonly form: Fields;
  readonly update: Update;
}): ReactNode {
  return (
    <>
      <p className="text-[13px] text-fg-2">
        Run once after all selected loads succeed on the same local day, instead of at fixed times.
      </p>
      <div className="flex max-h-40 flex-col gap-2 overflow-auto">
        {loads.map((load) => (
          <label key={load.name} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form.parents.includes(load.name)}
              onChange={(event) => {
                update({
                  parents: event.target.checked
                    ? [...form.parents, load.name]
                    : form.parents.filter((name) => name !== load.name),
                });
              }}
            />
            {load.title}
          </label>
        ))}
      </div>
    </>
  );
}

function FormActions({
  selected,
  review,
  close,
  mode,
  form,
}: Omit<FormProps, "loads"> & { readonly mode: Mode; readonly form: Fields }): ReactNode {
  const emptyAudit =
    mode === "Timing" &&
    selected.some((row) => row.audit) &&
    form.rules.every((rule) => rule.enabled === false);
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
      {emptyAudit ? (
        <p className="w-full text-[13px] text-fg-2">
          Keep at least one audit window enabled. To stop starts temporarily, choose Pause or skip.
        </p>
      ) : null}
      {selected.some((row) => hasCustomTiming(row.timing.value, Date.now())) ? (
        <Button
          variant="ghost"
          size="sm"
          className="mr-auto"
          onClick={() => {
            review({
              changes: selected.map(({ load, schedule }) => ({ load, schedule, reset: true })),
            });
          }}
        >
          Restore regular timing
        </Button>
      ) : null}
      <Button size="sm" variant="ghost" onClick={close}>
        Cancel
      </Button>
      <Button
        size="sm"
        disabled={
          emptyAudit || !selected.length || (mode === "After loads" && !form.parents.length)
        }
        onClick={() => {
          review(request(selected, mode, form));
        }}
      >
        Review changes
      </Button>
    </div>
  );
}

function Windows({ form, update }: { readonly form: Fields; readonly update: Update }): ReactNode {
  return (
    <>
      <ScheduleWindows
        rules={form.rules}
        set={(rules) => {
          update({ rules });
        }}
      />
      {form.offset !== undefined ? (
        <label className={LABEL}>
          Existing shift (minutes)
          <Input
            type="number"
            value={form.offset}
            onChange={(event) => {
              update({ offset: Number(event.target.value) });
            }}
          />
          This shift is added to the times above.
        </label>
      ) : null}
    </>
  );
}

export function ScheduleForm({ selected, loads, review, close }: FormProps): ReactNode {
  const [mode, setMode] = useState<Mode>(
    selected[0]?.timing.value.after ? "After loads" : "Timing",
  );
  const [form, setForm] = useState(() => initialForm(selected[0]));
  const update: Update = (edits) => {
    setForm({ ...form, ...edits });
  };
  const timed = mode === "Timing" || mode === "After loads";
  const available = loads.filter(
    (load) =>
      canPrecede(load) &&
      selected.every(
        (row) => row.location === load.location && (row.audit || row.load !== load.name),
      ),
  );
  return (
    <>
      <div className="flex flex-wrap gap-1 border-b pb-2">
        {MODES.map((choice) => (
          <Button
            key={choice}
            size="sm"
            variant={choice === mode ? "secondary" : "ghost"}
            aria-pressed={choice === mode}
            onClick={() => {
              setMode(choice);
            }}
          >
            {choice}
          </Button>
        ))}
      </div>
      {mode === "Timing" ? <Windows form={form} update={update} /> : null}
      {mode === "Pause or skip" ? <Pauses form={form} update={update} /> : null}
      {mode === "After loads" ? <Parents form={form} update={update} loads={available} /> : null}
      {mode === "Shift or stagger" ? <Shift form={form} update={update} /> : null}
      {timed ? <TimingFields form={form} update={update} multiple={selected.length > 1} /> : null}
      <FormActions
        {...{ selected, review, close, mode }}
        form={{
          ...form,
          parents: form.parents.filter((name) => available.some((load) => load.name === name)),
        }}
      />
    </>
  );
}
