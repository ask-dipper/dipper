// Pan/zoom viewport state, pointer drag, wheel zoom, auto-fit, and zoom-preserving branch anchoring.
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { ownSpace, screenScale, type OwnSpace } from "../../../data/on-screen.ts";
import type { TreeLayout } from "./layout.ts";

interface ViewportTransform {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

interface View extends ViewportTransform {
  /** Whether the tree glides to this place, as a button moves it, or jumps there. */
  readonly animate: boolean;
}

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 2.0;
const WHEEL_PAN_SETTLE_MS = 200;

function clampZoom(value: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, value));
}

/** The canvas's own space, or nothing while it is hidden or has no size yet. */
function spaceOf({ current }: RefObject<HTMLElement | null>): OwnSpace | undefined {
  const space = current === null ? undefined : ownSpace(current);
  return space !== undefined && space.width > 0 && space.height > 0 ? space : undefined;
}

/** Shows the whole tree, clear of the controls at the bottom and `top` of what is drawn above it. */
function fitted(
  rect: OwnSpace,
  bounds: TreeLayout["bounds"],
  surface: "page" | "well",
  top: number,
): ViewportTransform {
  const free = rect.height - (surface === "page" ? 68 : 48) - top;
  const scaleX = (rect.width - 36) / bounds.width;
  const scaleY = (free - 24) / bounds.height;
  const zoom = clampZoom(Math.min(scaleX, scaleY, 1));
  const x = Math.max(12, Math.round((rect.width - bounds.width * zoom) / 2));
  const y = top + Math.max(12, Math.round((free - bounds.height * zoom) / 2));
  return { x, y, zoom };
}

function zoomedAtPoint(
  prev: ViewportTransform,
  point: { readonly x: number; readonly y: number },
  factor: number,
): ViewportTransform {
  const zoom = clampZoom(prev.zoom * factor);
  const ratio = zoom / prev.zoom;
  return {
    x: point.x - (point.x - prev.x) * ratio,
    y: point.y - (point.y - prev.y) * ratio,
    zoom,
  };
}

/** Moves the view from where it is. */
type Move = (animate: boolean, change: (from: ViewportTransform) => ViewportTransform) => void;

/** Pans and zooms with the wheel. True until shortly after it stops. */
function useWheel(
  containerRef: RefObject<HTMLDivElement | null>,
  surface: "page" | "well",
  move: Move,
): boolean {
  const [turning, setTurning] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const handleWheel = useEffectEvent((event: WheelEvent): void => {
    const zooms = event.ctrlKey || event.metaKey;
    // In a dashboard, an upright turn of the wheel scrolls the page.
    if (!zooms && surface === "well" && Math.abs(event.deltaX) <= Math.abs(event.deltaY)) {
      return;
    }
    event.preventDefault();
    const at = spaceOf(containerRef)?.at(event);
    if (zooms && at === undefined) {
      return;
    }
    setTurning(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setTurning(false);
    }, WHEEL_PAN_SETTLE_MS);
    move(false, (from) =>
      zooms && at !== undefined
        ? zoomedAtPoint(from, at, Math.exp(-event.deltaY * 0.0025))
        : { ...from, x: from.x - event.deltaX, y: from.y - event.deltaY },
    );
  });
  useEffect(() => {
    const container = containerRef.current;
    const listener = (event: WheelEvent): void => {
      handleWheel(event);
    };
    // React listens passively, which can't keep the page from scrolling too.
    container?.addEventListener("wheel", listener, { passive: false });
    return () => {
      container?.removeEventListener("wheel", listener);
      clearTimeout(timer.current);
    };
  }, [containerRef]);
  return turning;
}

/** Where the pointer went down, and where the tree was then. */
interface DragStart {
  readonly pointer: { readonly clientX: number; readonly clientY: number };
  readonly from: ViewportTransform;
  /** The screen's pixels to one of the canvas's own (data/on-screen.ts). */
  readonly scale: number;
}

const INTERACTIVE = "[data-node-interactive='true'], button, [role='menu'], [role='menuitem']";

function useDrag(view: ViewportTransform, move: Move) {
  const [drag, setDrag] = useState<DragStart>();
  useEffect(() => {
    if (drag === undefined) {
      return undefined;
    }
    const { pointer, from, scale } = drag;
    const stop = new AbortController();
    const { signal } = stop;
    const onMove = ({ clientX, clientY }: PointerEvent): void => {
      move(false, ({ zoom }) => ({
        zoom,
        x: from.x + (clientX - pointer.clientX) / scale,
        y: from.y + (clientY - pointer.clientY) / scale,
      }));
    };
    const onUp = (): void => {
      setDrag(undefined);
    };
    window.addEventListener("pointermove", onMove, { signal });
    window.addEventListener("pointerup", onUp, { signal });
    window.addEventListener("pointercancel", onUp, { signal });
    return () => {
      stop.abort();
    };
  }, [drag, move]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const { target, currentTarget, button, clientX, clientY } = event;
    if (button !== 0 || (target instanceof Element && target.closest(INTERACTIVE) !== null)) {
      return;
    }
    move(false, (from) => from);
    setDrag({ pointer: { clientX, clientY }, from: view, scale: screenScale(currentTarget) });
  };
  return { dragging: drag !== undefined, handlePointerDown };
}

/**
 * Fits the tree when it first has a size, and again whenever its size or the room at the top
 * changes, such as when a late branch or the waterfall arrives, until the person moves it.
 */
function useAutoFit(
  containerRef: RefObject<HTMLDivElement | null>,
  fitToView: (animate: boolean) => boolean,
  movedRef: RefObject<boolean>,
): void {
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (container === null || movedRef.current || fitToView(false)) {
      return undefined;
    }
    // Only a hidden or as-yet unsized tree needs to wait for a first measurement.
    const observer = new ResizeObserver(() => {
      if (movedRef.current || fitToView(false)) {
        observer.disconnect();
      }
    });
    observer.observe(container);
    return () => {
      observer.disconnect();
    };
  }, [containerRef, fitToView, movedRef]);
}

/** Keeps a node where it is on the screen when opening or closing its branch moves it in the tree. */
function useBranchAnchor({ nodes }: TreeLayout, move: Move): (nodeId: string) => void {
  const anchorRef = useRef<TreeLayout["nodes"][number]>(undefined);

  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    anchorRef.current = undefined;
    const next = nodes.find(({ node }) => node.id === anchor?.node.id);
    if (
      anchor !== undefined &&
      next !== undefined &&
      (next.x !== anchor.x || next.y !== anchor.y)
    ) {
      move(false, ({ x, y, zoom }) => ({
        x: x - (next.x - anchor.x) * zoom,
        y: y - (next.y - anchor.y) * zoom,
        zoom,
      }));
    }
  }, [nodes, move]);

  return (nodeId) => {
    move(false, (from) => from);
    anchorRef.current = nodes.find(({ node }) => node.id === nodeId);
  };
}

export interface ViewportState {
  readonly view: View;
  readonly dragging: boolean;
  readonly panning: boolean;
  readonly fitToView: (animate: boolean) => boolean;
  readonly zoomBy: (factor: number) => void;
  readonly resetZoomToOne: () => void;
  readonly captureAnchor: (nodeId: string) => void;
  readonly handlePointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
}

export function useTreeViewport(
  containerRef: RefObject<HTMLDivElement | null>,
  layout: TreeLayout,
  surface: "page" | "well",
  top = 0,
): ViewportState {
  const [view, setView] = useState<View>({ x: 24, y: 24, zoom: 1, animate: false });
  // Once the person pans, zooms, or opens a branch, the view is theirs and stays where they put it.
  const movedRef = useRef(false);
  const move = useCallback<Move>((animate, change) => {
    movedRef.current = true;
    setView((from) => ({ ...change(from), animate }));
  }, []);
  const { width, height } = layout.bounds;
  const fitToView = useCallback(
    (animate: boolean): boolean => {
      const space = spaceOf(containerRef);
      if (space === undefined) {
        return false;
      }
      // An explicit Fit or Expand all also follows branches whose data is still arriving.
      movedRef.current = false;
      setView({ ...fitted(space, { width, height }, surface, top), animate });
      return true;
    },
    [containerRef, width, height, surface, top],
  );

  useAutoFit(containerRef, fitToView, movedRef);
  const captureAnchor = useBranchAnchor(layout, move);
  const turning = useWheel(containerRef, surface, move);
  const { dragging, handlePointerDown } = useDrag(view, move);

  return {
    view,
    dragging,
    panning: dragging || turning,
    fitToView,
    zoomBy: (factor) => {
      const { width: across = 0, height: down = 0 } = spaceOf(containerRef) ?? {};
      move(true, (from) => zoomedAtPoint(from, { x: across / 2, y: down / 2 }, factor));
    },
    resetZoomToOne: () => {
      const free = (spaceOf(containerRef)?.height ?? 0) - top;
      const y = top + Math.max(16, Math.round((free - height) / 2));
      move(true, () => ({ x: 24, y, zoom: 1 }));
    },
    captureAnchor,
    handlePointerDown,
  };
}
