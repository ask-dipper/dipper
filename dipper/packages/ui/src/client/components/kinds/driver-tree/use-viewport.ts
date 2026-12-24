// Pan/zoom viewport state, pointer drag, wheel zoom, auto-fit, and zoom-preserving branch anchoring.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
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

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 2.0;

function clampZoom(value: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, value));
}

/** The room kept clear of the tree: for the controls at the bottom, and what is drawn at the top. */
interface Reserve {
  readonly surface: "page" | "well";
  readonly top: number;
}

function spaceOf({ current }: RefObject<HTMLElement | null>): OwnSpace | undefined {
  return current === null ? undefined : ownSpace(current);
}

function fitTransform(
  rect: OwnSpace,
  bounds: TreeLayout["bounds"],
  reserve: Reserve,
): ViewportTransform | undefined {
  if (rect.width <= 0 || rect.height <= 0) {
    return undefined;
  }
  const bottomReserve = reserve.surface === "page" ? 68 : 48;
  const free = rect.height - bottomReserve - reserve.top;
  const scaleX = (rect.width - 36) / bounds.width;
  const scaleY = (free - 24) / bounds.height;
  const zoom = clampZoom(Math.min(scaleX, scaleY, 1));
  const x = Math.max(12, Math.round((rect.width - bounds.width * zoom) / 2));
  const y = reserve.top + Math.max(12, Math.round((free - bounds.height * zoom) / 2));
  return { x, y, zoom };
}

function zoomedAtPoint(
  prev: ViewportTransform,
  point: { readonly x: number; readonly y: number },
  factor: number,
): ViewportTransform {
  const nextZoom = clampZoom(prev.zoom * factor);
  const ratio = nextZoom / prev.zoom;
  return {
    x: point.x - (point.x - prev.x) * ratio,
    y: point.y - (point.y - prev.y) * ratio,
    zoom: nextZoom,
  };
}

function useWheelPanZoom(
  containerRef: RefObject<HTMLDivElement | null>,
  surface: "page" | "well",
  setTransform: React.Dispatch<React.SetStateAction<ViewportTransform>>,
  onWheelActivity: () => void,
): void {
  useEffect(() => {
    const container = containerRef.current;
    if (container === null) {
      return undefined;
    }
    const handleWheel = (event: WheelEvent): void => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const space = ownSpace(container);
        if (space.width <= 0 || space.height <= 0) {
          return;
        }
        const at = space.at(event);
        const factor = Math.exp(-event.deltaY * 0.0025);
        onWheelActivity();
        setTransform((prev) => zoomedAtPoint(prev, at, factor));
        return;
      }
      if (surface === "page" || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
        event.preventDefault();
        onWheelActivity();
        setTransform((prev) => ({ ...prev, x: prev.x - event.deltaX, y: prev.y - event.deltaY }));
      }
    };
    container.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      container.removeEventListener("wheel", handleWheel);
    };
  }, [containerRef, onWheelActivity, setTransform, surface]);
}

/** Where the pointer went down, and where the tree was then. */
interface DragStart {
  readonly startX: number;
  readonly startY: number;
  readonly originX: number;
  readonly originY: number;
  /** The screen's pixels to one of the canvas's own (data/on-screen.ts). */
  readonly scale: number;
}

function usePointerDrag(
  dragRef: RefObject<DragStart | undefined>,
  setTransform: React.Dispatch<React.SetStateAction<ViewportTransform>>,
  setDragging: React.Dispatch<React.SetStateAction<boolean>>,
): void {
  useEffect(() => {
    const onMove = (event: PointerEvent): void => {
      const drag = dragRef.current;
      if (drag === undefined) {
        return;
      }
      setTransform((prev) => ({
        ...prev,
        x: drag.originX + (event.clientX - drag.startX) / drag.scale,
        y: drag.originY + (event.clientY - drag.startY) / drag.scale,
      }));
    };
    const onUp = (): void => {
      dragRef.current = undefined;
      setDragging(false);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [dragRef, setDragging, setTransform]);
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

function useBranchAnchor(
  layout: TreeLayout,
  movedRef: RefObject<boolean>,
  setTransform: React.Dispatch<React.SetStateAction<ViewportTransform>>,
  setAnimateTransform: React.Dispatch<React.SetStateAction<boolean>>,
): (nodeId: string) => void {
  const anchorRef = useRef<{
    readonly nodeId: string;
    readonly x: number;
    readonly y: number;
  } | null>(null);

  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    if (anchor === null) {
      return;
    }
    anchorRef.current = null;
    const next = layout.nodes.find((item) => item.node.id === anchor.nodeId);
    if (next === undefined || (next.x === anchor.x && next.y === anchor.y)) {
      return;
    }
    setAnimateTransform(false);
    setTransform((prev) => ({
      ...prev,
      x: prev.x - (next.x - anchor.x) * prev.zoom,
      y: prev.y - (next.y - anchor.y) * prev.zoom,
    }));
  }, [layout, setAnimateTransform, setTransform]);

  return useCallback(
    (nodeId: string) => {
      movedRef.current = true;
      const placed = layout.nodes.find((item) => item.node.id === nodeId);
      if (placed !== undefined) {
        anchorRef.current = { nodeId, x: placed.x, y: placed.y };
      }
    },
    [layout.nodes, movedRef],
  );
}

export interface ViewportState {
  readonly transform: ViewportTransform;
  readonly dragging: boolean;
  readonly panning: boolean;
  readonly animateTransform: boolean;
  readonly fitToView: (animate: boolean) => boolean;
  readonly zoomBy: (factor: number) => void;
  readonly resetZoomToOne: () => void;
  readonly captureAnchor: (nodeId: string) => void;
  readonly handlePointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
}

function useZoomActions({
  containerRef,
  bounds: { width, height },
  reserve,
  movedRef,
  setTransform,
  setAnimateTransform,
}: {
  readonly containerRef: RefObject<HTMLDivElement | null>;
  readonly bounds: TreeLayout["bounds"];
  readonly reserve: Reserve;
  readonly movedRef: RefObject<boolean>;
  readonly setTransform: React.Dispatch<React.SetStateAction<ViewportTransform>>;
  readonly setAnimateTransform: React.Dispatch<React.SetStateAction<boolean>>;
}) {
  const fitToView = useCallback(
    (animate: boolean): boolean => {
      const rect = spaceOf(containerRef);
      const next = rect === undefined ? undefined : fitTransform(rect, { width, height }, reserve);
      if (next === undefined) {
        return false;
      }
      // An explicit Fit or Expand all also follows branches whose data is still arriving.
      movedRef.current = false;
      setAnimateTransform(animate);
      setTransform(next);
      return true;
    },
    [width, height, containerRef, reserve, movedRef, setAnimateTransform, setTransform],
  );

  const zoomBy = useCallback(
    (factor: number) => {
      const rect = spaceOf(containerRef);
      movedRef.current = true;
      setAnimateTransform(true);
      setTransform((prev) =>
        rect === undefined || rect.width <= 0 || rect.height <= 0
          ? { ...prev, zoom: clampZoom(prev.zoom * factor) }
          : zoomedAtPoint(prev, { x: rect.width / 2, y: rect.height / 2 }, factor),
      );
    },
    [containerRef, movedRef, setAnimateTransform, setTransform],
  );

  const resetZoomToOne = useCallback(() => {
    const rect = spaceOf(containerRef);
    movedRef.current = true;
    setAnimateTransform(true);
    setTransform((prev) =>
      rect === undefined || rect.width <= 0 || rect.height <= 0
        ? { ...prev, zoom: 1 }
        : {
            x: 24,
            y: reserve.top + Math.max(16, Math.round((rect.height - reserve.top - height) / 2)),
            zoom: 1,
          },
    );
  }, [height, containerRef, movedRef, reserve.top, setAnimateTransform, setTransform]);

  return { fitToView, zoomBy, resetZoomToOne };
}

const WHEEL_PAN_SETTLE_MS = 200;

function useWheelActivity(
  movedRef: RefObject<boolean>,
  setAnimateTransform: React.Dispatch<React.SetStateAction<boolean>>,
): {
  readonly wheelPanning: boolean;
  readonly onWheelActivity: () => void;
} {
  const [wheelPanning, setWheelPanning] = useState(false);
  const wheelTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const onWheelActivity = useCallback(() => {
    movedRef.current = true;
    setAnimateTransform(false);
    setWheelPanning(true);
    clearTimeout(wheelTimerRef.current);
    wheelTimerRef.current = setTimeout(() => {
      setWheelPanning(false);
    }, WHEEL_PAN_SETTLE_MS);
  }, [movedRef, setAnimateTransform]);

  useEffect(
    () => () => {
      clearTimeout(wheelTimerRef.current);
    },
    [],
  );

  return { wheelPanning, onWheelActivity };
}

export function useTreeViewport(
  containerRef: RefObject<HTMLDivElement | null>,
  layout: TreeLayout,
  surface: "page" | "well",
  topReserve = 0,
): ViewportState {
  const [transform, setTransform] = useState<ViewportTransform>({ x: 24, y: 24, zoom: 1 });
  const [dragging, setDragging] = useState(false);
  const [animateTransform, setAnimateTransform] = useState(false);
  // Once the person pans, zooms, or opens a branch, the view is theirs and stays where they put it.
  const movedRef = useRef(false);
  const { wheelPanning, onWheelActivity } = useWheelActivity(movedRef, setAnimateTransform);
  const dragRef = useRef<DragStart | undefined>(undefined);
  const reserve = useMemo((): Reserve => ({ surface, top: topReserve }), [surface, topReserve]);

  const { fitToView, zoomBy, resetZoomToOne } = useZoomActions({
    containerRef,
    bounds: layout.bounds,
    reserve,
    movedRef,
    setTransform,
    setAnimateTransform,
  });

  useAutoFit(containerRef, fitToView, movedRef);
  const captureAnchor = useBranchAnchor(layout, movedRef, setTransform, setAnimateTransform);
  useWheelPanZoom(containerRef, surface, setTransform, onWheelActivity);
  usePointerDrag(dragRef, setTransform, setDragging);

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const interactive =
        event.target instanceof Element &&
        event.target.closest(
          "[data-node-interactive='true'], button, [role='menu'], [role='menuitem']",
        ) !== null;
      if (event.button !== 0 || interactive) {
        return;
      }
      movedRef.current = true;
      setAnimateTransform(false);
      setDragging(true);
      dragRef.current = {
        startX: event.clientX,
        startY: event.clientY,
        originX: transform.x,
        originY: transform.y,
        scale: screenScale(event.currentTarget),
      };
    },
    [transform.x, transform.y],
  );

  return {
    transform,
    dragging,
    panning: dragging || wheelPanning,
    animateTransform,
    fitToView,
    zoomBy,
    resetZoomToOne,
    captureAnchor,
    handlePointerDown,
  };
}
