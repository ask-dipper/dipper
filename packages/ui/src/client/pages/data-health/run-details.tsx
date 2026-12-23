// What the timeline says about one run when it is selected: when it ran and for how long, what
// started it, why it failed or why it waits, and Cancel for a run still in flight
// (concept/data-stack.md#runs).
import { Problem } from "../../states/problem.tsx";
import { StatusChip } from "../../components/status-chip.tsx";
import { inFlight } from "../../data/run-status.ts";
import { scheduleTitle, type OneRun } from "@dipper/core/browser";
import { useCallback, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { errorMessage, useLoad } from "../../data/load.ts";
import type { Clock } from "../../data/clock.ts";
import { When } from "./parts.tsx";
import { durationInWords, type PastRun } from "./timeline-model.ts";

/** What the details read and do about one run. */
export interface RunActions {
  readonly getRun: (run: string) => Promise<OneRun>;
  /** Unset for someone who may not cancel runs. */
  readonly cancelRun?: ((run: string) => Promise<unknown>) | undefined;
  /** Called once a run was canceled, so the page reads the runs again. */
  readonly changed: () => void;
  readonly sampleRetry?: SampleRetry | undefined;
}

interface SampleRetry {
  readonly failedRun: string;
  readonly done: boolean;
  readonly simulate: () => void;
}

export const STATUS: Readonly<
  Record<PastRun["status"], { readonly word: string; readonly tone: string }>
> = {
  succeeded: { word: "Succeeded", tone: "bg-good-bg text-good" },
  failed: { word: "Failed", tone: "bg-bad-bg text-bad" },
  running: { word: "Running", tone: "bg-info-bg text-info" },
  queued: { word: "Queued", tone: "bg-neutral-bg text-neutral" },
  canceled: { word: "Canceled", tone: "bg-neutral-bg text-neutral" },
};

const ms = (iso: string | undefined): number | undefined =>
  iso === undefined ? undefined : Date.parse(iso);

/** What started the run, in words. */
function starterOf(run: PastRun): string | undefined {
  if (run.schedule !== undefined) {
    return `${scheduleTitle(run.schedule, run.job)} schedule`;
  }
  if (run.startedBy !== undefined) {
    return run.startedBy;
  }
  if (run.backfill === true) {
    return "A backfill in Dagster";
  }
  return run.sensor === undefined ? undefined : `Sensor ${run.sensor}`;
}

/** When the run ran and for how long, or how long it has run or waited. */
function Ran({ run, clock }: { readonly run: PastRun; readonly clock: Clock }): ReactNode {
  const now = clock.now.getTime();
  const started = ms(run.startedAt);
  const ended = ms(run.endedAt);
  if (run.startedAt === undefined || started === undefined) {
    const until = ended ?? now;
    return (
      <>
        Asked for <When at={run.queuedAt} clock={clock} />,{" "}
        {ended === undefined ? "waiting" : "waited"}{" "}
        {durationInWords(until - Date.parse(run.queuedAt))}
      </>
    );
  }
  if (run.endedAt === undefined || ended === undefined) {
    return (
      <>
        Started <When at={run.startedAt} clock={clock} />, {durationInWords(now - started)} so far
      </>
    );
  }
  return (
    <>
      <When at={run.startedAt} clock={clock} /> to <When at={run.endedAt} clock={clock} />,{" "}
      {durationInWords(ended - started)}
    </>
  );
}

/** Dagster's reason for a failed run, read when it shows: in the details, or on a Loads row. */
export function Reason({
  id,
  getRun,
}: {
  readonly id: string;
  readonly getRun: RunActions["getRun"];
}): ReactNode {
  const one = useLoad(
    useCallback(async () => getRun(id), [getRun, id]),
    { followWrites: false },
  );
  if (one.state === "loading") {
    return <p className="text-[12.5px] text-fg-3">Reading why it failed…</p>;
  }
  if (one.state === "failed") {
    return (
      <div className="rounded-chip bg-bad-bg px-2.5 py-2 text-[12.5px] text-bad">
        <p role="alert">Couldn’t read why this run failed. {one.message}</p>
        <Button type="button" size="xs" variant="outline" onClick={one.retry}>
          Try again
        </Button>
      </div>
    );
  }
  const reason = one.value.reason;
  return (
    <p className="rounded-chip bg-bad-bg px-2.5 py-2 text-[12.5px] break-words text-bad">
      {reason ?? "Dagster gave no reason. Ask Dipper in the chat to read this run’s log."}
    </p>
  );
}

/** Canceling one run: whether it is under way, and why it didn't work. */
function useCancel(run: PastRun, actions: RunActions) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const cancel = async (cancelRun: (run: string) => Promise<unknown>) => {
    setBusy(true);
    setProblem(undefined);
    try {
      await cancelRun(run.id);
      actions.changed();
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  return { busy, problem, cancel };
}

/** Cancel, which asks once more: a running load stops partway. */
function Cancel({ run, actions }: { readonly run: PastRun; readonly actions: RunActions }) {
  const [asking, setAsking] = useState(false);
  const { busy, problem, cancel } = useCancel(run, actions);
  const { cancelRun } = actions;
  if (cancelRun === undefined) {
    return null;
  }
  return (
    <div className="flex flex-col gap-1.5">
      <Problem text={problem} className="text-[12.5px] text-bad" />
      {asking ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-auto text-[12.5px] text-fg-2">
            {run.status === "running" ? "It stops where it is." : "It never starts."}
          </span>
          <Button
            size="xs"
            variant="destructive"
            disabled={busy}
            onClick={() => void cancel(cancelRun)}
          >
            {busy ? "Canceling…" : "Cancel run"}
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setAsking(false);
            }}
          >
            Keep it
          </Button>
        </div>
      ) : (
        <Button
          size="xs"
          variant="ghost"
          className="self-start"
          onClick={() => {
            setAsking(true);
          }}
        >
          Cancel this run…
        </Button>
      )}
    </div>
  );
}

function RetrySampleRun({ retry }: { readonly retry: SampleRetry }): ReactNode {
  return (
    <div className="flex flex-col items-start gap-1">
      <Button
        type="button"
        size="xs"
        variant="outline"
        aria-disabled={retry.done}
        className="aria-disabled:opacity-50"
        onClick={() => {
          if (!retry.done) {
            retry.simulate();
          }
        }}
      >
        Simulate retry
      </Button>
      <p role="status" className="text-[12.5px] text-fg-2">
        {retry.done ? "Sample retry succeeded. No data was loaded." : null}
      </p>
    </div>
  );
}

interface RunDetailsProps {
  readonly title: string;
  readonly run: PastRun;
  readonly clock: Clock;
  readonly actions: RunActions;
}

/** The partition key or inclusive range this batch loads. */
export function runPartition({ partition, partitionRange }: PastRun): string | undefined {
  if (partition !== undefined || partitionRange === undefined) {
    return partition;
  }
  const { first, last } = partitionRange;
  return first === last ? first : `${first} – ${last}`;
}

export function RunDetails({ title, run, clock, actions }: RunDetailsProps): ReactNode {
  const { word, tone } = STATUS[run.status];
  const starter = starterOf(run);
  const partition = runPartition(run);
  const running = inFlight(run.status);
  return (
    <div className="flex flex-col gap-2.5 text-[13px]">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-semibold text-foreground" title={run.job}>
          {title}
        </h3>
        <StatusChip tone={tone}>{word}</StatusChip>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3.5 gap-y-1">
        <dt className="text-fg-3">{run.startedAt === undefined ? "Queue" : "Ran"}</dt>
        <dd className="tabular-nums">
          <Ran run={run} clock={clock} />
        </dd>
        {starter === undefined ? null : (
          <>
            <dt className="text-fg-3">Started by</dt>
            <dd className="break-words">{starter}</dd>
          </>
        )}
        {partition === undefined ? null : (
          <>
            <dt className="text-fg-3">Loads</dt>
            <dd className="break-words">{partition}</dd>
          </>
        )}
      </dl>
      {run.waiting === undefined ? null : (
        <p className="text-[12.5px] text-fg-2">{run.waiting.why}</p>
      )}
      {run.status === "failed" ? <Reason id={run.id} getRun={actions.getRun} /> : null}
      {actions.sampleRetry?.failedRun === run.id ? (
        <RetrySampleRun retry={actions.sampleRetry} />
      ) : null}
      {running && run.cancelable !== false ? <Cancel run={run} actions={actions} /> : null}
    </div>
  );
}
