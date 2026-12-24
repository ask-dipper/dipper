// The handle on the right edge of a table's header cell that resizes its column
// (concept/apps.md#column-widths-and-wrapping): dragged by mouse, pen, or touch, or moved with the
// arrow keys, and double-clicked to let the column size itself again.
import { COLUMN_WIDTH } from "@dipper/core/browser";
import {
  useLayoutEffect,
  useState,
  useRef,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { screenScale } from "../data/on-screen.ts";
import { clampWidth, WIDTH_STEP } from "./table-widths.ts";

/** What a table does as its columns are resized by hand, each by field name. */
export interface Edges {
  /** Shows the column at this width, while the edge moves. */
  readonly resize: (field: string, width: number) => void;
  /** Keeps the width the edge was let go at. */
  readonly commit: (field: string, width: number) => void;
  /** Lets the column size itself again. */
  readonly reset: (field: string) => void;
}

/** How far each arrow key moves the edge. */
const KEY_STEPS: Readonly<Record<string, number>> = {
  ArrowLeft: -WIDTH_STEP,
  ArrowRight: WIDTH_STEP,
};

/** The column's width as drawn: its header cell's, which spans the column. */
const drawnWidth = (edge: Element): number => edge.closest("th")?.offsetWidth ?? COLUMN_WIDTH.min;

interface Drag {
  readonly x: number;
  readonly start: number;
  readonly width: number;
}

/** The pointer and key handlers that move one column's edge. */
function useEdge(field: string, edges: Edges) {
  const drag = useRef<Drag | undefined>(undefined);
  const keyed = useRef<number | undefined>(undefined);
  const end = (): void => {
    const done = drag.current;
    drag.current = undefined;
    if (done !== undefined && done.width !== done.start) {
      edges.commit(field, done.width);
    }
  };
  return {
    onPointerDown: (event: PointerEvent<HTMLDivElement>): void => {
      // The edge isn't the header's sort button, nor the card's drag.
      event.stopPropagation();
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      const start = drawnWidth(event.currentTarget);
      drag.current = { x: event.clientX, start, width: start };
    },
    onPointerMove: (event: PointerEvent<HTMLDivElement>): void => {
      const held = drag.current;
      if (held !== undefined) {
        const moved = (event.clientX - held.x) / screenScale(event.currentTarget);
        const width = clampWidth(held.start + moved);
        drag.current = { ...held, width };
        edges.resize(field, width);
      }
    },
    onPointerUp: end,
    onPointerCancel: end,
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>): void => {
      const step = KEY_STEPS[event.key];
      if (step !== undefined) {
        event.preventDefault();
        const width = clampWidth((keyed.current ?? drawnWidth(event.currentTarget)) + step);
        keyed.current = width;
        edges.resize(field, width);
      }
    },
    onKeyUp: (): void => {
      if (keyed.current !== undefined) {
        edges.commit(field, keyed.current);
        keyed.current = undefined;
      }
    },
  };
}

interface ColumnEdgeProps {
  readonly field: string;
  /** The column's name, as its header writes it. */
  readonly label: string;
  /** The column's own width, when it has one. */
  readonly width: number | undefined;
  readonly edges: Edges;
}

/** A focusable separator needs its current value even before the first manual resize. */
function useAutomaticWidth(width: number | undefined) {
  const edge = useRef<HTMLDivElement>(null);
  const [automatic, measure] = useState<number>(COLUMN_WIDTH.min);
  useLayoutEffect(() => {
    const node = edge.current;
    const cell = node?.closest("th");
    if (width !== undefined || !node || !cell) {
      return undefined;
    }
    const read = (): void => {
      measure(clampWidth(drawnWidth(node)));
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(cell);
    return () => {
      observer.disconnect();
    };
  }, [width]);
  return { edge, value: width ?? automatic };
}

export function ColumnEdge({ field, label, width, edges }: ColumnEdgeProps): ReactNode {
  const handlers = useEdge(field, edges);
  const { edge, value } = useAutomaticWidth(width);
  return (
    <div
      ref={edge}
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${label}`}
      aria-valuemin={COLUMN_WIDTH.min}
      aria-valuemax={COLUMN_WIDTH.max}
      aria-valuenow={value}
      tabIndex={0}
      title="Drag to resize. Double-click to fit."
      data-column-edge={field}
      // A line that shows on hover or focus, over a wider strip that is easy to catch.
      className="group/edge absolute inset-y-1 -right-1 z-10 flex w-3 cursor-col-resize touch-none justify-center outline-none select-none"
      onDoubleClick={() => {
        edges.reset(field);
      }}
      {...handlers}
    >
      <span className="h-full w-0.5 rounded-full bg-transparent group-hover/edge:bg-line-strong group-focus-visible/edge:bg-brand group-active/edge:bg-brand" />
    </div>
  );
}
