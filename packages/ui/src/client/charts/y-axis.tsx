"use client";

import { memo, type ReactNode, useMemo } from "react";
import { createPortal } from "react-dom";
import { AXIS_TWEEN_MS, CHART_TWEEN_EASE } from "./animation.ts";
import { useChartStable, usePortalContainer, useYScale } from "./chart-context.tsx";
import { resolveReferenceDataRange } from "./reference-area-geometry.ts";
import { normalizeYAxisId, type YAxisOrientation } from "./y-axis-scales.ts";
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

function resolveTickLabelColor(
  tickY: number,
  axisId: string,
  yScale: ReturnType<typeof useYScale>,
  referenceAreas: ReturnType<typeof useChartStable>["referenceAreas"],
): string | undefined {
  const domain = yScale.domain();
  const domainBounds: [number, number] = [domain[0] ?? 0, domain[1] ?? 100];
  for (const area of referenceAreas) {
    if (area.axisLabelColor === undefined || area.axisLabelColor === "") {
      continue;
    }
    if (normalizeYAxisId(area.yAxisId) !== axisId) {
      continue;
    }
    const [low, high] = resolveReferenceDataRange(area.y1, area.y2, domainBounds);
    const topPixel = yScale(high);
    const bottomPixel = yScale(low);
    const bandTop = Math.min(topPixel, bottomPixel);
    const bandBottom = Math.max(topPixel, bottomPixel);
    if (tickY >= bandTop && tickY <= bandBottom) {
      return area.axisLabelColor;
    }
  }
  return undefined;
}

interface YAxisTickItem {
  readonly value: number;
  readonly y: number;
  readonly label: string;
  readonly labelColor: string | undefined;
}

function buildYAxisTicks(
  props: YAxisProps,
  yScale: ReturnType<typeof useYScale>,
  marginTop: number,
  referenceAreas: ReturnType<typeof useChartStable>["referenceAreas"],
): YAxisTickItem[] {
  const {
    yAxisId,
    numTicks = Y_AXIS_DEFAULT_TICK_COUNT,
    tickValues: exactTicks,
    formatValue,
  } = props;
  const axisId = normalizeYAxisId(yAxisId);
  const tickValues = exactTicks ?? resolveYAxisTicks(yScale, numTicks, MIN_TICK_SPACING);
  return tickValues.map((value) => {
    const y = yScale(value) + marginTop;
    return {
      value,
      y,
      label: formatLabel(value, formatValue),
      labelColor: resolveTickLabelColor(y - marginTop, axisId, yScale, referenceAreas),
    };
  });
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
  readonly tick: ReturnType<typeof buildYAxisTicks>[number];
  readonly isLeft: boolean;
  readonly transition: string;
}): ReactNode {
  const alignStyle = isLeft
    ? { right: 0, justifyContent: "flex-end", paddingRight: 8 }
    : { left: 0, justifyContent: "flex-start", paddingLeft: 8 };
  const colorStyle =
    tick.labelColor !== undefined && tick.labelColor !== ""
      ? { color: tick.labelColor }
      : undefined;
  return (
    <div
      className="absolute flex items-center"
      style={{ top: tick.y, transform: "translateY(-50%)", transition, ...alignStyle }}
    >
      <span className="text-chart-label text-xs" style={colorStyle}>
        {tick.label}
      </span>
    </div>
  );
}

const YAxisInner = memo(function YAxisInnerImpl(
  props: YAxisProps & { readonly container: HTMLDivElement },
) {
  const { yAxisId, orientation = "left", numTicks, tickValues, formatValue, container } = props;
  const { margin, referenceAreas } = useChartStable();
  const yScale = useYScale(yAxisId);
  const isLeft = orientation === "left";

  const ticks = useMemo(
    () =>
      buildYAxisTicks(
        { yAxisId, numTicks, tickValues, formatValue },
        yScale,
        margin.top,
        referenceAreas,
      ),
    [yAxisId, numTicks, tickValues, formatValue, yScale, margin.top, referenceAreas],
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
