// A load's History button in the Loads table, which opens its History dialog. While the page's
// runs show one of the load's history load runs in flight, it shows the share of days loaded so
// far: from the open dialog's reading when its dialog is open, and otherwise read on each tick.
import { historyGoing, type LoadHistory, type LoadList } from "@dipper/core/browser";
import { HistoryIcon } from "lucide-react";
import { useCallback, type ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { useLoad, type Load } from "../../data/load.ts";
import { percentOf } from "./history-days.ts";
import type { HistoryReads } from "./open-history.ts";

type OneLoad = LoadList["loads"][number];

interface ButtonProps {
  readonly load: OneLoad;
  readonly reads: HistoryReads;
  readonly onClick: () => void;
}

/** The load's way to its days: History, with how far a history load under way has come. */
export function HistoryButton({ load, reads, onClick }: ButtonProps): ReactNode {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex h-6 items-center gap-1 rounded-chip px-1.5 text-[12px] leading-none font-medium text-fg-3 whitespace-nowrap",
        "transition-colors hover:bg-hover hover:text-foreground",
        "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
      )}
    >
      <HistoryIcon aria-hidden className="size-3.5 shrink-0" />
      History
      <span className="sr-only"> of {load.title}</span>
      {!reads.loading.has(load.name) ? null : reads.open?.load === load.name ? (
        <LoadedChip history={reads.open.history} />
      ) : (
        <ReadChip load={load.name} reads={reads} />
      )}
    </button>
  );
}

/** The chip of a load whose dialog is closed, which reads the history on each tick. */
function ReadChip({
  load,
  reads,
}: {
  readonly load: string;
  readonly reads: HistoryReads;
}): ReactNode {
  const { read, ticks } = reads;
  const history = useLoad(
    useCallback(async (signal: AbortSignal) => read(load, signal), [read, load]),
    { poll: { ticks, idleEvery: 1 } },
  );
  return <LoadedChip history={history} />;
}

/** The share of days the load's history load under way has loaded, as a chip. */
function LoadedChip({ history }: { readonly history: Load<LoadHistory> }): ReactNode {
  const run = history.state === "loaded" ? history.value.historyLoads[0] : undefined;
  if (!historyGoing(run)) {
    return null;
  }
  return (
    <span className="inline-flex h-[18px] items-center rounded-full bg-info-bg px-1.5 text-[11px] font-medium text-info tabular-nums">
      <span className="sr-only">, </span>
      {percentOf(run)}
      <span className="sr-only"> loaded</span>
    </span>
  );
}
