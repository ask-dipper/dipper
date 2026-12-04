"use client";

import { motion } from "motion/react";
import { memo, type ReactNode, useMemo } from "react";
import { createPortal } from "react-dom";
import { cn } from "../../vendor/shadcn/utils.ts";
import { BAND_LABEL_GAP, bandLabelStep } from "./band-slots.ts";
import { distinctKeys } from "./bar-chart-helpers.ts";
import { useChart, useChartStable, usePortalContainer } from "./chart-context.tsx";
import { labelWidth, useFontRevision } from "./label-measure.ts";
import type { CategoryX } from "./x-model.ts";

export interface BarXAxisProps {
  /** Width of the date ticker box for fade calculation. Default: 50 */
  readonly tickerHalfWidth?: number | undefined;
  /** Maximum number of labels to show. Default: 12 */
  readonly maxLabels?: number | undefined;
  /** The room labels get before they are cut (band-slots.ts). */
  readonly labelSlot?: number | undefined;
}

interface BarXAxisLabelProps {
  readonly label: string;
  readonly x: number;
  readonly maxWidth: number;
  readonly crosshairX: number | null;
  readonly isHovering: boolean;
  readonly tickerHalfWidth: number;
}

function BarXAxisLabel({
  label,
  x,
  maxWidth,
  crosshairX,
  isHovering,
  tickerHalfWidth,
}: BarXAxisLabelProps): ReactNode {
  const fadeBuffer = 20;
  const fadeRadius = tickerHalfWidth + fadeBuffer;

  let opacity = 1;
  if (isHovering && crosshairX !== null) {
    const distance = Math.abs(x - crosshairX);
    if (distance < tickerHalfWidth) {
      opacity = 0;
    } else if (distance < fadeRadius) {
      opacity = (distance - tickerHalfWidth) / fadeBuffer;
    }
  }

  return (
    <div
      className="absolute"
      style={{
        left: x,
        bottom: 12,
        width: 0,
        display: "flex",
        justifyContent: "center",
      }}
    >
      <motion.span
        animate={{ opacity }}
        className={cn("overflow-hidden text-ellipsis whitespace-nowrap text-chart-label text-xs")}
        style={{ maxWidth, flexShrink: 0 }}
        initial={{ opacity: 1 }}
        transition={{ duration: 0.4, ease: "easeInOut" }}
      >
        {label}
      </motion.span>
    </div>
  );
}

interface PositionedBarLabel {
  readonly label: string;
  readonly x: number;
  readonly maxWidth: number;
}

function computeBarXLabels(options: {
  readonly data: readonly Record<string, unknown>[];
  readonly x: CategoryX;
  readonly marginLeft: number;
  readonly marginRight: number;
  readonly innerWidth: number;
  readonly maxLabels: number;
  readonly labelSlot: number | undefined;
  readonly container: HTMLDivElement;
}): PositionedBarLabel[] {
  const { data, x, marginLeft, marginRight, innerWidth, maxLabels, labelSlot, container } = options;
  const allLabels = data.map((d) => {
    const label = x.key(d);
    return { label, x: x.at(d) + marginLeft, width: labelWidth(label, container) };
  });
  const stepWidth = x.scale.step();
  const widest = Math.max(0, ...allLabels.map((item) => item.width));
  const step = bandLabelStep({
    count: allLabels.length,
    maxLabels,
    step: stepWidth,
    widest,
    minSlot: labelSlot,
  });
  const slot = Math.min(step * stepWidth, innerWidth) - BAND_LABEL_GAP;
  const chartWidth = innerWidth + marginLeft + marginRight;
  return allLabels
    .filter((_, i) => i % step === 0)
    .map((item) => ({
      label: item.label,
      x: item.x,
      maxWidth: Math.max(0, Math.min(slot, 2 * Math.min(item.x, chartWidth - item.x))),
    }));
}

export function BarXAxis(props: BarXAxisProps): ReactNode {
  const { containerRef, x } = useChartStable();
  const container = usePortalContainer(containerRef);
  if (container === null || x.kind !== "category") {
    return null;
  }
  return <BarXAxisInner {...props} container={container} />;
}

function useBarXLabels(
  props: Pick<BarXAxisProps, "labelSlot" | "maxLabels">,
  container: HTMLDivElement,
) {
  const { margin, x, data, innerWidth } = useChartStable();
  const fontRevision = useFontRevision();
  const { maxLabels = 12, labelSlot } = props;
  return useMemo(() => {
    if (x.kind !== "category" || x.scale.bandwidth() <= 0 || fontRevision < 0) {
      return [];
    }
    return computeBarXLabels({
      data,
      x,
      marginLeft: margin.left,
      marginRight: margin.right,
      innerWidth,
      maxLabels,
      labelSlot,
      container,
    });
  }, [
    x,
    data,
    margin.left,
    margin.right,
    maxLabels,
    labelSlot,
    innerWidth,
    container,
    fontRevision,
  ]);
}

const BarXAxisInner = memo(function BarXAxisInnerImpl(
  props: BarXAxisProps & { readonly container: HTMLDivElement },
) {
  const { tickerHalfWidth = 50, container } = props;
  const { margin, tooltipData } = useChart();
  const labelsToShow = useBarXLabels(props, container);
  const isHovering = tooltipData !== null;
  const crosshairX = tooltipData !== null ? tooltipData.x + margin.left : null;
  const keys = distinctKeys(labelsToShow.map((item) => `${item.label}-${String(item.x)}`));

  return createPortal(
    <div className="pointer-events-none absolute inset-0">
      {labelsToShow.map((item, i) => (
        <BarXAxisLabel
          crosshairX={crosshairX}
          isHovering={isHovering}
          key={keys[i]}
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

BarXAxis.displayName = "BarXAxis";
