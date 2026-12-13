"use client";

import { isValidElement, type ReactNode } from "react";
import { forEachChartChild } from "./chart-children.ts";
import { useChartStable } from "./chart-context.tsx";
import { niceYDomain, type YDomain } from "./y-domain-utils.ts";

interface ReferenceLineProps {
  readonly value: number;
  readonly stroke: string;
}

/** Charts with horizontal reference lines have a single value axis. */
export function includeReferenceLines(
  domains: Record<string, YDomain>,
  children: ReactNode,
): Record<string, YDomain> {
  let domain = domains["left"] ?? [0, 100];
  forEachChartChild(children, (child) => {
    if (child.type !== ReferenceLine || !isValidElement<ReferenceLineProps>(child)) {
      return;
    }
    const { value } = child.props;
    if (Number.isFinite(value)) {
      domain = niceYDomain([Math.min(domain[0], value), Math.max(domain[1], value)]);
    }
  });
  return { ...domains, left: domain };
}

/** Draw at the requested level, unless fixed bounds put it outside the plot. */
export function ReferenceLine({ value, stroke }: ReferenceLineProps): ReactNode {
  const { innerWidth, innerHeight, yScale } = useChartStable();
  const y = yScale(value);
  if (innerWidth <= 0 || innerHeight <= 0 || !Number.isFinite(y) || y < 0 || y > innerHeight) {
    return null;
  }
  return (
    <line
      aria-hidden="true"
      className="chart-reference-line"
      pointerEvents="none"
      stroke={stroke}
      strokeDasharray="4,4"
      strokeWidth={1}
      x1={0}
      x2={innerWidth}
      y1={y}
      y2={y}
    />
  );
}
