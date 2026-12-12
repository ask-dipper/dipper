// A draft is shared by the sheet, the sample chat and the outlook preview.
import { useRef, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "../../../vendor/shadcn/dialog.tsx";
import {
  display,
  drivers,
  model,
  money,
  months,
  quarter,
  type Driver,
  type Inputs,
} from "./plan.ts";
import type { Area, SheetState } from "./ranges.ts";
export interface Snapshot {
  inputs: Inputs[];
  refreshed: boolean;
  sheets: SheetState[];
}
interface Change {
  label: string;
  before: string;
  after: string;
}
function rangeSummary(area: Area): string {
  return [
    area.name,
    area.ref,
    area.locked ? "Locked" : "Editable",
    area.published ? "Published" : "Private",
  ].join(" · ");
}
function formatting(sheet: SheetState | undefined, id: string) {
  const style = sheet?.formats[id];
  return (
    [style?.bold === true ? "Bold" : "", style?.italic === true ? "Italic" : ""]
      .filter(Boolean)
      .join(", ") || "Regular"
  );
}
function changes(base: Snapshot, draft: Snapshot): Change[] {
  const result: Change[] = [];
  function add(label: string, before: string, after: string) {
    if (before !== after) {
      result.push({ label, before: before || "Empty", after: after || "Empty" });
    }
  }
  if (base.refreshed !== draft.refreshed) {
    add("December actuals", "$940,000", "$955,000");
  }
  const keys: Driver[] = ["growth", "cost", "spend"];
  for (const [i, input] of draft.inputs.entries()) {
    const previous = base.inputs[i];
    if (!previous) {
      continue;
    }
    for (const driver of keys) {
      add(
        `${months[i + 3] ?? ""} · ${drivers[driver].name}`,
        display(driver, previous[driver]),
        display(driver, input[driver]),
      );
    }
  }
  for (const sheet of draft.sheets) {
    const old = base.sheets.find((s) => s.name === sheet.name);
    if (!old) {
      add(sheet.name, "No worksheet", "New worksheet");
    }
    for (const [id, value] of Object.entries(sheet.notes)) {
      add(`${sheet.name}!${id}`, old?.notes[id] ?? "", value);
    }
    for (const id of Object.keys(sheet.formats)) {
      add(`${sheet.name}!${id}`, formatting(old, id), formatting(sheet, id));
    }
    const before = new Map(old?.ranges.map((area) => [area.id, rangeSummary(area)]));
    for (const area of sheet.ranges) {
      add(`${sheet.name} · Named range`, before.get(area.id) ?? "New", rangeSummary(area));
      before.delete(area.id);
    }
    for (const value of before.values()) {
      add(`${sheet.name} · Named range`, value, "Removed");
    }
  }
  return result;
}
interface ReviewProps {
  base: Snapshot;
  draft: Snapshot;
  publish: () => void;
  discard: () => void;
}
export function Review({ base, draft, publish, discard }: ReviewProps): ReactNode {
  const [open, setOpen] = useState(false);
  const keepEditing = useRef<HTMLButtonElement>(null);
  const edits = changes(base, draft);
  if (!edits.length) {
    return null;
  }
  const revenue = (snapshot: Snapshot) =>
    money(quarter(model(snapshot.inputs, snapshot.refreshed), 0));
  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        className="text-info"
        onClick={() => {
          setOpen(true);
        }}
      >
        Review draft · {edits.length}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="bg-card"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            keepEditing.current?.focus();
          }}
        >
          <DialogTitle>Review operating plan</DialogTitle>
          <DialogDescription>
            Publishing updates the sample workbook in this session. Reloading restores the original
            example.
          </DialogDescription>
          <div className="max-h-[46dvh] divide-y overflow-auto text-sm">
            {edits.map(({ label, before, after }, index) => (
              <div key={index} className="space-y-1 py-2 wrap-anywhere">
                <div className="font-medium">{label}</div>
                <div>
                  <span className="text-fg-3">{before} → </span>
                  {after}
                </div>
              </div>
            ))}
          </div>
          {revenue(base) !== revenue(draft) && (
            <div className="rounded-control bg-sunken p-3 text-sm">
              Q1 net revenue <span className="ml-2 text-fg-2">{revenue(base)} → </span>
              <strong>{revenue(draft)}</strong>
            </div>
          )}
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              className="mr-auto text-bad"
              onClick={() => {
                setOpen(false);
                discard();
              }}
            >
              Discard draft
            </Button>
            <Button
              ref={keepEditing}
              size="sm"
              variant="ghost"
              onClick={() => {
                setOpen(false);
              }}
            >
              Keep editing
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setOpen(false);
                publish();
              }}
            >
              Publish draft
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
