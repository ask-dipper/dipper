"use client";

import type { ReactNode } from "react";
import { chartCssVars, useChartStable, useYScale } from "./chart-context.tsx";

export interface ReferenceAreaProps {
  /** A y value to draw a line at. Alone, the area is one reference line. */
  y1: number;
  /** A second y value: the area between the two is filled, with a line at each. */
  y2?: number | undefined;
  /** Y-scale group id. Default: `"left"`. */
  yAxisId?: string | number | undefined;
  stroke?: string | undefined;
  strokeWidth?: number | undefined;
  /** Default: `"4,4"`. Pass `""` for a solid line. */
  strokeDasharray?: string | undefined;
  /** Fill between `y1` and `y2`. */
  fill?: string | undefined;
  /** Draw over the series, in child order, instead of under them. */
  front?: boolean | undefined;
}

const DEFAULT_FILL = "color-mix(in oklch, var(--chart-foreground-muted) 12%, transparent)";

/**
 * A horizontal reference line, or a band between two. Chart shells read `y1` and `y2` from the
 * element to keep them on the y scale (`includeReferenceAreas`), so it must be a direct child.
 * Trimmed from Bklit's: no patterns, edge fades, markers, or x bounds.
 */
export function ReferenceArea({
  y1,
  y2,
  yAxisId,
  stroke = chartCssVars.foregroundMuted,
  strokeWidth = 1,
  strokeDasharray = "4,4",
  fill = DEFAULT_FILL,
}: ReferenceAreaProps): ReactNode {
  const { innerWidth, innerHeight } = useChartStable();
  const yScale = useYScale(yAxisId);
  if (innerWidth <= 0 || innerHeight <= 0) {
    return null;
  }
  const edges = [y1, ...(y2 === undefined ? [] : [y2])].map((value) => yScale(value));
  const top = Math.max(0, Math.min(...edges));
  const bottom = Math.min(innerHeight, Math.max(...edges));
  return (
    <g aria-hidden="true" className="chart-reference-area" pointerEvents="none">
      {bottom > top ? (
        <rect fill={fill} height={bottom - top} width={innerWidth} x={0} y={top} />
      ) : null}
      {edges
        .filter((y) => y >= 0 && y <= innerHeight)
        .map((y, index) => (
          <line
            key={index}
            stroke={stroke}
            strokeDasharray={strokeDasharray}
            strokeWidth={strokeWidth}
            x1={0}
            x2={innerWidth}
            y1={y}
            y2={y}
          />
        ))}
    </g>
  );
}

ReferenceArea.displayName = "ReferenceArea";
