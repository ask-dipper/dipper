"use client";

import { motion, useSpring } from "motion/react";
import { memo, type ReactNode, useEffect, useMemo } from "react";

const TICKER_ITEM_HEIGHT = 24;
/** Full scroll stacks are skipped above this count — single label + instant updates. */
const COMPACT_TICKER_THRESHOLD = 60;

export interface DateTickerProps {
  readonly currentIndex: number;
  readonly labels: readonly string[];
  readonly visible: boolean;
  readonly compact?: boolean | undefined;
}

const DateTickerCompact = memo(function DateTickerCompactImpl({
  currentIndex,
  labels,
}: Omit<DateTickerProps, "visible">) {
  const label = labels[currentIndex] ?? labels[0] ?? "";
  return (
    <div className="overflow-hidden rounded-chart-ticker bg-chart-ticker px-4 py-1 text-chart-ticker-foreground shadow-chart-tooltip">
      <div className="flex h-6 items-center justify-center">
        <span className="truncate font-chart-strong text-chart-body tabular-nums" title={label}>
          {label}
        </span>
      </div>
    </div>
  );
});

interface ParsedLabel {
  readonly month: string;
  readonly day: string;
  readonly key: string;
}

interface MonthSegment {
  readonly month: string;
  readonly key: string;
  readonly startIndex: number;
}

function buildMonthSegments(parsed: readonly ParsedLabel[]): MonthSegment[] {
  const segments: MonthSegment[] = [];
  parsed.forEach((label, index) => {
    const prev = segments.at(-1);
    if (prev?.month !== label.month) {
      segments.push({
        month: label.month,
        key: `${label.month}-${String(index)}`,
        startIndex: index,
      });
    }
  });
  return segments;
}

function findMonthIndex(
  segments: readonly MonthSegment[],
  currentIndex: number,
  labelCount: number,
): number {
  if (currentIndex < 0 || currentIndex >= labelCount) {
    return 0;
  }
  for (let i = segments.length - 1; i >= 0; i--) {
    const segment = segments[i];
    if (segment !== undefined && segment.startIndex <= currentIndex) {
      return i;
    }
  }
  return 0;
}

function TickerColumn({
  y,
  items,
}: {
  readonly y: ReturnType<typeof useSpring>;
  readonly items: readonly { readonly key: string; readonly text: string }[];
}): ReactNode {
  return (
    <div className="relative h-6 overflow-hidden">
      <motion.div className="flex flex-col" style={{ y }}>
        {items.map((item) => (
          <div className="flex h-6 shrink-0 items-center justify-center" key={item.key}>
            <span className="whitespace-nowrap font-chart-strong text-chart-body tabular-nums">
              {item.text}
            </span>
          </div>
        ))}
      </motion.div>
    </div>
  );
}

const DateTickerInner = memo(function DateTickerInnerImpl({
  currentIndex,
  labels,
}: Omit<DateTickerProps, "visible">) {
  const parsedLabels = useMemo<ParsedLabel[]>(
    () =>
      labels.map((label, index) => {
        const parts = label.split(" ");
        return { month: parts[0] ?? "", day: parts[1] ?? "", key: `${label}::${String(index)}` };
      }),
    [labels],
  );
  const monthSegments = useMemo(() => buildMonthSegments(parsedLabels), [parsedLabels]);
  const currentMonthIndex = useMemo(
    () => findMonthIndex(monthSegments, currentIndex, parsedLabels.length),
    [currentIndex, monthSegments, parsedLabels.length],
  );
  const dayY = useSpring(-currentIndex * TICKER_ITEM_HEIGHT, { stiffness: 400, damping: 35 });
  const monthY = useSpring(-currentMonthIndex * TICKER_ITEM_HEIGHT, {
    stiffness: 400,
    damping: 35,
  });

  useEffect(() => {
    dayY.set(-currentIndex * TICKER_ITEM_HEIGHT);
    monthY.set(-currentMonthIndex * TICKER_ITEM_HEIGHT);
  }, [currentIndex, currentMonthIndex, dayY, monthY]);

  return (
    <div className="overflow-hidden rounded-chart-ticker bg-chart-ticker px-4 py-1 text-chart-ticker-foreground shadow-chart-tooltip">
      <div className="relative h-6 overflow-hidden">
        <div className="flex items-center justify-center gap-1">
          <TickerColumn
            items={monthSegments.map((s) => ({ key: s.key, text: s.month }))}
            y={monthY}
          />
          <TickerColumn items={parsedLabels.map((l) => ({ key: l.key, text: l.day }))} y={dayY} />
        </div>
      </div>
    </div>
  );
});

export function DateTicker({
  currentIndex,
  labels,
  visible,
  compact = false,
}: DateTickerProps): ReactNode {
  if (!visible || labels.length === 0) {
    return null;
  }
  if (compact || labels.length > COMPACT_TICKER_THRESHOLD) {
    return <DateTickerCompact currentIndex={currentIndex} labels={labels} />;
  }
  return <DateTickerInner currentIndex={currentIndex} labels={labels} />;
}

DateTicker.displayName = "DateTicker";
