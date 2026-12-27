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
  /** Whether Dagster is still checking the date saved last. */
  readonly checking: boolean;
  /** Whether copied history is being checked or recorded, or may be, which a new date waits for. */
  readonly locked: boolean;
  readonly save: (from: string) => void;
}

/** How many years back the calendar's year dropdown lets a developer extend history. */
const EXTEND_YEARS = 20;

export function ExtendHistory({ first, checking, locked, save }: Props): ReactNode {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState<string>();
  const id = useId();
  const reasonId = useId();
  const valid = !locked && !checking && from !== undefined && from < first;
  const latest = localDateOf(addDays(first, -1));
  const earliest = new Date(latest.getFullYear() - EXTEND_YEARS, 0, 1);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-label text-fg-2">History starts {formatDay(first)}</p>
      {checking ? (
        <p role="status" className="text-caption text-fg-2">
          Dagster is checking the new start date. This can take half a minute, and you can close
          this window.
        </p>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={locked}
          aria-describedby={locked ? reasonId : undefined}
          onClick={() => {
            setFrom(undefined);
            setOpen(true);
          }}
        >
          Extend history…
        </Button>
      )}
      {locked && !checking ? (
        <p id={reasonId} className="basis-full text-caption text-fg-2">
          Finish checking or recording the copied days before changing the start date.
        </p>
      ) : null}
      {open ? (
        <ActionDialog
          title="Extend history"
          description={`History currently starts ${formatDay(first)}. Saving an earlier date does not start a backfill.`}
          submit={{ label: "Save start date", busy: "Saving start date…" }}
          disabled={!valid}
          onClose={() => {
            setOpen(false);
          }}
          onSubmit={() => {
            if (valid) {
              save(from);
            }
          }}
        >
          <div className="flex flex-col items-start gap-2">
            <Label htmlFor={id}>Earlier start date</Label>
            <DayPopover id={id} day={from} first={earliest} last={latest} onChange={setFrom} />
          </div>
        </ActionDialog>
      ) : null}
    </div>
  );
}
