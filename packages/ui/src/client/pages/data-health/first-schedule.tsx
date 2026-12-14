import { cadenceInWords, type LoadList } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../../vendor/shadcn/popover.tsx";
import { errorMessage } from "../../data/load.ts";
import { Problem } from "../../states/problem.tsx";
import type { HealthCommands } from "../../stack-api.ts";
import { Choice } from "../../inputs/fields.tsx";
import { LABEL } from "./schedule-windows.tsx";

export type AddSchedule = (input: Parameters<HealthCommands["addSchedule"]>[0]) => Promise<void>;

type Target = NonNullable<LoadList["loads"][number]["firstSchedule"]>;
function useFirstSchedule(target: Target, add: AddSchedule) {
  const { source, connection, cadences } = target;
  const [open, show] = useState(false);
  const [cadence, pick] = useState(cadences.includes("daily") ? "daily" : (cadences[0] ?? ""));
  const [problem, fail] = useState<string>();
  const [busy, wait] = useState(false);
  const save = async () => {
    wait(true);
    fail(undefined);
    try {
      await add({ source, ...(connection === undefined ? {} : { connection }), cadence });
      show(false);
    } catch (error) {
      fail(errorMessage(error));
    } finally {
      wait(false);
    }
  };

  return { open, show, cadence, pick, problem, busy, save };
}

/** Giving a source its first schedule never switches it on. */
export function FirstSchedule({
  title,
  target,
  add,
}: {
  readonly title: string;
  readonly target: Target;
  readonly add: AddSchedule;
}): ReactNode {
  const { cadences, connection, perTable } = target;
  const { open, show, cadence, pick, problem, busy, save } = useFirstSchedule(target, add);
  return (
    <Popover open={open} onOpenChange={show}>
      <PopoverTrigger
        disabled={busy}
        className="text-[13px] font-medium underline-offset-4 hover:underline"
        aria-label={`Add schedule for ${title}`}
      >
        Add schedule
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-72 flex-col gap-3 text-sm">
        <p className="font-medium">{title}</p>
        {perTable ? (
          <p>This sets the default for all tabs without their own schedule in {connection}.</p>
        ) : null}
        <label className={LABEL}>
          Frequency
          <Choice
            label="Frequency"
            className="h-9"
            value={cadence}
            disabled={busy}
            onChange={pick}
            options={cadences.map((value) => ({ value, label: cadenceInWords(value) }))}
          />
        </label>
        <p className="text-[13px] text-fg-2">
          The schedule starts off. You can customize its times before switching it on.
        </p>
        <Problem text={problem} className="text-sm text-bad" />
        <Button disabled={busy} size="sm" onClick={() => void save()}>
          {busy ? "Adding…" : `Add ${cadenceInWords(cadence).toLowerCase()} schedule`}
        </Button>
      </PopoverContent>
    </Popover>
  );
}
