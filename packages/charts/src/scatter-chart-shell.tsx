"use client";

import { scaleLinear, scaleLog } from "@visx/scale";
import { type ReactNode, useContext, useMemo } from "react";
import {
  type ChartContextValue,
  ChartProvider,
  type LineConfig,
  type TooltipState,
} from "./chart-context.tsx";
import { ChartSvgFrame } from "./chart-svg-frame.tsx";
import { FixedDomains, LogAxes, type LogAxesValue } from "./fixed-domains.tsx";
import { includeReferenceLines } from "./reference-line.tsx";
import type { TimeSeriesChartInnerProps as FrameProps } from "./time-series-chart-frame.tsx";
import { useChartInteraction } from "./use-chart-interaction.ts";
import { useChartReveal, type ChartReveal } from "./use-chart-reveal.ts";
import { buildYScalesForLines, getPrimaryYScale } from "./y-axis-scales.ts";
import type { YDomain } from "./y-domain-utils.ts";
import { numberOf, numberX, type NumberX } from "./x-model.ts";

interface ScatterChartInnerProps extends FrameProps {
  readonly lines: LineConfig[];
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

  const yScales = useMemo(() => {
    const scales = buildYScalesForLines({
      lines,
      data,
      innerHeight,
      resolveDomain: (dataKeys) => numericYDomain(data, dataKeys),
    });
    const domains = includeReferenceLines(
      Object.fromEntries(
        Object.entries(scales).map(([axis, scale]) => [axis, domainPair(scale.domain())]),
      ),
      children,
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
  }, [children, data, fixed, innerHeight, lines, log.y]);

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
  return { x, yScales, yScale, xLabels };
}

function buildScatterContext(
  props: ScatterChartInnerProps,
  scales: ReturnType<typeof useScatterScales>,
  interaction: TooltipState,
  reveal: ChartReveal,
): ChartContextValue {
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
    columnWidth: data.length < 2 ? 0 : innerWidth / (data.length - 1),
    containerRef: props.containerRef,
    lines,
    animationDuration,
    enterTransition: props.enterTransition,
  };
}

export function ScatterChartInner(props: ScatterChartInnerProps): ReactNode {
  const { width, height, data, margin, animationDuration, children, lines } = props;
  const fixed = useContext(FixedDomains);
  const log = useContext(LogAxes);
  const innerWidth = width - margin.left - margin.right;
  const innerHeight = height - margin.top - margin.bottom;

  const reveal = useChartReveal(animationDuration);
  const scales = useScatterScales(props, innerWidth, innerHeight, { fixed, log });
  const { interactionHandlers, interactionStyle, ...tooltip } = useChartInteraction({
    x: scales.x,
    yScale: scales.yScale,
    yScales: scales.yScales,
    data,
    lines,
    margin,
    canInteract: reveal.isLoaded,
    mode: "scatter",
  });

  if (width < 10 || height < 10) {
    return null;
  }

  return (
    <ChartProvider value={buildScatterContext(props, scales, tooltip, reveal)}>
      <ChartSvgFrame
        hasFixedDomains={Object.keys(fixed).length > 0}
        height={height}
        innerHeight={innerHeight}
        innerWidth={innerWidth}
        margin={margin}
        plotGroupProps={{ ...interactionHandlers, style: interactionStyle }}
        svgProps={{ className: "overflow-visible" }}
        width={width}
      >
        {children}
      </ChartSvgFrame>
    </ChartProvider>
  );
}
