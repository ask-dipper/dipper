"use client";

import { memo, type ReactNode, useMemo } from "react";
import { createPortal } from "react-dom";
import { cn } from "../../vendor/shadcn/utils.ts";
import { AXIS_TWEEN_MS, CHART_TWEEN_EASE } from "./animation.ts";
import { useChart, useChartStable, usePortalContainer } from "./chart-context.tsx";
import { useFontRevision } from "./label-measure.ts";
import { buildBandTicks, buildNumberTicks, filterOverlappingTicks } from "./x-axis-ticks.ts";

/**
 * Labels under the plot. A time or category x labels its buckets where a bar chart of them would
 * (band-slots.ts); a number x labels round numbers.
 */
export interface XAxisProps {
  /** Width of the date ticker box for fade calculation. Default: 50 */
  readonly tickerHalfWidth?: number | undefined;
  /** On a time or category x, the most labels to show. Default: 12. */
  readonly maxLabels?: number | undefined;
  /** On a time or category x, the room labels get before they are cut. */
  readonly labelSlot?: number | undefined;
  /** How a number x writes a tick. Default: as JavaScript writes the number. */
  readonly format?: ((value: number) => string) | undefined;
  /** Whether labels make way for the hovered row's. A chart with no crosshair sets false. */
  readonly yieldToHover?: boolean | undefined;
}

interface XAxisLabelProps {
  readonly label: string;
  readonly x: number;
  readonly crosshairX: number | null;
  readonly hoveredLabel: string | null;
  readonly isHovering: boolean;
  readonly tickerHalfWidth: number;
  readonly maxWidth?: number | undefined;
}

function XAxisLabel({
  label,
  x,
  crosshairX,
  hoveredLabel,
  isHovering,
  tickerHalfWidth,
  maxWidth,
}: XAxisLabelProps): ReactNode {
  const fadeBuffer = 20;
  const fadeRadius = tickerHalfWidth + fadeBuffer;
  let opacity = 1;
  if (isHovering && crosshairX !== null) {
    const distance = Math.abs(x - crosshairX);
    if (distance < tickerHalfWidth || (hoveredLabel !== null && label === hoveredLabel)) {
      opacity = 0;
    } else if (distance < fadeRadius) {
      opacity = (distance - tickerHalfWidth) / fadeBuffer;
    }
  }
  const transition = `left ${String(AXIS_TWEEN_MS)}ms cubic-bezier(${CHART_TWEEN_EASE.join(", ")})`;

  return (
    <div
      className="absolute"
      style={{
        left: x,
        bottom: 12,
        width: 0,
        display: "flex",
        justifyContent: "center",
        transition,
      }}
    >
      <span
        className={cn(
          "whitespace-nowrap text-chart-label text-xs",
          maxWidth !== undefined && "shrink-0 overflow-hidden text-ellipsis",
        )}
        style={{ opacity, maxWidth, transition: "opacity 0.4s ease-in-out" }}
      >
        {label}
      </span>
    </div>
  );
}

export function XAxis(props: XAxisProps): ReactNode {
  const { containerRef } = useChartStable();
  const container = usePortalContainer(containerRef);
  if (container === null) {
    return null;
  }
  return <XAxisInner {...props} container={container} />;
}

function useXAxisLabels(
  props: Pick<XAxisProps, "format" | "labelSlot" | "maxLabels">,
  container: HTMLDivElement,
) {
  const { x, margin, data, xLabels, innerWidth } = useChartStable();
  const fontRevision = useFontRevision();
  const { maxLabels = 12, labelSlot, format = String } = props;
  return useMemo(() => {
    if (fontRevision < 0) {
      return [];
    }
    const candidates =
      x.kind === "number"
        ? buildNumberTicks({
            x,
            format,
            marginLeft: margin.left,
            innerWidth,
            container,
          })
        : buildBandTicks({
            data,
            labels: xLabels,
            margin,
            innerWidth,
            maxLabels,
            labelSlot,
            container,
            at: x.at,
          });
    return filterOverlappingTicks(candidates, container, innerWidth + margin.left + margin.right);
  }, [container, data, fontRevision, format, innerWidth, labelSlot, margin, maxLabels, x, xLabels]);
}

const XAxisInner = memo(function XAxisInnerImpl(
  props: XAxisProps & { readonly container: HTMLDivElement },
) {
  const { tickerHalfWidth = 50, container, yieldToHover = true } = props;
  const { margin, tooltipData, xLabels } = useChart();
  const labelsToShow = useXAxisLabels(props, container);
  const isHovering = yieldToHover && tooltipData !== null;
  const crosshairX = tooltipData !== null ? tooltipData.x + margin.left : null;
  const hoveredLabel = tooltipData !== null ? (xLabels[tooltipData.index] ?? null) : null;

  return createPortal(
    <div className="pointer-events-none absolute inset-0">
      {labelsToShow.map((item) => (
        <XAxisLabel
          crosshairX={crosshairX}
          hoveredLabel={hoveredLabel}
          isHovering={isHovering}
          key={`${item.label}-${String(item.x)}`}
          label={item.label}
          maxWidth={item.maxWidth}
          tickerHalfWidth={tickerHalfWidth}
          x={item.x}
        />
      ))}
    </div>,
    container,
  );
});

XAxis.displayName = "XAxis";
