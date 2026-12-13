"use client";

import { memo, type ReactNode, useMemo } from "react";
import { createPortal } from "react-dom";
import { AXIS_TWEEN_MS, CHART_TWEEN_EASE } from "./animation.ts";
import { useChartStable, usePortalContainer, useYScale } from "./chart-context.tsx";
import type { YAxisOrientation } from "./y-axis-scales.ts";
import { resolveYAxisTicks, Y_AXIS_DEFAULT_TICK_COUNT } from "./y-axis-ticks.ts";

/** Smallest vertical distance between tick labels, a little over one 12px line. */
const MIN_TICK_SPACING = 20;

export interface YAxisProps {
  /** Scale group id (Recharts `yAxisId`). Default: `"left"`. */
  readonly yAxisId?: string | number | undefined;
  /** Which side of the chart to render labels. Default: `"left"`. */
  readonly orientation?: YAxisOrientation | undefined;
  /** Approximate tick count hint for `scale.ticks()` (d3). Default: 5. */
  readonly numTicks?: number | undefined;
  /** Exact tick values, in place of the scale's own. Overrides numTicks. */
  readonly tickValues?: readonly number[] | undefined;
  /** Custom formatter for tick labels (e.g. USD), in place of 1000 as "1k". */
  readonly formatValue?: ((value: number) => string) | undefined;
}

function formatLabel(value: number, formatValue?: (value: number) => string): string {
  if (formatValue !== undefined) {
    return formatValue(value);
  }
  if (value >= 1000) {
    return `${(value / 1000).toFixed(0)}k`;
  }
  return String(value);
}

interface YAxisTickItem {
  readonly value: number;
  readonly y: number;
  readonly label: string;
}

function buildYAxisTicks(
  props: YAxisProps,
  yScale: ReturnType<typeof useYScale>,
  marginTop: number,
): YAxisTickItem[] {
  const { numTicks = Y_AXIS_DEFAULT_TICK_COUNT, tickValues: exactTicks, formatValue } = props;
  const tickValues = exactTicks ?? resolveYAxisTicks(yScale, numTicks, MIN_TICK_SPACING);
  return tickValues.map((value) => ({
    value,
    y: yScale(value) + marginTop,
    label: formatLabel(value, formatValue),
  }));
}

export function YAxis(props: YAxisProps): ReactNode {
  const { containerRef } = useChartStable();
  const container = usePortalContainer(containerRef);
  if (container === null) {
    return null;
  }
  return <YAxisInner {...props} container={container} />;
}

function YAxisTickLabel({
  tick,
  isLeft,
  transition,
}: {
  readonly tick: YAxisTickItem;
  readonly isLeft: boolean;
  readonly transition: string;
}): ReactNode {
  const alignStyle = isLeft
    ? { right: 0, justifyContent: "flex-end", paddingRight: 8 }
    : { left: 0, justifyContent: "flex-start", paddingLeft: 8 };
  return (
    <div
      className="absolute flex items-center"
      style={{ top: tick.y, transform: "translateY(-50%)", transition, ...alignStyle }}
    >
      <span className="text-chart-label text-xs">{tick.label}</span>
    </div>
  );
}

const YAxisInner = memo(function YAxisInnerImpl(
  props: YAxisProps & { readonly container: HTMLDivElement },
) {
  const { yAxisId, orientation = "left", numTicks, tickValues, formatValue, container } = props;
  const { margin } = useChartStable();
  const yScale = useYScale(yAxisId);
  const isLeft = orientation === "left";

  const ticks = useMemo(
    () => buildYAxisTicks({ numTicks, tickValues, formatValue }, yScale, margin.top),
    [numTicks, tickValues, formatValue, yScale, margin.top],
  );
  const transition = `top ${String(AXIS_TWEEN_MS)}ms cubic-bezier(${CHART_TWEEN_EASE.join(", ")})`;

  return createPortal(
    <div className="pointer-events-none absolute inset-0">
      <div
        className="absolute top-0 bottom-0"
        style={isLeft ? { left: 0, width: margin.left } : { right: 0, width: margin.right }}
      >
        {ticks.map((tick) => (
          <YAxisTickLabel isLeft={isLeft} key={tick.value} tick={tick} transition={transition} />
        ))}
      </div>
    </div>,
    container,
  );
});

YAxis.displayName = "YAxis";
