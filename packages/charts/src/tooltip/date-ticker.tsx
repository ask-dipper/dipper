"use client";

import { memo } from "react";

export const DateTicker = memo(function DateTicker({
  currentIndex,
  labels,
}: {
  readonly currentIndex: number;
  readonly labels: readonly string[];
}) {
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
