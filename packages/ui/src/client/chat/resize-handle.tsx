// The left and top edges of Ask Dipper. Moving a pointer writes only the panel and the
// separator, so a streaming conversation doesn't redraw on every pixel of a drag.
import {
  useLayoutEffect,
  useRef,
  type HTMLAttributes,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";

export interface ResizeProps {
  readonly panel: RefObject<HTMLElement | null>;
  readonly dimension: "width" | "height";
  readonly size: number;
  readonly min: number;
  readonly max: number;
  readonly choose: (next: number) => void;
  readonly reset: () => void;
}

const STEP = 24;

/** The left and top edges both grow the panel when the pointer moves towards zero. */
interface Drag {
  readonly pointerId: number;
  readonly start: number;
  readonly from: number;
  last?: number;
}

function clamp(px: number, { min, max }: ResizeProps): number {
  return Math.max(min, Math.min(max, Math.round(px)));
}

function dragSize({ from, start, last = start }: Drag, edge: ResizeProps): number {
  return clamp(from + start - last, edge);
}

function show({ panel, dimension }: ResizeProps, handle: HTMLElement, size: number): void {
  const node = panel.current;
  const pixels = `${String(size)}px`;
  if (dimension === "height") {
    node?.style.setProperty("--chat-height", pixels);
  } else if (node !== null) {
    node.style.width = pixels;
    if (node.style.getPropertyValue("--panel-width")) {
      node.style.setProperty("--panel-width", pixels);
    }
  }
  handle.setAttribute("aria-valuenow", String(size));
}

const LEFT =
  "group absolute inset-y-0 -left-[5px] z-10 w-[9px] cursor-col-resize touch-none outline-none select-none";
const LIT =
  "group-hover:bg-brand group-focus-visible:bg-brand group-data-[dragging]:bg-brand motion-reduce:transition-none";
const LINE = `absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-transparent transition-colors ${LIT}`;
const PILL = `absolute top-1/2 left-1/2 h-10 w-[5px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-line-strong transition-colors ${LIT}`;

const TOP =
  "group absolute inset-x-3 -top-[7px] z-10 h-[10px] cursor-row-resize touch-none outline-none select-none";
const TOP_LINE = `absolute inset-x-0 top-[5px] h-0.5 rounded-full bg-transparent transition-colors ${LIT}`;

interface Dragging {
  readonly handleRef: RefObject<HTMLDivElement | null>;
  /** The handle's pointer handlers, which follow a drag and choose its size when it ends. */
  readonly handlers: Pick<
    HTMLAttributes<HTMLDivElement>,
    "onPointerDown" | "onPointerMove" | "onPointerUp" | "onPointerCancel" | "onLostPointerCapture"
  >;
  /** Ends a drag under way with the size it started at. */
  readonly revert: (handle: HTMLElement) => void;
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

function beginDrag(
  event: PointerEvent<HTMLDivElement>,
  drag: RefObject<Drag | undefined>,
  edge: ResizeProps,
): void {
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
    start: edge.dimension === "width" ? event.clientX : event.clientY,
    from: edge.size,
  };
}

function useDrag(edge: ResizeProps): Dragging {
  const coordinate = edge.dimension === "width" ? "clientX" : "clientY";
  const drag = useRef<Drag | undefined>(undefined);
  const handleRef = useRef<HTMLDivElement>(null);
  // React may commit a clamped size on resize or restore the handle's ARIA value.
  // Keep the in-progress drag as the last writer before the browser paints.
  useLayoutEffect(() => {
    if (handleRef.current === null) {
      drag.current = undefined;
    } else if (drag.current !== undefined) {
      show(edge, handleRef.current, dragSize(drag.current, edge));
    }
  });

  const revert = (handle: HTMLElement): void => {
    const ended = endDrag(drag, handle);
    if (ended !== undefined) {
      show(edge, handle, edge.size);
    }
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const current = drag.current;
    if (current?.pointerId !== event.pointerId) {
      return;
    }
    current.last = event[coordinate];
    show(edge, event.currentTarget, dragSize(current, edge));
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>): void => {
    if (drag.current?.pointerId === event.pointerId) {
      const ended = endDrag(drag, event.currentTarget);
      // A press that never moved changes nothing.
      if (ended?.last !== undefined) {
        edge.choose(dragSize(ended, edge));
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
    handlers: {
      onPointerDown(event) {
        beginDrag(event, drag, edge);
      },
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      onLostPointerCapture: onPointerCancel,
    },
    revert,
  };
}

export function ResizeHandle(props: ResizeProps): ReactNode {
  const { size, min, max, choose, reset, dimension } = props;
  const { handleRef, handlers, revert } = useDrag(props);
  const left = dimension === "width";
  const grow = left ? "ArrowLeft" : "ArrowUp";
  const shrink = left ? "ArrowRight" : "ArrowDown";
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape") {
      // Canceling a drag leaves the keyboard in the panel.
      if (event.currentTarget.hasAttribute("data-dragging")) {
        event.preventDefault();
      }
      revert(event.currentTarget);
    } else if (event.key === grow || event.key === shrink) {
      event.preventDefault();
      revert(event.currentTarget);
      choose(clamp(size + (event.key === grow ? STEP : -STEP), props));
    }
  };

  return (
    <div
      ref={handleRef}
      role="separator"
      aria-label={left ? "Chat width" : "Chat height"}
      aria-orientation={left ? "vertical" : "horizontal"}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={size}
      tabIndex={0}
      title="Drag to resize, double-click to reset"
      onKeyDown={onKeyDown}
      {...handlers}
      onDoubleClick={reset}
      className={left ? LEFT : TOP}
    >
      <span aria-hidden className={left ? LINE : TOP_LINE} />
      {left ? <span aria-hidden className={PILL} /> : null}
    </div>
  );
}
