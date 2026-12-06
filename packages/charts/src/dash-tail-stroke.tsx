"use client";

import { type ReactNode, useId } from "react";

export interface DashTailStrokeProps {
  /** SVG path `d` for the full series (single curved path). */
  readonly pathD: string | null;
  /** Total length of `pathD` in user units. */
  readonly pathLength: number;
  /** Path length at which the dashed tail begins. */
  readonly dashStartLength: number;
  /** X coordinate (chart inner space) where the tail clip begins. */
  readonly dashStartX: number;
  readonly innerWidth: number;
  readonly innerHeight: number;
  /** Stroke paint — solid color or gradient url. */
  readonly stroke: string;
  readonly strokeWidth: number;
  readonly dashArray: string;
}

export function DashTailStroke({
  pathD,
  pathLength,
  dashStartLength,
  dashStartX,
  innerWidth,
  innerHeight,
  stroke,
  strokeWidth,
  dashArray,
}: DashTailStrokeProps): ReactNode {
  const clipPathId = useId().replaceAll(":", "");

  if (pathD === null || pathD === "" || pathLength <= 0 || dashStartLength >= pathLength) {
    return null;
  }

  const pad = strokeWidth * 2;
  const tailWidth = Math.max(0, innerWidth - dashStartX + pad);

  return (
    <>
      <defs>
        <clipPath id={clipPathId}>
          <rect
            height={innerHeight + pad}
            width={tailWidth}
            x={dashStartX - strokeWidth}
            y={-strokeWidth}
          />
        </clipPath>
      </defs>
      {/* Solid head — same curved path */}
      <path
        d={pathD}
        fill="none"
        stroke={stroke}
        strokeDasharray={`${String(dashStartLength)} ${String(Math.max(1, pathLength - dashStartLength))}`}
        strokeLinecap="round"
        strokeWidth={strokeWidth}
      />
      {/* Dashed tail — clipped to x >= dashStartX so dashes follow the curve */}
      <path
        clipPath={`url(#${clipPathId})`}
        d={pathD}
        fill="none"
        stroke={stroke}
        strokeDasharray={dashArray}
        strokeLinecap="round"
        strokeWidth={strokeWidth}
      />
    </>
  );
}
