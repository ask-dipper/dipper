import type { LoadRun, OneRun, TrimPreview, TrimStatus } from "@dipper/core/browser";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Problem } from "../../components/problem.tsx";
import { formatAsOf } from "../../data/as-of.ts";
import type { Clock } from "../../data/clock.ts";
import { formatCount, formatDay } from "../../data/format.ts";
import { errorMessage, useLoad } from "../../data/load.ts";
import { sinceText } from "../../data/when.ts";
import { useRefreshes } from "../../data/refresh.ts";
import { inFlight } from "../../data/run-status.ts";
import type { TrimHistoryCommands } from "../../stack-api.ts";
import { localDateOf } from "../../inputs/date-range.ts";
import { DayPopover } from "./day-picker.tsx";

interface Props {
  readonly api: TrimHistoryCommands;
  readonly load: string;
  readonly latest: string;
  readonly retainFrom?: string | undefined;
  readonly pending?: boolean | undefined;
  readonly trimRun?: string | undefined;
  /** The client's time zone, which the trim's times are written in. */
  readonly clock: Clock;
  readonly changed: () => void;
}

type Work =
  | { readonly step: "review"; readonly cutoff: string; readonly preview: TrimPreview }
  | { readonly step: "applied"; readonly id: string };

interface Progress {
  readonly trim: TrimStatus;
  readonly check?: OneRun;
}

const busy = (run: LoadRun | undefined) => inFlight(run?.status);
const failed = (run: LoadRun | undefined) => run?.status === "failed" || run?.status === "canceled";
const moving = ({ trim, check }: Progress) => busy(trim.run) || busy(check) || busy(trim.build);

function useTrimProgress(api: TrimHistoryCommands, work: Work | undefined, changed: () => void) {
  const [again, setAgain] = useState(0);
  const ticks = useRefreshes(work === undefined ? undefined : 4_000);
  const read = useCallback(async (): Promise<Progress> => {
    if (work === undefined) {
      throw new Error("There is no history trim to read.");
    }
    if (work.step === "applied") {
      return { trim: await api.status(work.id) };
    }
    const [trim, check] = await Promise.all([
      api.status(work.preview.run.id),
      api.check(work.preview.projectCheck.id),
    ]);
    return { trim, check };
  }, [api, work]);
  const progress = useLoad(work === undefined ? undefined : read, {
    again,
    poll: { ticks, busy: moving, idleEvery: 2 },
  });
  const refresh = useCallback(() => {
    setAgain((before) => before + 1);
    changed();
  }, [changed]);
  return { progress, refresh };
}

function useTrimRebuild(
  api: TrimHistoryCommands,
  result: Progress | undefined,
  changed: () => void,
) {
  const attempted = useRef<string>(undefined);
  const [problem, setProblem] = useState<string>();
  const run = result?.trim.run.id;
  const receipt = result?.trim.receipt;
  const build = result?.trim.build;
  const rebuild = useCallback(
    async (id: string, retry: boolean) => {
      setProblem(undefined);
      try {
        await api.rebuild(id, retry);
        changed();
      } catch (error) {
        setProblem(errorMessage(error));
      }
    },
    [api, changed],
  );
  useEffect(() => {
    if (
      run !== undefined &&
      receipt !== undefined &&
      build === undefined &&
      attempted.current !== receipt
    ) {
      attempted.current = receipt;
      void rebuild(run, false);
    }
  }, [build, rebuild, receipt, run]);
  return { rebuild, problem };
}

function useTrimSelection({ retainFrom, pending, trimRun }: Props) {
  const [day, setDay] = useState<string>();
  const [local, setWork] = useState<Work>();
  const cutoff = (pending === true ? retainFrom : (day ?? retainFrom)) ?? "";
  const work = useMemo<Work | undefined>(
    () => local ?? (trimRun === undefined ? undefined : { step: "applied", id: trimRun }),
    [local, trimRun],
  );
  return { cutoff, work, setDay, setWork };
}

function useTrimWork(props: Props) {
  const { api, load, changed } = props;
  const { cutoff, work, setDay, setWork } = useTrimSelection(props);
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string>();
  const { progress, refresh } = useTrimProgress(api, work, changed);
  const now = progress.state === "loaded" ? progress.value : undefined;
  const build = useTrimRebuild(api, work?.step === "applied" ? now : undefined, refresh);
  async function act(next: () => Promise<Work>) {
    setProblem(undefined);
    setWorking(true);
    try {
      setWork(await next());
    } catch (error) {
      setProblem(errorMessage(error));
      setWork(undefined);
    } finally {
      changed();
      setWorking(false);
    }
  }
  function edit(next: string) {
    setDay(next);
    setWork(undefined);
    setProblem(undefined);
  }
  function preview() {
    void act(async () => ({
      step: "review",
      cutoff,
      preview: await api.preview({ load, cutoff }),
    }));
  }
  function apply(review: Extract<Work, { step: "review" }>) {
    void act(async () => {
      const { run } = await api.apply({
        load,
        cutoff: review.cutoff,
        preview: review.preview.run.id,
        projectCheck: review.preview.projectCheck.id,
      });
      return { step: "applied", id: run.id };
    });
  }
  return {
    ...build,
    cutoff,
    work,
    working,
    problem: problem ?? build.problem,
    progress,
    now,
    edit,
    preview,
    apply,
  };
}

function validCutoff(cutoff: string, { latest, retainFrom }: Props): boolean {
  return cutoff !== "" && cutoff <= latest && cutoff >= (retainFrom ?? "");
}

export function HistoryTrim(props: Props): ReactNode {
  const field = useId();
  const state = useTrimWork(props);
  const blocked =
    state.working ||
    (state.work?.step === "applied" &&
      (state.progress.state === "loading" || busy(state.now?.trim.run)));
  return (
    <section className="flex flex-col gap-2 border-t border-border pt-4">
      <h3 className="text-[13px] font-semibold">Trim older data</h3>
      <p className="text-[12.5px] text-fg-2">
        Keep the data from one date onward. Your models stay as they are.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <label htmlFor={field} className="text-[12.5px] text-fg-2">
            Keep from
          </label>
          <CutoffPicker
            id={field}
            cutoff={state.cutoff}
            locked={blocked}
            {...props}
            onPick={state.edit}
          />
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={state.preview}
          disabled={blocked || !validCutoff(state.cutoff, props)}
        >
          {props.pending === true ? "Preview trim again" : "Preview trim"}
        </Button>
      </div>
      <TrimProgress state={state} clock={props.clock} />
    </section>
  );
}

/** How far back the calendar's year dropdown goes when no cutoff is saved yet. */
const TRIM_YEARS = 20;

interface CutoffPickerProps extends Props {
  readonly id: string;
  readonly cutoff: string;
  readonly locked: boolean;
  readonly onPick: (day: string) => void;
}

function CutoffPicker(props: CutoffPickerProps): ReactNode {
  const { id, cutoff, locked, latest, retainFrom, pending, onPick } = props;
  const last = localDateOf(latest);
  const first =
    retainFrom === undefined
      ? new Date(last.getFullYear() - TRIM_YEARS, 0, 1)
      : localDateOf(retainFrom);
  return (
    <DayPopover
      id={id}
      day={cutoff === "" ? undefined : cutoff}
      defaultMonth={last}
      startMonth={first}
      endMonth={last}
      disabled={[{ before: first }, { after: last }]}
      locked={locked || pending === true}
      onChange={onPick}
      trigger={
        cutoff === "" ? (
          <span className="font-normal text-fg-3">Choose a date</span>
        ) : (
          formatDay(cutoff)
        )
      }
    />
  );
}

function TrimProgress({
  state,
  clock,
}: {
  state: ReturnType<typeof useTrimWork>;
  clock: Clock;
}): ReactNode {
  const { progress, problem, work, now } = state;
  return (
    <>
      <Problem text={problem ?? (progress.state === "failed" ? progress.message : undefined)} />
      {work !== undefined && progress.state === "loading" ? (
        <TrimMessage>Reading the trim…</TrimMessage>
      ) : null}
      {now === undefined || work === undefined ? null : (
        <TrimReview
          work={work}
          result={now}
          clock={clock}
          disabled={state.working}
          apply={state.apply}
          retry={() => {
            void state.rebuild(now.trim.run.id, true);
          }}
        />
      )}
    </>
  );
}

function TrimMessage({ children }: { children: ReactNode }): ReactNode {
  return (
    <p role="status" className="text-[12.5px] text-fg-2">
      {children}
    </p>
  );
}

interface ReviewProps {
  readonly work: Work;
  readonly result: Progress;
  readonly clock: Clock;
  readonly disabled: boolean;
  readonly apply: (work: Extract<Work, { step: "review" }>) => void;
  readonly retry: () => void;
}

function failureReason({ run }: TrimStatus, check: OneRun | undefined): string | undefined {
  return failed(run) || failed(check)
    ? (run.reason ?? check?.reason ?? "The trim could not continue. Preview it again.")
    : undefined;
}

/** What the preview is doing while it counts, and for how long, so a slow count looks alive. */
function countingText({ run }: TrimStatus, clock: Clock): string {
  if (run.status === "queued") {
    return "Waiting to start. Another run of this source may be ahead of it.";
  }
  if (run.status !== "running" || run.startedAt === undefined) {
    return "Counting rows and checking the reporting models…";
  }
  const since = sinceText(run.startedAt, clock.now, clock.timezone);
  return `Counting rows and checking the reporting models. Started ${since}.`;
}

function TrimReview({
  work,
  result: { trim, check },
  clock,
  disabled,
  apply,
  retry,
}: ReviewProps): ReactNode {
  if (trim.receipt !== undefined) {
    return <TrimOutcome status={trim} clock={clock} retry={retry} />;
  }
  const reason = failureReason(trim, check);
  if (reason !== undefined) {
    return <Problem text={reason} />;
  }
  if (work.step === "applied") {
    return <TrimMessage>Removing the reviewed rows…</TrimMessage>;
  }
  if (trim.run.status !== "succeeded" || check?.status !== "succeeded") {
    return <TrimMessage>{countingText(trim, clock)}</TrimMessage>;
  }
  return (
    <div className="flex flex-col gap-2 text-[12.5px] text-fg-2">
      <p>
        Keep data from {formatDay(work.cutoff)} in {trim.timeZone}.
      </p>
      <TrimCounts rows={trim.rows} />
      <ul className="list-disc pl-4">
        {work.preview.warnings.map((warning) => (
          <li key={warning}>{warning}</li>
        ))}
      </ul>
      <Button
        type="button"
        variant="destructive"
        size="sm"
        className="self-start"
        disabled={disabled}
        onClick={() => {
          apply(work);
        }}
      >
        Delete before {formatDay(work.cutoff)}
      </Button>
    </div>
  );
}

function TrimCounts({ rows }: Pick<TrimStatus, "rows">): ReactNode {
  const nonzero = Object.entries(rows).filter(([, count]) => count > 0);
  if (nonzero.length === 0) {
    return <p>No rows before the cutoff were found.</p>;
  }
  return (
    <dl className="flex max-h-32 flex-col gap-1 overflow-y-auto tabular-nums">
      {nonzero.map(([table, count]) => (
        <div key={table} className="flex items-baseline justify-between gap-2">
          <dt className="break-all">{table}</dt>
          <dd>{formatCount(count)}</dd>
        </div>
      ))}
    </dl>
  );
}

function TrimAudit({ status, clock }: { status: TrimStatus; clock: Clock }): ReactNode {
  return (
    <>
      {status.cutoff === undefined ? null : (
        <p>
          Kept from {formatDay(status.cutoff)} in {status.timeZone}.
        </p>
      )}
      {status.appliedBy === undefined ? null : <p>Requested by {status.appliedBy}</p>}
      {status.build === undefined ? null : <p>Reporting build: {status.build.id}</p>}
      {status.appliedAt === undefined ? null : (
        <p>
          Finished{" "}
          <time dateTime={status.appliedAt}>
            {formatAsOf(status.appliedAt, clock.timezone, clock.now)}
          </time>
        </p>
      )}
    </>
  );
}

interface OutcomeProps {
  readonly status: TrimStatus;
  readonly clock: Clock;
  readonly retry: () => void;
}

function TrimOutcome({ status, clock, retry }: OutcomeProps): ReactNode {
  const { build } = status;
  if (failed(build)) {
    return (
      <div className="flex flex-col items-start gap-2 text-[12.5px] text-fg-2">
        <Problem text="The data was removed, but the reporting build did not finish." />
        <TrimAudit status={status} clock={clock} />
        <TrimCounts rows={status.rows} />
        <Button type="button" variant="outline" size="sm" onClick={retry}>
          Retry reporting build
        </Button>
      </div>
    );
  }
  return (
    <div role="status" className="flex flex-col gap-1 text-[12.5px] text-fg-2">
      <p>
        {build?.status === "succeeded"
          ? "Data removed and reports rebuilt."
          : "Data removed. The reports are waiting for a verified build."}
      </p>
      <TrimAudit status={status} clock={clock} />
      {build === undefined ? (
        <Button type="button" variant="outline" size="sm" className="self-start" onClick={retry}>
          Start reporting build
        </Button>
      ) : null}
      <TrimCounts rows={status.rows} />
    </div>
  );
}
