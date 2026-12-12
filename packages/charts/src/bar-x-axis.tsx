"use client";

import { motion } from "motion/react";
import { memo, type ReactNode, useMemo } from "react";
import { createPortal } from "react-dom";
import { twMerge } from "tailwind-merge";
import { useChart, useChartStable, usePortalContainer } from "./chart-context.tsx";
import { useFontRevision } from "./label-measure.ts";
import { buildBandTicks } from "./x-axis-ticks.ts";
import { distinctKeys } from "./x-model.ts";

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
        className={twMerge(
          "overflow-hidden text-ellipsis whitespace-nowrap text-chart-label text-xs",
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
  const { margin, x, data, xLabels, innerWidth } = useChartStable();
  const fontRevision = useFontRevision();
  const { maxLabels = 12, labelSlot } = props;
  return useMemo(() => {
    if (x.kind !== "category" || x.scale.bandwidth() <= 0 || fontRevision < 0) {
      return [];
    }
    return buildBandTicks({
      data,
      labels: xLabels,
      at: x.at,
      band: x.scale.step(),
      margin,
      innerWidth,
      maxLabels,
      labelSlot,
      container,
    });
  }, [x, xLabels, data, margin, maxLabels, labelSlot, innerWidth, container, fontRevision]);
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
