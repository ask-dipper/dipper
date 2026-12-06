import { type RefObject, useEffect, useState } from "react";

interface PathStrokeMetrics {
  readonly pathD: string | null;
  readonly pathLength: number;
}

const EMPTY_METRICS: PathStrokeMetrics = { pathD: null, pathLength: 0 };

/**
 * Re-measures the rendered SVG path whenever `trigger` changes identity.
 */
export function usePathStrokeMetrics(
  pathRef: RefObject<SVGPathElement | null>,
  trigger: unknown,
): PathStrokeMetrics {
  const [metrics, setMetrics] = useState<PathStrokeMetrics>(EMPTY_METRICS);

  useEffect(() => {
    const path = pathRef.current;
    if (path === null || trigger === undefined) {
      return;
    }
    const d = path.getAttribute("d");
    const len = d !== null && d !== "" ? path.getTotalLength() : 0;
    setMetrics((prev) =>
      prev.pathD === d && prev.pathLength === len ? prev : { pathD: d, pathLength: len },
    );
  }, [pathRef, trigger]);

  return metrics;
}

export function resolveDashTailBounds(
  dashFromIndex: number | undefined,
  dataLength: number,
): boolean {
  return dashFromIndex !== undefined && dashFromIndex >= 0 && dashFromIndex < dataLength - 1;
}

export function resolveDashStartX(
  data: readonly Record<string, unknown>[],
  dashFromIndex: number,
  xAt: (datum: Record<string, unknown>) => number,
): number {
  const dashFromPoint = data[dashFromIndex];
  if (dashFromPoint === undefined) {
    return 0;
  }
  return xAt(dashFromPoint);
}
