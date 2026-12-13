// A visual can reuse an exact match. Naming only happens when the modeler saves.
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "../../../vendor/shadcn/dialog.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { DataToggle, Trend, Values } from "./display-chart.tsx";
import type { Sources } from "./display-series.ts";
import { rangeProblem } from "./inspector.tsx";
import type { SheetProps } from "./grid.tsx";
import { bounds, byCell, type Area } from "./ranges.ts";

interface Props {
  grid: SheetProps;
  current: Sources;
  saved: string[];
  close: () => void;
  add: (id: string) => void;
}
export function VisualPreview({ grid, current, saved, close, add }: Props): ReactNode {
  const { sheet, selection } = grid;
  const exact =
    selection.length === 1
      ? byCell(sheet.ranges).get(selection[0] ?? "")
      : sheet.ranges.find((area) => area.ref === bounds(selection));
  const ref = exact?.ref ?? bounds(selection);
  const series = current.row(sheet.name, ref);
  const [data, setData] = useState(false);
  const [name, setName] = useState(
    exact?.name ?? series?.title.toLowerCase().replaceAll(/[^a-z0-9]+/gu, "_") ?? "",
  );
  const candidate: Area = {
    id: "",
    name: name.trim(),
    ref,
    locked: false,
    users: [],
    published: false,
  };
  const duplicate = grid.sheets.some(
    (s) =>
      s !== sheet &&
      s.ranges.some((area) => area.name.toLowerCase() === candidate.name.toLowerCase()),
  );
  const issue = exact
    ? ""
    : duplicate
      ? "This name is already in use on another sheet."
      : rangeProblem(sheet.ranges, candidate, undefined, false);
  function save() {
    if (!series || issue) {
      return;
    }
    const range = exact ?? { ...candidate, id: crypto.randomUUID() };
    if (!exact) {
      grid.save({ ...sheet, ranges: [...sheet.ranges, range] });
    }
    add(range.id);
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          close();
        }
      }}
    >
      <DialogContent className="max-h-[94dvh] overflow-auto bg-card">
        <div>
          <DialogTitle>Visualize on Q1 outlook</DialogTitle>
          <DialogDescription className="mt-1">
            {sheet.name}!{ref}
            {series && ` · Month labels from ${series.labels}`}
          </DialogDescription>
        </div>
        {series ? (
          <>
            <div className="rounded-xl border px-4 pt-3 pb-4">
              <div className="mb-4 flex items-center justify-between gap-3 text-sm font-semibold">
                {series.title}
                <DataToggle data={data} change={setData} />
              </div>
              {data ? <Values series={series} /> : <Trend series={series} compact />}
            </div>
            {exact ? (
              <p className="text-sm">
                Uses the existing range <strong className="font-mono text-xs">{exact.name}</strong>.
              </p>
            ) : (
              <label className="grid gap-2 text-sm font-medium">
                Range name
                <Input
                  aria-label="Range name"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                  }}
                />
                <span className="text-xs font-normal text-fg-2">
                  Edits to this range update the visual automatically.
                </span>
              </label>
            )}
            {issue && (
              <p role="alert" className="text-sm text-bad">
                {issue}
              </p>
            )}
          </>
        ) : (
          <p className="text-sm text-fg-2">
            Select a row of numbers with months in row 1. Try B5:D5 on Assumptions for the monthly
            target.
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          {series && (
            <Button disabled={Boolean(issue)} onClick={save}>
              {exact && saved.includes(exact.id) ? "Show visual" : "Save visual"}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
