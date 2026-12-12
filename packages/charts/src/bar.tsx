"use client";

import type { scaleLinear } from "@visx/scale";
import type { Transition } from "motion/react";
import { motion } from "motion/react";
import { memo, type ReactNode, useContext, useId, useLayoutEffect, useMemo, useRef } from "react";
import { DEFAULT_CHART_ENTER_TRANSITION } from "./animation.ts";
import { type BarAction, BarActions, barActionProps } from "./bar-actions.ts";
import { chartCssVars, useChartHover, useChartStable, useYScale } from "./chart-context.tsx";
import { useSeriesFade } from "./series-fade.tsx";
import { distinctKeys, type CategoryX } from "./x-model.ts";

type ScaleLinear = ReturnType<typeof scaleLinear<number>>;

type BarLineCap = "round" | "butt" | number;
/** Fading the fill lets the browser paint all bars together, even during a transition. */
const FADE = { transition: "fill-opacity 0.15s ease-in-out" };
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

type Entrance =
  | { readonly transition: Transition }
  | { readonly animationDuration: string; readonly animationTimingFunction: string };

/** Dipper uses a cubic Bézier tween. Leave other transitions and older browsers to Motion. */
function entranceFor(transition: Transition = DEFAULT_CHART_ENTER_TRANSITION): Entrance {
  const { type, duration, ease } = transition;
  if (
    type === "tween" &&
    typeof duration === "number" &&
    Array.isArray(ease) &&
    ease.length === 4 &&
    ease.every((point) => typeof point === "number") &&
    Object.keys(transition).length === 3 &&
    typeof CSS !== "undefined" &&
    CSS.supports("y", "1px")
  ) {
    return {
      animationDuration: `${String(duration * 1000)}ms`,
      animationTimingFunction: `cubic-bezier(${ease.join(",")})`,
    };
  }
  return { transition };
}

interface AnimatedBarProps extends BarRect {
  readonly fill: string;
  readonly rx: number;
  readonly ry: number;
  readonly index: number;
  readonly innerHeight: number;
  readonly staggerDelay: number;
  readonly entrance: Entrance;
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
  innerHeight,
  staggerDelay,
  entrance,
  revealEpoch,
  isHorizontal,
}: AnimatedBarProps): ReactNode {
  const delay = index * staggerDelay;
  const key = `grow-${String(index)}-${String(revealEpoch)}`;
  const initial = isHorizontal
    ? { width: 0, height, x: 0, y }
    : { width, height: 0, x, y: innerHeight };
  if (!("transition" in entrance)) {
    const style = {
      ...entrance,
      animationDelay: `${String(delay * 1000)}ms`,
      "--bar-height": `${String(height)}px`,
      "--bar-width": `${String(width)}px`,
      "--bar-y": `${String(y)}px`,
    };
    return (
      <rect
        {...initial}
        className="animate-bar-in"
        fill={fill}
        key={key}
        rx={rx}
        ry={ry}
        style={style}
      />
    );
  }

  return (
    <g data-bar-index={index} style={FADE}>
      <motion.rect
        animate={{ width, height, x: initial.x, y }}
        fill={fill}
        initial={initial}
        key={key}
        rx={rx}
        ry={ry}
        transition={{ ...entrance.transition, delay }}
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
  readonly staggerDelay: number;
  readonly entrance: Entrance;
  readonly revealEpoch: number;
  readonly x: CategoryX;
  readonly layoutBase: Omit<BarLayoutContext, "bandPos" | "rowIndex">;
  readonly actionFor: ((index: number, key: string) => BarAction | undefined) | undefined;
}

function BarRowItem(props: BarRowItemProps): ReactNode {
  const { row, rowIndex, dataKey, fill, rx, animate, isLoaded, layoutBase } = props;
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
        entrance={props.entrance}
        fill={fill}
        height={rect.height}
        index={rowIndex}
        innerHeight={props.innerHeight}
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
      data-bar-index={rowIndex}
      fill={fill}
      height={rect.height}
      rx={rx}
      ry={rx}
      style={FADE}
      width={rect.width}
      x={rect.x}
      y={rect.y}
    />
  );
}

function useBarSeriesLayout(props: BarInnerProps, chart: ReturnType<typeof useChartStable>) {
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

/** Only this group follows the pointer. Moving between bands leaves the marks and actions alone. */
function BarSeries({
  dataKey,
  children,
}: {
  readonly dataKey: string;
  readonly children: ReactNode;
}) {
  const uniqueId = useId();
  const group = useRef<SVGGElement>(null);
  const fade = useSeriesFade(dataKey);
  const { hoveredBarIndex: index } = useChartHover();
  const hovering = index !== null && index !== undefined;
  useLayoutEffect(() => {
    if (!hovering) {
      return undefined;
    }
    // Some rows have no value in this series, so the mark's position can differ from its index.
    const mark = group.current?.querySelector(`[data-bar-index="${String(index)}"]`);
    // All other bars inherit the group's dimmed fill.
    mark?.setAttribute("fill-opacity", "1");
    return () => {
      mark?.removeAttribute("fill-opacity");
    };
  }, [index, hovering, children]);
  return (
    <g ref={group} className={`bar-series-${uniqueId}`} fillOpacity={hovering ? 0.3 : 1} {...fade}>
      {children}
    </g>
  );
}

const BarInner = memo(function BarInnerImpl(props: BarInnerProps) {
  const { dataKey, fill = chartCssVars.linePrimary, fills, animate = true, x } = props;
  const actionFor = useContext(BarActions);
  const chart = useChartStable();
  const entrance = useMemo(() => entranceFor(chart.enterTransition), [chart.enterTransition]);
  const { layoutBase, rx, staggerDelay } = useBarSeriesLayout(props, chart);
  const keys = useMemo(() => distinctKeys(chart.data.map(x.key)), [chart.data, x]);

  return (
    <BarSeries dataKey={dataKey}>
      {chart.data.map((row, i) => (
        <BarRowItem
          actionFor={actionFor}
          animate={animate}
          x={x}
          dataKey={dataKey}
          entrance={entrance}
          fill={fills?.[i] ?? fill}
          innerHeight={chart.innerHeight}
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
    </BarSeries>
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
