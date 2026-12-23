// Only the SVG camera changes. The map's rows, scale, comparison and drill-down
// are deliberately outside the viewport.
import { createPortal } from "react-dom";
import { MinusIcon, PlusIcon, RotateCcwIcon } from "lucide-react";
import { useEffect, useCallback, useRef, useState, type ReactNode } from "react";

const WIDTH = 1000;
const HEIGHT = 630;
const MAX = 8;
const fit = { x: 0, y: 0, zoom: 1 };
const center = { x: WIDTH / 2, y: HEIGHT / 2 };

interface Point {
  x: number;
  y: number;
}
type View = typeof fit;

function clamp(value: number, max: number) {
  return Math.max(0, Math.min(max, value));
}

// All input points use the original fitted map, including its letterboxing.
function point(svg: SVGSVGElement, event: { clientX: number; clientY: number }): Point {
  const box = svg.getBoundingClientRect();
  const scale = Math.min(box.width / WIDTH, box.height / HEIGHT);
  if (!scale) {
    return center;
  }
  return {
    x: center.x + (event.clientX - box.left - box.width / 2) / scale,
    y: center.y + (event.clientY - box.top - box.height / 2) / scale,
  };
}

function move(view: View, from: Point, to: Point, factor: number): View {
  const zoom = Math.max(1, Math.min(MAX, view.zoom * factor));
  if (zoom === 1) {
    return fit;
  }
  return {
    x: clamp(view.x + from.x / view.zoom - to.x / zoom, WIDTH - WIDTH / zoom),
    y: clamp(view.y + from.y / view.zoom - to.y / zoom, HEIGHT - HEIGHT / zoom),
    zoom,
  };
}

function pair(svg: SVGSVGElement, touches: TouchList) {
  const [a, b] = [touches[0], touches[1]];
  if (!a || !b || touches.length !== 2) {
    return undefined;
  }
  const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  const midpoint = point(svg, {
    clientX: (a.clientX + b.clientX) / 2,
    clientY: (a.clientY + b.clientY) / 2,
  });
  return { distance: Math.max(1, distance), midpoint };
}

type Navigate = (from: Point, to: Point, factor: number) => void;

// Trackpads send pixel deltas. Let the page take over when the dominant
// axis hits an edge, even with a little drift on the other axis.
function pan(svg: SVGSVGElement, e: WheelEvent, view: View, navigate: Navigate) {
  if (view.zoom === 1 || e.deltaMode !== 0 || !e.cancelable) {
    return;
  }
  const box = svg.getBoundingClientRect();
  const scale = Math.min(box.width / WIDTH, box.height / HEIGHT);
  if (scale <= 0) {
    return;
  }
  const delta = { x: e.deltaX / scale, y: e.deltaY / scale };
  const origin = { x: 0, y: 0 };
  const axis = Math.abs(delta.y) >= Math.abs(delta.x) ? "y" : "x";
  if (move(view, delta, origin, 1)[axis] === view[axis]) {
    return;
  }
  e.preventDefault();
  navigate(delta, origin, 1);
}

function gestures(svg: SVGSVGElement, navigate: Navigate, current: () => View) {
  let last: ReturnType<typeof pair>;
  const touch = (e: TouchEvent) => {
    const next = pair(svg, e.touches);
    if (next) {
      e.preventDefault();
      if (last) {
        navigate(last.midpoint, next.midpoint, next.distance / last.distance);
      }
    }
    last = next;
  };
  const wheel = (e: WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) {
      pan(svg, e, current(), navigate);
      return;
    }
    e.preventDefault();
    const anchor = point(svg, e);
    navigate(anchor, anchor, Math.exp(-e.deltaY * 0.01));
  };
  const events = ["touchstart", "touchmove", "touchend", "touchcancel"] as const;
  for (const event of events) {
    svg.addEventListener(event, touch, { passive: false });
  }
  svg.addEventListener("wheel", wheel, { passive: false });
  return () => {
    for (const event of events) {
      svg.removeEventListener(event, touch);
    }
    svg.removeEventListener("wheel", wheel);
  };
}

const arrows = new Map<string, Point>([
  ["ArrowLeft", { x: 100, y: 0 }],
  ["ArrowRight", { x: -100, y: 0 }],
  ["ArrowUp", { x: 0, y: 63 }],
  ["ArrowDown", { x: 0, y: -63 }],
]);

function useDrag(zoom: number, navigate: Navigate) {
  const drag = useRef<{ id: number; start: Point; last: Point } | undefined>(undefined);
  const moved = useRef(false);
  return {
    onPointerDown(e: React.PointerEvent<SVGSVGElement>) {
      moved.current = false;
      if (zoom === 1 || e.pointerType === "touch" || e.button !== 0) {
        return;
      }
      drag.current = {
        id: e.pointerId,
        start: { x: e.clientX, y: e.clientY },
        last: point(e.currentTarget, e),
      };
    },
    onPointerMove(e: React.PointerEvent<SVGSVGElement>) {
      const active = drag.current;
      if (!active || active.id !== e.pointerId || e.buttons !== 1) {
        return;
      }
      if (!moved.current) {
        if (Math.hypot(e.clientX - active.start.x, e.clientY - active.start.y) < 4) {
          return;
        }
        moved.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      const next = point(e.currentTarget, e);
      navigate(active.last, next, 1);
      active.last = next;
    },
    onPointerUp() {
      drag.current = undefined;
    },
    onPointerCancel() {
      drag.current = undefined;
    },
    onClickCapture(e: React.MouseEvent) {
      if (moved.current && e.detail > 0) {
        e.stopPropagation();
      }
    },
  };
}

const button =
  "grid size-8 place-items-center rounded-md text-fg-2 enabled:hover:bg-hover enabled:hover:text-foreground disabled:opacity-40 pointer-coarse:size-10";

const actions = [
  { label: "Zoom in", icon: PlusIcon, factor: 2 },
  { label: "Zoom out", icon: MinusIcon, factor: 0.5 },
  { label: "Reset map view", icon: RotateCcwIcon, factor: 0 },
];

function Controls({ zoom, navigate }: { zoom: number; navigate: Navigate }) {
  return (
    <div
      role="group"
      aria-label="Map view"
      className="flex items-center after:mx-1 after:h-4 after:w-px after:bg-line-strong"
    >
      {actions.map(({ label, icon: Icon, factor }) => (
        <button
          key={label}
          type="button"
          className={button}
          aria-label={label}
          title={label}
          disabled={factor > 1 ? zoom === MAX : zoom === 1}
          onClick={() => {
            navigate(center, center, factor);
          }}
        >
          <Icon className="size-4" />
        </button>
      ))}
    </div>
  );
}

export function MapViewport({
  title,
  toolbar,
  clear,
  children,
}: {
  title: string;
  toolbar: HTMLDivElement | null;
  clear: () => void;
  children: ReactNode;
}): ReactNode {
  const [view, setView] = useState(fit);
  // Consecutive wheel events can arrive before React paints the next frame.
  const latest = useRef(fit);
  const svg = useRef<SVGSVGElement>(null);
  const navigate = useCallback<Navigate>(
    (from, to, factor) => {
      clear();
      latest.current = move(latest.current, from, to, factor);
      setView(latest.current);
    },
    [clear],
  );
  const drag = useDrag(view.zoom, navigate);
  useEffect(() => {
    return svg.current ? gestures(svg.current, navigate, () => latest.current) : undefined;
  }, [navigate]);
  return (
    <>
      <svg
        ref={svg}
        viewBox={[view.x, view.y, WIDTH / view.zoom, HEIGHT / view.zoom].join(" ")}
        fillRule="evenodd"
        aria-label={title}
        tabIndex={view.zoom === 1 ? -1 : 0}
        className={`block size-full select-none overflow-hidden ${view.zoom > 1 ? "cursor-grab active:cursor-grabbing" : ""}`}
        {...drag}
        onDoubleClick={(e) => {
          const anchor = point(e.currentTarget, e);
          navigate(anchor, anchor, 2);
        }}
        onKeyDown={(e) => {
          const delta = arrows.get(e.key);
          if (delta && view.zoom > 1) {
            e.preventDefault();
            navigate(center, { x: center.x + delta.x, y: center.y + delta.y }, 1);
          }
        }}
      >
        {children}
      </svg>
      {toolbar && createPortal(<Controls zoom={view.zoom} navigate={navigate} />, toolbar)}
    </>
  );
}
