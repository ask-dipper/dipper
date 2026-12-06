// A load's newest history load in its History dialog: how far it has come while it runs, with
// Cancel for developers, or how it went once it ended (concept/data-stack.md#history).
import {
  intersectHistorySpans,
  type HistoryDays,
  type HistoryLoad,
  type LoadList,
} from "@dipper/core/browser";
import { LoaderCircleIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { StatusChip } from "../../components/status-chip.tsx";
import { skipsWords } from "./history-form.tsx";
import { counted, formatCount, spanWords } from "../../data/format.ts";
import { spansWords } from "./history-days.ts";
import type { Clock } from "../../data/clock.ts";
import { When } from "./parts.tsx";
import { durationInWords } from "./timeline-model.ts";

type OneLoad = LoadList["loads"][number];
type Status = HistoryLoad["status"];

const STATUS: Readonly<Record<Status, { readonly word: string; readonly tone: string }>> = {
  running: { word: "Running", tone: "bg-info-bg text-info" },
  canceling: { word: "Canceling", tone: "bg-neutral-bg text-neutral" },
  succeeded: { word: "Succeeded", tone: "bg-good-bg text-good" },
  failed: { word: "Failed", tone: "bg-bad-bg text-bad" },
  canceled: { word: "Canceled", tone: "bg-neutral-bg text-neutral" },
};

/** How far a history load has come: loaded days, then failed ones, of the days asked. */
function ProgressBar({ run }: { readonly run: HistoryLoad }): ReactNode {
  const share = (days: number): string => `${String((days / Math.max(1, run.days)) * 100)}%`;
  return (
    <div
      role="progressbar"
      aria-label="Days loaded"
      aria-valuemin={0}
      aria-valuemax={run.days}
      aria-valuenow={run.loaded}
      className="flex h-2 overflow-hidden rounded-full bg-sunken"
    >
      <span className="h-full bg-info" style={{ width: share(run.loaded) }} />
      {run.failed > 0 ? (
        <span className="h-full bg-bad" style={{ width: share(run.failed) }} />
      ) : null}
    </div>
  );
}

const HOUR_MS = 3_600_000;

/** A rough time left: the time so far, over the days so far, for the days left. */
function leftWords(run: HistoryLoad, clock: Clock): string | undefined {
  const done = run.loaded + run.failed;
  if (done === 0 || run.status !== "running") {
    return undefined;
  }
  const spent = clock.now.getTime() - Date.parse(run.startedAt);
  const left = Math.max(0, (spent / done) * (run.days - done));
  const hours = Math.round(left / HOUR_MS);
  return hours >= 1 ? `About ${String(hours)} hr left` : `About ${durationInWords(left)} left`;
}

interface RunningProps {
  readonly load: OneLoad;
  readonly run: HistoryLoad;
  readonly clock: Clock;
  /** Unset for someone who may not cancel it. */
  readonly cancel: (() => void) | undefined;
}

/** A history load under way: how far it has come, who started it, and Cancel. */
export function HistoryRunning({ load, run, clock, cancel }: RunningProps): ReactNode {
  const left = leftWords(run, clock);
  return (
    <div className="flex flex-col gap-2.5 text-[13px]">
      <div className="flex items-center justify-between gap-3">
        <span className="font-medium text-foreground tabular-nums">Loading {spanWords(run)}</span>
        <StatusChip tone={STATUS[run.status].tone}>{STATUS[run.status].word}</StatusChip>
      </div>
      <ProgressBar run={run} />
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-[12.5px] tabular-nums">
        <span className="text-foreground">
          <span className="font-medium">{formatCount(run.loaded)}</span> of{" "}
          {counted(run.days, "day")} loaded
          {run.failed > 0 ? (
            <span className="font-medium text-bad"> · {counted(run.failed, "day")} failed</span>
          ) : null}
        </span>
        {left === undefined ? null : <span className="text-fg-3">{left}</span>}
      </div>
      <p className="text-[12.5px] text-fg-2">
        {run.startedBy === undefined ? "Started at" : `Started by ${run.startedBy} at`}{" "}
        <When at={run.startedAt} clock={clock} />. {skipsWords(load, "until it ends")}
      </p>
      {run.status === "canceling" ? (
        <p role="status" className="flex items-center gap-1.5 text-[12.5px] text-fg-2">
          <LoaderCircleIcon aria-hidden className="size-3.5 motion-safe:animate-spin" />
          Canceling. Days loaded so far stay loaded.
        </p>
      ) : cancel === undefined ? null : (
        <CancelHistory run={run} cancel={cancel} />
      )}
    </div>
  );
}

interface CancelProps {
  readonly run: HistoryLoad;
  readonly cancel: () => void;
}

/** Cancel, which asks once more and says what stays. */
function CancelHistory({ run, cancel }: CancelProps): ReactNode {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <Button
        size="xs"
        variant="ghost"
        className="-ml-2 self-start"
        onClick={() => {
          setAsking(true);
        }}
      >
        Cancel this history load…
      </Button>
    );
  }
  const rest = run.days - run.loaded - run.failed;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="w-full text-[12.5px] text-fg-2">
        The {counted(run.loaded, "day")} loaded so far stay loaded. The other {formatCount(rest)}{" "}
        won’t load.
      </span>
      <Button size="xs" variant="destructive" onClick={cancel}>
        Cancel history load
      </Button>
      <Button
        size="xs"
        variant="ghost"
        onClick={() => {
          setAsking(false);
        }}
      >
        Keep loading
      </Button>
    </div>
  );
}

/** How a history load that ended went, in a sentence. */
function outcomeWords(run: HistoryLoad, days: HistoryDays): ReactNode {
  if (run.status === "succeeded") {
    return `Loaded all ${counted(run.days, "day")}.`;
  }
  if (run.status === "failed") {
    const failed = intersectHistorySpans(days.missing, run);
    const where = failed.length === 0 ? "" : `: ${spansWords(failed)}`;
    return (
      <>
        Loaded {formatCount(run.loaded)} of {counted(run.days, "day")}.{" "}
        <span className="text-bad">
          {counted(run.failed, "day")} failed{where}.
        </span>
      </>
    );
  }
  return `Canceled after ${formatCount(run.loaded)} of ${counted(run.days, "day")}. Those days stay loaded.`;
}

interface EndedProps {
  readonly run: HistoryLoad;
  readonly days: HistoryDays;
  readonly clock: Clock;
}

/** A history load that has ended: its span, how it went, and when and by whom. */
export function HistoryEnded({ run, days, clock }: EndedProps): ReactNode {
  const took =
    run.endedAt === undefined
      ? undefined
      : durationInWords(Date.parse(run.endedAt) - Date.parse(run.startedAt));
  return (
    <div className="flex flex-col gap-1.5 text-[13px]">
      <div className="flex items-center justify-between gap-3">
        <span className="font-medium text-foreground tabular-nums">
          Last history load, {spanWords(run)}
        </span>
        <StatusChip tone={STATUS[run.status].tone}>{STATUS[run.status].word}</StatusChip>
      </div>
      <p className="text-foreground tabular-nums">{outcomeWords(run, days)}</p>
      <p className="text-[12.5px] text-fg-3 tabular-nums">
        <When at={run.startedAt} clock={clock} />
        {run.endedAt === undefined ? null : (
          <>
            {" "}
            to <When at={run.endedAt} clock={clock} />, {took}
          </>
        )}
        {run.startedBy === undefined ? "." : `. Started by ${run.startedBy}.`}
      </p>
    </div>
  );
}
