// The left and top edges of Ask Dipper, and the corner where they meet. Moving a pointer writes
// only the panel and the separator, so a streaming conversation doesn't redraw on every pixel of
// a drag.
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

type Point = Pick<PointerEvent, "clientX" | "clientY">;

/**
 * The left and top edges both grow the panel when the pointer moves towards zero. A drag of the
 * corner moves both, so it keeps the size each edge started from.
 */
interface Drag {
  readonly pointerId: number;
  readonly start: Point;
  readonly from: readonly number[];
  last?: Point;
}

function clamp(px: number, { min, max }: ResizeProps): number {
  return Math.max(min, Math.min(max, Math.round(px)));
}

const along = ({ dimension }: ResizeProps, point: Point): number =>
  dimension === "width" ? point.clientX : point.clientY;

/** The size a drag has given each edge, in the order of `edges`. */
function dragSizes({ from, start, last = start }: Drag, edges: readonly ResizeProps[]): number[] {
  return edges.map((edge, index) =>
    clamp((from[index] ?? edge.size) + along(edge, start) - along(edge, last), edge),
  );
}

function show({ panel, dimension }: ResizeProps, size: number): void {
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
}

/** Draws each edge at its size. An edge's own handle is a separator, which says the size too. */
function showAll(
  edges: readonly ResizeProps[],
  handle: HTMLElement,
  sizes: readonly number[],
): void {
  for (const [index, edge] of edges.entries()) {
    show(edge, sizes[index] ?? edge.size);
  }
  const [only] = sizes;
  if (only !== undefined && sizes.length === 1) {
    handle.setAttribute("aria-valuenow", String(only));
  }
}

const LEFT =
  "group absolute inset-y-0 -left-[5px] z-10 w-[9px] cursor-col-resize touch-none outline-none select-none";
const LIT =
  "group-hover:bg-brand group-focus-visible:bg-brand group-data-[dragging]:bg-brand motion-reduce:transition-none";
const LINE = `absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-transparent transition-colors ${LIT}`;
const PILL = `absolute top-1/2 left-1/2 h-10 w-[5px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-transparent transition-colors ${LIT}`;

const TOP =
  "group absolute inset-x-3 -top-[7px] z-10 h-[10px] cursor-row-resize touch-none outline-none select-none";
const TOP_LINE = `absolute inset-x-0 top-[5px] h-0.5 rounded-full bg-transparent transition-colors ${LIT}`;

// Over the ends of both edges, where the panel's corner is.
const CORNER =
  "group absolute -top-[7px] -left-[5px] z-20 size-[18px] cursor-nwse-resize touch-none outline-none select-none";
const ARC = `absolute top-[6px] left-[4px] size-[12px] rounded-tl-card border-t-2 border-l-2 border-transparent transition-colors group-hover:border-brand group-data-[dragging]:border-brand motion-reduce:transition-none`;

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
  edges: readonly ResizeProps[],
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
    start: { clientX: event.clientX, clientY: event.clientY },
    from: edges.map((edge) => edge.size),
  };
}

/** One drag of a handle resizes every edge in `edges`: one for an edge, two for the corner. */
function useDrag(edges: readonly ResizeProps[]): Dragging {
  const drag = useRef<Drag | undefined>(undefined);
  const handleRef = useRef<HTMLDivElement>(null);
  // React may commit a clamped size on resize or restore the handle's ARIA value.
  // Keep the in-progress drag as the last writer before the browser paints.
  useLayoutEffect(() => {
    if (handleRef.current === null) {
      drag.current = undefined;
    } else if (drag.current !== undefined) {
      showAll(edges, handleRef.current, dragSizes(drag.current, edges));
    }
  });

  const revert = (handle: HTMLElement): void => {
    const ended = endDrag(drag, handle);
    if (ended !== undefined) {
      showAll(
        edges,
        handle,
        edges.map((edge) => edge.size),
      );
    }
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const current = drag.current;
    if (current?.pointerId !== event.pointerId) {
      return;
    }
    current.last = { clientX: event.clientX, clientY: event.clientY };
    showAll(edges, event.currentTarget, dragSizes(current, edges));
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>): void => {
    if (drag.current?.pointerId === event.pointerId) {
      const ended = endDrag(drag, event.currentTarget);
      // A press that never moved changes nothing.
      if (ended?.last !== undefined) {
        for (const [index, size] of dragSizes(ended, edges).entries()) {
          edges[index]?.choose(size);
        }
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
        beginDrag(event, drag, edges);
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
  const { handleRef, handlers, revert } = useDrag([props]);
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

/**
 * The top left corner, which resizes the width and the height in one drag. The keyboard resizes
 * with the arrow keys on each edge, so the corner takes no Tab stop of its own.
 */
export function ResizeCorner({
  width,
  height,
}: {
  readonly width: ResizeProps;
  readonly height: ResizeProps;
}): ReactNode {
  const { handleRef, handlers, revert } = useDrag([width, height]);
  return (
    <div
      ref={handleRef}
      tabIndex={-1}
      title="Drag to resize width and height, double-click to reset"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          // Canceling a drag leaves the keyboard in the panel.
          if (event.currentTarget.hasAttribute("data-dragging")) {
            event.preventDefault();
          }
          revert(event.currentTarget);
        }
      }}
      {...handlers}
      onDoubleClick={() => {
        width.reset();
        height.reset();
      }}
      className={CORNER}
    >
      <span aria-hidden className={ARC} />
    </div>
  );
}
