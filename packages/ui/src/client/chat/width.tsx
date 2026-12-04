// The chat panel's width (concept/chat.md), set by dragging its left edge or with the arrow keys
// on it, and remembered by each browser. A drag writes the panel's width straight to the page, so
// the conversation isn't redrawn on every move, and React learns the width once, when it ends.
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type HTMLAttributes,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { readKept, writeKept } from "../browser/stored.ts";
import {
  clampWidth,
  docks,
  maxWidth,
  MIN_WIDTH,
  parseWidth,
  START_WIDTH,
  WIDTH_KEY,
} from "./width-math.ts";

/** How far one press of an arrow key moves the edge. */
const STEP = 24;

/** A drag under way: which pointer, where it went down, and the widths before and now. */
interface Drag {
  readonly pointerId: number;
  readonly startX: number;
  readonly from: number;
  /** The pointer's last x, once moved, so a new viewport can clamp the live width. */
  lastX?: number;
}

/** The stored width, or the starting one when there is none or the browser blocks storage. */
const storedWidth = (): number => parseWidth(readKept(WIDTH_KEY));

/** Keeps the width for the next visit. False when the browser blocks storage. */
const storeWidth = (width: number): boolean => writeKept(WIDTH_KEY, String(width));

function onResize(listener: () => void): () => void {
  window.addEventListener("resize", listener);
  return () => {
    window.removeEventListener("resize", listener);
  };
}

const windowWidth = (): number => window.innerWidth;

/** Whether the window has room for the panel beside the page. Without it, the chat is a full page. */
export function useDocks(): boolean {
  return docks(useSyncExternalStore(onResize, windowWidth));
}

/** Shows `width` on the page without React: the panel's own width and what the handle says. */
function show(panel: HTMLElement | null, handle: HTMLElement, width: number): void {
  if (panel !== null) {
    panel.style.width = `${String(width)}px`;
  }
  handle.setAttribute("aria-valuenow", String(width));
}

const HANDLE =
  "group absolute inset-y-0 -left-[5px] z-10 w-[9px] cursor-col-resize touch-none outline-none select-none";
const LIT =
  "group-hover:bg-brand group-focus-visible:bg-brand group-data-[dragging]:bg-brand motion-reduce:transition-none";
const LINE = `absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-transparent transition-colors ${LIT}`;
const PILL = `absolute top-1/2 left-1/2 h-10 w-[5px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-line-strong transition-colors ${LIT}`;

type Panel = RefObject<HTMLElement | null>;

interface Dragging {
  readonly handleRef: RefObject<HTMLDivElement | null>;
  /** The handle's pointer handlers, which follow a drag and choose its width when it ends. */
  readonly handlers: Pick<
    HTMLAttributes<HTMLDivElement>,
    "onPointerDown" | "onPointerMove" | "onPointerUp" | "onPointerCancel"
  >;
  /** Ends a drag under way with the width it started at. */
  readonly revert: (handle: HTMLElement) => void;
}

/** A drag of the handle from `width`, which calls `choose` once, with where it ended. */
function dragWidth({ from, startX, lastX = startX }: Drag): number {
  // The panel is on the right, so moving left widens it.
  return clampWidth(from + startX - lastX, window.innerWidth);
}

/** Ends the drag, returning its last position for the caller to apply or discard. */
function endDrag(drag: RefObject<Drag | undefined>, handle: HTMLElement): Drag | undefined {
  const ended = drag.current;
  if (ended !== undefined) {
    drag.current = undefined;
    handle.removeAttribute("data-dragging");
    if (handle.hasPointerCapture(ended.pointerId)) {
      handle.releasePointerCapture(ended.pointerId);
    }
  }
  return ended;
}

function useDrag(panel: Panel, width: number, choose: (next: number) => void): Dragging {
  const drag = useRef<Drag | undefined>(undefined);
  const handleRef = useRef<HTMLDivElement>(null);
  // React may commit a clamped width on resize or restore the handle's ARIA value.
  // Keep the in-progress drag as the last writer before the browser paints.
  useLayoutEffect(() => {
    if (handleRef.current === null) {
      drag.current = undefined;
    } else if (drag.current !== undefined) {
      show(panel.current, handleRef.current, dragWidth(drag.current));
    }
  });

  const end = useCallback((handle: HTMLElement) => endDrag(drag, handle), []);
  const revert = (handle: HTMLElement): void => {
    const ended = end(handle);
    if (ended !== undefined) {
      show(panel.current, handle, width);
    }
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    // Keeps the drag from selecting text, and a finger from scrolling the page instead.
    event.preventDefault();
    if (drag.current !== undefined || event.button !== 0) {
      return;
    }
    const handle = event.currentTarget;
    // So Escape reaches the handle, which the prevented press no longer focuses.
    handle.focus();
    handle.setPointerCapture(event.pointerId);
    handle.setAttribute("data-dragging", "");
    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      from: width,
    };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const current = drag.current;
    if (current?.pointerId !== event.pointerId) {
      return;
    }
    current.lastX = event.clientX;
    show(panel.current, event.currentTarget, dragWidth(current));
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>): void => {
    if (drag.current?.pointerId === event.pointerId) {
      const ended = end(event.currentTarget);
      // A press that never moved changes nothing.
      if (ended?.lastX !== undefined) {
        choose(dragWidth(ended));
      }
    }
  };

  const onPointerCancel = (event: PointerEvent<HTMLDivElement>): void => {
    if (drag.current?.pointerId === event.pointerId) {
      revert(event.currentTarget);
    }
  };

  return {
    handleRef,
    handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel },
    revert,
  };
}

/**
 * The docked panel's width and the handle on its left edge. `panel` is the element whose width a
 * drag writes; the caller also gives it `width` as its style.
 */
export function useWidth(panel: Panel): { width: number; handle: WidthHandleProps } {
  const [chosen, setChosen] = useState(storedWidth);
  const viewport = useSyncExternalStore(onResize, windowWidth);
  // What the panel shows: the chosen width, or less in a window too narrow for it.
  const width = clampWidth(chosen, viewport);

  const choose = (next: number): void => {
    setChosen(next);
    storeWidth(next);
  };
  const { handleRef, handlers, revert } = useDrag(panel, width, choose);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape") {
      // Ending a drag is all this Escape does: the panel doesn't also hand the keyboard away.
      if (event.currentTarget.hasAttribute("data-dragging")) {
        event.preventDefault();
      }
      revert(event.currentTarget);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      revert(event.currentTarget);
      // The panel is on the right, so the left arrow widens it.
      choose(clampWidth(width + (event.key === "ArrowLeft" ? STEP : -STEP), viewport));
    }
  };

  const reset = (): void => {
    choose(START_WIDTH);
  };
  return { width, handle: { width, viewport, handleRef, handlers, onKeyDown, reset } };
}

interface WidthHandleProps extends Pick<Dragging, "handleRef" | "handlers"> {
  readonly width: number;
  readonly viewport: number;
  readonly onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
  readonly reset: () => void;
}

export function WidthHandle({
  width,
  viewport,
  handleRef,
  handlers,
  onKeyDown,
  reset,
}: WidthHandleProps): ReactNode {
  return (
    <div
      ref={handleRef}
      role="separator"
      aria-label="Chat width"
      aria-orientation="vertical"
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={maxWidth(viewport)}
      aria-valuenow={width}
      tabIndex={0}
      title="Drag to resize, double-click to reset"
      onKeyDown={onKeyDown}
      {...handlers}
      onDoubleClick={reset}
      className={HANDLE}
    >
      <span aria-hidden className={LINE} />
      <span aria-hidden className={PILL} />
    </div>
  );
}
