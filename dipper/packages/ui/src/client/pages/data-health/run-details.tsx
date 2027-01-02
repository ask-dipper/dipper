// What the timeline says about one run when it is selected: when it ran and for how long, what
// started it, why it failed or why it waits, and Cancel for a run still in flight
// (concept/data-stack.md#runs).
import type { SayOf } from "@dipper/wording";
import { Problem } from "../../states/problem.tsx";
import { ConfirmAction } from "../../components/confirm-action.tsx";
import { StatusChip } from "../../components/status-chip.tsx";
import { inFlight, STAGE_WORD, stageOf } from "../../data/run-status.ts";
import { scheduleTitle, type OneRun } from "@dipper/core/browser";
import { useCallback, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { useAction } from "../../data/action.ts";
import { useLoad } from "../../data/load.ts";
import type { Clock } from "../../data/clock.ts";
import { When } from "../../components/as-of-time.tsx";
import type { EmptyTableCommands } from "../../stack-api.ts";
import { EmptyTable } from "./empty-table.tsx";
import { durationInWords, ms, type PastRun } from "./timeline-model.ts";
import { usePageChat } from "../../page-chat.ts";
import { useWording } from "../../wording/level.tsx";
import { DATA_HEALTH } from "../../wording/data-health.ts";

/** What the details read and do about one run. */
export interface RunActions {
  readonly getRun: (run: string) => Promise<OneRun>;
  /** Unset for someone who may not cancel runs. */
  readonly cancelRun?: ((run: string) => Promise<unknown>) | undefined;
  /** Unset for someone who may not confirm that a table is empty. */
  readonly emptyTable?: EmptyTableCommands | undefined;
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
  Record<PastRun["status"] | "canceling", { readonly word: string; readonly tone: string }>
> = {
  succeeded: { word: "Succeeded", tone: "bg-good-bg text-good" },
  failed: { word: "Failed", tone: "bg-bad-bg text-bad" },
  running: { word: "Running", tone: "bg-info-bg text-info" },
  queued: { word: "Queued", tone: "bg-neutral-bg text-neutral" },
  canceling: { word: "Canceling", tone: "bg-neutral-bg text-neutral" },
  canceled: { word: "Canceled", tone: "bg-neutral-bg text-neutral" },
};

/** The run's chip: what it does now where that is known, else how it stands. */
export function chipOf(run: PastRun): { readonly word: string; readonly tone: string } {
  const stage = stageOf(run)?.stage;
  if (stage === undefined) {
    return STATUS[run.status];
  }
  const { tone } = STATUS[stage === "waiting" ? "queued" : "running"];
  return { word: STAGE_WORD[stage], tone };
}

const whyWaiting = (run: PastRun): string | undefined => run.waiting?.why ?? stageOf(run)?.why;

/** What started the run, in words. */
function starterOf(run: PastRun, say: SayOf<typeof DATA_HEALTH>): string | undefined {
  if (run.schedule !== undefined) {
    return `${scheduleTitle(run.schedule, run.job)} schedule`;
  }
  if (run.startedBy !== undefined) {
    return run.startedBy;
  }
  if (run.backfill === true) {
    return say("startedByBackfill");
  }
  return run.sensor === undefined ? undefined : say("startedBySensor", { sensor: run.sensor });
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
  children,
}: {
  readonly id: string;
  /** What a person can do about it, below the reason. */
  readonly children?: (run: OneRun) => ReactNode;
  readonly getRun: RunActions["getRun"];
}): ReactNode {
  const say = useWording(DATA_HEALTH);
  const chat = usePageChat();
  const one = useLoad(
    useCallback(async () => getRun(id), [getRun, id]),
    { followWrites: false },
  );
  if (one.state === "loading") {
    return <p className="text-caption text-fg-3">Reading why it failed…</p>;
  }
  if (one.state === "failed") {
    return (
      <div className="rounded-chip bg-bad-bg px-2.5 py-2 text-caption text-bad">
        <p role="alert">Couldn’t read why this run failed. {one.message}</p>
        <Button type="button" size="xs" variant="outline" onClick={one.retry}>
          Try again
        </Button>
      </div>
    );
  }
  const reason = one.value.reason;
  return (
    <>
      <p className="rounded-chip bg-bad-bg px-2.5 py-2 text-caption break-words text-bad">
        {reason ?? say(chat === undefined ? "noReasonNoChat" : "noReason")}
      </p>
      {children?.(one.value)}
    </>
  );
}

/** Cancel, which asks once more: a running load stops partway. */
function Cancel({ run, actions }: { readonly run: PastRun; readonly actions: RunActions }) {
  const cancel = useAction({ again: true });
  const { cancelRun } = actions;
  if (cancelRun === undefined) {
    return null;
  }
  return (
    <div className="flex flex-col gap-1.5">
      <Problem text={cancel.problem} className="text-caption text-bad" />
      <ConfirmAction
        className="flex flex-wrap items-center gap-1.5"
        size="xs"
        confirm={cancel.busy ? "Canceling…" : "Cancel run"}
        keep="Keep it"
        busy={cancel.busy}
        onConfirm={() => {
          cancel.run(async () => {
            await cancelRun(run.id);
            actions.changed();
          });
        }}
        trigger={(ask) => (
          <Button size="xs" variant="ghost" className="self-start" onClick={ask}>
            Cancel this run…
          </Button>
        )}
      >
        <span className="mr-auto text-caption text-fg-2">
          {run.status === "running" ? "It stops where it is." : "It never starts."}
        </span>
      </ConfirmAction>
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
      <p role="status" className="text-caption text-fg-2">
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
  const say = useWording(DATA_HEALTH);
  const { word, tone } = chipOf(run);
  const why = whyWaiting(run);
  const starter = starterOf(run, say);
  const partition = runPartition(run);
  const running = inFlight(run.status);
  return (
    <div className="flex flex-col gap-2.5 text-label">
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
      {why === undefined ? null : <p className="text-caption text-fg-2">{why}</p>}
      {run.status === "failed" ? (
        <Reason id={run.id} getRun={actions.getRun}>
          {(failed) => {
            const at = failed.failure?.emptied;
            return at === undefined || actions.emptyTable === undefined ? null : (
              <EmptyTable at={at} api={actions.emptyTable} changed={actions.changed} />
            );
          }}
        </Reason>
      ) : null}
      {actions.sampleRetry?.failedRun === run.id ? (
        <RetrySampleRun retry={actions.sampleRetry} />
      ) : null}
      {running && run.cancelable !== false ? <Cancel run={run} actions={actions} /> : null}
    </div>
  );
}
