"use client";

// A horizontal bar chart's frame: category names down the left side, and values along the bottom.
import { memo, type ReactNode, useCallback, useMemo } from "react";
import { createPortal } from "react-dom";
import { BarChart, type BarChartProps } from "./bar-chart.tsx";
import { useChartStable, usePortalContainer, useYScale } from "./chart-context.tsx";
import { labelWidth, useFontRevision } from "./label-measure.ts";
import { resolveYAxisTicks, Y_AXIS_DEFAULT_TICK_COUNT } from "./y-axis-ticks.ts";

/** Space between a category's name and its bars. */
const LABEL_GAP = 8;
/** The narrowest and widest the names' column gets, and its largest share of the chart's width. */
const MIN_LABELS_WIDTH = 32;
const MAX_LABELS_WIDTH = 220;
const MAX_LABELS_SHARE = 0.35;
/** A narrow chart still gives names this much, so a cut name keeps a few characters. */
const NARROW_LABELS_WIDTH = 72;
/** Smallest distance between two names' centers, a little over one 12px line. */
const MIN_ROW_SPACING = 16;
/** Smallest distance between two value labels' centers, about one "$1.5M" and a gap. */
const MIN_TICK_SPACING = 56;

function categoryAxisWidth(
  labels: readonly string[],
  container: Element | null,
  chartWidth: number,
): number {
  let widest = 0;
  for (const label of labels) {
    widest = Math.max(
      widest,
      container !== null ? labelWidth(label, container) : label.length * 7.2,
    );
  }
  const most = Math.min(
    MAX_LABELS_WIDTH,
    Math.max(NARROW_LABELS_WIDTH, chartWidth * MAX_LABELS_SHARE),
  );
  return Math.round(Math.min(most, Math.max(MIN_LABELS_WIDTH, Math.ceil(widest) + LABEL_GAP)));
}

export type HorizontalBarChartProps = Omit<BarChartProps, "orientation" | "leftOf">;

function readLabelString(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

/**
 * A bar chart with categories down the left side and bars running right. Its left margin is
 * sized to the category names, so pass the other three margins only.
 */
export function HorizontalBarChart(props: HorizontalBarChartProps): ReactNode {
  const { data, xDataKey = "name" } = props;
  const fontRevision = useFontRevision();
  const leftOf = useCallback(
    (width: number, box: HTMLDivElement | null) =>
      fontRevision < 0
        ? MIN_LABELS_WIDTH
        : categoryAxisWidth(
            data.map((d) => readLabelString(d[xDataKey])),
            box,
            width,
          ),
    [data, xDataKey, fontRevision],
  );
  return <BarChart {...props} leftOf={leftOf} orientation="horizontal" />;
}

HorizontalBarChart.displayName = "HorizontalBarChart";

/** Category names in the left margin of a horizontal bar chart, one beside each band. */
export function BarCategoryAxis(): ReactNode {
  const { containerRef, x } = useChartStable();
  const container = usePortalContainer(containerRef);
  if (container === null || x.kind !== "category") {
    return null;
  }
  return <BarCategoryAxisInner container={container} />;
}

BarCategoryAxis.displayName = "BarCategoryAxis";

const BarCategoryAxisInner = memo(function BarCategoryAxisInnerImpl({
  container,
}: {
  readonly container: HTMLDivElement;
}) {
  const { margin, x, data, innerHeight } = useChartStable();

  const labels = useMemo(() => {
    if (x.kind !== "category" || x.scale.bandwidth() <= 0) {
      return [];
    }
    const names = [...new Set(data.map(x.key))];
    const rowStep = innerHeight / Math.max(1, names.length);
    const step = rowStep > 0 ? Math.max(1, Math.ceil(MIN_ROW_SPACING / rowStep)) : 1;
    return names
      .filter((_, i) => i % step === 0)
      .map((label) => ({
        label,
        y: (x.scale(label) ?? 0) + x.scale.bandwidth() / 2 + margin.top,
      }));
  }, [x, data, innerHeight, margin.top]);

  const width = Math.max(0, margin.left - LABEL_GAP);

  return createPortal(
    <div className="pointer-events-none absolute inset-0">
      {labels.map((item) => (
        <div
          className="pointer-events-auto absolute overflow-hidden text-ellipsis whitespace-nowrap text-right text-chart-label text-xs"
          data-testid="bar-category-label"
          key={item.label}
          style={{ left: 0, top: item.y, width, transform: "translateY(-50%)" }}
          title={item.label}
        >
          {item.label}
        </div>
      ))}
    </div>,
    container,
  );
});

export interface BarValueAxisProps {
  /** Approximate tick count hint for `scale.ticks()`. Default: 5. */
  readonly numTicks?: number | undefined;
  /** Formatter for tick labels (e.g. USD). */
  readonly formatValue?: ((value: number) => string) | undefined;
}

/** Value labels under a horizontal bar chart, as YAxis writes them beside a vertical one. */
export function BarValueAxis(props: BarValueAxisProps): ReactNode {
  const { containerRef } = useChartStable();
  const container = usePortalContainer(containerRef);
  if (container === null) {
    return null;
  }
  return <BarValueAxisInner {...props} container={container} />;
}

BarValueAxis.displayName = "BarValueAxis";

const BarValueAxisInner = memo(function BarValueAxisInnerImpl({
  numTicks = Y_AXIS_DEFAULT_TICK_COUNT,
  formatValue,
  container,
}: BarValueAxisProps & { readonly container: HTMLDivElement }) {
  const { margin, innerHeight } = useChartStable();
  const scale = useYScale();

  const ticks = useMemo(() => {
    const label = (value: number): string =>
      formatValue !== undefined ? formatValue(value) : String(value);
    return resolveYAxisTicks(scale, numTicks, MIN_TICK_SPACING, label).map((value) => ({
      value,
      x: scale(value) + margin.left,
      label: label(value),
    }));
  }, [scale, numTicks, formatValue, margin.left]);

  return createPortal(
    <div className="pointer-events-none absolute inset-0">
      {ticks.map((tick) => (
        <span
          className="absolute whitespace-nowrap text-chart-label text-xs"
          data-testid="bar-value-tick"
          key={tick.value}
          style={{
            left: tick.x,
            top: margin.top + innerHeight + LABEL_GAP,
            transform: "translateX(-50%)",
          }}
        >
          {tick.label}
        </span>
      ))}
    </div>,
    container,
  );
});
