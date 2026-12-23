// Reading again on its own while the tab shows, as the Data health page does
// (concept/interface.md#data-health-page): once each interval while the tab shows, never while
// it is hidden, and at once on coming back when an interval passed meanwhile. useEvery runs a
// function on that rhythm; useRefreshes counts it for a page that reads again when the count goes up.
import { useCallback, useEffect, useState } from "react";

interface Refreshes {
  /** How many times the interval has come round. */
  readonly count: number;
  /** When it last did, or when this first drew, in milliseconds since the epoch. */
  readonly at: number;
}

/** How many times the interval has come round. Unset, it never does. */
export function useRefreshes(everyMs: number | undefined): number {
  return useRefreshed(everyMs).count;
}

/** When the interval last came round, or when this first drew. Unset, it never does. */
export function useRefreshedAt(everyMs: number | undefined): number {
  return useRefreshed(everyMs).at;
}

function useRefreshed(everyMs: number | undefined): Refreshes {
  const [refreshes, setRefreshes] = useState<Refreshes>(() => ({ count: 0, at: Date.now() }));
  const refresh = useCallback(() => {
    const at = Date.now();
    setRefreshes(({ count }) => ({ count: count + 1, at }));
  }, []);
  useEvery(refresh, everyMs);
  return refreshes;
}

/**
 * Runs `fn` once each interval while the tab shows, never while it is hidden, and at once on
 * coming back when an interval passed meanwhile. Unset, it never runs.
 */
export function useEvery(fn: () => void, everyMs: number | undefined): void {
  useEffect(() => {
    if (everyMs === undefined) {
      return undefined;
    }
    let last = Date.now();
    const run = () => {
      last = Date.now();
      fn();
    };
    const tick = () => {
      if (document.visibilityState === "visible") {
        run();
      }
    };
    const back = () => {
      if (document.visibilityState === "visible" && Date.now() - last >= everyMs) {
        run();
      }
    };
    const timer = setInterval(tick, everyMs);
    document.addEventListener("visibilitychange", back);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", back);
    };
  }, [fn, everyMs]);
}
