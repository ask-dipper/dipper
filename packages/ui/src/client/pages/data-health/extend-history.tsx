import { addDays } from "@dipper/core/browser";
import { useId, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Label } from "../../../vendor/shadcn/label.tsx";
import { ActionDialog } from "../../components/action-dialog.tsx";
import { localDateOf } from "../../inputs/date-range.ts";
import { DayPopover } from "../../inputs/day-picker.tsx";
import { formatDay } from "../../data/format.ts";

interface Props {
  readonly first: string;
  readonly save: (from: string) => Promise<void>;
}

/** How many years back the calendar's year dropdown lets a developer extend history. */
const EXTEND_YEARS = 20;

export function ExtendHistory({ first, save }: Props): ReactNode {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState<string>();
  const id = useId();
  const valid = from !== undefined && from < first;
  const latest = localDateOf(addDays(first, -1));
  const earliest = new Date(latest.getFullYear() - EXTEND_YEARS, 0, 1);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-[13px] text-fg-2">History starts {formatDay(first)}</p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          setFrom(undefined);
          setOpen(true);
        }}
      >
        Extend history…
      </Button>
      {open ? (
        <ActionDialog
          title="Extend history"
          description={`History currently starts ${formatDay(first)}. Saving an earlier date does not start a backfill.`}
          submit={{ label: "Save start date", busy: "Saving start date…" }}
          disabled={!valid}
          onClose={() => {
            setOpen(false);
          }}
          onSubmit={async () => {
            if (valid) {
              await save(from);
            }
          }}
        >
          <div className="flex flex-col items-start gap-2">
            <Label htmlFor={id}>Earlier start date</Label>
            <DayPopover
              id={id}
              day={from}
              defaultMonth={latest}
              startMonth={earliest}
              endMonth={latest}
              disabled={{ after: latest }}
              onChange={setFrom}
              trigger={
                from === undefined ? (
                  <span className="font-normal text-fg-3">Choose a date</span>
                ) : (
                  formatDay(from)
                )
              }
            />
          </div>
        </ActionDialog>
      ) : null}
    </div>
  );
}
