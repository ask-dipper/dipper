// The Data health page (concept/interface.md, "Data health page"), which the avatar menu, an
// app's "As of", and the agent open: every run of the last hours or days on a timeline, then each
// load with a row for each schedule that starts it. Developers pick how often each schedule runs,
// or switch it off, and start a row's run. A load kept by day opens its days from History, where
// developers load the ones missing. Developers also see each pipe's draft as a row of its own in
// Loads, and publish or discard it there, and what dbt checks left in the warehouse. While it is open the page reads again on its own: every 15
// seconds while a run is queued or running, every minute otherwise, and never while the tab is
// hidden.
import type { LoadList, RunHistory } from "@dipper/core/browser";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { api as dipperApi, type Api } from "../../api.ts";
import { Tag } from "../../components/tag.tsx";
import { useClock } from "../../data/clock.ts";
import { useLoad, type Load } from "../../data/load.ts";
import { inFlight } from "../../data/run-status.ts";
import { useRefreshes } from "../../data/refresh.ts";
import { usePageTitle } from "../../states/title.ts";
import { storedChoice } from "../../browser/stored.ts";
import { CheckTablesCard } from "./check-tables.tsx";
import { LoadsCard, type LoadCommands } from "./loads.tsx";
import { NOT_SET_UP } from "./parts.tsx";
import { withLoggedError } from "./logged-error.ts";
import { RunsCard } from "./timeline.tsx";
import type { RunActions } from "./run-details.tsx";
import { RANGES, rangeOf, type Range } from "./timeline-model.ts";
import { Updated } from "./updated.tsx";

type HealthReads = Pick<Api, "listLoads" | "calendar" | "runHistory" | "getRun" | "loadHistory">;

/** The commands the page uses. Tests and stories pass their own. */
type HealthApi = HealthReads &
  LoadCommands &
  Pick<Api, "cancelRun" | "emptyTable" | "runLog" | "listCheckTables">;

interface SampleHealth {
  readonly reads: HealthReads;
  readonly retry: {
    readonly failedRun: string;
    readonly successfulRun: string;
    readonly simulate: () => void;
  };
}

interface DataHealthPageProps {
  readonly api?: HealthApi;
  /** An isolated set of demo reads and the only action offered on them. */
  readonly sample?: SampleHealth;
  /** Whether the person switches schedules and starts loads here, or only reads how each stands. */
  readonly runsLoads?: boolean;
  /** The moment "today" is read from, for tests and stories. */
  readonly now?: Date;
}

/** How often the page reads again while a run is queued or running, and how many of those make
 * one reading while none is. */
const BUSY_MS = 15_000;
const IDLE_EVERY = 4;

const HOUR_MS = 3_600_000;

/** The jobs with a run of a history load queued or running, from the runs the page reads. */
function historyLoading(history: Load<RunHistory>): ReadonlySet<string> {
  const runs = history.state === "loaded" ? history.value.runs : [];
  return new Set(
    runs.filter((run) => run.backfill === true && inFlight(run.status)).map(({ job }) => job),
  );
}

/** Whether the stack has a Dagster, from the reading of its runs, once that ends. */
const dagsterOf = (history: Load<RunHistory>): boolean | undefined =>
  history.state === "loading"
    ? undefined
    : !(history.state === "failed" && history.code === NOT_SET_UP);

/** Whether any load's last run hasn't ended. */
const loadsInFlight = (list: LoadList): boolean =>
  list.loads.some(({ lastRun }) => inFlight(lastRun?.status));

/** The range this browser keeps, so the timeline opens on the one the person picked last. */
const keptRange = storedChoice(
  "dipper.runs-range",
  RANGES.map(({ key }) => key),
  "24h",
);

/**
 * The runs of the timeline's range, read again as the page ticks: each tick while one is in
 * flight, each fourth otherwise, and at once after a run is canceled here.
 */
function useRuns(api: HealthReads, now: Date | undefined, ticks: number, isSample: boolean) {
  const [range, pick] = useState<Range>(() => rangeOf(isSample ? "24h" : keptRange.read()));
  const setRange = useCallback(
    (next: Range) => {
      if (!isSample) {
        keptRange.write(next.key);
      }
      pick(next);
    },
    [isSample],
  );
  const [changes, setChanges] = useState(0);
  const read = useCallback(
    async (signal: AbortSignal): Promise<RunHistory> => {
      const from = (now?.getTime() ?? Date.now()) - range.hours * HOUR_MS;
      return api.runHistory(new Date(from).toISOString(), signal);
    },
    [api, now, range],
  );
  const runsInFlight = (history: RunHistory) => history.runs.some(({ status }) => inFlight(status));
  const history = useLoad(read, {
    again: changes,
    poll: { ticks, idleEvery: IDLE_EVERY, busy: runsInFlight },
  });
  const busy = history.state === "loaded" && runsInFlight(history.value);
  const changed = useCallback(() => {
    setChanges((count) => count + 1);
  }, []);
  return { history, range, setRange, busy, changed };
}

/**
 * The loads, read again as the page ticks: each tick while a run is in flight, each fourth
 * otherwise, and at once after a run starts here, when the timeline reads again too.
 */
function useLoads(
  api: HealthReads,
  ticks: number,
  runs: { readonly busy: boolean; readonly changed: () => void },
) {
  const [starts, setStarts] = useState(0);
  const listLoads = useCallback(
    async (signal: AbortSignal) => {
      const list = await api.listLoads(signal);
      return { ...list, updatedAt: Date.now() };
    },
    [api],
  );
  const loads = useLoad(listLoads, {
    again: starts,
    poll: { ticks, idleEvery: IDLE_EVERY, busy: loadsInFlight, alsoBusy: runs.busy },
  });
  const updatedAt = loads.state === "loaded" ? loads.value.updatedAt : undefined;
  const { changed } = runs;
  const started = useCallback(() => {
    setStarts((count) => count + 1);
    changed();
  }, [changed]);
  return { loads, updatedAt, started };
}

function HealthHeading({ sample, updatedAt }: { sample: boolean; updatedAt?: number | undefined }) {
  return (
    <header className="flex flex-col gap-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h1 className="text-display font-bold tracking-tight text-foreground">Data health</h1>
        {sample ? <Tag>Sample data</Tag> : <Updated at={updatedAt} />}
      </div>
      <p className="text-body text-fg-2">
        {sample
          ? "Explore Acme’s sample runs and loads. No live sources are connected."
          : "How the loads that bring this Dipper’s data in are running."}
      </p>
    </header>
  );
}

function retryOf(
  sample: SampleHealth | undefined,
  history: Load<RunHistory>,
  started: () => void,
): RunActions["sampleRetry"] {
  if (sample === undefined) {
    return undefined;
  }
  const { retry } = sample;
  return {
    failedRun: retry.failedRun,
    done:
      history.state === "loaded" && history.value.runs.some(({ id }) => id === retry.successfulRun),
    simulate: () => {
      retry.simulate();
      started();
    },
  };
}

/** What a developer may change about a run. */
const runChanges = (writes: HealthApi | undefined) => ({
  cancelRun: writes?.cancelRun,
  emptyTable: writes?.emptyTable,
});

export function DataHealthPage({
  api = dipperApi,
  runsLoads,
  now,
  sample,
}: DataHealthPageProps): ReactNode {
  usePageTitle("Data health");
  const isSample = sample !== undefined;
  const reads = sample?.reads ?? api;
  const writes = runsLoads === true && !isSample ? api : undefined;
  const getRun = useMemo(
    () => (writes === undefined ? reads.getRun : withLoggedError(writes)),
    [writes, reads],
  );
  const ticks = useRefreshes(isSample ? undefined : BUSY_MS);
  const runs = useRuns(reads, now, ticks, isSample);
  const { loads, updatedAt, started } = useLoads(reads, ticks, runs);
  const clock = useClock(reads, now);
  const loading = useMemo(() => historyLoading(runs.history), [runs.history]);
  return (
    <main className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-6 pt-8 pb-16">
      <HealthHeading sample={isSample} updatedAt={updatedAt} />
      <RunsCard
        history={runs.history}
        loads={loads.state === "loaded" ? loads.value.loads : []}
        clock={clock}
        range={runs.range}
        setRange={runs.setRange}
        actions={{
          getRun,
          ...runChanges(writes),
          changed: runs.changed,
          sampleRetry: retryOf(sample, runs.history, started),
        }}
      />
      <LoadsCard
        load={loads}
        clock={clock}
        hasDagster={dagsterOf(runs.history)}
        changes={writes === undefined ? undefined : { api: writes, started }}
        history={{ read: reads.loadHistory, ticks, loading }}
        getRun={getRun}
      />
      {writes === undefined ? null : <CheckTablesCard api={writes} clock={clock} ticks={ticks} />}
    </main>
  );
}
