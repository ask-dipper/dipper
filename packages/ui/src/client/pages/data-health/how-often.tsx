// How often one schedule runs, as a button that opens its choices: Off, then each cadence its lane
// allows, or On where Pipelines times the schedule itself (concept/data-stack.md#schedules). Off
// and On switch at once. A new cadence commits client.yaml, so it asks first with a button that
// names it. For a standard-library source it stars the cadence Dipper recommends and marks the
// faster ones, whose runs can overlap.
import {
  cadenceAdvice,
  cadenceInWords,
  hasCustomTiming,
  runsAt,
  type CadenceAdvice,
  type LoadList,
} from "@dipper/core/browser";
import {
  CheckIcon,
  ChevronDownIcon,
  LoaderCircleIcon,
  StarIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useState, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../../vendor/shadcn/popover.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";

type OneSchedule = LoadList["loads"][number]["schedules"][number];

/** One choice the developer has confirmed, if it needed confirmation. */
export type ScheduleEdit = { readonly on: boolean } | { readonly cadence: string };

const OFF = "off";
const ON = "on";

const wordOf = (choice: string): string =>
  choice === OFF ? "Off" : choice === ON ? "On" : cadenceInWords(choice);

/** The choices a schedule offers, and the one it stands at. */
function choicesOf(schedule: OneSchedule): {
  readonly all: readonly string[];
  readonly at: string;
} {
  const current = schedule.cadence?.current;
  if (schedule.cadence === undefined || current === undefined || custom(schedule)) {
    return { all: [OFF, ON], at: schedule.on ? ON : OFF };
  }
  return { all: [OFF, ...schedule.cadence.allowed], at: schedule.on ? current : OFF };
}

function custom(schedule: OneSchedule): boolean {
  return hasCustomTiming(schedule.calendar?.value, Date.now());
}

function currentWords(schedule: OneSchedule): string {
  if (schedule.on && (custom(schedule) || schedule.role?.endsWith("_audit") === true)) {
    return schedule.when;
  }
  return wordOf(choicesOf(schedule).at);
}

/** How often the schedule runs now, in a word, for someone who may not change it. */
export function HowOftenWord({ schedule }: { readonly schedule: OneSchedule }): ReactNode {
  return (
    <span className={schedule.on ? "text-foreground" : "text-fg-3"}>{currentWords(schedule)}</span>
  );
}

interface HowOftenProps {
  /** What the choices are for, such as "How often Shopify orders Keep up to date runs". */
  readonly label: string;
  readonly schedule: OneSchedule;
  /** Whether to say which cadence Dipper recommends: only for a standard-library source. */
  readonly advise?: boolean;
  readonly advanced?: (() => void) | undefined;
  readonly pending?: ScheduleEdit | undefined;
  readonly change: (edit: ScheduleEdit) => Promise<void>;
}

/** What the person has picked and not yet confirmed, and the changes a pick or a confirm makes. */
function usePick(schedule: OneSchedule, change: HowOftenProps["change"]) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string>();
  const { at } = choicesOf(schedule);
  const show = (next: boolean) => {
    setOpen(next);
    setPicked(undefined);
  };
  const run = (edit: ScheduleEdit) => {
    show(false);
    void change(edit);
  };
  const pick = (choice: string) => {
    if (choice === at) {
      show(false);
    } else if (choice === OFF || choice === ON || choice === schedule.cadence?.current) {
      run(
        choice === schedule.cadence?.current && !runsAt(choice, schedule.cron)
          ? { cadence: choice }
          : { on: choice !== OFF },
      );
    } else {
      setPicked(choice);
    }
  };
  return { open, show, picked, pick, run };
}

/** The cadences Dipper has advice on, fastest first: none where it gives no advice. */
const advisedOf = (schedule: OneSchedule, advise: boolean): readonly string[] =>
  advise ? (schedule.cadence?.allowed ?? []) : [];

function FrequencyButton({
  label,
  schedule,
  pending,
  open,
}: Pick<HowOftenProps, "label" | "schedule" | "pending"> & { readonly open: boolean }) {
  const busy = pending !== undefined;
  const words =
    pending === undefined
      ? currentWords(schedule)
      : "cadence" in pending
        ? wordOf(pending.cadence)
        : currentWords({ ...schedule, on: pending.on });
  const on = pending && "on" in pending ? pending.on : busy || schedule.on;
  return (
    <PopoverTrigger
      aria-label={`${label}: ${words}`}
      aria-busy={busy}
      aria-disabled={busy}
      className={cn(
        "-ml-2 inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-md px-2 text-left align-top",
        "text-[13px] font-medium transition-colors",
        on ? "text-foreground" : "text-fg-3",
        open ? "bg-hover" : "hover:bg-hover",
        "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring aria-disabled:opacity-60",
      )}
    >
      <span className="line-clamp-3 wrap-anywhere" title={schedule.when}>
        {words}
      </span>
      {busy ? (
        <LoaderCircleIcon aria-hidden className="size-3.5 shrink-0 motion-safe:animate-spin" />
      ) : (
        <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 text-fg-3" />
      )}
    </PopoverTrigger>
  );
}

export function HowOften({
  label,
  schedule,
  advise = false,
  advanced,
  pending,
  change,
}: HowOftenProps): ReactNode {
  const { open, show, picked, pick, run } = usePick(schedule, change);
  const { all, at } = choicesOf(schedule);
  const busy = pending !== undefined;
  const advised = advisedOf(schedule, advise && !custom(schedule));
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (!busy) {
          show(next);
        }
      }}
    >
      <FrequencyButton label={label} schedule={schedule} pending={pending} open={open} />
      <PopoverContent align="start" className="flex w-[220px] flex-col gap-0.5 p-1">
        <Choices label={label} all={all} at={picked ?? at} advised={advised} pick={pick} />
        {advanced ? (
          <Advanced
            busy={busy}
            open={() => {
              show(false);
              advanced();
            }}
          />
        ) : null}
        <Advice advised={advised} at={picked ?? at} />
        {picked === undefined ? (
          <SwitchNote schedule={schedule} />
        ) : (
          <Confirm
            cadence={picked}
            confirm={(cadence) => {
              run({ cadence });
            }}
            cancel={() => {
              show(false);
            }}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

function SwitchNote({ schedule }: { readonly schedule: OneSchedule }): ReactNode {
  const audit = schedule.role?.endsWith("_audit") === true;
  if (!schedule.on && !audit) {
    return null;
  }
  return (
    <p className="mt-1 border-t px-2 pt-2 pb-1 text-xs text-fg-2">
      {audit ? "If this audit is off, older data may stay incorrect. " : null}
      {schedule.on
        ? "Off stops future starts. Queued and running work continues."
        : "Audits wait while the refresh is off."}
    </p>
  );
}

function Advanced({
  busy,
  open,
}: {
  readonly busy: boolean;
  readonly open: () => void;
}): ReactNode {
  return (
    <Button disabled={busy} variant="ghost" size="sm" className="justify-start" onClick={open}>
      Advanced schedule
    </Button>
  );
}

interface ChoicesProps {
  readonly label: string;
  readonly all: readonly string[];
  /** The choice that shows as picked. */
  readonly at: string;
  /** The cadences Dipper has advice on, fastest first: none where it gives no advice. */
  readonly advised: readonly string[];
  readonly pick: (choice: string) => void;
}

const STAR = "size-3.5 shrink-0 fill-brand text-brand";
const ALERT = "size-3.5 shrink-0 text-warning";

/** What a mark means, read out with its cadence, which keeps its plain name. */
const MEANING: Readonly<Record<CadenceAdvice, string>> = {
  recommended: "Recommended",
  can_overlap: "Runs can overlap",
};

/** The star or the alert beside a cadence. */
function Mark({ advice }: { readonly advice: CadenceAdvice | undefined }): ReactNode {
  if (advice === undefined) {
    return null;
  }
  return advice === "recommended" ? (
    <StarIcon aria-hidden className={STAR} />
  ) : (
    <TriangleAlertIcon aria-hidden className={ALERT} />
  );
}

/** One choice: its word, its mark, and a check while it is the picked one. */
function Choice({
  choice,
  advice,
  checked,
  stop,
  pick,
}: {
  readonly choice: string;
  readonly advice: CadenceAdvice | undefined;
  readonly checked: boolean;
  readonly stop: boolean;
  readonly pick: (choice: string) => void;
}): ReactNode {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      aria-description={advice === undefined ? undefined : MEANING[advice]}
      tabIndex={stop ? 0 : -1}
      onClick={() => {
        pick(choice);
      }}
      className={cn(
        "flex h-8 items-center justify-between gap-2 rounded-chip px-2 text-left text-[13px] text-foreground",
        "hover:bg-hover focus-visible:bg-hover focus-visible:outline-none disabled:opacity-60",
      )}
    >
      <span className="flex items-center gap-1.5">
        {wordOf(choice)}
        <Mark advice={advice} />
      </span>
      {checked ? <CheckIcon aria-hidden className="size-3.5 shrink-0" /> : null}
    </button>
  );
}

const NOTE = "mt-0.5 flex items-center gap-1.5 border-t px-2 pt-2 pb-1 text-[12px] leading-snug";

/** One short line under the choices: the recommended cadence, or what the picked one risks. */
function Advice({
  advised,
  at,
}: {
  readonly advised: readonly string[];
  readonly at: string;
}): ReactNode {
  const recommended = advised.find((cadence) => cadenceAdvice(advised, cadence) === "recommended");
  if (recommended === undefined) {
    return null;
  }
  return cadenceAdvice(advised, at) === "can_overlap" ? (
    <p role="note" className={cn(NOTE, "text-warning")}>
      <TriangleAlertIcon aria-hidden className={ALERT} />
      At this speed, runs can overlap.
    </p>
  ) : (
    <p role="note" className={cn(NOTE, "text-fg-2")}>
      <StarIcon aria-hidden className={STAR} />
      {cadenceInWords(recommended)} is recommended.
    </p>
  );
}

/** How far each key moves among the choices, or to which end. */
const MOVES: Readonly<Record<string, number | "first" | "last">> = {
  ArrowDown: 1,
  ArrowRight: 1,
  ArrowUp: -1,
  ArrowLeft: -1,
  Home: "first",
  End: "last",
};

/**
 * Moves the focus among a group's radios with the arrow keys, Home, and End, wrapping at the
 * ends. It doesn't pick the one it lands on, since a pick here switches a schedule at once.
 */
function moveFocus(event: KeyboardEvent<HTMLElement>): void {
  const move = MOVES[event.key];
  const radios = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
  if (move === undefined || radios.length === 0) {
    return;
  }
  event.preventDefault();
  const from = radios.findIndex((radio) => radio === document.activeElement);
  const to =
    move === "first"
      ? 0
      : move === "last"
        ? radios.length - 1
        : (from + move + radios.length) % radios.length;
  radios[to]?.focus();
}

function Choices({ label, all, at, advised, pick }: ChoicesProps): ReactNode {
  // One tab stop, at the picked choice, as a radio group has.
  const stop = all.includes(at) ? at : all[0];
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex flex-col gap-0.5"
      onKeyDown={moveFocus}
    >
      {all.map((choice) => (
        <Choice
          key={choice}
          choice={choice}
          advice={cadenceAdvice(advised, choice)}
          checked={choice === at}
          stop={choice === stop}
          pick={pick}
        />
      ))}
    </div>
  );
}

interface ConfirmProps {
  readonly cadence: string;
  readonly confirm: (cadence: string) => void;
  readonly cancel: () => void;
}

/** The button that names a new cadence, and the way back out. */
function Confirm({ cadence, confirm, cancel }: ConfirmProps): ReactNode {
  return (
    <div className="mt-0.5 flex items-center gap-1.5 border-t px-1 pt-1.5 pb-0.5">
      <Button
        size="xs"
        onClick={() => {
          confirm(cadence);
        }}
      >
        {`Run ${cadenceInWords(cadence).toLowerCase()}`}
      </Button>
      <Button size="xs" variant="ghost" onClick={cancel}>
        Cancel
      </Button>
    </div>
  );
}
