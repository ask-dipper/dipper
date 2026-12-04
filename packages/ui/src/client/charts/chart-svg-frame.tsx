"use client";

import { type ReactNode, type SVGAttributes, useId } from "react";
import type { ChartLayers } from "./chart-child-passthrough.ts";
import { renderKeyedChartLayers } from "./chart-child-passthrough.ts";
import type { Margin } from "./chart-context.tsx";

export interface ChartSvgFrameProps {
  readonly width: number;
  readonly height: number;
  readonly innerWidth: number;
  readonly innerHeight: number;
  readonly margin: Margin;
  readonly layers: ChartLayers;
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
  layers,
  hasFixedDomains,
  svgProps,
  plotGroupProps,
  extraDefs,
  revealClipId,
  boundsClipPadY = 0,
}: ChartSvgFrameProps): ReactNode {
  const boundsClip = useId();
  const boundsClipUrl = hasFixedDomains ? `url(#${boundsClip})` : undefined;
  const plotContent = <g clipPath={boundsClipUrl}>{renderKeyedChartLayers(layers.preOverlay)}</g>;

  return (
    <svg aria-hidden="true" {...svgProps} height={height} width={width}>
      <defs>
        {layers.defs}
        {extraDefs}
        <clipPath id={boundsClip}>
          <rect height={innerHeight + boundsClipPadY * 2} width={innerWidth} y={-boundsClipPadY} />
        </clipPath>
      </defs>
      <rect fill="transparent" height={height} width={width} x={0} y={0} />
      <g {...plotGroupProps} transform={`translate(${String(margin.left)},${String(margin.top)})`}>
        <rect fill="transparent" height={innerHeight} width={innerWidth} x={0} y={0} />
        {renderKeyedChartLayers(layers.clipExcluded)}
        {renderKeyedChartLayers(layers.underlay)}
        {revealClipId !== undefined ? (
          <g clipPath={`url(#${revealClipId})`}>{plotContent}</g>
        ) : (
          plotContent
        )}
        {renderKeyedChartLayers(layers.postOverlay)}
      </g>
    </svg>
  );
}
