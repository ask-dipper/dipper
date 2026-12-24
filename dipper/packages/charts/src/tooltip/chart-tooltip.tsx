"use client";

import { motion, useSpring } from "motion/react";
import { memo, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DEFAULT_TOOLTIP_SPRING } from "../animation.ts";
import {
  type LineConfig,
  type Margin,
  type TooltipData,
  useChart,
  useChartStable,
  usePortalContainer,
} from "../chart-context.tsx";
import type { XModel } from "../x-model.ts";
import { DateTicker } from "./date-ticker.tsx";
import { TooltipBox } from "./tooltip-box.tsx";
import { TooltipContent, type TooltipRow } from "./tooltip-content.tsx";
import { TooltipDot } from "./tooltip-dot.tsx";
import { TooltipIndicator } from "./tooltip-indicator.tsx";

export interface ChartTooltipProps {
  readonly showDatePill?: boolean | undefined;
  readonly showCrosshair?: boolean | undefined;
  readonly showDots?: boolean | undefined;
  /** The rows to list for the hovered point; each row's color also colors its line's dot. */
  readonly rows: (point: Record<string, unknown>) => TooltipRow[];
  readonly children?: ReactNode | undefined;
}

interface ChartTooltipInnerProps extends ChartTooltipProps {
  readonly container: HTMLElement;
}

/** The dot color for a line: its row's color when the row has one, else the line's stroke. */
function dotColor(line: LineConfig, row: TooltipRow | undefined): string {
  return row?.color !== undefined && row.color !== "" ? row.color : line.stroke;
}

/** An overlay with its origin at the plot's top left corner. */
function PlotOverlay({
  margin,
  children,
}: {
  readonly margin: Margin;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute inset-0"
      height="100%"
      width="100%"
    >
      <g transform={`translate(${String(margin.left)},${String(margin.top)})`}>{children}</g>
    </svg>
  );
}

function TooltipDots({
  lines,
  tooltipData,
  tooltipRows,
  x,
}: {
  readonly lines: readonly LineConfig[];
  readonly tooltipData: TooltipData;
  readonly tooltipRows: readonly TooltipRow[];
  readonly x: number;
}): ReactNode {
  return lines.map((line, index) => {
    const yPos = tooltipData.yPositions[line.dataKey];
    if (yPos === undefined) {
      return null;
    }
    return (
      <TooltipDot
        color={dotColor(line, tooltipRows[index])}
        key={line.dataKey}
        x={tooltipData.xPositions?.[line.dataKey] ?? x}
        y={yPos}
      />
    );
  });
}

/** The width of each band, on a category x. */
const bandWidthOf = (x: XModel): number | undefined =>
  x.kind === "category" ? x.scale.bandwidth() : undefined;

function resolveRowClearance(
  isHorizontal: boolean,
  bandWidth: number | undefined,
): number | undefined {
  return isHorizontal && bandWidth !== undefined && bandWidth > 0 ? bandWidth / 2 : undefined;
}

function useChartTooltipState(props: ChartTooltipInnerProps, chart: ReturnType<typeof useChart>) {
  const { tooltipData, margin, lines, xLabels } = chart;
  const rowsRenderer = props.rows;
  const tooltipRows = useMemo(
    () => (tooltipData === null ? [] : rowsRenderer(tooltipData.point)),
    [tooltipData, rowsRenderer],
  );
  const firstKey = lines[0]?.dataKey;
  const firstLineY = firstKey !== undefined ? (tooltipData?.yPositions[firstKey] ?? 0) : 0;
  const x = tooltipData?.x ?? 0;
  return {
    isHorizontal: chart.orientation === "horizontal",
    discreteInteraction: xLabels.length > 60,
    tooltipRows,
    title: tooltipData === null ? undefined : xLabels[tooltipData.index],
    x,
    xWithMargin: x + margin.left,
    yWithMargin: firstLineY + margin.top,
  };
}

function ChartTooltipOverlays({
  props,
  chart,
  state,
}: {
  readonly props: ChartTooltipInnerProps;
  readonly chart: ReturnType<typeof useChart>;
  readonly state: ReturnType<typeof useChartTooltipState>;
}): ReactNode {
  const { tooltipData, margin } = chart;
  if (tooltipData === null) {
    return null;
  }
  return (
    <>
      {props.showCrosshair !== false ? (
        <PlotOverlay margin={margin}>
          <TooltipIndicator
            animate={!state.discreteInteraction}
            height={chart.innerHeight}
            x={state.x}
          />
        </PlotOverlay>
      ) : null}
      {props.showDots !== false && !state.isHorizontal ? (
        <PlotOverlay margin={margin}>
          <TooltipDots
            lines={chart.lines}
            tooltipData={tooltipData}
            tooltipRows={state.tooltipRows}
            x={state.x}
          />
        </PlotOverlay>
      ) : null}
    </>
  );
}

const ChartTooltipInner = memo(function ChartTooltipInnerImpl(props: ChartTooltipInnerProps) {
  const chart = useChart();
  const state = useChartTooltipState(props, chart);
  const { tooltipData, margin, xLabels } = chart;

  return createPortal(
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      <ChartTooltipOverlays chart={chart} props={props} state={state} />
      {tooltipData !== null ? (
        <TooltipBox
          container={props.container}
          containerHeight={chart.height}
          containerWidth={chart.width}
          rowClearance={resolveRowClearance(state.isHorizontal, bandWidthOf(chart.x))}
          top={state.isHorizontal ? undefined : margin.top}
          x={state.xWithMargin}
          y={state.isHorizontal ? state.yWithMargin : margin.top}
        >
          <TooltipContent rows={state.tooltipRows} title={state.title}>
            {props.children}
          </TooltipContent>
        </TooltipBox>
      ) : null}
      {tooltipData !== null &&
      props.showDatePill !== false &&
      !state.isHorizontal &&
      xLabels.length > 0 ? (
        <DatePill
          containerWidth={chart.width}
          currentIndex={tooltipData.index}
          discreteInteraction={state.discreteInteraction}
          labels={xLabels}
          xWithMargin={state.xWithMargin}
        />
      ) : null}
    </div>,
    props.container,
  );
});

export function ChartTooltip(props: ChartTooltipProps): ReactNode {
  const { containerRef } = useChartStable();
  const container = usePortalContainer(containerRef);
  if (container === null) {
    return null;
  }
  return <ChartTooltipInner {...props} container={container} />;
}

ChartTooltip.displayName = "ChartTooltip";

interface DatePillProps {
  readonly labels: readonly string[];
  readonly currentIndex: number;
  readonly xWithMargin: number;
  readonly containerWidth: number;
  readonly discreteInteraction: boolean;
}

function DatePill({
  labels,
  currentIndex,
  xWithMargin,
  containerWidth,
  discreteInteraction,
}: DatePillProps): ReactNode {
  const pillRef = useRef<HTMLDivElement>(null);
  const [halfWidth, setHalfWidth] = useState(0);

  useLayoutEffect(() => {
    const half = (pillRef.current?.offsetWidth ?? 0) / 2;
    if (half !== halfWidth) {
      setHalfWidth(half);
    }
  }, [currentIndex, halfWidth, labels]);

  const pillX =
    halfWidth > 0 && containerWidth >= halfWidth * 2
      ? Math.min(Math.max(xWithMargin, halfWidth), containerWidth - halfWidth)
      : xWithMargin;
  const animatedX = useSpring(pillX, DEFAULT_TOOLTIP_SPRING);

  useEffect(() => {
    animatedX.set(pillX);
  }, [animatedX, pillX]);

  return (
    <motion.div
      className="pointer-events-none absolute z-50"
      ref={pillRef}
      style={{
        left: discreteInteraction ? pillX : animatedX,
        transform: "translateX(-50%)",
        bottom: 4,
        maxWidth: containerWidth,
      }}
    >
      <DateTicker currentIndex={currentIndex} labels={labels} />
    </motion.div>
  );
}
