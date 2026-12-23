"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { TooltipData, TooltipState } from "./chart-context.tsx";

interface ScheduledTooltip extends TooltipState {
  readonly scheduleTooltip: (data: TooltipData) => void;
  readonly clearTooltip: () => void;
}

interface PendingTooltip {
  readonly frame: number;
  readonly key: string;
  readonly data: TooltipData;
}

/** Keep the last pointer position in each frame, skipping moves within the same plotted point. */
export function useScheduledTooltip(): ScheduledTooltip {
  const [tooltipData, setTooltipData] = useState<TooltipData | null>(null);
  const lastKey = useRef<string | null>(null);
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
    if (next !== null && next.key !== lastKey.current) {
      lastKey.current = next.key;
      setTooltipData(next.data);
    }
  }, []);

  const scheduleTooltip = useCallback(
    (data: TooltipData) => {
      const key = `${String(data.index)}:${String(Math.round(data.x))}`;
      if (pending.current === null && key === lastKey.current) {
        return;
      }
      const frame = pending.current?.frame ?? requestAnimationFrame(showPending);
      pending.current = { frame, key, data };
    },
    [showPending],
  );

  const clearTooltip = useCallback(() => {
    cancelPending();
    lastKey.current = null;
    setTooltipData(null);
  }, [cancelPending]);

  return { tooltipData, setTooltipData, scheduleTooltip, clearTooltip };
}
