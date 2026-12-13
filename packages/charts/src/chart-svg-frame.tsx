"use client";

import { cloneElement, type ReactElement, type ReactNode, type SVGAttributes, useId } from "react";
import { BarXAxis } from "./bar-x-axis.tsx";
import { forEachChartChild } from "./chart-children.ts";
import type { Margin } from "./chart-context.tsx";
import { Grid } from "./grid.tsx";
import { XAxis } from "./x-axis.tsx";
import { YAxis } from "./y-axis.tsx";

/** The grid and axes stay visible during the reveal. Labels and event markers sit above the plot. */
function chartLayers(children: ReactNode) {
  const axes: ReactElement[] = [];
  const plot: ReactElement[] = [];
  const overlays: ReactElement[] = [];
  forEachChartChild(children, (child, index) => {
    const { type } = child;
    const keyed =
      child.key !== null ? child : cloneElement(child, { key: `chart-child-${String(index)}` });
    if (type === Grid || type === XAxis || type === YAxis || type === BarXAxis) {
      axes.push(keyed);
    } else if (
      typeof type === "function" &&
      "__isPostOverlay" in type &&
      type.__isPostOverlay === true
    ) {
      overlays.push(keyed);
    } else {
      plot.push(keyed);
    }
  });
  return { axes, plot, overlays };
}

export interface ChartSvgFrameProps {
  readonly width: number;
  readonly height: number;
  readonly innerWidth: number;
  readonly innerHeight: number;
  readonly margin: Margin;
  readonly children: ReactNode;
  readonly hasFixedDomains: boolean;
  readonly svgProps?: SVGAttributes<SVGSVGElement> | undefined;
  readonly plotGroupProps?: SVGAttributes<SVGGElement> | undefined;
  readonly extraDefs?: ReactNode | undefined;
  readonly revealClipId?: string | undefined;
  readonly boundsClipPadY?: number | undefined;
}

/** Shared SVG canvas, clip-path defs, and layered plot group for all chart shells. */
export function ChartSvgFrame({
  width,
  height,
  innerWidth,
  innerHeight,
  margin,
  children,
  hasFixedDomains,
  svgProps,
  plotGroupProps,
  extraDefs,
  revealClipId,
  boundsClipPadY = 0,
}: ChartSvgFrameProps): ReactNode {
  const boundsClip = useId();
  const boundsClipUrl = hasFixedDomains ? `url(#${boundsClip})` : undefined;
  const { axes, plot, overlays } = chartLayers(children);
  const plotContent = <g clipPath={boundsClipUrl}>{plot}</g>;

  return (
    <svg aria-hidden="true" {...svgProps} height={height} width={width}>
      <defs>
        {extraDefs}
        <clipPath id={boundsClip}>
          <rect height={innerHeight + boundsClipPadY * 2} width={innerWidth} y={-boundsClipPadY} />
        </clipPath>
      </defs>
      <rect fill="transparent" height={height} width={width} x={0} y={0} />
      <g {...plotGroupProps} transform={`translate(${String(margin.left)},${String(margin.top)})`}>
        <rect fill="transparent" height={innerHeight} width={innerWidth} x={0} y={0} />
        {axes}
        {revealClipId !== undefined ? (
          <g clipPath={`url(#${revealClipId})`}>{plotContent}</g>
        ) : (
          plotContent
        )}
        {overlays}
      </g>
    </svg>
  );
}
