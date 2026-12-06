// What the Loads card reads of a load's history (concept/data-stack.md#history). The History
// dialog reads load.history when it opens, and again on the page's tick while a history load runs.
// The card reads it here, so the load's History button shows the same reading while its dialog is
// open (history-button.tsx).
import { historyGoing, type LoadHistory } from "@dipper/core/browser";
import { useCallback, useMemo, useState } from "react";
import { useLoad, type Load } from "../../data/load.ts";
import { inFlight } from "../../data/run-status.ts";

/** What anyone who sees loads reads of their history. */
export interface HistoryReads {
  readonly read: (load: string, signal: AbortSignal) => Promise<LoadHistory>;
  /** The page's count of ticks, which reads a running history load again. */
  readonly ticks: number;
  /** The loads with a run of a history load queued or running, as the page's runs show. */
  readonly loading: ReadonlySet<string>;
  /** The history the open dialog reads, which its load's button shows too. */
  readonly open?: OpenHistory | undefined;
}

/** The history of the load whose dialog is open. */
export interface OpenHistory {
  readonly load: string;
  readonly history: Load<LoadHistory>;
  /** Reads it again at once, as after a history load starts or is canceled. */
  readonly refresh: () => void;
}

/**
 * The history of the load whose dialog is open, read when it opens, again on each tick while a
 * history load runs, and at once on refresh. Nothing while no dialog is open.
 */
export function useOpenHistory(
  load: string | undefined,
  { read, ticks }: Pick<HistoryReads, "read" | "ticks">,
): OpenHistory | undefined {
  const [changed, setChanged] = useState(0);
  const readHistory = useMemo(
    () => (load === undefined ? undefined : async (signal: AbortSignal) => read(load, signal)),
    [read, load],
  );
  const history = useLoad(readHistory, {
    again: changed,
    poll: {
      ticks,
      busy: ({ historyLoads, trimRun }) =>
        historyGoing(historyLoads[0]) || inFlight(trimRun?.status),
    },
  });
  const refresh = useCallback(() => {
    setChanged((count) => count + 1);
  }, []);
  return useMemo(
    () => (load === undefined ? undefined : { load, history, refresh }),
    [load, history, refresh],
  );
}
