"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { TooltipData, TooltipState } from "./chart-context.tsx";

interface ScheduledTooltip extends TooltipState {
  readonly scheduleTooltip: (data: TooltipData) => void;
  readonly clearTooltip: () => void;
}

interface PendingTooltip {
  readonly frame: number;
  readonly data: TooltipData;
}

/** Whether two tooltips look the same: the same row at the same place, with its marks unmoved. */
function isSame(a: TooltipData, b: TooltipData | null): boolean {
  return (
    b !== null &&
    a.point === b.point &&
    a.index === b.index &&
    Math.round(a.x) === Math.round(b.x) &&
    Object.keys({ ...a.yPositions, ...b.yPositions }).every(
      (key) => a.yPositions[key] === b.yPositions[key],
    )
  );
}

/** Keep the last pointer position in each frame, skipping moves within the same plotted point. */
export function useScheduledTooltip(): ScheduledTooltip {
  const [tooltipData, setTooltipData] = useState<TooltipData | null>(null);
  const shown = useRef<TooltipData | null>(null);
  const pending = useRef<PendingTooltip | null>(null);

  const cancelPending = useCallback(() => {
    if (pending.current !== null) {
      cancelAnimationFrame(pending.current.frame);
      pending.current = null;
    }
  }, []);
  useEffect(() => cancelPending, [cancelPending]);

  const showPending = useCallback(() => {
    const next = pending.current;
    pending.current = null;
    if (next !== null && !isSame(next.data, shown.current)) {
      shown.current = next.data;
      setTooltipData(next.data);
    }
  }, []);

  const scheduleTooltip = useCallback(
    (data: TooltipData) => {
      if (pending.current === null && isSame(data, shown.current)) {
        return;
      }
      const frame = pending.current?.frame ?? requestAnimationFrame(showPending);
      pending.current = { frame, data };
    },
    [showPending],
  );

  const clearTooltip = useCallback(() => {
    cancelPending();
    shown.current = null;
    setTooltipData(null);
  }, [cancelPending]);

  return { tooltipData, setTooltipData, scheduleTooltip, clearTooltip };
}
