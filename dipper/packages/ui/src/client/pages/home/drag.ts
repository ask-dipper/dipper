import {
  arrange,
  DESK_COLUMNS,
  DESK_ROWS,
  homeTileAt,
  type HomeAddition,
  type HomeEdit,
  type HomeLayout,
  type HomeTile,
} from "@dipper/core/browser";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type PointerEvent as Press,
  type RefObject,
} from "react";
import type { Desk } from "./desk.ts";
import { inPanel } from "./surfaces.ts";

interface Point {
  x: number;
  y: number;
}
interface Origin extends Point {
  readonly item: HomeTile;
  readonly mode: "move" | "resize" | "new" | "inside";
  readonly addition: HomeAddition;
  readonly grid: DOMRect;
}
type Moves = Exclude<HomeEdit, { op: "reset" }>[];
interface Aim {
  readonly changes: Moves;
  readonly items: HomeTile[];
  readonly into?: string | undefined;
  readonly problem?: string;
}
interface Drag extends Aim, Point {
  readonly item: HomeTile;
  readonly resizing: boolean;
}

interface Dragging {
  readonly grid: RefObject<HTMLDivElement | null>;
  readonly drag: Drag | undefined;
  readonly begin: (event: Press<HTMLElement>, item: HomeAddition, mode: Origin["mode"]) => void;
}
export const DragContext = createContext<Dragging | undefined>(undefined);
export function useDrag(): Dragging {
  const drag = useContext(DragContext);
  if (drag === undefined) {
    throw new Error("Drag only inside Home.");
  }
  return drag;
}

const point = ({ clientX, clientY }: PointerEvent): Point => ({ x: clientX, y: clientY });
function aimedAt(items: HomeTile[], origin: Origin, at: Point): HomeTile | undefined {
  if (!("target" in origin.item)) {
    return undefined;
  }
  return items.find(
    (item) =>
      item.id !== origin.item.id &&
      ("target" in item || item.kind === "folder") &&
      Math.abs(item.x + 0.5 - at.x) < 0.33 &&
      Math.abs(item.y + 0.5 - at.y) < 0.36,
  );
}

const clamp = (value: number, max: number) => Math.max(0, Math.min(Math.round(value), max));
function moves(origin: Origin, at: Point): Moves {
  const { item, grid, mode, addition } = origin;
  const dx = ((at.x - origin.x) * DESK_COLUMNS) / grid.width;
  const dy = ((at.y - origin.y) * DESK_ROWS) / grid.height;
  const { id } = item;
  if (mode === "resize") {
    const { w, h } = homeTileAt(item, { w: item.w + Math.round(dx), h: item.h + Math.round(dy) });
    return [
      { op: "move", id, w: Math.min(w, DESK_COLUMNS - item.x), h: Math.min(h, DESK_ROWS - item.y) },
    ];
  }
  const x = clamp(
    mode === "move" ? item.x + dx : ((at.x - grid.left) * DESK_COLUMNS) / grid.width - item.w / 2,
    DESK_COLUMNS - item.w,
  );
  const y = clamp(
    mode === "move" ? item.y + dy : ((at.y - grid.top) * DESK_ROWS) / grid.height - item.h / 2,
    DESK_ROWS - item.h,
  );
  return mode === "new" ? [{ op: "add", item: addition, x, y }] : [{ op: "move", id, x, y }];
}

function beyond(grid: DOMRect, at: Point): boolean {
  return at.x < grid.left || at.x > grid.right || at.y < grid.top || at.y > grid.bottom;
}
function aim(layout: HomeLayout, origin: Origin, at: Point): Aim {
  const { grid, mode } = origin;
  if (mode !== "resize" && (beyond(grid, at) || inPanel(document.elementFromPoint(at.x, at.y)))) {
    return { changes: [], items: layout.items };
  }
  const into = aimedAt(layout.items, origin, {
    x: ((at.x - grid.left) * DESK_COLUMNS) / grid.width,
    y: ((at.y - grid.top) * DESK_ROWS) / grid.height,
  })?.id;
  const changes = moves(origin, at);
  if (into !== undefined) {
    changes.length = 0;
    changes.push(
      mode === "new"
        ? { op: "add", item: origin.addition, into }
        : { op: "file", id: origin.item.id, into },
    );
  }
  try {
    const next = changes.reduce((desk, change) => arrange(desk, change), layout);
    return { changes, items: into === undefined ? next.items : layout.items, into };
  } catch (error) {
    return {
      changes: [],
      items: layout.items,
      problem: error instanceof Error ? error.message : "There isn’t room here.",
    };
  }
}

/** A release after a real drag shouldn't open the shortcut underneath. */
function swallowClick(): void {
  const controller = new AbortController();
  document.addEventListener(
    "click",
    (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    { capture: true, once: true, signal: controller.signal },
  );
  setTimeout(() => {
    controller.abort();
  }, 150);
}

interface Watch {
  readonly moved: (point: Point) => void;
  readonly end: (point: Point | undefined) => void;
}
export function follow(event: Press<HTMLElement>, watch: Watch): AbortController {
  const controller = new AbortController();
  const options = { signal: controller.signal, capture: true };
  const { pointerId, clientX, clientY } = event;
  // Without this, a widget's frame takes the moves and the release over it.
  event.currentTarget.setPointerCapture(pointerId);
  let moved = false;
  const cancel = (): void => {
    controller.abort();
    watch.end(undefined);
  };
  document.addEventListener(
    "pointermove",
    (e) => {
      if (e.pointerId !== pointerId) {
        return;
      }
      if (!moved && Math.hypot(e.clientX - clientX, e.clientY - clientY) < 6) {
        return;
      }
      moved = true;
      e.preventDefault();
      watch.moved(point(e));
    },
    options,
  );
  document.addEventListener(
    "pointerup",
    (e) => {
      if (e.pointerId === pointerId) {
        controller.abort();
        if (moved) {
          swallowClick();
        }
        watch.end(moved ? point(e) : undefined);
      }
    },
    options,
  );
  document.addEventListener("pointercancel", cancel, options);
  // The pressed control itself can take focus. Only losing the browser window cancels a drag.
  window.addEventListener("blur", cancel, { signal: controller.signal });
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      }
    },
    options,
  );
  return controller;
}

export function useDragging(desk: Omit<Desk, "dragging">): Dragging {
  const grid = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag>();
  const action = useRef<AbortController | undefined>(undefined);
  useEffect(
    () => () => {
      action.current?.abort();
    },
    [],
  );
  const begin: Dragging["begin"] = (event, addition, mode) => {
    if (
      !desk.desktop.canSave ||
      desk.narrow ||
      !event.isPrimary ||
      event.button !== 0 ||
      !grid.current
    ) {
      return;
    }
    event.stopPropagation();
    const item =
      desk.current().items.find((each) => each.id === addition.id) ?? homeTileAt(addition);
    const origin = {
      item,
      mode,
      addition,
      grid: grid.current.getBoundingClientRect(),
      x: event.clientX,
      y: event.clientY,
    };
    action.current?.abort();
    action.current = follow(event, {
      moved: (at) => {
        setDrag({ ...at, ...aim(desk.current(), origin, at), item, resizing: mode === "resize" });
      },
      end: (at) => {
        setDrag(undefined);
        if (!at) {
          return;
        }
        const { changes, problem } = aim(desk.current(), origin, at);
        if (problem !== undefined) {
          desk.toast(problem);
        }
        if (changes.length > 0) {
          desk.edit(changes);
          desk.close();
        }
      },
    });
  };
  return { grid, drag, begin };
}
