"use client";

import { scaleLinear } from "@visx/scale";
import type { Transition } from "motion/react";
import { memo, type ReactNode, useContext, useEffect, useId, useMemo } from "react";
import { DEFAULT_ANIMATION_EASING, DEFAULT_CHART_ENTER_TRANSITION } from "./animation.ts";
import { partitionChartChildren } from "./chart-child-passthrough.ts";
import { ChartProvider, type LineConfig, type Margin } from "./chart-context.tsx";
import { dateBucketFormatter, shortDateFmt } from "./chart-formatters.ts";
import { type ChartPhase, isChartInteractionPhase } from "./chart-phase.ts";
import { ChartRevealClip } from "./chart-reveal-clip.tsx";
import { ChartSvgFrame } from "./chart-svg-frame.tsx";
import { FixedDomains } from "./fixed-domains.tsx";
import { extractReferenceAreaConfigs } from "./reference-area-config.ts";
import { useChartInteraction } from "./use-chart-interaction.ts";
import { useChartPhaseOrchestrator } from "./use-chart-phase-orchestrator.ts";
import { buildYScalesFromDomains, getPrimaryYScale } from "./y-axis-scales.ts";
import { computeYDomainsByAxis, includeReferenceAreas } from "./y-domain-utils.ts";
import {
  bands,
  bucketTimeX,
  categoryX,
  dateOf,
  numberOf,
  spanNumberX,
  type XKind,
  type XModel,
} from "./x-model.ts";

function collectNumericExtents(
  data: readonly Record<string, unknown>[],
  dataKeys: readonly string[],
): { minValue: number; maxValue: number } {
  let minValue = Number.POSITIVE_INFINITY;
  let maxValue = Number.NEGATIVE_INFINITY;
  for (const d of data) {
    for (const key of dataKeys) {
      const value = d[key];
      if (typeof value === "number") {
        if (value < minValue) {
          minValue = value;
        }
        if (value > maxValue) {
          maxValue = value;
        }
      }
    }
  }
  return minValue === Number.POSITIVE_INFINITY
    ? { minValue: 0, maxValue: 100 }
    : { minValue, maxValue };
}

function resolveTimeSeriesYDomain(
  data: readonly Record<string, unknown>[],
  dataKeys: readonly string[],
): [number, number] {
  const { minValue, maxValue } = collectNumericExtents(data, dataKeys);
  if (minValue >= 0) {
    return [0, maxValue <= 0 ? 100 : maxValue * 1.1];
  }
  const span = (maxValue - minValue) * 0.05;
  const padding = span === 0 ? 1 : span;
  return [minValue - padding, maxValue + padding];
}

/** The chart's x, by its kind. A category x gives each row its own band, by its place in order. */
function buildX(
  data: readonly Record<string, unknown>[],
  xKind: XKind,
  xDataKey: string,
  innerWidth: number,
): XModel {
  if (xKind === "category") {
    const keys = new Map(data.map((row, index) => [row, String(index)]));
    return categoryX(bands([...keys.values()], innerWidth), (row) => keys.get(row) ?? "");
  }
  if (xKind === "number") {
    return spanNumberX(data, (row) => numberOf(row[xDataKey]), [0, innerWidth]);
  }
  return bucketTimeX(data, (row) => dateOf(row[xDataKey]), innerWidth);
}

/** Each row's name: its `xLabelKey` field, or else its date or number written out. */
function buildXLabels(
  data: readonly Record<string, unknown>[],
  x: XModel,
  xLabelKey: string | undefined,
): string[] {
  if (xLabelKey !== undefined && xLabelKey !== "") {
    return data.map((d) => {
      const raw = d[xLabelKey];
      return typeof raw === "string" || typeof raw === "number" ? String(raw) : "";
    });
  }
  if (x.kind === "time") {
    const dates = data.map(x.value);
    const format = dateBucketFormatter(dates) ?? ((date: Date) => shortDateFmt.format(date));
    return dates.map(format);
  }
  return data.map((row) => (x.kind === "number" ? String(x.value(row)) : x.key(row)));
}

export interface TimeSeriesChartInnerProps {
  readonly width: number;
  readonly height: number;
  readonly data: Record<string, unknown>[];
  readonly xDataKey: string;
  readonly xLabelKey?: string | undefined;
  readonly xKind?: XKind | undefined;
  readonly margin: Margin;
  readonly animationDuration: number;
  readonly animationEasing?: string | undefined;
  readonly enterTransition?: Transition | undefined;
  readonly revealSignature?: string | undefined;
  readonly children: ReactNode;
  readonly containerRef: React.RefObject<HTMLDivElement | null>;
  readonly lines: LineConfig[];
  readonly domainLines?: LineConfig[] | undefined;
  readonly clipPathId: string;
  readonly onPhaseChange?: ((phase: ChartPhase) => void) | undefined;
}

export function TimeSeriesChartInner(props: TimeSeriesChartInnerProps): ReactNode {
  const { width, height, margin } = props;
  if (
    width < 10 ||
    height < 10 ||
    width <= margin.left + margin.right ||
    height <= margin.top + margin.bottom
  ) {
    return null;
  }
  return <TimeSeriesChartCore {...props} />;
}

function useTimeSeriesScales(
  props: Pick<
    TimeSeriesChartInnerProps,
    "children" | "data" | "domainLines" | "lines" | "xDataKey" | "xKind" | "xLabelKey"
  >,
  innerWidth: number,
  innerHeight: number,
  fixed: Readonly<Record<string, [number, number]>>,
) {
  const { children, data, domainLines, lines, xDataKey, xKind = "time", xLabelKey } = props;
  const x = useMemo(
    () => buildX(data, xKind, xDataKey, innerWidth),
    [data, innerWidth, xDataKey, xKind],
  );
  const yDomainTargetByAxis = useMemo(() => {
    const base = computeYDomainsByAxis({
      lines: domainLines ?? lines,
      resolveDomain: (dataKeys) => resolveTimeSeriesYDomain(data, dataKeys),
    });
    return includeReferenceAreas(base, extractReferenceAreaConfigs(children));
  }, [children, data, domainLines, lines]);
  const yScales = useMemo(
    () =>
      buildYScalesFromDomains({
        domainsByAxis: { ...yDomainTargetByAxis, ...fixed },
        innerHeight,
        lines: domainLines ?? lines,
      }),
    [domainLines, fixed, innerHeight, lines, yDomainTargetByAxis],
  );
  const yScale = getPrimaryYScale(
    yScales,
    scaleLinear({ range: [innerHeight, 0], domain: [0, 100], nice: true }),
  );
  const xLabels = useMemo(() => buildXLabels(data, x, xLabelKey), [data, x, xLabelKey]);
  return { x, yDomainTargetByAxis, yScales, yScale, xLabels };
}

/** The width each row has across the plot: a band each, or a gap between each pair of numbers. */
function computeColumnWidth(length: number, kind: XKind, innerWidth: number): number {
  const slotted = kind !== "number";
  return length < (slotted ? 1 : 2) ? 0 : innerWidth / (slotted ? length : length - 1);
}

function buildTimeSeriesContext(
  props: TimeSeriesChartInnerProps,
  scales: ReturnType<typeof useTimeSeriesScales>,
  interaction: Pick<ReturnType<typeof useChartInteraction>, "tooltipData" | "setTooltipData">,
  lifecycle: {
    readonly chartPhase: ChartPhase;
    readonly isLoaded: boolean;
    readonly revealEpoch: number;
    readonly referenceAreas: ReturnType<typeof extractReferenceAreaConfigs>;
  },
) {
  const { width, height, data, margin, animationDuration, lines } = props;
  const innerWidth = width - margin.left - margin.right;
  const innerHeight = height - margin.top - margin.bottom;
  return {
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
    columnWidth: computeColumnWidth(data.length, scales.x.kind, innerWidth),
    containerRef: props.containerRef,
    lines,
    animationDuration,
    animationEasing: props.animationEasing ?? DEFAULT_ANIMATION_EASING,
    enterTransition: props.enterTransition,
  };
}

function resolveEnterTransition(
  enterTransition: Transition | undefined,
  animationDuration: number,
): Transition {
  return (
    enterTransition ??
    ({ ...DEFAULT_CHART_ENTER_TRANSITION, duration: animationDuration / 1000 } satisfies Transition)
  );
}

function buildRevealClipDef(options: {
  readonly enabled: boolean;
  readonly chartPhase: ChartPhase;
  readonly clipPathId: string;
  readonly enterTransition: Transition | undefined;
  readonly animationDuration: number;
  readonly innerHeight: number;
  readonly innerWidth: number;
  readonly revealEpoch: number;
}): ReactNode {
  if (!options.enabled) {
    return null;
  }
  return (
    <ChartRevealClip
      animating={options.chartPhase === "revealing"}
      clipPathId={options.clipPathId}
      enterTransition={resolveEnterTransition(options.enterTransition, options.animationDuration)}
      height={options.innerHeight + 20}
      revealEpoch={options.revealEpoch}
      targetWidth={options.innerWidth}
    />
  );
}

function useTimeSeriesPhase(
  animationDuration: number,
  revealSignature: string,
  onPhaseChange: ((phase: ChartPhase) => void) | undefined,
) {
  const phaseState = useChartPhaseOrchestrator({ animationDuration, revealSignature });
  useEffect(() => {
    onPhaseChange?.(phaseState.chartPhase);
  }, [phaseState.chartPhase, onPhaseChange]);
  return phaseState;
}

const TimeSeriesChartCore = memo(function TimeSeriesChartCoreImpl(
  props: TimeSeriesChartInnerProps,
) {
  const { width, height, data, margin, animationDuration, children, lines } = props;
  const fixed = useContext(FixedDomains);
  const uniqueClipPathId = `${props.clipPathId}-${useId().replaceAll(":", "")}`;
  const innerWidth = width - margin.left - margin.right;
  const innerHeight = height - margin.top - margin.bottom;

  const { chartPhase, revealEpoch, isLoaded } = useTimeSeriesPhase(
    animationDuration,
    props.revealSignature ?? "",
    props.onPhaseChange,
  );
  const scales = useTimeSeriesScales(props, innerWidth, innerHeight, fixed);
  const interaction = useChartInteraction({
    mode: "time-series",
    canInteract: isLoaded && isChartInteractionPhase(chartPhase),
    data,
    lines,
    margin,
    ...scales,
  });
  const referenceAreas = useMemo(() => extractReferenceAreaConfigs(children), [children]);
  const useClipReveal = data.length > 1 && innerWidth > 0 && animationDuration > 0;
  const extraDefs = buildRevealClipDef({
    enabled: useClipReveal,
    chartPhase,
    clipPathId: uniqueClipPathId,
    enterTransition: props.enterTransition,
    animationDuration,
    innerHeight,
    innerWidth,
    revealEpoch,
  });

  return (
    <ChartProvider
      value={buildTimeSeriesContext(props, scales, interaction, {
        chartPhase,
        isLoaded,
        revealEpoch,
        referenceAreas,
      })}
    >
      <ChartSvgFrame
        boundsClipPadY={2}
        extraDefs={extraDefs}
        hasFixedDomains={Object.keys(fixed).length > 0}
        height={height}
        innerHeight={innerHeight}
        innerWidth={innerWidth}
        layers={partitionChartChildren(children)}
        margin={margin}
        plotGroupProps={{ ...interaction.interactionHandlers, style: interaction.interactionStyle }}
        revealClipId={useClipReveal ? uniqueClipPathId : undefined}
        width={width}
      />
    </ChartProvider>
  );
});
