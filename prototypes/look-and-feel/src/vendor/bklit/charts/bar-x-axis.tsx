"use client";

import { motion } from "motion/react";
import { memo, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "../lib/utils";
import { useChart, useChartStable } from "./chart-context";
import { labelWidth, useFontRevision } from "./label-measure";

export interface BarXAxisProps {
  /** Width of the date ticker box for fade calculation. Default: 50 */
  tickerHalfWidth?: number;
  /** Whether to show all labels or skip some for dense data. Default: false */
  showAllLabels?: boolean;
  /** Maximum number of labels to show. Default: 12 */
  maxLabels?: number;
}

interface BarXAxisLabelProps {
  label: string;
  x: number;
  maxWidth: number;
  crosshairX: number | null;
  isHovering: boolean;
  tickerHalfWidth: number;
}

// Local change: labels are measured so the axis shows only as many as fit side by
// side, and a label wider than its slot ends in an ellipsis. Upstream spaced labels
// by count alone, so long or dense labels collided and ran past the chart.
const LABEL_GAP = 8;
const MIN_LABEL_SLOT = 72;

function BarXAxisLabel({
  label,
  x,
  maxWidth,
  crosshairX,
  isHovering,
  tickerHalfWidth,
}: BarXAxisLabelProps) {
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

  // Zero-width container approach for perfect centering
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
        className={cn(
          "overflow-hidden text-ellipsis whitespace-nowrap text-chart-label text-xs"
        )}
        style={{ maxWidth, flexShrink: 0 }}
        initial={{ opacity: 1 }}
        transition={{ duration: 0.4, ease: "easeInOut" }}
      >
        {label}
      </motion.span>
    </div>
  );
}

export function BarXAxis(props: BarXAxisProps) {
  const { containerRef, barScale } = useChartStable();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const container = containerRef.current;
  if (!(mounted && container)) {
    return null;
  }

  if (!barScale) {
    return null;
  }

  return <BarXAxisInner {...props} container={container} />;
}

const BarXAxisInner = memo(function BarXAxisInner({
  tickerHalfWidth = 50,
  showAllLabels = false,
  maxLabels = 12,
  container,
}: BarXAxisProps & { container: HTMLDivElement }) {
  const {
    margin,
    tooltipData,
    barScale,
    bandWidth,
    barXAccessor,
    data,
    innerWidth,
  } = useChart();

  const fontRevision = useFontRevision();

  // Generate labels for each bar
  const labelsToShow = useMemo(() => {
    if (!(barScale && bandWidth && barXAccessor)) {
      return [];
    }

    const allLabels = data.map((d) => {
      const label = barXAccessor(d);
      const bandX = barScale(label) ?? 0;
      // Center the label under the bar group
      const x = bandX + bandWidth / 2 + margin.left;
      return { label, x, width: labelWidth(label, container) };
    });

    const bandStep =
      (barScale as unknown as { step?: () => number }).step?.() ??
      innerWidth / Math.max(1, allLabels.length);
    const widest = Math.max(0, ...allLabels.map((item) => item.width));
    // Show every step-th label, choosing the smallest step whose slot fits the widest
    // label, or at least MIN_LABEL_SLOT when labels are long and will be cut.
    let step =
      showAllLabels || allLabels.length <= maxLabels
        ? 1
        : Math.ceil(allLabels.length / maxLabels);
    const needed = Math.min(widest + LABEL_GAP, MIN_LABEL_SLOT);
    while (!showAllLabels && step < allLabels.length && step * bandStep < needed) {
      step++;
    }
    // Labels near the chart edges also stay within the chart.
    const slot = Math.min(step * bandStep, innerWidth) - LABEL_GAP;
    const chartWidth = innerWidth + margin.left + margin.right;
    return allLabels
      .filter((_, i) => i % step === 0)
      .map((item) => ({
        ...item,
        maxWidth: Math.max(
          0,
          Math.min(slot, 2 * Math.min(item.x, chartWidth - item.x))
        ),
      }));
  }, [
    barScale,
    bandWidth,
    barXAccessor,
    data,
    margin.left,
    margin.right,
    showAllLabels,
    maxLabels,
    innerWidth,
    container,
    fontRevision,
  ]);

  const isHovering = tooltipData !== null;
  const crosshairX = tooltipData ? tooltipData.x + margin.left : null;

  return createPortal(
    <div className="pointer-events-none absolute inset-0">
      {labelsToShow.map((item) => (
        <BarXAxisLabel
          crosshairX={crosshairX}
          isHovering={isHovering}
          key={`${item.label}-${item.x}`}
          label={item.label}
          maxWidth={item.maxWidth}
          tickerHalfWidth={tickerHalfWidth}
          x={item.x}
        />
      ))}
    </div>,
    container
  );
});

BarXAxis.displayName = "BarXAxis";

export default BarXAxis;
