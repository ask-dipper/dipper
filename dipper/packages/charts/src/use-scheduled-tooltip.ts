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

/** Whether the tooltip already says this: the same row, with the same values, in the same place. */
const isShown = (shown: TooltipData | null, { point, index, x }: TooltipData): boolean =>
  shown !== null &&
  shown.point === point &&
  shown.index === index &&
  Math.round(shown.x) === Math.round(x);

/** Keep the last pointer position in each frame, skipping moves within the same plotted point. */
export function useScheduledTooltip(): ScheduledTooltip {
  const [tooltipData, setShown] = useState<TooltipData | null>(null);
  // The keyboard and the markers set the tooltip too, so the pointer compares with what it shows.
  const shown = useRef<TooltipData | null>(null);
  const pending = useRef<PendingTooltip | null>(null);

  const setTooltipData = useCallback((data: TooltipData | null) => {
    shown.current = data;
    setShown(data);
  }, []);

  const cancelPending = useCallback(() => {
    if (pending.current !== null) {
      cancelAnimationFrame(pending.current.frame);
      pending.current = null;
    }
  }, []);
  useEffect(() => cancelPending, [cancelPending]);

  const showPending = useCallback(() => {
    const next = pending.current?.data;
    pending.current = null;
    if (next !== undefined && !isShown(shown.current, next)) {
      setTooltipData(next);
    }
  }, [setTooltipData]);

  const scheduleTooltip = useCallback(
    (data: TooltipData) => {
      if (pending.current === null && isShown(shown.current, data)) {
        return;
      }
      const frame = pending.current?.frame ?? requestAnimationFrame(showPending);
      pending.current = { frame, data };
    },
    [showPending],
  );

  const clearTooltip = useCallback(() => {
    cancelPending();
    setTooltipData(null);
  }, [cancelPending, setTooltipData]);

  return { tooltipData, setTooltipData, scheduleTooltip, clearTooltip };
}
