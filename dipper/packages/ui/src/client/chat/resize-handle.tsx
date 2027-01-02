import {
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { isModified } from "../navigation/keys.ts";

export interface ResizeProps {
  readonly panel: RefObject<HTMLElement | null>;
  readonly size: number;
  readonly min: number;
  readonly max: number;
  readonly choose: (next: number) => void;
  readonly reset: () => void;
}

const STEP = 24;
const LIT =
  "group-hover:bg-brand group-focus-visible:bg-brand group-data-[dragging]:bg-brand motion-reduce:transition-none";
const LINE = `absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-transparent transition-colors ${LIT}`;
const PILL = `absolute top-1/2 left-1/2 h-10 w-[5px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-transparent transition-colors ${LIT}`;

interface Drag {
  readonly pointerId: number;
  readonly startX: number;
  readonly width: number;
  lastX?: number;
}

function clamp(px: number, { min, max }: ResizeProps): number {
  return Math.max(min, Math.min(max, Math.round(px)));
}

function dragWidth({ width, startX, lastX = startX }: Drag, props: ResizeProps): number {
  return clamp(width + startX - lastX, props);
}

// Preview directly so dragging doesn't redraw a streaming conversation on every pixel.
function show({ panel }: ResizeProps, handle: HTMLElement, width: number): void {
  const pixels = `${String(width)}px`;
  if (panel.current !== null) {
    panel.current.style.width = pixels;
    panel.current.style.setProperty("--panel-width", pixels);
  }
  handle.setAttribute("aria-valuenow", String(width));
}

function useWidthDrag(props: ResizeProps) {
  const { size, choose } = props;
  const drag = useRef<Drag | undefined>(undefined);
  const handleRef = useRef<HTMLDivElement>(null);

  // React may restore the committed width or ARIA value during a drag.
  useLayoutEffect(() => {
    if (handleRef.current && drag.current) {
      show(props, handleRef.current, dragWidth(drag.current, props));
    }
  });

  function begin(event: PointerEvent<HTMLDivElement>): void {
    event.preventDefault();
    if (drag.current || event.button !== 0) {
      return;
    }
    const handle = event.currentTarget;
    handle.focus();
    handle.setPointerCapture(event.pointerId);
    handle.setAttribute("data-dragging", "");
    drag.current = { pointerId: event.pointerId, startX: event.clientX, width: size };
  }

  function move(event: PointerEvent<HTMLDivElement>): void {
    const current = drag.current;
    if (current?.pointerId === event.pointerId) {
      current.lastX = event.clientX;
      show(props, event.currentTarget, dragWidth(current, props));
    }
  }

  function finish(handle: HTMLElement, commit: boolean): void {
    const current = drag.current;
    if (!current) {
      return;
    }
    drag.current = undefined;
    handle.removeAttribute("data-dragging");
    if (handle.hasPointerCapture(current.pointerId)) {
      handle.releasePointerCapture(current.pointerId);
    }
    if (commit && current.lastX !== undefined) {
      choose(dragWidth(current, props));
    } else {
      show(props, handle, size);
    }
  }

  function end(event: PointerEvent<HTMLDivElement>): void {
    if (drag.current?.pointerId === event.pointerId) {
      finish(event.currentTarget, event.type === "pointerup");
    }
  }

  return { handleRef, begin, move, end, finish, drag };
}

export function ResizeHandle(props: ResizeProps): ReactNode {
  const { size, min, max, choose, reset } = props;
  const { handleRef, begin, move, end, finish, drag } = useWidthDrag(props);
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === "Escape" && drag.current) {
      event.preventDefault();
      finish(event.currentTarget, false);
    } else if (!isModified(event) && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      event.preventDefault();
      finish(event.currentTarget, false);
      choose(clamp(size + (event.key === "ArrowLeft" ? STEP : -STEP), props));
    }
  }

  return (
    <div
      ref={handleRef}
      role="separator"
      aria-label="Chat width"
      aria-orientation="vertical"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={size}
      tabIndex={0}
      title="Drag to resize, double-click to reset"
      onKeyDown={onKeyDown}
      onPointerDown={begin}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={reset}
      className="group absolute inset-y-0 -left-[5px] z-10 w-[9px] cursor-col-resize touch-none outline-none select-none"
    >
      <span aria-hidden className={LINE} />
      <span aria-hidden className={PILL} />
    </div>
  );
}
