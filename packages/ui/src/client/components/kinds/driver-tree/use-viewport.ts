// Pan/zoom viewport state, pointer drag, wheel zoom, auto-fit, and zoom-preserving branch anchoring.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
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

function fitTransform(
  rect: DOMRect,
  bounds: TreeLayout["bounds"],
  surface: "page" | "well",
): ViewportTransform | undefined {
  if (rect.width <= 0 || rect.height <= 0) {
    return undefined;
  }
  const bottomReserve = surface === "page" ? 68 : 48;
  const scaleX = (rect.width - 36) / bounds.width;
  const scaleY = (rect.height - 24 - bottomReserve) / bounds.height;
  const zoom = clampZoom(Math.min(scaleX, scaleY, 1));
  const x = Math.max(12, Math.round((rect.width - bounds.width * zoom) / 2));
  const y = Math.max(12, Math.round((rect.height - bottomReserve - bounds.height * zoom) / 2));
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
  setAnimateTransform: React.Dispatch<React.SetStateAction<boolean>>,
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
        const rect = container.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) {
          return;
        }
        const factor = Math.exp(-event.deltaY * 0.0025);
        onWheelActivity();
        setAnimateTransform(false);
        setTransform((prev) =>
          zoomedAtPoint(
            prev,
            { x: event.clientX - rect.left, y: event.clientY - rect.top },
            factor,
          ),
        );
        return;
      }
      if (surface === "page" || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
        event.preventDefault();
        onWheelActivity();
        setAnimateTransform(false);
        setTransform((prev) => ({ ...prev, x: prev.x - event.deltaX, y: prev.y - event.deltaY }));
      }
    };
    container.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      container.removeEventListener("wheel", handleWheel);
    };
  }, [containerRef, onWheelActivity, setAnimateTransform, setTransform, surface]);
}

interface DragState {
  active: boolean;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
}

function usePointerDrag(
  dragRef: RefObject<DragState>,
  setTransform: React.Dispatch<React.SetStateAction<ViewportTransform>>,
  setDragging: React.Dispatch<React.SetStateAction<boolean>>,
): void {
  useEffect(() => {
    const onMove = (event: PointerEvent): void => {
      if (!dragRef.current.active) {
        return;
      }
      const dx = event.clientX - dragRef.current.startX;
      const dy = event.clientY - dragRef.current.startY;
      setTransform((prev) => ({
        ...prev,
        x: dragRef.current.originX + dx,
        y: dragRef.current.originY + dy,
      }));
    };
    const onUp = (): void => {
      if (!dragRef.current.active) {
        return;
      }
      dragRef.current.active = false;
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

function useInitialFit(
  containerRef: RefObject<HTMLDivElement | null>,
  surface: "page" | "well",
  fitToView: (animate: boolean) => boolean,
): void {
  const hasFittedRef = useRef("");

  useLayoutEffect(() => {
    if (hasFittedRef.current !== surface && fitToView(false)) {
      hasFittedRef.current = surface;
    }
  }, [fitToView, surface]);

  useEffect(() => {
    const container = containerRef.current;
    if (container === null || typeof ResizeObserver === "undefined") {
      return undefined;
    }
    let lastWidth = 0;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      if (lastWidth === 0 && width > 0 && hasFittedRef.current !== surface && fitToView(false)) {
        hasFittedRef.current = surface;
      }
      lastWidth = width;
    });
    observer.observe(container);
    return () => {
      observer.disconnect();
    };
  }, [containerRef, fitToView, surface]);
}

function useBranchAnchor(
  layout: TreeLayout,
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
      const placed = layout.nodes.find((item) => item.node.id === nodeId);
      if (placed !== undefined) {
        anchorRef.current = { nodeId, x: placed.x, y: placed.y };
      }
    },
    [layout.nodes],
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
  bounds,
  surface,
  setTransform,
  setAnimateTransform,
}: {
  readonly containerRef: RefObject<HTMLDivElement | null>;
  readonly bounds: TreeLayout["bounds"];
  readonly surface: "page" | "well";
  readonly setTransform: React.Dispatch<React.SetStateAction<ViewportTransform>>;
  readonly setAnimateTransform: React.Dispatch<React.SetStateAction<boolean>>;
}) {
  const fitToView = useCallback(
    (animate: boolean): boolean => {
      const rect = containerRef.current?.getBoundingClientRect();
      const next = rect === undefined ? undefined : fitTransform(rect, bounds, surface);
      if (next === undefined) {
        return false;
      }
      setAnimateTransform(animate);
      setTransform(next);
      return true;
    },
    [bounds, containerRef, setAnimateTransform, setTransform, surface],
  );

  const zoomBy = useCallback(
    (factor: number) => {
      const rect = containerRef.current?.getBoundingClientRect();
      setAnimateTransform(true);
      setTransform((prev) =>
        rect === undefined || rect.width <= 0 || rect.height <= 0
          ? { ...prev, zoom: clampZoom(prev.zoom * factor) }
          : zoomedAtPoint(prev, { x: rect.width / 2, y: rect.height / 2 }, factor),
      );
    },
    [containerRef, setAnimateTransform, setTransform],
  );

  const resetZoomToOne = useCallback(() => {
    const rect = containerRef.current?.getBoundingClientRect();
    setAnimateTransform(true);
    setTransform((prev) =>
      rect === undefined || rect.width <= 0 || rect.height <= 0
        ? { ...prev, zoom: 1 }
        : { x: 24, y: Math.max(16, Math.round((rect.height - bounds.height) / 2)), zoom: 1 },
    );
  }, [bounds.height, containerRef, setAnimateTransform, setTransform]);

  return { fitToView, zoomBy, resetZoomToOne };
}

const WHEEL_PAN_SETTLE_MS = 200;

function useWheelActivity(): {
  readonly wheelPanning: boolean;
  readonly onWheelActivity: () => void;
} {
  const [wheelPanning, setWheelPanning] = useState(false);
  const wheelTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const onWheelActivity = useCallback(() => {
    setWheelPanning(true);
    if (wheelTimerRef.current !== undefined) {
      clearTimeout(wheelTimerRef.current);
    }
    wheelTimerRef.current = setTimeout(() => {
      setWheelPanning(false);
      wheelTimerRef.current = undefined;
    }, WHEEL_PAN_SETTLE_MS);
  }, []);

  useEffect(() => {
    return () => {
      if (wheelTimerRef.current !== undefined) {
        clearTimeout(wheelTimerRef.current);
      }
    };
  }, []);

  return { wheelPanning, onWheelActivity };
}

const IDLE_DRAG: DragState = { active: false, startX: 0, startY: 0, originX: 0, originY: 0 };

export function useTreeViewport(
  containerRef: RefObject<HTMLDivElement | null>,
  layout: TreeLayout,
  surface: "page" | "well",
): ViewportState {
  const [transform, setTransform] = useState<ViewportTransform>({ x: 24, y: 24, zoom: 1 });
  const [dragging, setDragging] = useState(false);
  const [animateTransform, setAnimateTransform] = useState(false);
  const { wheelPanning, onWheelActivity } = useWheelActivity();
  const dragRef = useRef<DragState>({ ...IDLE_DRAG });

  const { fitToView, zoomBy, resetZoomToOne } = useZoomActions({
    containerRef,
    bounds: layout.bounds,
    surface,
    setTransform,
    setAnimateTransform,
  });

  useInitialFit(containerRef, surface, fitToView);
  const captureAnchor = useBranchAnchor(layout, setTransform, setAnimateTransform);
  useWheelPanZoom(containerRef, surface, setTransform, setAnimateTransform, onWheelActivity);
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
      setAnimateTransform(false);
      setDragging(true);
      dragRef.current = {
        active: true,
        startX: event.clientX,
        startY: event.clientY,
        originX: transform.x,
        originY: transform.y,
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
