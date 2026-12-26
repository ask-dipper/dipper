// A load's History dialog, opened from its History button in the Loads table (history-button.tsx):
// the load's days as a strip and in words, then the Load history form for developers, or the
// history load under way (concept/data-stack.md#history). The Loads card reads the history the
// dialog shows (open-history.ts).
import { Problem } from "../../states/problem.tsx";
import {
  historyGoing,
  type HistoryDays,
  type HistoryLoad,
  type HistorySpan,
  type HistoryStarted,
  type LoadHistory,
  type OneLoad,
} from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../../vendor/shadcn/dialog.tsx";
import { errorMessage } from "../../data/load.ts";
import type { HealthCommands } from "../../stack-api.ts";
import { Block } from "../../states/skeleton.tsx";
import { TileError } from "../../states/tile-states.tsx";
import { ExtendHistory } from "./extend-history.tsx";
import { HistoryAdopt } from "./history-adopt.tsx";
import { HistoryForm } from "./history-form.tsx";
import { counted, formatDay } from "../../data/format.ts";
import { HistoryEnded, HistoryRunning } from "./history-run.tsx";
import { HistoryTrim } from "./history-trim.tsx";
import { DaysStrip, DaysFacts } from "./history-strip.tsx";
import type { OpenHistory } from "./open-history.ts";
import type { Clock } from "../../data/clock.ts";

/** What a developer does with a load's history. */
export interface HistoryChanges {
  readonly api: Pick<
    HealthCommands,
    "extendHistory" | "startHistory" | "cancelHistory" | "trimHistory" | "adoptHistory"
  >;
  /** Reads the runs again, once a history load starts or is canceled. */
  readonly started: () => void;
}

interface DialogProps {
  readonly load: OneLoad;
  /** The load's history, read by the card, which shows it on the load's button too. */
  readonly reading: OpenHistory;
  /** Unset for someone who may not start or cancel a history load. */
  readonly changes: HistoryChanges | undefined;
  readonly clock: Clock;
  readonly close: () => void;
}

function RetentionNote({ history }: { history: LoadHistory | undefined }): ReactNode {
  const from = history?.retainFrom;
  if (from === undefined) {
    return null;
  }
  if (history?.trimPending === true) {
    return (
      <p role="status" className="text-caption text-fg-2">
        The trim before {formatDay(from)} is not verified.
        {history.canTrim === true
          ? " A Developer can preview the same cutoff again once the trim run ends."
          : null}
      </p>
    );
  }
  return (
    <p className="text-caption text-fg-2">
      Dates before {formatDay(from)} are outside this load’s retention cutoff, not missing days.
    </p>
  );
}

interface TrimControlProps extends Pick<DialogProps, "reading" | "changes" | "clock"> {
  readonly load: string;
}

function TrimControl({ reading, load, changes, clock }: TrimControlProps): ReactNode {
  const { history, refresh, extending } = reading;
  if (changes === undefined || extending || history.state !== "loaded") {
    return null;
  }
  const shown = history.value;
  if (shown.trimBlocked !== undefined && shown.trimRun === undefined) {
    return <p className="text-caption text-fg-2">{shown.trimBlocked}</p>;
  }
  if ((shown.canTrim !== true && shown.trimBlocked === undefined) || shown.days === undefined) {
    return null;
  }
  return (
    <HistoryTrim
      key={shown.trimBlocked}
      blockedReason={shown.trimBlocked}
      api={changes.api.trimHistory}
      load={load}
      latest={shown.days.last}
      retainFrom={shown.retainFrom}
      pending={shown.trimPending}
      trimRun={shown.trimRun?.id}
      clock={clock}
      changed={() => {
        changes.started();
        refresh();
      }}
    />
  );
}

interface AdoptControlProps extends Omit<TrimControlProps, "clock"> {
  readonly onGoing: (going: boolean) => void;
}

/** Stays while Dagster checks an earlier start date, so the form keeps what it says. */
function AdoptControl({ reading, load, changes, onGoing }: AdoptControlProps): ReactNode {
  const { history, refresh, extending } = reading;
  if (changes === undefined || history.state !== "loaded") {
    return null;
  }
  const { canAdopt, days } = history.value;
  if (canAdopt !== true || days === undefined) {
    return null;
  }
  return (
    <HistoryAdopt
      api={changes.api.adoptHistory}
      load={load}
      first={days.first}
      today={days.last}
      waiting={extending}
      onGoing={onGoing}
      changed={() => {
        changes.started();
        refresh();
      }}
    />
  );
}

interface ExtensionProps {
  readonly reading: OpenHistory;
  readonly locked: boolean;
}

function HistoryExtension({ reading, locked }: ExtensionProps): ReactNode {
  const { history, extending, extend } = reading;
  const shown = history.state === "loaded" ? history.value : undefined;

  if (
    shown?.days === undefined ||
    // Until Dagster has the date client.yaml does, load.history doesn't say canExtend.
    (shown.canExtend !== true && !extending) ||
    historyGoing(shown.historyLoads[0]) ||
    extend === undefined
  ) {
    return null;
  }
  return (
    <ExtendHistory first={shown.days.first} checking={extending} locked={locked} save={extend} />
  );
}

/** Everything about the load's days in one dialog: the strip, the words, and loading them. */
export function HistoryDialog({ load, reading, changes, clock, close }: DialogProps): ReactNode {
  const { history, refresh } = reading;
  const shown = history.state === "loaded" ? history.value : undefined;
  const { problem, acts, after } = useActs(load.name, refresh, changes);
  const [adopting, setAdopting] = useState(false);
  const days = shown?.days;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          close();
        }
      }}
    >
      <DialogContent className="max-h-[90dvh] gap-5 overflow-y-auto rounded-card shadow-pop sm:max-w-[600px]">
        <DialogHeader>
          <DialogTitle>{load.title} history</DialogTitle>
          <DialogDescription>
            {days === undefined
              ? "Every day this load keeps, and loading the ones that aren’t loaded."
              : `Every day this load keeps, from ${formatDay(days.first)} to today. Days that aren’t loaded are missing from your numbers.`}
          </DialogDescription>
        </DialogHeader>
        <RetentionNote history={shown} />
        <HistoryExtension reading={reading} locked={adopting} />
        <Problem text={problem ?? reading.refused} className="text-label text-bad" />
        {history.state === "loading" ? (
          <div role="status" aria-label="Reading the load’s days" className="flex flex-col gap-3">
            <Block className="h-3.5 w-full" />
            <Block className="h-3.5 w-2/3" />
          </div>
        ) : history.state === "failed" ? (
          <TileError
            heading="Couldn’t read this load’s days."
            message={history.message}
            onRetry={history.retry}
          />
        ) : (
          <HistoryBody
            load={load}
            history={history.value}
            acts={acts}
            waiting={reading.extending}
            after={after}
            clock={clock}
            close={close}
          />
        )}
        <AdoptControl reading={reading} load={load.name} changes={changes} onGoing={setAdopting} />
        <TrimControl reading={reading} load={load.name} changes={changes} clock={clock} />
      </DialogContent>
    </Dialog>
  );
}

/** What the dialog's buttons do. */
interface Acts {
  readonly start: (span: HistorySpan, reload: boolean) => void;
  readonly cancel: (id: string) => void;
  readonly starting: boolean;
}

/**
 * Starting and canceling a history load, each of which reads the history again at once. The acts
 * are unset for someone who may not.
 */
function useActs(load: string, refresh: () => void, changes: HistoryChanges | undefined) {
  const [problem, setProblem] = useState<string>();
  const [starting, setStarting] = useState(false);
  const [after, setAfter] = useState<HistoryStarted>();
  if (changes === undefined) {
    return { problem, acts: undefined, after };
  }
  const attempt = async (change: () => Promise<void>) => {
    setProblem(undefined);
    try {
      await change();
      changes.started();
    } catch (error) {
      setProblem(errorMessage(error));
    }
    refresh();
  };
  const acts: Acts = {
    start: (span, reload) => {
      setStarting(true);
      void attempt(async () => {
        setAfter(await changes.api.startHistory({ load, ...span, reload }));
      }).finally(() => {
        setStarting(false);
      });
    },
    cancel: (id) => {
      void attempt(async () => {
        await changes.api.cancelHistory(id);
      });
    },
    starting,
  };
  return { problem, acts, after };
}

interface BodyProps {
  readonly load: OneLoad;
  readonly history: LoadHistory;
  readonly acts: Acts | undefined;
  /** Whether Dagster is still checking an earlier start date, which a start waits for. */
  readonly waiting: boolean;
  /** What the last start here said, if one started. */
  readonly after: HistoryStarted | undefined;
  readonly clock: Clock;
  readonly close: () => void;
}

function HistoryBody({ load, history, acts, waiting, after, clock, close }: BodyProps): ReactNode {
  const { days } = history;
  const run = history.historyLoads[0];
  if (days === undefined) {
    return (
      <p className="text-label text-fg-2">
        This load reads its source whole each run, so it has no past days to load. Run now brings it
        up to date.
      </p>
    );
  }
  return (
    <>
      <div className="flex flex-col gap-4">
        <DaysStrip days={days} run={run} label={`${load.title} days`} />
        <DaysFacts days={days} />
      </div>
      {historyGoing(run) ? (
        <div className="flex flex-col gap-3 border-t pt-4">
          <StartedWords after={after} run={run} />
          <HistoryRunning
            load={load}
            run={run}
            clock={clock}
            cancel={
              acts === undefined || run.cancelable === false
                ? undefined
                : () => {
                    acts.cancel(run.id);
                  }
            }
          />
          <CloseRow close={close} />
        </div>
      ) : (
        <NotRunning
          load={load}
          days={days}
          run={run}
          acts={acts}
          waiting={waiting}
          after={after}
          clock={clock}
          close={close}
        />
      )}
    </>
  );
}

interface NotRunningProps {
  readonly load: OneLoad;
  readonly days: HistoryDays;
  readonly run: HistoryLoad | undefined;
  readonly acts: Acts | undefined;
  /** Whether Dagster is still checking an earlier start date, which a start waits for. */
  readonly waiting: boolean;
  readonly after: HistoryStarted | undefined;
  readonly clock: Clock;
  readonly close: () => void;
}

/** How the last history load went, if one ran, then the form for a developer. */
function NotRunning({
  load,
  days,
  run,
  acts,
  waiting,
  after,
  clock,
  close,
}: NotRunningProps): ReactNode {
  return (
    <>
      {run === undefined ? null : (
        <div className="border-t pt-4">
          <HistoryEnded run={run} days={days} clock={clock} />
        </div>
      )}
      {acts === undefined ? (
        <CloseRow close={close} />
      ) : (
        <div className="flex flex-col gap-3 border-t pt-4">
          <h3 className="text-body font-semibold text-foreground">
            Load history
            {days.missingDays === 0 ? null : (
              <span className="font-normal text-fg-3">
                {" "}
                · {counted(days.missingDays, "day")} not loaded
              </span>
            )}
          </h3>
          {after !== undefined && after.historyLoad === undefined ? (
            <p role="status" className="text-caption text-fg-2">
              Every day asked for is loaded already, so nothing started.
            </p>
          ) : null}
          <HistoryForm
            key={`${days.first}:${run?.id ?? "none"}`}
            load={load}
            days={days}
            start={acts.start}
            starting={acts.starting}
            waiting={waiting}
            close={close}
          />
        </div>
      )}
    </>
  );
}

/** What the start here said: how many runs Dagster makes, and the loaded days it left out. */
function StartedWords({
  after,
  run,
}: {
  readonly after: HistoryStarted | undefined;
  readonly run: HistoryLoad;
}): ReactNode {
  if (after?.historyLoad?.id !== run.id) {
    return null;
  }
  const skipped =
    after.alreadyLoaded === 0
      ? ""
      : ` It leaves out the ${counted(after.alreadyLoaded, "day")} already loaded.`;
  return (
    <p role="status" className="text-caption text-fg-2 tabular-nums">
      Started. Dagster makes {counted(after.runs, "run")}, and{" "}
      {after.runs === 1 ? "it waits" : "each waits"} its turn.{skipped}
    </p>
  );
}

function CloseRow({ close }: { readonly close: () => void }): ReactNode {
  return (
    <div className="flex justify-end">
      <Button variant="ghost" onClick={close}>
        Close
      </Button>
    </div>
  );
}
