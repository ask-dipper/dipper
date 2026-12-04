// How often one schedule runs, as a button that opens its choices: Off, then each cadence its lane
// allows, or On where Pipelines times the schedule itself (concept/data-stack.md#schedules). Off
// and On switch at once. A new cadence commits client.yaml, so it asks first with a button that
// names it.
import { cadenceInWords, type LoadList } from "@dipper/core/browser";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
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
  if (schedule.cadence === undefined || current === undefined) {
    return { all: [OFF, ON], at: schedule.on ? ON : OFF };
  }
  return { all: [OFF, ...schedule.cadence.allowed], at: schedule.on ? current : OFF };
}

/** How often the schedule runs now, in a word, for someone who may not change it. */
export function HowOftenWord({ schedule }: { readonly schedule: OneSchedule }): ReactNode {
  return (
    <span className={schedule.on ? "text-foreground" : "text-fg-3"}>
      {wordOf(choicesOf(schedule).at)}
    </span>
  );
}

interface HowOftenProps {
  /** What the choices are for, such as "How often Shopify orders Keep up to date runs". */
  readonly label: string;
  readonly schedule: OneSchedule;
  readonly change: (edit: ScheduleEdit) => Promise<void>;
}

/** What the person has picked and not yet confirmed, and the changes a pick or a confirm makes. */
function usePick(schedule: OneSchedule, change: HowOftenProps["change"]) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string>();
  const [busy, setBusy] = useState(false);
  const { at } = choicesOf(schedule);
  const show = (next: boolean) => {
    setOpen(next);
    setPicked(undefined);
  };
  const run = async (edit: ScheduleEdit) => {
    setBusy(true);
    try {
      await change(edit);
    } finally {
      setBusy(false);
      show(false);
    }
  };
  const pick = (choice: string) => {
    if (choice === at) {
      show(false);
    } else if (choice === OFF || choice === ON || choice === schedule.cadence?.current) {
      void run({ on: choice !== OFF });
    } else {
      setPicked(choice);
    }
  };
  return { open, show, picked, busy, pick, run };
}

export function HowOften({ label, schedule, change }: HowOftenProps): ReactNode {
  const { open, show, picked, busy, pick, run } = usePick(schedule, change);
  const { all, at } = choicesOf(schedule);
  return (
    <Popover open={open} onOpenChange={show}>
      <PopoverTrigger
        aria-label={`${label}: ${wordOf(at)}`}
        disabled={busy}
        className={cn(
          "-ml-2 inline-flex h-7 items-center gap-1.5 rounded-md px-2 align-top",
          "text-[13px] font-medium whitespace-nowrap transition-colors",
          schedule.on ? "text-foreground" : "text-fg-3",
          open ? "bg-hover" : "hover:bg-hover",
          "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:opacity-60",
        )}
      >
        {busy ? "Changing…" : wordOf(at)}
        <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 text-fg-3" />
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-[200px] flex-col gap-0.5 p-1">
        <Choices label={label} all={all} at={picked ?? at} busy={busy} pick={pick} />
        {picked === undefined ? null : (
          <Confirm
            cadence={picked}
            busy={busy}
            confirm={(cadence) => void run({ cadence })}
            cancel={() => {
              show(false);
            }}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

interface ChoicesProps {
  readonly label: string;
  readonly all: readonly string[];
  /** The choice that shows as picked. */
  readonly at: string;
  readonly busy: boolean;
  readonly pick: (choice: string) => void;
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

function Choices({ label, all, at, busy, pick }: ChoicesProps): ReactNode {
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
        <button
          key={choice}
          type="button"
          role="radio"
          aria-checked={choice === at}
          tabIndex={choice === stop ? 0 : -1}
          disabled={busy}
          onClick={() => {
            pick(choice);
          }}
          className={cn(
            "flex h-8 items-center justify-between gap-2 rounded-chip px-2 text-left text-[13px] text-foreground",
            "hover:bg-hover focus-visible:bg-hover focus-visible:outline-none disabled:opacity-60",
          )}
        >
          {wordOf(choice)}
          {choice === at ? <CheckIcon aria-hidden className="size-3.5 shrink-0" /> : null}
        </button>
      ))}
    </div>
  );
}

interface ConfirmProps {
  readonly cadence: string;
  readonly busy: boolean;
  readonly confirm: (cadence: string) => void;
  readonly cancel: () => void;
}

/** The button that names a new cadence, and the way back out. */
function Confirm({ cadence, busy, confirm, cancel }: ConfirmProps): ReactNode {
  return (
    <div className="mt-0.5 flex items-center gap-1.5 border-t px-1 pt-1.5 pb-0.5">
      <Button
        size="xs"
        disabled={busy}
        onClick={() => {
          confirm(cadence);
        }}
      >
        {busy ? "Changing…" : `Run ${cadenceInWords(cadence).toLowerCase()}`}
      </Button>
      <Button size="xs" variant="ghost" disabled={busy} onClick={cancel}>
        Cancel
      </Button>
    </div>
  );
}
