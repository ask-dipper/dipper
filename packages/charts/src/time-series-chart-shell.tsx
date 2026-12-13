"use client";

import { scaleLinear } from "@visx/scale";
import type { Transition } from "motion/react";
import { memo, type ReactNode, useContext, useId, useMemo } from "react";
import { DEFAULT_CHART_ENTER_TRANSITION } from "./animation.ts";
import { ChartProvider, type LineConfig, type TooltipState } from "./chart-context.tsx";
import { dateBucketFormatter, shortDateFmt } from "./chart-formatters.ts";
import { ChartRevealClip } from "./chart-reveal-clip.tsx";
import { ChartSvgFrame } from "./chart-svg-frame.tsx";
import { FixedDomains } from "./fixed-domains.tsx";
import { includeReferenceLines } from "./reference-line.tsx";
import type { TimeSeriesChartInnerProps as FrameProps } from "./time-series-chart-frame.tsx";
import { useChartInteraction } from "./use-chart-interaction.ts";
import { useChartReveal, type ChartReveal } from "./use-chart-reveal.ts";
import { buildYScales } from "./y-axis-scales.ts";
import { computeYDomainsByAxis } from "./y-domain-utils.ts";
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
  includeZero: boolean,
): { minValue: number; maxValue: number } {
  // A fill contributes zero even if its values are missing. With no rows there is no fill.
  const hasBaseline = includeZero && data.length > 0;
  let minValue = hasBaseline ? 0 : Number.POSITIVE_INFINITY;
  let maxValue = hasBaseline ? 0 : Number.NEGATIVE_INFINITY;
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
  includeZero: boolean,
): [number, number] {
  const { minValue, maxValue } = collectNumericExtents(data, dataKeys, includeZero);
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

interface TimeSeriesChartInnerProps extends FrameProps {
  readonly lines: LineConfig[];
  readonly includeZero: boolean;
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
  props: TimeSeriesChartInnerProps,
  innerWidth: number,
  innerHeight: number,
  fixed: Readonly<Record<string, [number, number]>>,
) {
  const { children, data, domainLines, includeZero, lines } = props;
  const { xDataKey, xKind = "time", xLabelKey } = props;
  const x = useMemo(
    () => buildX(data, xKind, xDataKey, innerWidth),
    [data, innerWidth, xDataKey, xKind],
  );
  const yDomainTargetByAxis = useMemo(() => {
    const base = computeYDomainsByAxis({
      lines: domainLines ?? lines,
      includeZero,
      resolveDomain: (dataKeys, fromZero) => resolveTimeSeriesYDomain(data, dataKeys, fromZero),
    });
    return includeReferenceLines(base, children);
  }, [children, data, domainLines, includeZero, lines]);
  const { yScale, yScales } = useMemo(
    () =>
      buildYScales(yDomainTargetByAxis, (domain, axis) =>
        scaleLinear<number>({ range: [innerHeight, 0], domain: fixed[axis] ?? domain }),
      ),
    [fixed, innerHeight, yDomainTargetByAxis],
  );
  const xLabels = useMemo(() => buildXLabels(data, x, xLabelKey), [data, x, xLabelKey]);
  return { x, yScales, yScale, xLabels };
}

/** The width each row has across the plot: a band each, or a gap between each pair of numbers. */
function computeColumnWidth(length: number, kind: XKind, innerWidth: number): number {
  const slotted = kind !== "number";
  return length < (slotted ? 1 : 2) ? 0 : innerWidth / (slotted ? length : length - 1);
}

function buildTimeSeriesContext(
  props: TimeSeriesChartInnerProps,
  scales: ReturnType<typeof useTimeSeriesScales>,
  interaction: TooltipState,
  reveal: ChartReveal,
) {
  const { width, height, data, margin, animationDuration, lines } = props;
  const innerWidth = width - margin.left - margin.right;
  const innerHeight = height - margin.top - margin.bottom;
  return {
    ...scales,
    ...interaction,
    ...reveal,
    data,
    width,
    height,
    innerWidth,
    innerHeight,
    margin,
    columnWidth: computeColumnWidth(data.length, scales.x.kind, innerWidth),
    containerRef: props.containerRef,
    lines,
    animationDuration,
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

const TimeSeriesChartCore = memo(function TimeSeriesChartCoreImpl(
  props: TimeSeriesChartInnerProps,
) {
  const { width, height, data, margin, animationDuration, children, lines } = props;
  const fixed = useContext(FixedDomains);
  const uniqueClipPathId = `chart-grow-clip-${useId().replaceAll(":", "")}`;
  const innerWidth = width - margin.left - margin.right;
  const innerHeight = height - margin.top - margin.bottom;

  const reveal = useChartReveal(animationDuration);
  const scales = useTimeSeriesScales(props, innerWidth, innerHeight, fixed);
  const interaction = useChartInteraction({
    mode: "time-series",
    canInteract: reveal.isLoaded,
    data,
    lines,
    margin,
    ...scales,
  });
  const useClipReveal = data.length > 1 && innerWidth > 0 && animationDuration > 0;
  const extraDefs = useClipReveal ? (
    <ChartRevealClip
      animating={!reveal.isLoaded}
      clipPathId={uniqueClipPathId}
      enterTransition={resolveEnterTransition(props.enterTransition, animationDuration)}
      height={innerHeight + 20}
      revealEpoch={reveal.revealEpoch}
      targetWidth={innerWidth}
    />
  ) : null;

  return (
    <ChartProvider value={buildTimeSeriesContext(props, scales, interaction, reveal)}>
      <ChartSvgFrame
        boundsClipPadY={2}
        extraDefs={extraDefs}
        hasFixedDomains={Object.keys(fixed).length > 0}
        height={height}
        innerHeight={innerHeight}
        innerWidth={innerWidth}
        margin={margin}
        plotGroupProps={{ ...interaction.interactionHandlers, style: interaction.interactionStyle }}
        revealClipId={useClipReveal ? uniqueClipPathId : undefined}
        width={width}
      >
        {children}
      </ChartSvgFrame>
    </ChartProvider>
  );
});
