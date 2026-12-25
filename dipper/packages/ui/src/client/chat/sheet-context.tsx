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
        className="inline-flex min-w-0 items-center gap-1.5 rounded-control bg-sunken px-2 py-1 text-caption font-medium text-fg-2"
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
    <div className="flex min-h-0 flex-1 flex-col justify-end gap-2 overflow-auto px-5 pb-5 text-body">
      <p className="font-semibold">What would you like to do?</p>
      <p className="text-fg-2">
        Select cells to change an assumption or trace a formula. To add a warehouse tab, describe a
        metric and a breakdown, like “Monthly order value by channel for the last six complete
        months.”
      </p>
    </div>
  );
}

function swapSides(node: HTMLElement | null) {
  if (node) {
    const { left, width } = node.getBoundingClientRect();
    const space = window.innerWidth - width;
    const right = left > space / 2 ? space - 16 : 16;
    node.style.setProperty("--chat-right", `${String(right)}px`);
  }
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
  const dragged = useRef(false);
  function begin(event: PointerEvent<HTMLButtonElement>) {
    const box = panel.current?.getBoundingClientRect();
    if (!box) {
      return;
    }
    dragged.current = false;
    start.current = { left: event.clientX - box.left, top: event.clientY - box.top };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function drag(event: PointerEvent<HTMLButtonElement>) {
    const node = panel.current;
    if (!start.current || !node) {
      return;
    }
    const { left, top, width, height } = node.getBoundingClientRect();
    const dx = event.clientX - start.current.left - left;
    const dy = event.clientY - start.current.top - top;
    if (!dragged.current && Math.hypot(dx, dy) < 4) {
      return;
    }
    dragged.current = true;
    node.style.setProperty("--chat-right", `${String(window.innerWidth - width - left - dx)}px`);
    node.style.setProperty("--chat-bottom", `${String(window.innerHeight - height - top - dy)}px`);
  }
  return (
    <button
      type="button"
      aria-label="Move chat to the other side"
      onClick={(event) => {
        if (event.detail === 0 || !dragged.current) {
          swapSides(panel.current);
        }
      }}
      className="absolute inset-x-12 top-0 flex h-5 cursor-grab touch-none select-none items-start justify-center text-fg-3 focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
      title="Drag to move Ask Dipper"
      onPointerDown={begin}
      onPointerMove={drag}
      onLostPointerCapture={() => {
        start.current = undefined;
        onMoved();
      }}
    >
      <GripHorizontalIcon className="size-4" />
    </button>
  );
}
