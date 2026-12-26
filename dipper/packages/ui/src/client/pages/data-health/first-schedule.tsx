import { cadenceInWords, type OneLoad } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../../vendor/shadcn/popover.tsx";
import { Problem } from "../../states/problem.tsx";
import type { HealthCommands } from "../../stack-api.ts";
import { Choice } from "../../inputs/fields.tsx";
import { LABEL } from "./schedule-windows.tsx";

/** The source to give a schedule, and how often it runs. */
export type FirstCadence = Parameters<HealthCommands["addSchedule"]>[0];

type Target = NonNullable<OneLoad["firstSchedule"]>;

interface FirstScheduleProps {
  readonly title: string;
  readonly target: Target;
  /** Whether Dagster is still checking it. */
  readonly adding: boolean;
  readonly refused: string | undefined;
  readonly add: (first: FirstCadence) => void;
}

/** Giving a source its first schedule never switches it on. Its row says when Dagster is adding it. */
export function FirstSchedule({
  title,
  target,
  adding,
  refused,
  add,
}: FirstScheduleProps): ReactNode {
  const { source, connection, cadences } = target;
  const [open, show] = useState(false);
  const [cadence, pick] = useState(cadences.includes("daily") ? "daily" : (cadences[0] ?? ""));
  if (adding) {
    return (
      <span role="status" className="text-label text-fg-2">
        Adding {cadenceInWords(cadence).toLowerCase()} schedule…
      </span>
    );
  }
  return (
    <>
      <Popover open={open} onOpenChange={show}>
        <PopoverTrigger
          className="text-label font-medium underline-offset-4 hover:underline"
          aria-label={`Add schedule for ${title}`}
        >
          Add schedule
        </PopoverTrigger>
        <PopoverContent align="start" className="flex w-72 flex-col gap-3 text-body">
          <p className="font-medium">{title}</p>
          <FirstTiming
            target={target}
            cadence={cadence}
            pick={pick}
            save={() => {
              show(false);
              add({ source, ...(connection === undefined ? {} : { connection }), cadence });
            }}
          />
        </PopoverContent>
      </Popover>
      <Problem text={refused} className="text-label whitespace-normal text-bad" />
    </>
  );
}

interface FirstTimingProps {
  readonly target: Target;
  readonly cadence: string;
  readonly pick: (cadence: string) => void;
  readonly save: () => void;
}

function FirstTiming({ target, cadence, pick, save }: FirstTimingProps): ReactNode {
  const { connection, cadences, perTable } = target;
  return (
    <>
      {perTable ? (
        <p>This sets the default for all tabs without their own schedule in {connection}.</p>
      ) : null}
      <label className={LABEL}>
        Frequency
        <Choice
          label="Frequency"
          className="h-9"
          value={cadence}
          onChange={pick}
          options={cadences.map((value) => ({ value, label: cadenceInWords(value) }))}
        />
      </label>
      <p className="text-label text-fg-2">
        The schedule starts off. You can customize its times before switching it on.
      </p>
      <Button size="sm" onClick={save}>
        Add {cadenceInWords(cadence).toLowerCase()} schedule
      </Button>
    </>
  );
}
