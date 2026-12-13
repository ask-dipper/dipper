// The ordinary conversation stays open while the person works in the workbook below it.
import { GripHorizontalIcon, Grid2x2Icon } from "lucide-react";
import { useRef, type PointerEvent, type ReactNode, type RefObject } from "react";
import type { OpenApp } from "../data/open-app.ts";

type Book = NonNullable<OpenApp["workbook"]>;

export function SheetContext({ workbook }: { readonly workbook: Book }): ReactNode {
  const { selection } = workbook;
  const address = selection
    ? `${selection.name}!${selection.range}`
    : "Choose a single cell or range";
  const pending = selection?.pending === true;
  return (
    <div className="flex min-w-0 pt-1.5 pr-2.5 pb-1">
      <span
        role="group"
        aria-label={selection ? "Selected cells" : "Spreadsheet context"}
        title={address}
        className="inline-flex min-w-0 items-center gap-1.5 rounded-lg bg-sunken px-2 py-1 text-xs font-medium text-fg-2"
      >
        <Grid2x2Icon aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="truncate">{address}</span>
        {pending ? <span className="shrink-0 text-warning">Unsaved changes</span> : null}
      </span>
    </div>
  );
}

export function SheetWelcome(): ReactNode {
  return (
    <div className="flex min-h-0 flex-1 flex-col justify-end gap-2 overflow-auto px-5 pb-5 text-sm">
      <p className="font-semibold">What would you like to do?</p>
      <p className="text-fg-2">
        Select cells to change an assumption or trace a formula. To add a warehouse tab, describe a
        metric and a breakdown, like “Monthly order value by channel for the last six complete
        months.”
      </p>
    </div>
  );
}

/** Keep the grab handle on screen even after resizing the window. */
export function MoveChat({
  panel,
  onMoved,
}: {
  readonly panel: RefObject<HTMLElement | null>;
  readonly onMoved: () => void;
}): ReactNode {
  const start = useRef<{ left: number; top: number } | undefined>(undefined);
  function begin(event: PointerEvent<HTMLDivElement>) {
    const box = panel.current?.getBoundingClientRect();
    if (!box) {
      return;
    }
    start.current = { left: event.clientX - box.left, top: event.clientY - box.top };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function drag(event: PointerEvent<HTMLDivElement>) {
    const node = panel.current;
    if (!start.current || !node) {
      return;
    }
    const { width, height } = node.getBoundingClientRect();
    const x = Math.max(
      10,
      Math.min(window.innerWidth - width - 10, event.clientX - start.current.left),
    );
    const y = Math.max(
      10,
      Math.min(window.innerHeight - height - 10, event.clientY - start.current.top),
    );
    node.style.setProperty("--chat-right", `${String(window.innerWidth - x - width)}px`);
    node.style.setProperty("--chat-bottom", `${String(window.innerHeight - y - height)}px`);
  }
  return (
    <div
      aria-hidden="true"
      className="absolute inset-x-12 top-0 flex h-5 cursor-grab touch-none select-none items-start justify-center text-fg-3 active:cursor-grabbing"
      title="Drag to move Ask Dipper"
      onPointerDown={begin}
      onPointerMove={drag}
      onLostPointerCapture={() => {
        start.current = undefined;
        onMoved();
      }}
    >
      <GripHorizontalIcon className="size-4" />
    </div>
  );
}
