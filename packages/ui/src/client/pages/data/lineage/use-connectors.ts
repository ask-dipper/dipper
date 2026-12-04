// DOM-measured SVG Bezier connectors between column cards, clipped to column scrollports.
import type { LineageEdge, LineageLayer } from "@dipper/core/browser";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

export interface MeasuredPath {
  readonly id: string;
  readonly d: string;
  readonly edge: LineageEdge;
}

interface MeasuredOverlay {
  readonly paths: readonly MeasuredPath[];
  readonly clipPath: string | undefined;
}

export interface ConnectorMeasurement {
  readonly innerRef: RefObject<HTMLDivElement | null>;
  readonly overlay: MeasuredOverlay;
  readonly registerCard: (id: string, el: HTMLElement | null) => void;
  readonly registerColBody: (layer: LineageLayer, el: HTMLElement | null) => void;
  readonly onColumnScroll: () => void;
}

function computeClipPath(
  colBodies: ReadonlyMap<LineageLayer, HTMLElement>,
  rootRect: DOMRect,
): string | undefined {
  let minTop = Infinity;
  let maxBottom = -Infinity;
  for (const bodyEl of colBodies.values()) {
    const rect = bodyEl.getBoundingClientRect();
    if (rect.height <= 0) {
      continue;
    }
    minTop = Math.min(minTop, rect.top);
    maxBottom = Math.max(maxBottom, rect.bottom);
  }
  if (!Number.isFinite(minTop) || !Number.isFinite(maxBottom)) {
    return undefined;
  }
  const topInset = Math.max(0, Math.round(minTop - rootRect.top));
  const bottomInset = Math.max(0, Math.round(rootRect.bottom - maxBottom));
  return `inset(${String(topInset)}px 0px ${String(bottomInset)}px 0px)`;
}

function measureEdgePaths(
  edges: readonly LineageEdge[],
  cards: ReadonlyMap<string, HTMLElement>,
  rootRect: DOMRect,
): MeasuredPath[] {
  const next: MeasuredPath[] = [];
  for (const edge of edges) {
    const fromEl = cards.get(edge.from);
    const toEl = cards.get(edge.to);
    if (fromEl === undefined || toEl === undefined) {
      continue;
    }
    const fromRect = fromEl.getBoundingClientRect();
    const toRect = toEl.getBoundingClientRect();
    if (fromRect.height <= 0 || toRect.height <= 0) {
      continue;
    }
    const fromX = Math.round(fromRect.right - rootRect.left);
    const fromY = Math.round(fromRect.top + fromRect.height / 2 - rootRect.top);
    const toX = Math.round(toRect.left - rootRect.left);
    const toY = Math.round(toRect.top + toRect.height / 2 - rootRect.top);
    const ctrlX = Math.round(fromX + (toX - fromX) * 0.5);
    const d = `M ${String(fromX)} ${String(fromY)} C ${String(ctrlX)} ${String(fromY)}, ${String(ctrlX)} ${String(toY)}, ${String(toX)} ${String(toY)}`;
    next.push({ id: edge.id, d, edge });
  }
  return next;
}

function useResizeMeasure(innerRef: RefObject<HTMLDivElement | null>, measure: () => void): void {
  useEffect(() => {
    const root = innerRef.current;
    if (root === null || typeof ResizeObserver === "undefined") {
      return undefined;
    }
    const observer = new ResizeObserver(() => {
      measure();
    });
    observer.observe(root);
    return () => {
      observer.disconnect();
    };
  }, [innerRef, measure]);
}

function useScrollMeasure(measure: () => void): () => void {
  const rafRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (rafRef.current !== null && typeof cancelAnimationFrame !== "undefined") {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    },
    [],
  );

  return useCallback(() => {
    if (typeof requestAnimationFrame === "undefined") {
      measure();
      return;
    }
    if (rafRef.current !== null) {
      return;
    }
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      measure();
    });
  }, [measure]);
}

/** Measures Bezier connector paths and column clip bounds as cards layout, resize, or scroll. */
export function useConnectors(
  drawnEdges: readonly LineageEdge[],
  layoutKey: string,
): ConnectorMeasurement {
  const [overlay, setOverlay] = useState<MeasuredOverlay>({ paths: [], clipPath: undefined });
  const innerRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Map<string, HTMLElement>>(new Map());
  const colBodyRefs = useRef<Map<LineageLayer, HTMLElement>>(new Map());

  const registerCard = useCallback((id: string, el: HTMLElement | null) => {
    if (el === null) {
      cardRefs.current.delete(id);
    } else {
      cardRefs.current.set(id, el);
    }
  }, []);

  const registerColBody = useCallback((layer: LineageLayer, el: HTMLElement | null) => {
    if (el === null) {
      colBodyRefs.current.delete(layer);
    } else {
      colBodyRefs.current.set(layer, el);
    }
  }, []);

  const measure = useCallback(() => {
    const root = innerRef.current;
    const rootRect = root?.getBoundingClientRect();
    if (rootRect === undefined || rootRect.width <= 0 || rootRect.height <= 0) {
      setOverlay({ paths: [], clipPath: undefined });
      return;
    }
    setOverlay({
      paths: measureEdgePaths(drawnEdges, cardRefs.current, rootRect),
      clipPath: computeClipPath(colBodyRefs.current, rootRect),
    });
  }, [drawnEdges]);

  useLayoutEffect(() => {
    measure();
  }, [measure, layoutKey]);

  useResizeMeasure(innerRef, measure);
  const onColumnScroll = useScrollMeasure(measure);

  return { innerRef, overlay, registerCard, registerColBody, onColumnScroll };
}
