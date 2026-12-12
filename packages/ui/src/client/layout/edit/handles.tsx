// What an editor holds a component by (concept/apps.md#layout): a grip at its top, beside its
// title bar, and handles on its right edge, its bottom edge and the corner between them. They sit
// in the gutter around the card and show when the pointer is over the component. Presses on them
// are read by the layout (use-gestures.ts), by `data-drag-handle` and `data-resize`.
import { COLUMNS, MAX_HEIGHT, type Size } from "@dipper/core/browser";
import { GripHorizontalIcon } from "lucide-react";
import type { ReactNode } from "react";

/** Only where components sit side by side: stacked in one column there is nothing to rearrange. */
const SHOWN = "hidden @3xl:block";

/** Over the card's edge and half the gutter past it, with a bar that shows on hover. */
const EDGE =
  "absolute z-10 touch-none after:absolute after:rounded-full after:bg-brand after:opacity-0 after:transition-opacity hover:after:opacity-100 focus-visible:outline-none focus-visible:after:opacity-100";

const RIGHT = `${SHOWN} ${EDGE} group-data-[held=right]/tile:after:opacity-100 inset-y-2 -right-2 w-4 cursor-ew-resize after:inset-y-[calc(50%-16px)] after:left-1.5 after:w-1`;
const BOTTOM = `${SHOWN} ${EDGE} group-data-[held=bottom]/tile:after:opacity-100 inset-x-2 -bottom-2 h-4 cursor-ns-resize after:inset-x-[calc(50%-16px)] after:top-1.5 after:h-1`;
const CORNER = `${SHOWN} ${EDGE} group-data-[held=corner]/tile:after:opacity-100 -right-2 -bottom-2 size-5 cursor-nwse-resize after:right-1.5 after:bottom-1.5 after:size-2`;

const GRIP =
  "absolute top-0 left-1/2 z-10 hidden h-4 w-8 -translate-x-1/2 cursor-grab touch-none place-items-center rounded-b-md text-fg-2 opacity-0 transition-opacity group-hover/tile:opacity-100 focus-visible:opacity-100 active:cursor-grabbing @3xl:grid";

interface HandlesProps {
  readonly fixed: boolean;
  readonly title: string;
  /** The component's size, and the smallest it can be, for the handles to state. */
  readonly size: Size;
  readonly min: Size;
  /** The column the component starts at, which sets how wide it can get. */
  readonly x: number;
}

/**
 * The grip and the resize handles of the component named `title`. Each takes the focus: arrow keys
 * on the grip move the component, and on an edge resize it (use-keys.ts).
 */
export function Handles({ title, size, min, x, fixed }: HandlesProps): ReactNode {
  return (
    <>
      <button
        type="button"
        data-drag-handle
        aria-label={`Move ${title}`}
        aria-description="Drag, or press the arrow keys"
        className={GRIP}
      >
        <GripHorizontalIcon className="size-3.5" />
      </button>
      {fixed ? null : (
        <>
          {" "}
          <div
            data-resize="right"
            role="separator"
            aria-orientation="vertical"
            aria-label={`Resize ${title} by its right edge`}
            aria-valuenow={size.w}
            aria-valuemin={min.w}
            aria-valuemax={COLUMNS - x}
            tabIndex={0}
            className={RIGHT}
          />
          <div
            data-resize="bottom"
            role="separator"
            aria-orientation="horizontal"
            aria-label={`Resize ${title} by its bottom edge`}
            aria-valuenow={size.h}
            aria-valuemin={min.h}
            aria-valuemax={MAX_HEIGHT}
            tabIndex={0}
            className={BOTTOM}
          />
          <div data-resize="corner" aria-hidden className={CORNER} />
        </>
      )}
    </>
  );
}
