"use client";

import { motion } from "motion/react";
import { memo, type ReactNode, useMemo } from "react";
import { createPortal } from "react-dom";
import { twMerge } from "tailwind-merge";
import { AXIS_TWEEN_MS, CHART_TWEEN_EASE } from "./animation.ts";
import { useChart, useChartStable, usePortalContainer } from "./chart-context.tsx";
import { useFontRevision } from "./label-measure.ts";
import { buildBandTicks, buildNumberTicks, type AxisTick } from "./x-axis-ticks.ts";
import { distinctKeys } from "./x-model.ts";

/**
 * Labels under the plot. A time or category x labels its buckets where a bar chart of them would
 * (band-slots.ts); a number x labels round numbers.
 */
interface XAxisProps {
  /** On a time or category x, the most labels to show. Default: 12. */
  readonly maxLabels?: number | undefined;
  /** On a time or category x, the room labels get before they are cut. */
  readonly labelSlot?: number | undefined;
  /** How a number x writes a tick. Default: as JavaScript writes the number. */
  readonly format?: ((value: number) => string) | undefined;
  /** Whether labels make way for the hovered row's. A chart with no crosshair sets false. */
  readonly yieldToHover?: boolean | undefined;
}

/** Leave 50px on each side of the date pill's center and fade back in over the next 20px. */
function labelOpacity(
  tick: AxisTick,
  crosshair: number | undefined,
  hoveredLabel: string | undefined,
): number {
  if (crosshair === undefined) {
    return 1;
  }
  const outside = Math.abs(tick.x - crosshair) - 50;
  if (outside <= 0 || tick.label === hoveredLabel) {
    return 0;
  }
  return Math.min(1, outside / 20);
}

function XAxisLabel({
  tick,
  opacity,
  bars,
}: {
  readonly tick: AxisTick;
  readonly opacity: number;
  readonly bars: boolean;
}): ReactNode {
  const { x, label, maxWidth } = tick;
  const transition = bars
    ? undefined
    : `left ${String(AXIS_TWEEN_MS)}ms cubic-bezier(${CHART_TWEEN_EASE.join(", ")})`;
  const className = twMerge(
    "whitespace-nowrap text-chart-label text-xs",
    maxWidth !== undefined && "shrink-0 overflow-hidden text-ellipsis",
  );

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
      {bars ? (
        <motion.span
          animate={{ opacity }}
          className={className}
          style={{ maxWidth }}
          initial={{ opacity: 1 }}
          transition={{ duration: 0.4, ease: "easeInOut" }}
        >
          {label}
        </motion.span>
      ) : (
        <span
          className={className}
          style={{ opacity, maxWidth, transition: "opacity 0.4s ease-in-out" }}
        >
          {label}
        </span>
      )}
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
    if (fontRevision < 0 || (x.kind === "category" && x.scale.bandwidth() <= 0)) {
      return [];
    }
    if (x.kind !== "number") {
      return buildBandTicks({
        x,
        data,
        labels: xLabels,
        margin,
        innerWidth,
        maxLabels,
        labelSlot,
        container,
      });
    }
    return buildNumberTicks({ x, format, margin, innerWidth, container });
  }, [container, data, fontRevision, format, innerWidth, labelSlot, margin, maxLabels, x, xLabels]);
}

const XAxisInner = memo(function XAxisInnerImpl(
  props: XAxisProps & { readonly container: HTMLDivElement },
) {
  const { container, yieldToHover = true } = props;
  const { margin, tooltipData, xLabels, orientation } = useChart();
  const ticks = useXAxisLabels(props, container);
  const bars = orientation !== undefined;
  const hover = yieldToHover ? tooltipData : null;
  const crosshair = hover === null ? undefined : hover.x + margin.left;
  const hoveredLabel = hover === null || bars ? undefined : xLabels[hover.index];
  const keys = useMemo(
    () => distinctKeys(ticks.map((tick) => `${tick.label}-${String(tick.x)}`)),
    [ticks],
  );

  return createPortal(
    <div className="pointer-events-none absolute inset-0">
      {ticks.map((tick, index) => (
        <XAxisLabel
          key={keys[index]}
          tick={tick}
          bars={bars}
          opacity={labelOpacity(tick, crosshair, hoveredLabel)}
        />
      ))}
    </div>,
    container,
  );
});

XAxis.displayName = "XAxis";
