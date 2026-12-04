"use client";

import type { scaleLinear } from "@visx/scale";
import type { Transition } from "motion/react";
import { motion } from "motion/react";
import { memo, type ReactNode, useContext, useId, useMemo } from "react";
import { DEFAULT_CHART_ENTER_TRANSITION } from "./animation.ts";
import { type BarAction, BarActions, barActionProps } from "./bar-actions.ts";
import { distinctKeys } from "./bar-chart-helpers.ts";
import { chartCssVars, useChart, useChartStable, useYScale } from "./chart-context.tsx";
import { useSeriesFade } from "./series-fade.tsx";
import type { CategoryX } from "./x-model.ts";

type ScaleLinear = ReturnType<typeof scaleLinear<number>>;

type BarLineCap = "round" | "butt" | number;
/** How far a bar fades while another is hovered. */
const FADED_OPACITY = 0.3;
/** The most space between the bars of one group. */
const GROUP_GAP = 4;

export interface BarProps {
  readonly dataKey: string;
  readonly yAxisId?: string | number | undefined;
  readonly fill?: string | undefined;
  readonly fills?: readonly string[] | undefined;
  readonly lineCap?: BarLineCap | undefined;
  readonly animate?: boolean | undefined;
  readonly stackGap?: number | undefined;
}

interface BarInnerProps extends BarProps {
  readonly x: CategoryX;
}

interface BarRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface AnimatedBarProps extends BarRect {
  readonly fill: string;
  readonly rx: number;
  readonly ry: number;
  readonly index: number;
  readonly isFaded: boolean;
  readonly innerHeight: number;
  readonly staggerDelay: number;
  readonly enterTransition?: Transition | undefined;
  readonly revealEpoch: number;
  readonly isHorizontal: boolean;
}

function AnimatedBar({
  x,
  y,
  width,
  height,
  fill,
  rx,
  ry,
  index,
  isFaded,
  innerHeight,
  staggerDelay,
  enterTransition,
  revealEpoch,
  isHorizontal,
}: AnimatedBarProps): ReactNode {
  const enterAnim = {
    ...(enterTransition ?? DEFAULT_CHART_ENTER_TRANSITION),
    delay: index * staggerDelay,
  };
  const idx = String(index);
  const epoch = String(revealEpoch);

  const initial = isHorizontal
    ? { width: 0, height, x: 0, y }
    : { width, height: 0, x, y: innerHeight };
  const target = isHorizontal ? { width, height, x: 0, y } : { width, height, x, y };

  return (
    <g opacity={isFaded ? FADED_OPACITY : 1} style={{ transition: "opacity 0.15s ease-in-out" }}>
      <motion.rect
        animate={target}
        fill={fill}
        initial={initial}
        key={`grow-${idx}-${epoch}`}
        rx={rx}
        ry={ry}
        transition={enterAnim}
      />
    </g>
  );
}

interface BarLayoutContext {
  readonly scale: ScaleLinear;
  readonly isHorizontal: boolean;
  readonly stacked: boolean;
  readonly stackOffsets: Map<number, Map<string, number>> | undefined;
  readonly stackGap: number;
  readonly dataKey: string;
  readonly barWidth: number;
  readonly seriesIndex: number;
  readonly effectiveGroupGap: number;
  readonly bandPos: number;
  readonly rowIndex: number;
}

function computeHorizontalRect(value: number, ctx: BarLayoutContext): BarRect {
  const {
    scale,
    stacked,
    stackOffsets,
    stackGap,
    dataKey,
    barWidth,
    seriesIndex,
    effectiveGroupGap,
    bandPos,
    rowIndex,
  } = ctx;
  const y = stacked ? bandPos : bandPos + seriesIndex * (barWidth + effectiveGroupGap);
  if (stacked && stackOffsets !== undefined) {
    const offset = stackOffsets.get(rowIndex)?.get(dataKey) ?? 0;
    const from = scale(offset);
    const to = scale(offset + value);
    const gap = offset === 0 ? 0 : Math.min(stackGap, Math.abs(from - to));
    return {
      x: Math.min(from, to) + (value < 0 ? 0 : gap),
      y,
      width: Math.abs(from - to) - gap,
      height: barWidth,
    };
  }
  const valuePos = scale(value);
  const zeroX = scale(0);
  return { x: Math.min(zeroX, valuePos), y, width: Math.abs(valuePos - zeroX), height: barWidth };
}

function computeVerticalRect(value: number, ctx: BarLayoutContext): BarRect {
  const {
    scale,
    stacked,
    stackOffsets,
    stackGap,
    dataKey,
    barWidth,
    seriesIndex,
    effectiveGroupGap,
    bandPos,
    rowIndex,
  } = ctx;
  const x = stacked ? bandPos : bandPos + seriesIndex * (barWidth + effectiveGroupGap);
  if (stacked && stackOffsets !== undefined) {
    const offset = stackOffsets.get(rowIndex)?.get(dataKey) ?? 0;
    const from = scale(offset);
    const to = scale(offset + value);
    const gap = offset === 0 ? 0 : Math.min(stackGap, Math.abs(from - to));
    return {
      x,
      y: Math.min(from, to) + (value < 0 ? gap : 0),
      width: barWidth,
      height: Math.abs(from - to) - gap,
    };
  }
  const valuePos = scale(value);
  const zeroY = scale(0);
  return { x, y: Math.min(valuePos, zeroY), width: barWidth, height: Math.abs(zeroY - valuePos) };
}

function resolveCornerRadius(lineCap: BarLineCap, barWidth: number): number {
  if (typeof lineCap === "number") {
    return lineCap;
  }
  if (lineCap === "round" && barWidth > 0) {
    return Math.min(barWidth / 2, 8);
  }
  return 0;
}

function computeBarGeometry(options: {
  readonly seriesCount: number;
  readonly seriesIndex: number;
  readonly bandWidth: number;
  readonly stacked: boolean;
  readonly stackGap: number;
  readonly lineCap: BarLineCap;
}): { readonly effectiveGroupGap: number; readonly barWidth: number; readonly rx: number } {
  const { seriesCount, seriesIndex, bandWidth, stacked, stackGap, lineCap } = options;
  const effectiveGroupGap =
    seriesCount > 1 ? Math.min(GROUP_GAP, (bandWidth * 0.25) / (seriesCount - 1)) : 0;
  const unstackedWidth =
    seriesCount === 0 ? 0 : (bandWidth - effectiveGroupGap * (seriesCount - 1)) / seriesCount;
  const barWidth = seriesCount === 0 ? 0 : stacked ? bandWidth : unstackedWidth;
  const cornerRadius = resolveCornerRadius(lineCap, barWidth);
  const applyRounding = !stacked || stackGap > 0 || seriesIndex === seriesCount - 1;
  return { effectiveGroupGap, barWidth, rx: applyRounding ? cornerRadius : 0 };
}

interface BarRowItemProps {
  readonly row: Record<string, unknown>;
  readonly rowIndex: number;
  readonly dataKey: string;
  readonly fill: string;
  readonly rx: number;
  readonly animate: boolean;
  readonly isLoaded: boolean;
  readonly innerHeight: number;
  readonly isFaded: boolean;
  readonly staggerDelay: number;
  readonly enterTransition: Transition | undefined;
  readonly revealEpoch: number;
  readonly x: CategoryX;
  readonly layoutBase: Omit<BarLayoutContext, "bandPos" | "rowIndex">;
  readonly actionFor: ((index: number, key: string) => BarAction | undefined) | undefined;
}

function BarRowItem(props: BarRowItemProps): ReactNode {
  const { row, rowIndex, dataKey, fill, rx, animate, isLoaded, isFaded, layoutBase } = props;
  const value = row[dataKey];
  if (typeof value !== "number") {
    return null;
  }
  const layoutCtx: BarLayoutContext = {
    ...layoutBase,
    bandPos: props.x.scale(props.x.key(row)) ?? 0,
    rowIndex,
  };
  const rect = layoutBase.isHorizontal
    ? computeHorizontalRect(value, layoutCtx)
    : computeVerticalRect(value, layoutCtx);

  if (animate && !isLoaded) {
    return (
      <AnimatedBar
        enterTransition={props.enterTransition}
        fill={fill}
        height={rect.height}
        index={rowIndex}
        innerHeight={props.innerHeight}
        isFaded={isFaded}
        isHorizontal={layoutBase.isHorizontal}
        revealEpoch={props.revealEpoch}
        rx={rx}
        ry={rx}
        staggerDelay={props.staggerDelay}
        width={rect.width}
        x={rect.x}
        y={rect.y}
      />
    );
  }

  const action =
    rect.width > 0 && rect.height > 0 && props.actionFor !== undefined
      ? props.actionFor(rowIndex, dataKey)
      : undefined;
  return (
    <rect
      {...barActionProps(action)}
      fill={fill}
      height={rect.height}
      opacity={isFaded ? FADED_OPACITY : 1}
      rx={rx}
      ry={rx}
      style={{ transition: "opacity 0.15s ease-in-out" }}
      width={rect.width}
      x={rect.x}
      y={rect.y}
    />
  );
}

function useBarSeriesLayout(props: BarInnerProps, chart: ReturnType<typeof useChart>) {
  const { dataKey, yAxisId, lineCap = "round", stackGap = 0 } = props;
  const bandWidth = props.x.scale.bandwidth();
  const isHorizontal = chart.orientation === "horizontal";
  const stacked = chart.stacked === true;
  const seriesIndex = useMemo(() => {
    const idx = chart.lines.findIndex((l) => l.dataKey === dataKey);
    return idx >= 0 ? idx : 0;
  }, [chart.lines, dataKey]);
  const valueScale = useYScale(yAxisId ?? chart.lines[seriesIndex]?.yAxisId);
  const { effectiveGroupGap, barWidth, rx } = computeBarGeometry({
    seriesCount: chart.lines.length,
    seriesIndex,
    bandWidth,
    stacked,
    stackGap,
    lineCap,
  });
  const totalAnim = chart.animationDuration > 0 ? chart.animationDuration : 1100;
  const staggerDelay = chart.data.length > 1 ? (totalAnim * 0.4) / 1000 / chart.data.length : 0;
  const layoutBase: Omit<BarLayoutContext, "bandPos" | "rowIndex"> = {
    scale: isHorizontal ? chart.yScale : valueScale,
    isHorizontal,
    stacked,
    stackOffsets: chart.stackOffsets,
    stackGap,
    dataKey,
    barWidth,
    seriesIndex,
    effectiveGroupGap,
  };
  return { layoutBase, rx, staggerDelay };
}

const BarInner = memo(function BarInnerImpl(props: BarInnerProps) {
  const { dataKey, fill = chartCssVars.linePrimary, fills, animate = true, x } = props;
  const actionFor = useContext(BarActions);
  const chart = useChart();
  const uniqueId = useId();
  const fade = useSeriesFade(dataKey);
  const { layoutBase, rx, staggerDelay } = useBarSeriesLayout(props, chart);
  const keys = useMemo(() => distinctKeys(chart.data.map(x.key)), [chart.data, x]);

  return (
    <g className={`bar-series-${uniqueId}`} {...fade}>
      {chart.data.map((row, i) => (
        <BarRowItem
          actionFor={actionFor}
          animate={animate}
          x={x}
          dataKey={dataKey}
          enterTransition={chart.enterTransition}
          fill={fills?.[i] ?? fill}
          innerHeight={chart.innerHeight}
          isFaded={
            chart.hoveredBarIndex !== null &&
            chart.hoveredBarIndex !== undefined &&
            chart.hoveredBarIndex !== i
          }
          isLoaded={chart.isLoaded}
          key={`bar-${dataKey}-${keys[i] ?? ""}`}
          layoutBase={layoutBase}
          revealEpoch={chart.revealEpoch ?? 0}
          row={row}
          rowIndex={i}
          rx={rx}
          staggerDelay={staggerDelay}
        />
      ))}
    </g>
  );
});

export function Bar(props: BarProps): ReactNode {
  const { x } = useChartStable();
  if (x.kind !== "category" || x.scale.bandwidth() <= 0) {
    return null;
  }
  return <BarInner {...props} x={x} />;
}

Bar.displayName = "Bar";
