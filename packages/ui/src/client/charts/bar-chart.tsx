"use client";

import { localPoint } from "@visx/event";
import { ParentSize } from "@visx/responsive";
import { scaleBand } from "@visx/scale";
import type { Transition } from "motion/react";
import {
  memo,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import { DEFAULT_ANIMATION_EASING } from "./animation.ts";
import { BAR_GAP } from "./band-slots.ts";
import { BarActions, moveBarFocus } from "./bar-actions.ts";
import { buildStackOffsets, computeBarValueScales } from "./bar-value-scales.ts";
import { resolveDateFormat } from "./chart-formatters.ts";
import { forEachChartChild, partitionChartChildren } from "./chart-child-passthrough.ts";
import {
  ChartProvider,
  type LineConfig,
  type Margin,
  type TooltipData,
  useMargin,
} from "./chart-context.tsx";
import { type ChartPhase, DEFAULT_CHART_LIFECYCLE } from "./chart-phase.ts";
import { ChartSvgFrame } from "./chart-svg-frame.tsx";
import { FixedDomains } from "./fixed-domains.tsx";
import { extractReferenceAreaConfigs } from "./reference-area-config.ts";
import { useChartPhaseOrchestrator } from "./use-chart-phase-orchestrator.ts";
import { useScheduledTooltip } from "./use-scheduled-tooltip.ts";
import { getPrimaryYScale, normalizeYAxisId } from "./y-axis-scales.ts";
import { categoryX } from "./x-model.ts";

type BarOrientation = "vertical" | "horizontal";

export interface BarChartProps {
  readonly domainLines?: LineConfig[] | undefined;
  readonly data: Record<string, unknown>[];
  readonly xDataKey?: string | undefined;
  readonly margin?: Partial<Margin> | undefined;
  readonly animationDuration?: number | undefined;
  readonly animationEasing?: string | undefined;
  readonly enterTransition?: Transition | undefined;
  readonly revealSignature?: string | undefined;
  readonly aspectRatio?: string | undefined;
  readonly className?: string | undefined;
  readonly orientation?: BarOrientation | undefined;
  readonly stacked?: boolean | undefined;
  readonly stackGap?: number | undefined;
  readonly children?: ReactNode | undefined;
  readonly onPhaseChange?: ((phase: ChartPhase) => void) | undefined;
  /**
   * The left margin for a chart this wide, measured with the box's font: room for a horizontal
   * chart's category names. It wins over `margin.left`.
   */
  readonly leftOf?: ((width: number, box: HTMLDivElement | null) => number) | undefined;
}

interface ChartCoreProps {
  readonly props: BarChartProps;
  readonly width: number;
  readonly height: number;
  readonly margin: Margin;
  readonly containerRef: RefObject<HTMLDivElement | null>;
}

function useBarAccessors(data: readonly Record<string, unknown>[], xDataKey: string) {
  const dateFormat = useMemo(() => resolveDateFormat(data, xDataKey), [data, xDataKey]);
  const categoryAccessor = useCallback(
    (d: Record<string, unknown>): string => {
      const value = d[xDataKey];
      if (value instanceof Date) {
        return dateFormat.format(value);
      }
      return typeof value === "string" || typeof value === "number" ? String(value) : "";
    },
    [xDataKey, dateFormat],
  );
  return categoryAccessor;
}

function useBarCategoryScale(options: {
  readonly data: readonly Record<string, unknown>[];
  readonly categoryAccessor: (d: Record<string, unknown>) => string;
  readonly isHorizontal: boolean;
  readonly innerWidth: number;
  readonly innerHeight: number;
}) {
  const { data, categoryAccessor, isHorizontal, innerWidth, innerHeight } = options;
  const x = useMemo(
    () =>
      categoryX(
        scaleBand<string>({
          range: isHorizontal ? [0, innerHeight] : [0, innerWidth],
          domain: data.map(categoryAccessor),
          padding: BAR_GAP,
        }),
        categoryAccessor,
      ),
    [categoryAccessor, data, innerHeight, innerWidth, isHorizontal],
  );
  const xLabels = useMemo(() => data.map(categoryAccessor), [data, categoryAccessor]);
  return { x, xLabels };
}

function useBarValueScales(options: {
  readonly props: BarChartProps;
  readonly lines: readonly LineConfig[];
  readonly innerWidth: number;
  readonly innerHeight: number;
  readonly isHorizontal: boolean;
  readonly fixed: Readonly<Record<string, [number, number]>>;
}) {
  const { props, lines, innerWidth, innerHeight, isHorizontal, fixed } = options;
  const stacked = props.stacked === true;
  const { valueScale, yScales } = useMemo(
    () =>
      computeBarValueScales({
        data: props.data,
        series: props.domainLines ?? lines,
        children: props.children,
        innerWidth,
        innerHeight,
        isHorizontal,
        stacked,
        fixed,
      }),
    [
      props.children,
      props.data,
      props.domainLines,
      fixed,
      innerHeight,
      innerWidth,
      isHorizontal,
      lines,
      stacked,
    ],
  );
  const stackOffsets = useMemo(
    () => buildStackOffsets(props.data, lines, stacked),
    [props.data, lines, stacked],
  );
  return {
    valueScale,
    yScales,
    primaryYScale: getPrimaryYScale(yScales, valueScale),
    stackOffsets,
  };
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function extractBarConfigs(children: ReactNode): LineConfig[] {
  const configs: LineConfig[] = [];
  forEachChartChild(children, (child) => {
    if (typeof child.props !== "object" || child.props === null) {
      return;
    }
    const props: Record<string, unknown> = Object.fromEntries(Object.entries(child.props));
    const dataKey = nonEmptyString(props["dataKey"]);
    if (dataKey === undefined) {
      return;
    }
    const axis = props["yAxisId"];
    configs.push({
      dataKey,
      stroke:
        nonEmptyString(props["stroke"]) ??
        nonEmptyString(props["fill"]) ??
        "var(--chart-line-primary)",
      strokeWidth: 0,
      yAxisId: typeof axis === "string" || typeof axis === "number" ? axis : undefined,
    });
  });
  return configs;
}

function useBarScales(
  props: BarChartProps,
  innerWidth: number,
  innerHeight: number,
  fixed: Readonly<Record<string, [number, number]>>,
) {
  const { data, xDataKey = "name", orientation = "vertical", children } = props;
  const isHorizontal = orientation === "horizontal";
  const lines = useMemo(() => extractBarConfigs(children), [children]);
  const categoryAccessor = useBarAccessors(data, xDataKey);
  const { x, xLabels } = useBarCategoryScale({
    data,
    categoryAccessor,
    isHorizontal,
    innerWidth,
    innerHeight,
  });
  const values = useBarValueScales({ props, lines, innerWidth, innerHeight, isHorizontal, fixed });
  return { ...values, isHorizontal, lines, x, xLabels };
}

function barSvgProps(hasActions: boolean) {
  if (!hasActions) {
    return { className: "overflow-visible" };
  }
  return {
    "aria-hidden": undefined,
    "aria-label": "Bar chart. Use arrow keys to select a bar.",
    className: "overflow-visible",
    onKeyDown: moveBarFocus,
    role: "group",
    tabIndex: 0,
  };
}

function computeBarTooltipPositions(
  d: Record<string, unknown>,
  clampedIndex: number,
  barPos: number,
  scales: ReturnType<typeof useBarScales>,
): { readonly xPositions: Record<string, number>; readonly yPositions: Record<string, number> } {
  const { lines, x, isHorizontal, stackOffsets, yScales, valueScale, primaryYScale } = scales;
  const stacked = stackOffsets !== undefined;
  const fallbackScale = isHorizontal ? valueScale : primaryYScale;
  const bandWidth = x.scale.bandwidth();
  const yPositions: Record<string, number> = {};
  const xPositions: Record<string, number> = {};
  const seriesCount = lines.length;
  const groupGap = seriesCount > 1 ? 4 : 0;
  const itemSize =
    seriesCount > 0 ? (bandWidth - groupGap * (seriesCount - 1)) / seriesCount : bandWidth;
  const offsets = stackOffsets?.get(clampedIndex);

  lines.forEach((line, idx) => {
    const value = d[line.dataKey];
    if (typeof value !== "number") {
      return;
    }
    const axisScale = yScales[normalizeYAxisId(line.yAxisId)] ?? fallbackScale;
    const scaled = axisScale(stacked ? (offsets?.get(line.dataKey) ?? 0) + value : value);
    const slotCenter = barPos + idx * (itemSize + groupGap) + itemSize / 2;
    if (isHorizontal) {
      xPositions[line.dataKey] = scaled;
      yPositions[line.dataKey] = stacked ? barPos + bandWidth / 2 : slotCenter;
    } else {
      yPositions[line.dataKey] = scaled;
      if (!stacked) {
        xPositions[line.dataKey] = slotCenter;
      }
    }
  });
  return { xPositions, yPositions };
}

function computeBarTooltip(
  pos: number,
  columnWidth: number,
  data: readonly Record<string, unknown>[],
  scales: ReturnType<typeof useBarScales>,
): TooltipData | null {
  const { x, isHorizontal } = scales;
  const clampedIndex = Math.max(0, Math.min(data.length - 1, Math.floor(pos / columnWidth)));
  const d = data[clampedIndex];
  if (d === undefined) {
    return null;
  }
  const barPos = x.scale(x.key(d)) ?? 0;
  const { xPositions, yPositions } = computeBarTooltipPositions(d, clampedIndex, barPos, scales);
  const tooltipX = isHorizontal ? Math.max(...Object.values(xPositions), 0) : x.at(d);
  return {
    point: d,
    index: clampedIndex,
    x: tooltipX,
    yPositions,
    xPositions: Object.keys(xPositions).length > 0 ? xPositions : undefined,
  };
}

function useBarHoverHandler(options: {
  readonly scales: ReturnType<typeof useBarScales>;
  readonly data: readonly Record<string, unknown>[];
  readonly columnWidth: number;
  readonly margin: Margin;
  readonly scheduleTooltip: (data: TooltipData) => void;
}) {
  const { scales, data, columnWidth, margin, scheduleTooltip } = options;
  return useCallback(
    (event: MouseEvent<SVGGElement>) => {
      const point = localPoint(event);
      if (point === null) {
        return;
      }
      const pos = scales.isHorizontal ? point.y - margin.top : point.x - margin.left;
      const next = computeBarTooltip(pos, columnWidth, data, scales);
      if (next !== null) {
        scheduleTooltip(next);
      }
    },
    [columnWidth, data, margin.left, margin.top, scales, scheduleTooltip],
  );
}

function buildBarContextValue(options: {
  readonly core: ChartCoreProps;
  readonly scales: ReturnType<typeof useBarScales>;
  readonly innerWidth: number;
  readonly innerHeight: number;
  readonly columnWidth: number;
  readonly tooltipData: TooltipData | null;
  readonly setTooltipData: ReturnType<typeof useScheduledTooltip<TooltipData>>["setTooltipData"];
  readonly referenceAreas: ReturnType<typeof extractReferenceAreaConfigs>;
  readonly isLoaded: boolean;
  readonly revealEpoch: number;
}) {
  const {
    core,
    scales,
    innerWidth,
    innerHeight,
    columnWidth,
    tooltipData,
    setTooltipData,
    referenceAreas,
    isLoaded,
    revealEpoch,
  } = options;
  const { props, width, height, margin, containerRef } = core;
  return {
    ...DEFAULT_CHART_LIFECYCLE,
    data: props.data,
    renderData: props.data,
    x: scales.x,
    yScale: scales.isHorizontal ? scales.valueScale : scales.primaryYScale,
    yScales: scales.yScales,
    width,
    height,
    innerWidth,
    innerHeight,
    margin,
    columnWidth,
    tooltipData,
    setTooltipData,
    containerRef,
    lines: scales.lines,
    referenceAreas,
    isLoaded,
    animationDuration: props.animationDuration ?? 1100,
    animationEasing: props.animationEasing ?? DEFAULT_ANIMATION_EASING,
    enterTransition: props.enterTransition,
    revealEpoch,
    xLabels: scales.xLabels,
    hoveredBarIndex: tooltipData?.index ?? null,
    orientation: props.orientation ?? "vertical",
    stacked: props.stacked === true,
    stackOffsets: scales.stackOffsets,
  };
}

function barPlotGroupProps(
  isLoaded: boolean,
  clearTooltip: () => void,
  handleMouseMove: (event: MouseEvent<SVGGElement>) => void,
) {
  return {
    onMouseLeave: isLoaded ? clearTooltip : undefined,
    onMouseMove: isLoaded ? handleMouseMove : undefined,
    style: { cursor: isLoaded ? "crosshair" : "default" },
  };
}

const ChartCore = memo(function ChartCoreImpl(core: ChartCoreProps) {
  const { props, width, height, margin } = core;
  const { data, animationDuration = 1100, children } = props;
  const fixed = useContext(FixedDomains);
  const actions = useContext(BarActions);
  const { tooltipData, setTooltipData, scheduleTooltip, clearTooltip } =
    useScheduledTooltip<TooltipData>();
  const innerWidth = Math.max(0, width - margin.left - margin.right);
  const innerHeight = Math.max(0, height - margin.top - margin.bottom);
  const scales = useBarScales(props, innerWidth, innerHeight, fixed);
  const columnWidth =
    data.length < 1 ? 0 : (scales.isHorizontal ? innerHeight : innerWidth) / data.length;
  const staggerMs = data.length > 1 ? animationDuration * 0.4 : 0;
  const { chartPhase, revealEpoch, isLoaded } = useChartPhaseOrchestrator({
    animationDuration: animationDuration + staggerMs,
    revealSignature: props.revealSignature ?? "",
  });
  useEffect(() => {
    props.onPhaseChange?.(chartPhase);
  }, [chartPhase, props]);

  const handleMouseMove = useBarHoverHandler({
    scales,
    data,
    columnWidth,
    margin,
    scheduleTooltip,
  });
  const referenceAreas = useMemo(() => extractReferenceAreaConfigs(children), [children]);
  const contextValue = buildBarContextValue({
    core,
    scales,
    innerWidth,
    innerHeight,
    columnWidth,
    tooltipData,
    setTooltipData,
    referenceAreas,
    isLoaded,
    revealEpoch,
  });

  return (
    <ChartProvider value={contextValue}>
      <ChartSvgFrame
        hasFixedDomains={Object.keys(fixed).length > 0}
        height={height}
        innerHeight={innerHeight}
        innerWidth={innerWidth}
        layers={partitionChartChildren(children)}
        margin={margin}
        plotGroupProps={barPlotGroupProps(isLoaded, clearTooltip, handleMouseMove)}
        svgProps={barSvgProps(actions !== undefined)}
        width={width}
      />
    </ChartProvider>
  );
});

export function BarChart(props: BarChartProps): ReactNode {
  const { aspectRatio = "2 / 1", className = "" } = props;
  const containerRef = useRef<HTMLDivElement>(null);

  return (
    <div
      className={cn("relative w-full overflow-visible", className)}
      ref={containerRef}
      style={{ aspectRatio }}
    >
      <ParentSize debounceTime={10}>
        {({ width, height, ref }) =>
          width < 10 || height < 10 ? null : (
            <SizedBarChart
              box={ref}
              containerRef={containerRef}
              height={height}
              props={props}
              width={width}
            />
          )
        }
      </ParentSize>
    </div>
  );
}

/** The chart once its box is measured, with the margins its width gives it. */
function SizedBarChart({
  box,
  ...core
}: Omit<ChartCoreProps, "margin"> & { readonly box: HTMLDivElement | null }): ReactNode {
  const { leftOf, margin: asked } = core.props;
  const { width } = core;
  const left = useMemo(() => leftOf?.(width, box), [leftOf, width, box]);
  const margin = useMargin(left === undefined ? asked : { ...asked, left });
  return <ChartCore {...core} margin={margin} />;
}

BarChart.displayName = "BarChart";
