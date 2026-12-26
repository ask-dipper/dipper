// Records days copied from another pipeline as loaded, in a load's History dialog: name the days,
// check the copy, leave out the days it missed, then record the rest
// (docs/guide/adopt-copied-history.md).
import {
  listed,
  type AdoptAsk,
  type AdoptReport,
  type AdoptStatus,
  type HistorySpan,
} from "@dipper/core/browser";
import { useCallback, useEffect, useEffectEvent, useId, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Checkbox } from "../../../vendor/shadcn/checkbox.tsx";
import { useAction } from "../../data/action.ts";
import { counted } from "../../data/format.ts";
import { useLoad, type Load } from "../../data/load.ts";
import { useRefreshes } from "../../data/refresh.ts";
import { inFlight } from "../../data/run-status.ts";
import { ApiError } from "../../api.ts";
import type { AdoptHistoryCommands } from "../../stack-api.ts";
import { Problem } from "../../states/problem.tsx";
import { DaysToCheck, inWords, joinedSpans, type CopiedDays } from "./history-adopt-days.tsx";

interface Props {
  readonly api: AdoptHistoryCommands;
  readonly load: string;
  /** The load's first day, and today. */
  readonly first: string;
  readonly today: string;
  /** Whether Dagster is still checking an earlier start date, which a check or an apply waits for. */
  readonly waiting: boolean;
  readonly changed: () => void;
  /** Told whether a check or an apply is going, or an apply may be with no run to follow. */
  readonly onGoing: (going: boolean) => void;
}

/** The run being read, and exactly what it was asked, so an apply repeats its preview. */
interface Work {
  readonly step: "preview" | "apply";
  readonly id: string;
  readonly ask: AdoptAsk;
}

/** Whether an apply's days are recorded, with or without the counts of them. */
const isRecorded = (work: Work | undefined, status: Load<AdoptStatus>): boolean =>
  work?.step === "apply" && status.state === "loaded" && status.value.run.status === "succeeded";

/** The run's status, read until it ends, and `changed` told once an apply has ended. */
function useStatus(api: AdoptHistoryCommands, work: Work | undefined, changed: () => void) {
  const [ended, setEnded] = useState<string>();
  const over = work !== undefined && work.id === ended;
  const ticks = useRefreshes(work === undefined || over ? undefined : 4_000);
  const read = useCallback(async () => {
    if (work === undefined) {
      throw new Error("There is no copied history to read.");
    }
    const now = await api.status(work.id);
    if (!inFlight(now.run.status)) {
      setEnded(now.run.id);
    }
    return now;
  }, [api, work]);
  const status = useLoad(work === undefined ? undefined : read, {
    poll: { ticks, busy: (now) => inFlight(now.run.status), idleEvery: 2 },
  });
  const tell = useEffectEvent(changed);
  // One that failed or was canceled partway may have recorded some days too.
  const applied = over && work.step === "apply";
  useEffect(() => {
    if (applied) {
      tell();
    }
  }, [applied]);
  return status;
}

/**
 * Whether a failed request may have started its run all the same: no reply came, or Dagster's went
 * astray. Any other code is a refusal, so nothing started.
 */
const mayHaveStarted = (error: unknown): boolean =>
  !(error instanceof ApiError) ||
  error.code === undefined ||
  error.code === "upstream" ||
  error.code === "unsure";

const MAY_BE_RECORDING =
  "Recording may have started, so don’t record these days again yet. Look for a “Record copied history” run under Runs in Data health. If there is one, open History again once it ends to see the recorded days. If there is none, check the copy again.";

function useWork({ api, load, changed }: Pick<Props, "api" | "load" | "changed">) {
  const [work, setWork] = useState<Work>();
  // Set once an apply may have started without a run to follow, so its check can't start another.
  const [unsure, setUnsure] = useState(false);
  const { busy, problem, run, clear } = useAction({ again: true });
  const status = useStatus(api, work, changed);
  const drop = () => {
    setWork(undefined);
    setUnsure(false);
  };
  return {
    work,
    status,
    busy,
    unsure,
    problem: unsure && problem !== undefined ? `${problem} ${MAY_BE_RECORDING}` : problem,
    reset: () => {
      drop();
      clear();
    },
    preview: (days: HistorySpan, leaveOut: readonly HistorySpan[]) => {
      const ask = { load, ...days, ...(leaveOut.length === 0 ? {} : { leaveOut: [...leaveOut] }) };
      run(async () => {
        drop();
        const { run: started } = await api.preview(ask);
        setWork({ step: "preview", id: started.id, ask });
        changed();
      });
    },
    apply: ({ id, ask }: Work, { total, emptyTotal, unchecked, absentTables }: AdoptReport) => {
      const tables = Object.keys(unchecked);
      const seen = {
        preview: id,
        rows: total,
        emptyDays: emptyTotal,
        ...(tables.length === 0 ? {} : { unchecked: tables }),
        ...(absentTables.length === 0 ? {} : { absentTables }),
      };
      // The check stays until the apply starts, so a refusal doesn't cost the person another one.
      run(async () => {
        try {
          const { run: started } = await api.apply({ ...ask, ...seen });
          setWork({ step: "apply", id: started.id, ask });
        } catch (error) {
          if (mayHaveStarted(error)) {
            setUnsure(true);
            changed();
          }
          throw error;
        }
        changed();
      });
    },
  };
}

export function HistoryAdopt(props: Props): ReactNode {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="self-start"
        disabled={props.waiting}
        onClick={() => {
          setOpen(true);
        }}
      >
        Record copied history
      </Button>
    );
  }
  return <AdoptForm {...props} />;
}

function AdoptForm(props: Props): ReactNode {
  const { first, today, waiting, onGoing } = props;
  const [days, setDays] = useState<CopiedDays>({ from: first, to: undefined, leaveOut: [] });
  const state = useWork(props);
  const { work, status, unsure, reset } = state;
  const running =
    work !== undefined && (status.state !== "loaded" || inFlight(status.value.run.status));
  const going = state.busy || running || unsure;
  useEffect(() => {
    onGoing(going);
    return () => {
      onGoing(false);
    };
  }, [going, onGoing]);
  const busy = state.busy || waiting;
  return (
    <section className="flex flex-col gap-2 border-t border-border pt-4">
      <h3 className="text-label font-semibold">Record copied history</h3>
      <p className="text-caption text-fg-2">
        If you copied this source’s raw tables from another pipeline, record the days they hold so
        the load goes on from there. Dipper checks the copy first and changes no rows.
      </p>
      {isRecorded(work, status) ? null : (
        <DaysToCheck
          first={first}
          today={today}
          days={days}
          locked={busy || running}
          change={(next) => {
            setDays(next);
            reset();
          }}
          check={(span) => {
            state.preview(span, days.leaveOut);
          }}
        />
      )}
      <Problem text={state.problem} />
      {work === undefined ? null : (
        <Progress
          key={work.id}
          work={work}
          status={status}
          busy={busy}
          unsure={unsure}
          again={(missed) => {
            const leaveOut = joinedSpans([...days.leaveOut, ...missed]);
            setDays({ ...days, leaveOut });
            state.preview({ from: work.ask.from, to: work.ask.to }, leaveOut);
          }}
          record={(report) => {
            state.apply(work, report);
          }}
        />
      )}
    </section>
  );
}

function Said({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <p role="status" className="text-caption text-fg-2">
      {children}
    </p>
  );
}

interface ProgressProps {
  readonly work: Work;
  readonly status: Load<AdoptStatus>;
  readonly busy: boolean;
  /** Whether this check's days may be being recorded already. */
  readonly unsure: boolean;
  readonly again: (leaveOut: readonly HistorySpan[]) => void;
  readonly record: (report: AdoptReport) => void;
}

const GOING = {
  preview:
    "Checking the copied tables… Keep this open until you’ve recorded the days. If you close it, you’ll have to check again.",
  apply:
    "Recording the days… Keep this open to see how it ends. Closing it doesn’t stop the recording.",
};

function Progress({ work, status, ...review }: ProgressProps): ReactNode {
  if (status.state === "failed") {
    return (
      <>
        <Problem text={status.message} />
        <Said>Still checking the run…</Said>
      </>
    );
  }
  if (status.state === "loading" || inFlight(status.value.run.status)) {
    return <Said>{GOING[work.step]}</Said>;
  }
  const { report } = status.value;
  if (isRecorded(work, status)) {
    return <Recorded ask={work.ask} report={report} />;
  }
  if (report === undefined) {
    return <Problem text={endedWithout(work, status.value)} />;
  }
  return <Review ask={work.ask} report={report} {...review} />;
}

/** Why a run that ended has nothing to show. An apply can stop after it recorded some days. */
function endedWithout({ step }: Work, { run, problem }: AdoptStatus): string {
  const why = problem ?? run.reason ?? "The run ended without a report.";
  return step === "preview" || why.includes("Nothing was recorded")
    ? why
    : `${why} Some days may be recorded. Check the copy again to record the rest.`;
}

interface RecordedProps {
  readonly ask: AdoptAsk;
  /** Unset where the run logged more than Dipper reads. Its days are recorded all the same. */
  readonly report: AdoptReport | undefined;
}

function Recorded({ ask, report }: RecordedProps): ReactNode {
  return (
    <>
      <Said>Recorded. The load now goes on from these days.</Said>
      {report === undefined ? (
        <p className="text-caption text-fg-2">
          Dipper couldn’t read how many days each table gained. The days above show what is loaded,
          so there is nothing to record again.
        </p>
      ) : (
        <ul className="list-disc pl-4 text-caption text-fg-2 tabular-nums">
          {Object.entries(report.recorded).map(([table, days]) => (
            <li key={table}>
              {table}: {counted(days, "new day")}
            </li>
          ))}
        </ul>
      )}
      <p className="text-caption text-fg-2">
        {ask.leaveOut === undefined
          ? "Next, start the load."
          : `Next, load the days you left out (${ask.leaveOut.map(inWords).join(", ")}), then start the load.`}
      </p>
    </>
  );
}

interface ReviewProps extends Pick<ProgressProps, "busy" | "unsure" | "again" | "record"> {
  readonly ask: AdoptAsk;
  readonly report: AdoptReport;
}

/** Each empty span once, with the tables that have no row in it. */
function emptySpans({ emptyDays }: AdoptReport) {
  const found = new Map<string, { readonly span: HistorySpan; readonly tables: string[] }>();
  for (const [table, { spans }] of Object.entries(emptyDays)) {
    for (const span of spans) {
      const key = `${span.from}/${span.to}`;
      const seen = found.get(key) ?? { span, tables: [] };
      seen.tables.push(table);
      found.set(key, seen);
    }
  }
  return [...found]
    .map(([key, each]) => ({ key, ...each }))
    .toSorted((a, b) => a.key.localeCompare(b.key));
}

/** What the copy holds, and the days that would be recorded. */
function Facts({ ask, report }: Pick<ReviewProps, "ask" | "report">): ReactNode {
  return (
    <>
      <p className="tabular-nums">
        The copy holds {counted(report.total, "row")} for {report.source}, nested tables included.{" "}
        {counted(report.days, "day")} from {inWords(ask)} can be recorded.
        {ask.leaveOut === undefined ? null : " The days left out stay unloaded."}
      </p>
      <ul className="list-disc pl-4 tabular-nums">
        {Object.entries(report.rows).map(([table, rows]) => (
          <li key={table}>
            {table}: {counted(rows, "row")}
          </li>
        ))}
      </ul>
    </>
  );
}

interface EmptyDaysProps {
  readonly spans: ReturnType<typeof emptySpans>;
  readonly missed: ReadonlySet<string>;
  readonly onChange: (missed: ReadonlySet<string>) => void;
}

/** The days with no rows, to say which the other pipeline missed. */
function EmptyDays({ spans, missed, onChange }: EmptyDaysProps): ReactNode {
  if (spans.length === 0) {
    return null;
  }
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5">
        These days have no rows. Choose the ones the other pipeline missed, and leave quiet days
        alone.
      </legend>
      <div className="flex max-h-48 flex-col gap-1.5 overflow-y-auto">
        {spans.map(({ key, span, tables }) => (
          <Choice
            key={key}
            checked={missed.has(key)}
            onChange={(on) => {
              const others = [...missed].filter((each) => each !== key);
              onChange(new Set(on ? [...others, key] : others));
            }}
          >
            {inWords(span)} ({tables.join(", ")})
          </Choice>
        ))}
      </div>
    </fieldset>
  );
}

function Review({ ask, report, busy, unsure, again, record }: ReviewProps): ReactNode {
  const [missed, setMissed] = useState<ReadonlySet<string>>(new Set());
  const [compared, setCompared] = useState(false);
  const [neverHad, setNeverHad] = useState(false);
  const spans = emptySpans(report);
  const unchecked = Object.entries(report.unchecked);
  const leaveOut = spans.filter(({ key }) => missed.has(key)).map(({ span }) => span);
  const absent = report.absentTables;
  const judged = (unchecked.length === 0 || compared) && (absent.length === 0 || neverHad);
  return (
    <div className="flex flex-col gap-3 text-caption text-fg-2">
      <Facts ask={ask} report={report} />
      <EmptyDays spans={spans} missed={missed} onChange={setMissed} />
      {absent.length === 0 ? null : (
        <Choice checked={neverHad} onChange={setNeverHad}>
          The copy doesn’t have {listed(absent)}. I checked that the other pipeline never had rows
          for {absent.length === 1 ? "it" : "them"}.
        </Choice>
      )}
      {unchecked.length === 0 ? null : (
        <Choice checked={compared} onChange={setCompared}>
          I compared what Dipper couldn’t check:{" "}
          {unchecked.map(([table, what]) => `${what.join(" and ")} of ${table}`).join(", ")}
        </Choice>
      )}
      {leaveOut.length > 0 ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="self-start"
          disabled={busy}
          onClick={() => {
            again(leaveOut);
          }}
        >
          Leave these out and check again
        </Button>
      ) : (
        <Button
          type="button"
          size="sm"
          className="self-start"
          disabled={busy || unsure || !judged}
          onClick={() => {
            record(report);
          }}
        >
          Record {counted(report.days, "day")} as loaded
        </Button>
      )}
    </div>
  );
}

interface ChoiceProps {
  readonly checked: boolean;
  readonly onChange: (on: boolean) => void;
  readonly children: ReactNode;
}

function Choice({ checked, onChange, children }: ChoiceProps): ReactNode {
  const id = useId();
  return (
    <div className="flex items-start gap-2">
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={(on) => {
          onChange(on === true);
        }}
      />
      <label htmlFor={id}>{children}</label>
    </div>
  );
}
