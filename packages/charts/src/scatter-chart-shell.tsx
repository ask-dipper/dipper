"use client";

import { scaleLinear, scaleLog } from "@visx/scale";
import type { Transition } from "motion/react";
import { type ReactNode, useContext, useEffect, useMemo } from "react";
import { DEFAULT_ANIMATION_EASING } from "./animation.ts";
import { partitionChartChildren } from "./chart-child-passthrough.ts";
import {
  type ChartContextValue,
  ChartProvider,
  type LineConfig,
  type Margin,
} from "./chart-context.tsx";
import { type ChartPhase, DEFAULT_CHART_LIFECYCLE } from "./chart-phase.ts";
import { ChartSvgFrame } from "./chart-svg-frame.tsx";
import { FixedDomains, LogAxes, type LogAxesValue } from "./fixed-domains.tsx";
import { extractReferenceAreaConfigs } from "./reference-area-config.ts";
import { useChartInteraction } from "./use-chart-interaction.ts";
import { useChartPhaseOrchestrator } from "./use-chart-phase-orchestrator.ts";
import { buildYScalesForLines, getPrimaryYScale } from "./y-axis-scales.ts";
import { includeReferenceAreas, type YDomain } from "./y-domain-utils.ts";
import { numberOf, numberX, type NumberX } from "./x-model.ts";

export interface ScatterChartInnerProps {
  readonly width: number;
  readonly height: number;
  readonly data: Record<string, unknown>[];
  readonly xDataKey: string;
  readonly xLabelKey?: string | undefined;
  readonly margin: Margin;
  readonly animationDuration: number;
  readonly animationEasing?: string | undefined;
  readonly enterTransition?: Transition | undefined;
  readonly revealSignature?: string | undefined;
  readonly children: ReactNode;
  readonly containerRef: React.RefObject<HTMLDivElement | null>;
  readonly lines: LineConfig[];
  /** The series the y axis is fitted to, when not the ones drawn: a plot that leaves some out. */
  readonly domainLines?: LineConfig[] | undefined;
  readonly onPhaseChange?: ((phase: ChartPhase) => void) | undefined;
}

function numericYDomain(
  data: readonly Record<string, unknown>[],
  dataKeys: readonly string[],
): YDomain {
  const values = data.flatMap((d) =>
    dataKeys.map((key) => d[key]).filter((v): v is number => typeof v === "number"),
  );
  const low = values.length > 0 ? Math.min(...values) : 0;
  const high = values.length > 0 ? Math.max(...values) : 100;
  const spanPad = (high - low) * 0.05;
  const fallbackPad = Math.abs(high) * 0.05;
  const pad = spanPad !== 0 ? spanPad : fallbackPad !== 0 ? fallbackPad : 1;
  return [low - pad, high + pad];
}

function domainPair(values: readonly number[]): YDomain {
  return [values[0] ?? 0, values[1] ?? 100];
}

/** How the plot's axes are set from outside: their fixed ends, and which are logarithmic. */
interface AxisSettings {
  readonly fixed: Readonly<Record<string, [number, number]>>;
  readonly log: LogAxesValue;
}

/** The plot's x: linear or logarithmic, with room at each end for a point's radius. */
function useScatterX(
  { data, lines, xDataKey }: Pick<ScatterChartInnerProps, "data" | "lines" | "xDataKey">,
  innerWidth: number,
  { fixed, log }: AxisSettings,
): NumberX {
  const xRangePadding = lines.length === 0 ? 12 : Math.max(...lines.map((l) => l.strokeWidth)) + 10;
  return useMemo(() => {
    const value = (row: Record<string, unknown>): number => numberOf(row[xDataKey]);
    const values = data.map(value);
    const bounds = [Math.min(...values), Math.max(...values)];
    const config = {
      range: [xRangePadding, Math.max(xRangePadding, innerWidth - xRangePadding)],
      domain: fixed["x"] ?? bounds,
      // A logarithmic x runs from its smallest point to its largest: rounded out to powers of
      // ten, it could be mostly empty.
      nice: fixed["x"] === undefined && !log.x,
    };
    return numberX(log.x ? scaleLog<number>(config) : scaleLinear<number>(config), value, log.x);
  }, [data, fixed, innerWidth, log.x, xDataKey, xRangePadding]);
}

type ScaleProps = Pick<
  ScatterChartInnerProps,
  "children" | "data" | "domainLines" | "lines" | "xDataKey" | "xLabelKey"
>;

function useScatterScales(
  props: ScaleProps,
  innerWidth: number,
  innerHeight: number,
  axes: AxisSettings,
) {
  const { children, data, domainLines: lines = props.lines, xLabelKey = "" } = props;
  const { fixed, log } = axes;
  const x = useScatterX(props, innerWidth, axes);

  const referenceAreas = useMemo(() => extractReferenceAreaConfigs(children), [children]);
  const yScales = useMemo(() => {
    const scales = buildYScalesForLines({
      lines,
      data,
      innerHeight,
      resolveDomain: (dataKeys) => numericYDomain(data, dataKeys),
    });
    const domains = includeReferenceAreas(
      Object.fromEntries(
        Object.entries(scales).map(([axis, scale]) => [axis, domainPair(scale.domain())]),
      ),
      referenceAreas,
    );
    const fixedY = fixed["y"];
    if (log.y && fixedY !== undefined) {
      return Object.fromEntries(
        Object.entries(scales).map(([axis, scale]) => [
          axis,
          scaleLog<number>({ range: scale.range(), domain: fixedY }),
        ]),
      );
    }
    return Object.fromEntries(
      Object.entries(scales).map(([axis, scale]) => [
        axis,
        fixedY !== undefined
          ? scale.copy().domain(fixedY)
          : scale
              .copy()
              .domain(domains[axis] ?? scale.domain())
              .nice(),
      ]),
    );
  }, [data, fixed, innerHeight, lines, log.y, referenceAreas]);

  const yScale = getPrimaryYScale(
    yScales,
    scaleLinear<number>({ range: [innerHeight, 0], domain: [0, 100] }),
  );
  const xLabels = useMemo(
    () =>
      data.map((d) => {
        const label = d[xLabelKey];
        return typeof label === "string" ? label : "";
      }),
    [data, xLabelKey],
  );
  return { x, referenceAreas, yScales, yScale, xLabels };
}

function buildScatterContext(
  props: ScatterChartInnerProps,
  scales: ReturnType<typeof useScatterScales>,
  interaction: Pick<ReturnType<typeof useChartInteraction>, "tooltipData" | "setTooltipData">,
  lifecycle: { readonly isLoaded: boolean; readonly revealEpoch: number },
): ChartContextValue {
  const { width, height, data, margin, animationDuration, lines } = props;
  const innerWidth = width - margin.left - margin.right;
  const innerHeight = height - margin.top - margin.bottom;
  return {
    ...DEFAULT_CHART_LIFECYCLE,
    ...scales,
    ...interaction,
    ...lifecycle,
    data,
    renderData: data,
    width,
    height,
    innerWidth,
    innerHeight,
    margin,
    columnWidth: data.length < 2 ? 0 : innerWidth / (data.length - 1),
    containerRef: props.containerRef,
    lines,
    animationDuration,
    animationEasing: props.animationEasing ?? DEFAULT_ANIMATION_EASING,
    enterTransition: props.enterTransition,
  };
}

export function ScatterChartInner(props: ScatterChartInnerProps): ReactNode {
  const {
    width,
    height,
    data,
    margin,
    animationDuration,
    revealSignature = "",
    children,
    lines,
  } = props;
  const fixed = useContext(FixedDomains);
  const log = useContext(LogAxes);
  const innerWidth = width - margin.left - margin.right;
  const innerHeight = height - margin.top - margin.bottom;

  const { chartPhase, revealEpoch, isLoaded } = useChartPhaseOrchestrator({
    animationDuration,
    revealSignature,
  });
  useEffect(() => {
    props.onPhaseChange?.(chartPhase);
  }, [chartPhase, props]);

  const scales = useScatterScales(props, innerWidth, innerHeight, { fixed, log });
  const { tooltipData, setTooltipData, interactionHandlers, interactionStyle } =
    useChartInteraction({
      x: scales.x,
      yScale: scales.yScale,
      yScales: scales.yScales,
      data,
      lines,
      margin,
      canInteract: isLoaded,
      mode: "scatter",
    });

  if (width < 10 || height < 10) {
    return null;
  }

  return (
    <ChartProvider
      value={buildScatterContext(
        props,
        scales,
        { tooltipData, setTooltipData },
        { isLoaded, revealEpoch },
      )}
    >
      <ChartSvgFrame
        hasFixedDomains={Object.keys(fixed).length > 0}
        height={height}
        innerHeight={innerHeight}
        innerWidth={innerWidth}
        layers={partitionChartChildren(children)}
        margin={margin}
        plotGroupProps={{ ...interactionHandlers, style: interactionStyle }}
        svgProps={{ className: "overflow-visible" }}
        width={width}
      />
    </ChartProvider>
  );
}
