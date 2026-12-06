"use client";

import type { scaleLinear } from "@visx/scale";
import type { Transition } from "motion/react";
import {
  createContext,
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { ChartPhase } from "./chart-phase.ts";
import type { ReferenceAreaConfig } from "./reference-area-config.ts";
import type { XModel } from "./x-model.ts";
import { DEFAULT_Y_AXIS_ID, type LineConfig } from "./y-axis-scales.ts";
import type { YDomain } from "./y-domain-utils.ts";

export type { LineConfig } from "./y-axis-scales.ts";

type ScaleLinear<Output> = ReturnType<typeof scaleLinear<Output>>;

// CSS variable references for theming
export const chartCssVars = {
  background: "var(--chart-background)",
  foreground: "var(--chart-foreground)",
  foregroundMuted: "var(--chart-foreground-muted)",
  label: "var(--chart-label)",
  linePrimary: "var(--chart-line-primary)",
  lineSecondary: "var(--chart-line-secondary)",
  crosshair: "var(--chart-crosshair)",
  grid: "var(--chart-grid)",
  indicatorColor: "var(--chart-indicator-color)",
  indicatorSecondaryColor: "var(--chart-indicator-secondary-color)",
  markerBackground: "var(--chart-marker-background)",
  markerBorder: "var(--chart-marker-border)",
  markerForeground: "var(--chart-marker-foreground)",
  badgeBackground: "var(--chart-marker-badge-background)",
  badgeForeground: "var(--chart-marker-badge-foreground)",
  tooltipBackground: "var(--chart-tooltip-background)",
};

/** Default scatter series colors from the chart palette (`--chart-1` … `--chart-5`). */
export const defaultScatterColors = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
] as const;

export interface Margin {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const DEFAULT_MARGIN: Margin = { top: 40, right: 40, bottom: 40, left: 40 };

/**
 * The chart's margins, the defaults under what it asks for. The same object while the four values
 * are, so a parent that passes a new object each render doesn't redraw every part of the chart.
 */
export function useMargin(asked: Partial<Margin> | undefined): Margin {
  const { top, right, bottom, left } = { ...DEFAULT_MARGIN, ...asked };
  return useMemo(() => ({ top, right, bottom, left }), [top, right, bottom, left]);
}

export interface TooltipData {
  /** The data point being hovered */
  point: Record<string, unknown>;
  /** Index in the data array */
  index: number;
  /** X position in pixels (relative to chart area) */
  x: number;
  /** Y positions for each line, keyed by dataKey */
  yPositions: Record<string, number>;
  /** X positions for each series (for grouped bars), keyed by dataKey */
  xPositions?: Record<string, number> | undefined;
}

/**
 * Hover state — every field here changes on mouse movement.
 * Lives in its own context so cold consumers (Grid, YAxis, …)
 * can subscribe to the stable slice and skip re-rendering on every hover.
 */
export interface ChartHoverContextValue {
  tooltipData: TooltipData | null;
  setTooltipData: Dispatch<SetStateAction<TooltipData | null>>;
  hoveredBarIndex?: number | null | undefined;
  setHoveredBarIndex?: ((index: number | null) => void) | undefined;
}

export interface ChartContextValue extends ChartHoverContextValue {
  data: Record<string, unknown>[];
  renderData: Record<string, unknown>[];
  /** Where each row sits across the plot (x-model.ts). */
  x: XModel;
  /** Primary (left) y-scale — alias for `yScales[DEFAULT_Y_AXIS_ID]`. */
  yScale: ScaleLinear<number>;
  /** Per-axis y-scales keyed by `yAxisId`. */
  yScales: Record<string, ScaleLinear<number>>;
  width: number;
  height: number;
  innerWidth: number;
  innerHeight: number;
  margin: Margin;
  columnWidth: number;
  containerRef: RefObject<HTMLDivElement | null>;
  lines: LineConfig[];
  /** {@link ReferenceArea} bands — drives y-axis label colors in range. */
  referenceAreas: ReferenceAreaConfig[];
  chartPhase: ChartPhase;
  yDomainTargetByAxis: Record<string, YDomain>;
  isLoaded: boolean;
  animationDuration: number;
  animationEasing?: string | undefined;
  enterTransition?: Transition | undefined;
  revealEpoch?: number | undefined;
  /** Each row's name on the x axis and in the tooltip, in row order. */
  xLabels: string[];
  orientation?: "vertical" | "horizontal" | undefined;
  stacked?: boolean | undefined;
  stackOffsets?: Map<number, Map<string, number>> | undefined;
}

/**
 * Everything but what changes while the pointer moves. `setTooltipData` is a state setter, which
 * never changes, so an overlay can open the tooltip without redrawing on every hover.
 */
export type ChartStableContextValue = Omit<
  ChartContextValue,
  "tooltipData" | "hoveredBarIndex" | "setHoveredBarIndex"
>;

const ChartStableContext = createContext<ChartStableContextValue | null>(null);
const ChartHoverContext = createContext<ChartHoverContextValue | null>(null);

function useScaleSlice(v: ChartContextValue) {
  return useMemo(
    () => ({
      data: v.data,
      renderData: v.renderData,
      x: v.x,
      yScale: v.yScale,
      yScales: v.yScales,
      width: v.width,
      height: v.height,
      innerWidth: v.innerWidth,
      innerHeight: v.innerHeight,
      margin: v.margin,
      columnWidth: v.columnWidth,
      containerRef: v.containerRef,
      lines: v.lines,
      referenceAreas: v.referenceAreas,
    }),
    [
      v.data,
      v.renderData,
      v.x,
      v.yScale,
      v.yScales,
      v.width,
      v.height,
      v.innerWidth,
      v.innerHeight,
      v.margin,
      v.columnWidth,
      v.containerRef,
      v.lines,
      v.referenceAreas,
    ],
  );
}

function useMetaSlice(v: ChartContextValue) {
  return useMemo(
    () => ({
      chartPhase: v.chartPhase,
      yDomainTargetByAxis: v.yDomainTargetByAxis,
      isLoaded: v.isLoaded,
      animationDuration: v.animationDuration,
      animationEasing: v.animationEasing,
      enterTransition: v.enterTransition,
      revealEpoch: v.revealEpoch,
      xLabels: v.xLabels,
      orientation: v.orientation,
      stacked: v.stacked,
      stackOffsets: v.stackOffsets,
      setTooltipData: v.setTooltipData,
    }),
    [
      v.chartPhase,
      v.yDomainTargetByAxis,
      v.isLoaded,
      v.animationDuration,
      v.animationEasing,
      v.enterTransition,
      v.revealEpoch,
      v.xLabels,
      v.orientation,
      v.stacked,
      v.stackOffsets,
      v.setTooltipData,
    ],
  );
}

function useStableSlice(v: ChartContextValue): ChartStableContextValue {
  const scales = useScaleSlice(v);
  const meta = useMetaSlice(v);
  return useMemo<ChartStableContextValue>(() => ({ ...scales, ...meta }), [scales, meta]);
}

export function ChartProvider({
  children,
  value,
}: {
  readonly children: ReactNode;
  readonly value: ChartContextValue;
}): ReactNode {
  const stable = useStableSlice(value);
  const hover = useMemo<ChartHoverContextValue>(
    () => ({
      tooltipData: value.tooltipData,
      setTooltipData: value.setTooltipData,
      hoveredBarIndex: value.hoveredBarIndex,
      setHoveredBarIndex: value.setHoveredBarIndex,
    }),
    [value.tooltipData, value.setTooltipData, value.hoveredBarIndex, value.setHoveredBarIndex],
  );
  return (
    <ChartStableContext.Provider value={stable}>
      <ChartHoverContext.Provider value={hover}>{children}</ChartHoverContext.Provider>
    </ChartStableContext.Provider>
  );
}

/** Resolves a chart's portal container ref into state after mount so render never reads ref.current. */
export function usePortalContainer(
  containerRef: RefObject<HTMLDivElement | null>,
): HTMLDivElement | null {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    setContainer(containerRef.current);
  }, [containerRef]);
  return container;
}

export function useChartStable(): ChartStableContextValue {
  const context = useContext(ChartStableContext);
  if (context === null) {
    throw new Error(
      "useChartStable must be used within a ChartProvider. " +
        "Make sure your component is wrapped in <LineChart>, <AreaChart>, <BarChart>, or <ScatterChart>.",
    );
  }
  return context;
}

/** Y-scale for a series axis (`yAxisId` on Line / Area / YAxis). */
export function useYScale(yAxisId?: string | number): ScaleLinear<number> {
  const { yScales, yScale } = useChartStable();
  const id = yAxisId === undefined || yAxisId === "" ? DEFAULT_Y_AXIS_ID : String(yAxisId);
  return yScales[id] ?? yScale;
}

export function useChartHover(): ChartHoverContextValue {
  const context = useContext(ChartHoverContext);
  if (context === null) {
    throw new Error(
      "useChartHover must be used within a ChartProvider. " +
        "Make sure your component is wrapped in <LineChart>, <AreaChart>, <BarChart>, or <ScatterChart>.",
    );
  }
  return context;
}

export function useChart(): ChartContextValue {
  const stable = useChartStable();
  const hover = useChartHover();
  return { ...stable, ...hover };
}
