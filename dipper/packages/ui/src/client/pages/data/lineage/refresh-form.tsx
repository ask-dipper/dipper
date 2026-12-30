// Picks what makes one model due: any load it reads, the loads picked, or a time of day. What the
// model reads stays as it is whatever is picked.
import type { RefreshChoices, RefreshLoad, RefreshRule } from "@dipper/core/browser";
import { useId, type ReactNode } from "react";
import { Checkbox } from "../../../../vendor/shadcn/checkbox.tsx";
import { Input } from "../../../../vendor/shadcn/input.tsx";
import { cn } from "../../../../vendor/shadcn/utils.ts";
import { PickOne } from "../../../components/pick-one.tsx";
import { TOGGLE } from "../../../components/segmented.tsx";
import { zoneWords } from "./build-words.ts";

type Way = "automatic" | "loads" | "time";

/** The form as typed, which may not make a rule yet. */
export interface RuleForm {
  readonly way: Way;
  readonly loads: readonly string[];
  readonly at: string;
  readonly weekdays: readonly number[];
  readonly maxAge: string;
  readonly reread: string;
}

const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const wayOf = ({ after, at }: RefreshRule): Way => {
  if (after !== undefined) {
    return "loads";
  }
  return at === undefined ? "automatic" : "time";
};

const CLOCK_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/u;

const typed = (value: number | undefined): string => (value === undefined ? "" : String(value));

export const formOf = (rule: RefreshRule): RuleForm => ({
  way: wayOf(rule),
  loads: rule.after ?? [],
  at: rule.at ?? "06:00",
  weekdays: rule.weekdays ?? EVERY_DAY,
  maxAge: typed(rule.maxAgeHours),
  reread: typed(rule.rereadDays),
});

/** What is still missing before the form makes a rule. */
export function missingIn({
  way,
  loads,
  at,
  weekdays,
  maxAge,
  reread,
}: RuleForm): string | undefined {
  if (way === "loads" && loads.length === 0) {
    return "Pick at least one load.";
  }
  if (way === "time" && !CLOCK_TIME.test(at)) {
    return "Write the time as 06:00 or 18:30.";
  }
  if (way === "time" && weekdays.length === 0) {
    return "Pick at least one day.";
  }
  return [maxAge, reread].every((value) => value === "" || /^[1-9]\d{0,3}$/u.test(value))
    ? undefined
    : "Use whole numbers for the hours and days.";
}

export function ruleOf({ way, loads, at, weekdays, maxAge, reread }: RuleForm): RefreshRule {
  return {
    ...(way === "loads" ? { after: [...loads] } : {}),
    ...(way === "time" ? { at } : {}),
    ...(way === "time" && weekdays.length < 7
      ? { weekdays: weekdays.toSorted((one, other) => one - other) }
      : {}),
    ...(maxAge === "" ? {} : { maxAgeHours: Number(maxAge) }),
    ...(way === "automatic" || reread === "" ? {} : { rereadDays: Number(reread) }),
  };
}

const toggled = <T,>(values: readonly T[], value: T): T[] =>
  values.includes(value) ? values.filter((each) => each !== value) : [...values, value];

interface FormProps {
  readonly choices: RefreshChoices;
  readonly form: RuleForm;
  readonly change: (form: RuleForm) => void;
}

function LoadChoice({
  load: { load, title, when, timeZone, problem },
  picked,
  toggle,
}: {
  readonly load: RefreshLoad;
  readonly picked: boolean;
  readonly toggle: () => void;
}): ReactNode {
  const id = useId();
  const off = problem !== undefined && !picked;
  return (
    <li className="flex items-start gap-2.5">
      <Checkbox
        id={id}
        className="mt-0.5"
        checked={picked}
        disabled={off}
        aria-describedby={`${id}-about`}
        onCheckedChange={toggle}
      />
      <div className="flex min-w-0 flex-col">
        <label htmlFor={id} className={cn("text-label", off ? "text-fg-3" : "cursor-pointer")}>
          {title}
        </label>
        <span id={`${id}-about`} className="text-caption text-fg-3">
          {problem ?? (timeZone === undefined ? when : `${when}, ${zoneWords(timeZone)}`)}
          <span className="sr-only"> {load}</span>
        </span>
      </div>
    </li>
  );
}

/** The loads to pick from: those it reads, then any the rule names that it no longer does. */
function listedLoads(choices: RefreshChoices): RefreshLoad[] {
  const known = new Set(choices.loads.map(({ load }) => load));
  const gone = (choices.rule.after ?? []).filter((load) => !known.has(load));
  return [
    ...choices.loads,
    ...gone.map((load) => ({
      load,
      title: load,
      when: "",
      on: false,
      problem: "This model no longer reads it, or Dipper can’t find it. Take it out.",
    })),
  ];
}

function LoadChoices({ choices, form, change }: FormProps): ReactNode {
  const loads = listedLoads(choices);
  if (loads.length === 0) {
    return (
      <p className="ml-6.5 text-caption text-fg-2">
        Dipper can’t find a load this model reads. Check that Dagster is connected.
      </p>
    );
  }
  return (
    <fieldset className="ml-6.5 flex flex-col gap-2">
      <legend className="mb-1.5 text-caption text-fg-2">
        With more than one, all must succeed for the same date.
      </legend>
      <ul className="flex flex-col gap-2">
        {loads.map((load) => (
          <LoadChoice
            key={load.load}
            load={load}
            picked={form.loads.includes(load.load)}
            toggle={() => {
              change({ ...form, loads: toggled(form.loads, load.load) });
            }}
          />
        ))}
      </ul>
    </fieldset>
  );
}

function TimeChoice({ choices, form, change }: FormProps): ReactNode {
  const id = useId();
  return (
    <div className="ml-6.5 flex flex-col gap-2">
      <div className="flex items-center gap-2 text-label">
        <label htmlFor={id}>Time</label>
        <Input
          id={id}
          value={form.at}
          placeholder="06:00"
          aria-describedby={`${id}-about`}
          className="h-8 w-20 tabular-nums"
          onChange={({ target }) => {
            change({ ...form, at: target.value.trim() });
          }}
        />
        <span id={`${id}-about`} className="text-caption text-fg-3">
          24-hour clock, {zoneWords(choices.timezone)}
        </span>
      </div>
      <div role="group" aria-label="Days" className="flex flex-wrap gap-0.5">
        {DAYS.map((day, index) => (
          <button
            key={day}
            type="button"
            aria-pressed={form.weekdays.includes(index + 1)}
            className={TOGGLE}
            onClick={() => {
              change({ ...form, weekdays: toggled(form.weekdays, index + 1) });
            }}
          >
            {day}
          </button>
        ))}
      </div>
    </div>
  );
}

function NumberField({
  label,
  unit,
  about,
  value,
  onValue,
}: {
  readonly label: string;
  readonly unit: string;
  readonly about: string;
  readonly value: string;
  readonly onValue: (value: string) => void;
}): ReactNode {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-label font-medium">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          inputMode="numeric"
          value={value}
          aria-describedby={`${id}-about`}
          className="h-8 w-20 tabular-nums"
          onChange={({ target }) => {
            onValue(target.value.trim());
          }}
        />
        <span className="text-label text-fg-2">{unit}</span>
      </div>
      <p id={`${id}-about`} className="text-caption text-fg-3">
        {about}
      </p>
    </div>
  );
}

const waysOf = (props: FormProps) => [
  {
    value: "automatic" as const,
    label: "After any load it reads",
    about: "Automatic, and the way it works unless you pick another.",
  },
  {
    value: "loads" as const,
    label: "After the loads you pick",
    about: "It still reads the others, with whatever they have by then.",
    more: <LoadChoices {...props} />,
  },
  {
    value: "time" as const,
    label: "At a time of day",
    about: "Whether or not its loads are in by then.",
    more: <TimeChoice {...props} />,
  },
];

export function RefreshForm(props: FormProps): ReactNode {
  const { choices, form, change } = props;
  return (
    <div className="flex flex-col gap-4">
      <PickOne
        legend="Build it"
        ways={waysOf(props)}
        value={form.way}
        onValue={(way) => {
          change({ ...form, way });
        }}
      />
      <NumberField
        label="Its data may be at most"
        unit="hours old"
        about="Optional. It checks your choice and builds nothing by itself. Leave it empty unless someone has said so."
        value={form.maxAge}
        onValue={(maxAge) => {
          change({ ...form, maxAge });
        }}
      />
      {choices.kind === "incremental" && form.way !== "automatic" ? (
        <NumberField
          label="Each build reads again the last"
          unit="days"
          about="Look in the model’s SQL. If it waits longer than this, rows would be left out."
          value={form.reread}
          onValue={(reread) => {
            change({ ...form, reread });
          }}
        />
      ) : null}
    </div>
  );
}
