// Local, live Display tabs. Saving a block adds one name for the entire table.
import { ChartNoAxesCombined } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "../../../vendor/shadcn/dialog.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import {
  defaultPins,
  includeLabels,
  readBlock,
  type Canvas,
  type Orientation,
} from "./display-block.ts";
import { Highlights, MetricsTable } from "./display-metrics.tsx";
import type { Sources } from "./display-series.ts";
import type { SheetProps } from "./grid.tsx";
import { rangeProblem } from "./inspector.tsx";
import { bounds, type Area } from "./ranges.ts";

interface PreviewProps {
  grid: SheetProps;
  current: Sources;
  canvases: Canvas[];
  close: () => void;
  add: (canvas: Canvas) => void;
}
export function BlockPreview({ grid, current, canvases, close, add }: PreviewProps): ReactNode {
  const { sheet, selection } = grid;
  const ref = includeLabels(current, sheet.name, selection);
  const existing = sheet.ranges.find((range) => range.ref === ref);
  const canvas = canvases.find((item) => item.id === existing?.id);
  const rows = readBlock(current, sheet.name, ref, "Rows");
  const columns = readBlock(current, sheet.name, ref, "Columns");
  const [orientation, setOrientation] = useState<Orientation>(
    canvas?.orientation ?? (rows.issue && !columns.issue ? "Columns" : "Rows"),
  );
  const block = orientation === "Rows" ? rows : columns;
  const [pins, setPins] = useState(() => canvas?.pins ?? defaultPins(block));
  const [name, rename] = useState(
    existing?.name ?? block.name.toLowerCase().replaceAll(/[^a-z0-9]+/gu, "_"),
  );
  const area: Area = {
    id: "",
    name: name.trim(),
    ref,
    locked: false,
    published: false,
    users: [],
    block: true,
  };
  const issue = existing
    ? ""
    : rangeProblem(
        grid.sheets.flatMap((s) => s.ranges),
        area,
        undefined,
        false,
      );
  function save() {
    if (block.issue || issue) {
      return;
    }
    const range = existing ?? { ...area, id: crypto.randomUUID() };
    if (!existing) {
      grid.save({ ...sheet, ranges: [...sheet.ranges, range] });
    }
    add({ id: range.id, title: `${block.name} overview`, orientation, pins });
  }
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) {
          close();
        }
      }}
    >
      <DialogContent className="max-h-[94dvh] overflow-auto bg-card sm:max-w-xl">
        <div>
          <DialogTitle>{canvas ? "Edit display" : "Create display"}</DialogTitle>
          <DialogDescription className="mt-1">
            {sheet.name}!{ref}
            {ref !== bounds(selection) && " · Includes adjacent labels"}
          </DialogDescription>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-1 text-sm">
          <div>
            <p className="font-medium">Metric names from {block.names}</p>
            <p className="mt-0.5 text-xs text-fg-2">Period labels from {block.labels}</p>
          </div>
          <div className="flex rounded-lg bg-sunken p-1 text-xs font-medium text-fg-2">
            {[rows, columns].map((item, index) => {
              const direction = index === 0 ? "Rows" : "Columns";
              return (
                <button
                  key={direction}
                  type="button"
                  aria-pressed={orientation === direction}
                  onClick={() => {
                    setOrientation(direction);
                    setPins(defaultPins(item));
                  }}
                  className="rounded-md px-2 py-1 hover:text-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-sm"
                >
                  {direction}
                </button>
              );
            })}
          </div>
        </div>
        {block.issue ? (
          <p role="alert" className="text-sm text-fg-2">
            {block.issue}
          </p>
        ) : (
          <>
            <MetricsTable block={block} pins={pins} setPins={setPins} />
            <div className="text-xs text-fg-2">
              Pin up to four trends above the table. All metrics stay visible in the table.
            </div>
            {existing ? (
              <p className="text-sm">
                Uses the existing range <strong>{existing.name}</strong>.
              </p>
            ) : (
              <label className="grid gap-1.5 text-sm font-medium">
                Range name
                <Input
                  aria-label="Range name"
                  value={name}
                  onChange={(event) => {
                    rename(event.target.value);
                  }}
                />
                <span className="text-xs font-normal text-fg-2">
                  One live range for this display. Existing protections stay in place.
                </span>
              </label>
            )}
            {issue && (
              <p role="alert" className="text-sm text-bad">
                {issue}
              </p>
            )}
          </>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button disabled={Boolean(issue || block.issue)} onClick={save}>
            Save display
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

interface CanvasProps {
  canvas: Canvas;
  current: Sources;
  baseline: Sources;
  controls: ReactNode;
  jump: (name: string, ref: string) => void;
  update: (canvas: Canvas) => void;
}
export function DisplayCanvas({
  canvas,
  current,
  baseline,
  controls,
  jump,
  update,
}: CanvasProps): ReactNode {
  const source = current.find(canvas.id);
  const read = (data: Sources) =>
    source && readBlock(data, source.sheet, source.area.ref, canvas.orientation);
  const block = read(current);
  const draft = JSON.stringify(block) !== JSON.stringify(read(baseline));
  const pins = canvas.pins.filter((id) => block?.metrics.some((row) => row.id === id) === true);
  const setPins = (next: string[]) => {
    update({ ...canvas, pins: next });
  };
  return (
    <section
      className="@container/canvas min-h-0 min-w-0 overflow-auto bg-card"
      aria-label={canvas.title}
    >
      <header className="sticky top-0 z-10 flex h-10 items-center gap-2 border-b bg-card px-4 text-sm">
        <ChartNoAxesCombined size={16} className="shrink-0 text-info" />
        <h2 className="truncate font-semibold">{canvas.title}</h2>
        {draft && (
          <span className="rounded bg-warning-bg px-1.5 py-0.5 text-xs text-warning">Draft</span>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-1">{controls}</div>
      </header>
      <div className="mx-auto grid max-w-5xl gap-5 px-4 pt-4 pb-12 @min-[700px]/canvas:px-8">
        {block && !block.issue ? (
          <>
            {pins.length > 0 && <Highlights block={block} pins={pins} setPins={setPins} />}
            <MetricsTable block={block} pins={pins} setPins={setPins} />
          </>
        ) : (
          <p role="status" className="text-sm text-fg-2">
            {block?.issue ??
              "The source range is missing. Undo the range change or select the cells again."}
          </p>
        )}
        {source && (
          <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-fg-2">
            <span>
              {source.area.name} · {source.sheet}!{source.area.ref}
            </span>
            <Button
              variant="link"
              size="sm"
              onClick={() => {
                jump(source.sheet, source.area.ref);
              }}
            >
              Go to source
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
