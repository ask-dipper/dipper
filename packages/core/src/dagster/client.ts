// Dagster's GraphQL transport and the ports a stack builds over it. Dagster's API has no
// sign-in, so its address is one only the stack's own network reaches.
import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import { noReply, within, type Upstream } from "../upstream.ts";
import type { LoadRunner } from "../loads/runner.ts";
import { CHECK_JOB, RULES_JOB, type DbtChecks } from "../dbt/checks.ts";
import {
  AFTER_TRIM,
  TRIM_APPLY,
  TRIM_JOB,
  trimApplyKey,
  type Drops,
} from "../loads/drop-runner.ts";
import { DBT_BUILD_JOB } from "../loads/pipelines-jobs.ts";
import { checkFilter, readCheck, latestCheck } from "./checks.ts";
import { PIPE_CHECK_JOB, type PipeChecks } from "../pipes/checks.ts";
import { latestPipeCheck, pipeCheckFilter } from "./pipe-checks.ts";
import type { Lookups } from "../sources/table-option.ts";
import { lookedUp, runFilter } from "./lookups.ts";
import type { Ask, Question } from "./ask.ts";
import { findJob, launch } from "./job-operations.ts";
import { lakeMovesThrough, type LakeMoves } from "./lake-moves.ts";
import { loadsThrough, startableLoad } from "./load-jobs.ts";
import { readsThrough } from "./overview.ts";
import type { DagsterReads } from "./reads.ts";
import { finishedTrimApplies, latestTaggedRun, runsThrough, trimRevisions } from "./runs.ts";
import type { Runs } from "../loads/run-reader.ts";
import { historiesThrough } from "./history.ts";
import type { LoadHistories } from "../loads/history.ts";

/** Dagster answers a listing or queues a run within seconds. */
const TIMEOUT_MS = 15_000;

function dagsterUpstream(url: string, timeoutMs: number): Upstream {
  return {
    name: "Dagster",
    timedOut: `Dagster didn't answer within ${String(timeoutMs / 1000)} seconds.`,
    unreachable: `Can't reach Dagster at ${url}.`,
  };
}

/** Asks Dagster one question and reads its reply as the schema says. */
async function fetchGraphQL<T extends TSchema>(
  url: string,
  { query, variables, signal, timeoutMs = TIMEOUT_MS }: Question,
  schema: T,
): Promise<Static<T>> {
  const response = await fetch(`${url}/graphql`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query, variables }),
    signal: within(timeoutMs, signal),
  }).catch((error: unknown) => {
    throw noReply(dagsterUpstream(url, timeoutMs), error, signal);
  });
  if (!response.ok) {
    throw new CommandError("upstream", `Dagster failed (${String(response.status)}).`);
  }
  const reply: unknown = await response.json().catch((error: unknown) => {
    throw new CommandError("upstream", "Dagster sent a reply that isn't JSON.", { cause: error });
  });
  if (!Value.Check(schema, reply)) {
    throw new CommandError("upstream", "Dagster sent a reply Dipper can't read.");
  }
  return reply;
}

function askAt(url: string): Ask {
  return async (question, schema) => fetchGraphQL(url, question, schema);
}

/** Lists and starts the loads at `url`, such as http://127.0.0.1:3000. */
export function dagsterLoads(
  url: string,
  readDropJobs?: () => Promise<ReadonlySet<string>>,
): LoadRunner {
  return loadsThrough(askAt(url), readDropJobs);
}

/** The checks of dbt drafts that Pipelines' `name` job runs on the Dagster at `url`. */
function checkJob(url: string, name: string): Omit<DbtChecks, "rules"> {
  const ask = askAt(url);
  return {
    start: async ({ ref, name: build, tags }, signal) => {
      const job = await findJob(ask, name, signal);
      if (job === undefined) {
        throw new CommandError(
          "not_set_up",
          `Dagster has no ${name} job, so it can't check dbt drafts. Pipelines adds it.`,
        );
      }
      return launch(ask, job, { settings: { ref, name: build }, tags }, signal);
    },
    latest: async (model, signal) => {
      const variables = checkFilter(model, name);
      return latestCheck(await readCheck(ask, variables, signal));
    },
  };
}

/**
 * The checks of dbt drafts on the Dagster at `url`: Pipelines' dbt_check job, and its dbt_rules
 * job, which runs only the model checks.
 */
export function dagsterChecks(url: string): DbtChecks {
  return { ...checkJob(url, CHECK_JOB), rules: checkJob(url, RULES_JOB) };
}

/** The checks of pipe drafts that Pipelines' source_check job runs on the Dagster at `url`. */
export function dagsterPipeChecks(url: string): PipeChecks {
  const ask = askAt(url);
  return {
    start: async ({ ref, name, tags }, signal) => {
      const job = await findJob(ask, PIPE_CHECK_JOB, signal);
      if (job === undefined) {
        throw new CommandError(
          "not_set_up",
          `Dagster has no ${PIPE_CHECK_JOB} job, so it can't check pipes. Pipelines adds it where the client repo is mounted.`,
        );
      }
      return launch(ask, job, { settings: { ref, name }, tags }, signal);
    },
    latest: async (pipe, signal) => {
      const variables = pipeCheckFilter(pipe);
      return latestPipeCheck(await readCheck(ask, variables, signal));
    },
  };
}

/** Pipelines' lookup jobs on the Dagster at `url`, such as the one that lists a spreadsheet's tabs. */
export function dagsterLookups(url: string): Lookups {
  const ask = askAt(url);
  return {
    start: async (name, settings, tags, signal) => {
      const job = await findJob(ask, name, signal);
      if (job === undefined) {
        throw new CommandError(
          "not_set_up",
          `Dagster has no ${name} job. Upgrade Pipelines to a version that has it.`,
        );
      }
      return launch(ask, job, { settings, tags }, signal);
    },
    read: async (run, entry, signal, job) =>
      lookedUp(await readCheck(ask, runFilter(run, job), signal), entry),
  };
}

/** Pipelines' jobs on the Dagster at `url` that delete what a name owns. */
export function dagsterDrops(url: string): Drops {
  const ask = askAt(url);
  return {
    finishedTrimApplies: (signal) => finishedTrimApplies(ask, signal),
    trimRevisions: async (id, signal) => trimRevisions(ask, id, signal),
    startTrim: async ({ job: name, settings, tags }, signal) => {
      const job = await findJob(ask, name, signal);
      if (job === undefined) {
        throw new CommandError(
          "not_set_up",
          `Dagster has no ${name}. Update Pipelines to trim history.`,
        );
      }
      return launch(ask, job, { settings, tags }, signal);
    },
    trimBuild: async (receipt, signal) =>
      latestTaggedRun(ask, DBT_BUILD_JOB, { key: AFTER_TRIM, value: receipt }, signal),
    latestTrim: async (source, cutoff, signal) =>
      latestTaggedRun(
        ask,
        TRIM_JOB,
        { key: TRIM_APPLY, value: trimApplyKey(source, cutoff) },
        signal,
      ),
    start: async ({ job: name, setting }, value, tags, signal) => {
      const job = await findJob(ask, name, signal);
      if (job === undefined) {
        throw new CommandError(
          "not_set_up",
          `Dagster has no ${name} job. Pipelines adds it in the release whose contract.json lists it under drop_jobs.`,
        );
      }
      return launch(ask, job, { settings: { [setting]: value }, tags }, signal);
    },
  };
}

/** Every run in flight on the Dagster at `url`, one run by id, and cancelling one. */
export function dagsterRuns(url: string): Runs {
  return runsThrough(askAt(url));
}

/** The history loads of the loads of the Dagster at `url`: its backfills of their days. */
export function dagsterHistory(
  url: string,
  readDropJobs?: () => Promise<ReadonlySet<string>>,
): LoadHistories {
  const ask = askAt(url);
  return historiesThrough(url, ask, async (load, signal) =>
    startableLoad(ask, load, await readDropJobs?.(), signal),
  );
}

/** Every job, schedule, sensor, and asset the Dagster at `url` lists. */
export function dagsterReads(url: string): DagsterReads {
  return readsThrough(askAt(url));
}

/** What the load, run, and check commands reach Dagster through, where the stack has one. */
export interface DagsterPorts {
  /** Prepares a verified lake copy. Host activation is a separate operation. */
  readonly lakeMoves: LakeMoves | undefined;
  /** Lists and starts loads for load.*. Unset where there is no Dagster, and load.* says so. */
  readonly loads: LoadRunner | undefined;
  /** Reads, starts, and stops loads' history loads for load.history.*. Unset where there is no Dagster. */
  readonly histories: LoadHistories | undefined;
  /** Reads and cancels Dagster's runs for run.*. Unset where there is no Dagster. */
  readonly runs: Runs | undefined;
  /** Reads every job, sensor, and asset for dagster.*. Unset where there is no Dagster. */
  readonly dagster: DagsterReads | undefined;
  /** Starts and reads dbt drafts' checks for draft.check. Unset where there is no Dagster. */
  readonly dbtChecks: DbtChecks | undefined;
  /** Starts and reads pipe drafts' checks for draft.check. Unset where there is no Dagster. */
  readonly pipeChecks: PipeChecks | undefined;
  /** Runs Pipelines' lookup jobs for table options and read estimates. Unset where there is no Dagster. */
  readonly lookups: Lookups | undefined;
  /** Starts Pipelines' jobs that delete by name. Unset where there is no Dagster. */
  readonly drops: Drops | undefined;
}

/** Every Dagster port for a stack whose Dagster webserver is at `url`. */
export function dagsterPorts(
  url: string,
  readDropJobs?: () => Promise<ReadonlySet<string>>,
): DagsterPorts {
  return {
    lakeMoves: lakeMovesThrough(askAt(url)),
    loads: dagsterLoads(url, readDropJobs),
    histories: dagsterHistory(url, readDropJobs),
    runs: dagsterRuns(url),
    dagster: dagsterReads(url),
    dbtChecks: dagsterChecks(url),
    pipeChecks: dagsterPipeChecks(url),
    lookups: dagsterLookups(url),
    drops: dagsterDrops(url),
  };
}
