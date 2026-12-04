"use client";

import { GridColumns, GridRows } from "@visx/grid";
import { type ReactNode, useId } from "react";
import { chartCssVars, useChartStable, useYScale } from "./chart-context.tsx";

export interface GridProps {
  /** Show horizontal grid lines. Default: true */
  readonly horizontal?: boolean | undefined;
  /** Show vertical grid lines. Default: false */
  readonly vertical?: boolean | undefined;
  /** Number of horizontal grid lines. Default: 5 */
  readonly numTicksRows?: number | undefined;
  /** Number of vertical grid lines. Default: 10 */
  readonly numTicksColumns?: number | undefined;
  /** Explicit tick values for horizontal grid lines. Overrides numTicksRows. */
  readonly rowTickValues?: number[] | undefined;
}

const LINE = {
  stroke: chartCssVars.grid,
  strokeOpacity: 1,
  strokeWidth: 1,
  strokeDasharray: "4,4",
};

/** Fades the rows out at the plot's left and right edges. */
function FadeMaskDefs({
  gradientId,
  maskId,
  innerWidth,
  innerHeight,
}: {
  readonly gradientId: string;
  readonly maskId: string;
  readonly innerWidth: number;
  readonly innerHeight: number;
}): ReactNode {
  return (
    <defs>
      <linearGradient id={gradientId} x1="0%" x2="100%" y1="0%" y2="0%">
        <stop offset="0%" style={{ stopColor: "white", stopOpacity: 0 }} />
        <stop offset="10%" style={{ stopColor: "white", stopOpacity: 1 }} />
        <stop offset="90%" style={{ stopColor: "white", stopOpacity: 1 }} />
        <stop offset="100%" style={{ stopColor: "white", stopOpacity: 0 }} />
      </linearGradient>
      <mask id={maskId}>
        <rect fill={`url(#${gradientId})`} height={innerHeight} width={innerWidth} x="0" y="0" />
      </mask>
    </defs>
  );
}

function HorizontalGrid(props: GridProps & { readonly maskId: string }): ReactNode {
  const { innerWidth, innerHeight } = useChartStable();
  const yScale = useYScale();
  const { rowTickValues } = props;
  const rowTicks =
    rowTickValues !== undefined && rowTickValues.length > 0
      ? { tickValues: rowTickValues }
      : { numTicks: props.numTicksRows ?? 5 };

  return (
    <>
      <FadeMaskDefs
        gradientId={`${props.maskId}-gradient`}
        innerHeight={innerHeight}
        innerWidth={innerWidth}
        maskId={props.maskId}
      />
      <g mask={`url(#${props.maskId})`}>
        <GridRows {...rowTicks} {...LINE} scale={yScale} width={innerWidth} />
      </g>
    </>
  );
}

function VerticalGrid({ numTicksColumns = 10 }: GridProps): ReactNode {
  const { x, innerHeight, orientation } = useChartStable();
  const yScale = useYScale();
  // A horizontal bar chart's values run across. Across bands there are no values to mark.
  const columnScale =
    orientation === "horizontal" ? yScale : x.kind === "category" ? null : x.scale;
  if (columnScale === null) {
    return null;
  }
  return (
    <g>
      <GridColumns {...LINE} height={innerHeight} numTicks={numTicksColumns} scale={columnScale} />
    </g>
  );
}

export function Grid(props: GridProps): ReactNode {
  const { horizontal = true, vertical = false } = props;
  const uniqueId = useId();
  return (
    <g className="chart-grid">
      {horizontal ? <HorizontalGrid {...props} maskId={`grid-rows-fade-${uniqueId}`} /> : null}
      {vertical ? <VerticalGrid {...props} /> : null}
    </g>
  );
}

Grid.displayName = "Grid";
