"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export interface ScheduledTooltipControls<T> {
  readonly tooltipData: T | null;
  readonly setTooltipData: React.Dispatch<React.SetStateAction<T | null>>;
  readonly scheduleTooltip: (tooltip: T, dedupeKey?: string) => void;
  readonly clearTooltip: () => void;
  readonly resetTooltipDedupe: () => void;
}

function defaultDedupeKey(tooltip: unknown): string {
  if (typeof tooltip === "object" && tooltip !== null) {
    const record: Record<string, unknown> = Object.fromEntries(Object.entries(tooltip));
    const index = record["index"];
    const x = record["x"];
    if (typeof index === "number") {
      return typeof x === "number" ? `${String(index)}:${String(Math.round(x))}` : String(index);
    }
  }
  return JSON.stringify(tooltip);
}

export function useScheduledTooltip<T>(): ScheduledTooltipControls<T> {
  const [tooltipData, setTooltipData] = useState<T | null>(null);
  const lastKeyRef = useRef<string | null>(null);
  const pendingRef = useRef<T | null>(null);
  const rafRef = useRef<number | null>(null);
  const pendingKeyRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  const scheduleTooltip = useCallback((tooltip: T, dedupeKey?: string) => {
    const key = dedupeKey ?? defaultDedupeKey(tooltip);
    pendingRef.current = tooltip;
    pendingKeyRef.current = key;
    if (key === lastKeyRef.current || rafRef.current !== null) {
      return;
    }
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const next = pendingRef.current;
      const nextKey = pendingKeyRef.current;
      if (next !== null && nextKey !== null && nextKey !== lastKeyRef.current) {
        lastKeyRef.current = nextKey;
        setTooltipData(next);
      }
    });
  }, []);

  const clearTooltip = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    pendingRef.current = null;
    pendingKeyRef.current = null;
    lastKeyRef.current = null;
    setTooltipData(null);
  }, []);

  const resetTooltipDedupe = useCallback(() => {
    lastKeyRef.current = null;
  }, []);

  return { tooltipData, setTooltipData, scheduleTooltip, clearTooltip, resetTooltipDedupe };
}
