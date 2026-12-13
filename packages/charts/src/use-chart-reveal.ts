"use client";

import { useEffect, useState } from "react";

export interface ChartReveal {
  readonly isLoaded: boolean;
  /** A new key restarts the animated marks when the duration changes mid-draw. */
  readonly revealEpoch: number;
}

function startReveal(duration: number, epoch: number) {
  const animating = duration > 0;
  return { duration, isLoaded: !animating, revealEpoch: animating ? epoch + 1 : epoch };
}

/** Wait for all marks to finish drawing before enabling hover. */
export function useChartReveal(duration: number): ChartReveal {
  const [reveal, setReveal] = useState(() => startReveal(duration, 0));
  if (reveal.duration !== duration) {
    setReveal(startReveal(duration, reveal.revealEpoch));
  }

  useEffect(() => {
    if (reveal.isLoaded) {
      return;
    }
    const timer = window.setTimeout(() => {
      setReveal((current) => ({ ...current, isLoaded: true }));
    }, duration);
    return () => {
      window.clearTimeout(timer);
    };
  }, [duration, reveal.isLoaded]);

  return { isLoaded: reveal.isLoaded, revealEpoch: reveal.revealEpoch };
}
