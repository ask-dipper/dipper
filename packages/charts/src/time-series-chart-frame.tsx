"use client";

import { ParentSize } from "@visx/responsive";
import type { Transition } from "motion/react";
import { type ComponentType, type CSSProperties, type ReactNode, useRef } from "react";
import { twMerge } from "tailwind-merge";
import {
  type ChartContextValue,
  type LineConfig,
  type Margin,
  type TooltipState,
  useMargin,
} from "./chart-context.tsx";
import type { ChartReveal } from "./use-chart-reveal.ts";
import type { XKind } from "./x-model.ts";

export interface TimeSeriesChartProps {
  readonly domainLines?: LineConfig[] | undefined;
  /** Data array - each item should have a date field and numeric values */
  readonly data: Record<string, unknown>[];
  /** Key in data for a time or number x. Default: "date" */
  readonly xDataKey?: string | undefined;
  /** Field holding each row's name on the x axis and in the tooltip. */
  readonly xLabelKey?: string | undefined;
  /**
   * How rows sit across the plot (x-model.ts): by date, by number, or a band each in row order.
   * Default: "time".
   */
  readonly xKind?: XKind | undefined;
  /** Chart margins */
  readonly margin?: Partial<Margin> | undefined;
  /** Animation duration in milliseconds. Default: 1100 */
  readonly animationDuration?: number | undefined;
  /** Motion enter transition (spring or cubic-bezier tween). */
  readonly enterTransition?: Transition | undefined;
  /** Aspect ratio as "width / height". Default: "2 / 1". Pass an empty string to fill a sized parent. */
  readonly aspectRatio?: string | undefined;
  /** Additional class name for the container */
  readonly className?: string | undefined;
  /** Inline container styles. */
  readonly style?: CSSProperties | undefined;
  /** Child components (series, Grid, ChartTooltip, etc.) */
  readonly children: ReactNode;
}

export interface TimeSeriesChartInnerProps {
  readonly domainLines?: LineConfig[] | undefined;
  readonly width: number;
  readonly height: number;
  readonly data: Record<string, unknown>[];
  readonly xDataKey: string;
  readonly xLabelKey?: string | undefined;
  readonly xKind?: XKind | undefined;
  readonly margin: Margin;
  readonly animationDuration: number;
  readonly enterTransition?: Transition | undefined;
  readonly children: ReactNode;
  readonly containerRef: React.RefObject<HTMLDivElement | null>;
}

/** The context of a chart with a time or number x, for its marks, axes, and tooltip. */
export function buildPlotContext(
  props: TimeSeriesChartInnerProps & { readonly lines: LineConfig[] },
  scales: Pick<ChartContextValue, "x" | "yScale" | "yScales" | "xLabels">,
  interaction: TooltipState,
  reveal: ChartReveal,
): ChartContextValue {
  const { width, height, data, margin, animationDuration, lines } = props;
  return {
    ...scales,
    ...interaction,
    ...reveal,
    data,
    width,
    height,
    innerWidth: width - margin.left - margin.right,
    innerHeight: height - margin.top - margin.bottom,
    margin,
    containerRef: props.containerRef,
    lines,
    animationDuration,
    enterTransition: props.enterTransition,
  };
}

export function TimeSeriesChartFrame({
  Inner,
  domainLines,
  data,
  xDataKey = "date",
  xLabelKey,
  xKind,
  margin: marginProp,
  animationDuration = 1100,
  enterTransition,
  aspectRatio = "2 / 1",
  className = "",
  style,
  children,
}: TimeSeriesChartProps & { readonly Inner: ComponentType<TimeSeriesChartInnerProps> }): ReactNode {
  const containerRef = useRef<HTMLDivElement>(null);
  const margin = useMargin(marginProp);
  return (
    <div
      className={twMerge("relative w-full", className)}
      ref={containerRef}
      style={{
        ...(aspectRatio !== "" ? { aspectRatio } : undefined),
        // "pan-y" so a vertical swipe over the chart scrolls the page; horizontal scrubbing still
        // reaches the tooltip handlers. See use-chart-interaction.ts.
        touchAction: "pan-y",
        ...style,
      }}
    >
      <ParentSize debounceTime={10}>
        {({ width, height }) => (
          <Inner
            domainLines={domainLines}
            animationDuration={animationDuration}
            containerRef={containerRef}
            data={data}
            enterTransition={enterTransition}
            height={height}
            margin={margin}
            width={width}
            xDataKey={xDataKey}
            xLabelKey={xLabelKey}
            xKind={xKind}
          >
            {children}
          </Inner>
        )}
      </ParentSize>
    </div>
  );
}
