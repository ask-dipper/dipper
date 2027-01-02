// Dagster's GraphQL transport and the ports a stack builds over it. Dagster's API has no
// sign-in, so its address is one only the stack's own network reaches.
import Type, { type Static, type TSchema } from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import { noReply, within, type Upstream } from "../upstream.ts";
import type { LoadRunner } from "../loads/runner.ts";
import { CHECK_JOB, CHECK_TAGS, KEEP_JOB, RULES_JOB, type DbtChecks } from "../loads/dbt-checks.ts";
import { SWEEP_JOB, type CheckTablesJob } from "../loads/check-tables.ts";
import { latestTables } from "./check-tables.ts";
import { EMPTY_JOB, type Drops } from "../loads/drop-runner.ts";
import type { HistoryAdoptions } from "../loads/history-adopt-runner.ts";
import { ADOPT_JOB } from "../toolkit/connector-jobs.ts";
import { latestCheck, readCheck } from "./checks.ts";
import { PIPE_CHECK_JOB, PIPE_CHECK_TAGS, type PipeChecks } from "../loads/pipe-checks.ts";
import { latestPipeCheck } from "./pipe-checks.ts";
import type { Lookups } from "../loads/lookups.ts";
import { lookedUp } from "./lookups.ts";
import type { Ask, Question } from "./ask.ts";
import { startJob } from "./job-operations.ts";
import { taggedRuns } from "./job-runs.ts";
import { loadsThrough, startableLoad, type ReadJobs } from "./load-jobs.ts";
import { runMemoryOf } from "./recent-runs.ts";
import { readsThrough } from "./overview.ts";
import type { DagsterReads } from "./reads.ts";
import { adoptOutput } from "./adopt-output.ts";
import { runsThrough } from "./runs.ts";
import type { Runs } from "../loads/run-reader.ts";
import { historiesThrough } from "./history.ts";
import type { LoadHistories } from "../loads/history.ts";
import { said } from "../failure-words.ts";

/** Dagster answers a listing or queues a run within seconds. */
const TIMEOUT_MS = 15_000;

function dagsterUpstream(url: string, timeoutMs: number): Upstream {
  return {
    name: "Dagster",
    timedOut: said("dagsterTimedOut", { seconds: String(timeoutMs / 1000) }),
    unreachable: said("dagsterUnreachable", { url }),
  };
}

/** Every GraphQL reply holds what was asked for under data. */
const Envelope = Type.Object({ data: Type.Unknown() });

/** Asks Dagster one question and reads the data it replies with as the schema says. */
async function fetchGraphQL<T extends TSchema>(
  url: string,
  { query, variables, signal, timeoutMs = TIMEOUT_MS }: Question,
  schema: T,
): Promise<Static<T>> {
  const lost = (error: unknown) => noReply(dagsterUpstream(url, timeoutMs), error, signal);
  const response = await fetch(`${url}/graphql`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query, variables }),
    signal: within(timeoutMs, signal),
  }).catch((error: unknown) => {
    throw lost(error);
  });
  if (!response.ok) {
    throw new CommandError("upstream", said("dagsterFailed", { status: String(response.status) }));
  }
  const reply: unknown = await response.json().catch((error: unknown) => {
    // A reply can also stop partway, as when Dagster restarts or the time runs out.
    throw error instanceof SyntaxError
      ? new CommandError("upstream", said("dagsterNotJson"), { cause: error })
      : lost(error);
  });
  const data = Value.Check(Envelope, reply) ? reply.data : undefined;
  if (!Value.Check(schema, data)) {
    throw new CommandError("upstream", said("dagsterUnreadable"));
  }
  return data;
}

/** How to ask the Dagster at `url` a question. */
export function dagsterAsk(url: string): Ask {
  return async (question, schema) => fetchGraphQL(url, question, schema);
}

/** The checks of dbt drafts that Dipper Connectors' `name` job runs. */
function checkJob(ask: Ask, name: string): DbtChecks["rules"] {
  return {
    start: async ({ ref, name: build, tags }, signal) =>
      startJob(
        ask,
        name,
        { settings: { ref, name: build }, tags },
        `Dagster has no ${name} job, so it can't check dbt drafts. Dipper Connectors adds it.`,
        signal,
      ),
    latest: async (model, signal) =>
      latestCheck(await readCheck(ask, taggedRuns(name, CHECK_TAGS.model, model), signal)),
  };
}

/** The checks of pipe drafts that Dipper Connectors' source_check job runs. */
function pipeChecks(ask: Ask): PipeChecks {
  return {
    start: async ({ ref, name, tags }, signal) =>
      startJob(
        ask,
        PIPE_CHECK_JOB,
        { settings: { ref, name }, tags },
        `Dagster has no ${PIPE_CHECK_JOB} job, so it can't check pipes. Dipper Connectors adds it where the client repo is mounted.`,
        signal,
      ),
    latest: async (pipe, signal) =>
      latestPipeCheck(
        await readCheck(ask, taggedRuns(PIPE_CHECK_JOB, PIPE_CHECK_TAGS.pipe, pipe), signal),
      ),
    read: async (run, signal) => latestPipeCheck(await readCheck(ask, { runIds: [run] }, signal)),
  };
}

/** Dipper Connectors' lookup jobs, such as the one that lists a spreadsheet's tabs. */
function lookups(ask: Ask): Lookups {
  return {
    start: async (name, settings, tags, signal) =>
      startJob(
        ask,
        name,
        { settings, tags },
        `Dagster has no ${name} job. Upgrade Dipper Connectors to a version that has it.`,
        signal,
      ),
    read: async (run, entry, signal) =>
      lookedUp(await readCheck(ask, { runIds: [run] }, signal), entry),
  };
}

/** Dipper Connectors' job that finds the tables dbt checks left behind. */
function checkTables(ask: Ask): CheckTablesJob {
  return {
    latest: async (signal) => latestTables(ask, signal),
    refresh: async (tags, signal) =>
      startJob(
        ask,
        SWEEP_JOB,
        { settings: { report_only: true }, tags },
        `Dagster has no ${SWEEP_JOB} job. Upgrade Dipper Connectors to a version that has it.`,
        signal,
      ),
  };
}

/** Dipper Connectors' jobs that delete what a name owns. */
function drops(ask: Ask): Drops {
  return {
    start: async ({ job, setting }, value, tags, signal) =>
      startJob(
        ask,
        job,
        { settings: { [setting]: value }, tags },
        `Dagster has no ${job} job. Dipper Connectors adds it in the release whose contract.json lists it under drop_jobs.`,
        signal,
      ),
    startEmpty: async (settings, tags, signal) =>
      startJob(
        ask,
        EMPTY_JOB,
        { settings, tags },
        `Dagster has no ${EMPTY_JOB} job, so an emptied table can't be confirmed here yet. Whoever hosts the workspace upgrades Dipper Connectors to a release that has it.`,
        signal,
      ),
  };
}

/** Dipper Connectors' job that records copied history as loaded. */
function adoptions(ask: Ask): HistoryAdoptions {
  return {
    startAdopt: async (settings, tags, signal) =>
      startJob(
        ask,
        ADOPT_JOB,
        { settings, tags },
        `Dagster has no ${ADOPT_JOB} job, so copied history can't be recorded here yet. Whoever hosts the workspace upgrades Dipper Connectors to a release that has it.`,
        signal,
      ),
    adoptOutput: async (run, signal) => adoptOutput(ask, run, signal),
  };
}

/** Every job, schedule, sensor, and asset the Dagster at `url` lists. */
export function dagsterReads(url: string): DagsterReads {
  return readsThrough(dagsterAsk(url));
}

/**
 * What the load, run, and check commands reach Dagster through. A context has all of them, or none
 * where there is no Dagster, and the commands say so.
 */
export interface DagsterPorts {
  /** Lists and starts loads for load.*. */
  readonly loads: LoadRunner;
  /** Reads, starts, and stops loads' history loads for load.history.*. */
  readonly histories: LoadHistories;
  /** Reads and cancels Dagster's runs for run.*. */
  readonly runs: Runs;
  /** Reads every job, sensor, and asset for dagster.*. */
  readonly dagster: DagsterReads;
  /** Starts and reads dbt drafts' checks for draft.check. */
  readonly dbtChecks: DbtChecks;
  /** Reads what dbt checks left in the warehouse for dbt.check.list. */
  readonly checkTables: CheckTablesJob;
  /** Starts and reads pipe drafts' checks for draft.check. */
  readonly pipeChecks: PipeChecks;
  /** Runs the jobs that only read a source, for source.table.options and source.table.key.check. */
  readonly lookups: Lookups;
  /** Starts Dipper Connectors' jobs that delete by name. */
  readonly drops: Drops;
  /** Starts and reads the job that records copied history for load.history.adopt.*. */
  readonly adoptions: HistoryAdoptions;
}

/** Every Dagster port for a stack whose Dagster webserver is at `url`. */
export function dagsterPorts(url: string, readJobs?: ReadJobs): DagsterPorts {
  const ask = dagsterAsk(url);
  return {
    loads: loadsThrough({ ask, memory: runMemoryOf(url) }, readJobs),
    histories: historiesThrough(url, ask, async (load, signal) =>
      startableLoad(ask, load, await readJobs?.(), signal),
    ),
    runs: runsThrough(ask),
    dagster: readsThrough(ask),
    dbtChecks: {
      ...checkJob(ask, CHECK_JOB),
      rules: checkJob(ask, RULES_JOB),
      keep: async ({ name, days, tags }, signal) =>
        startJob(
          ask,
          KEEP_JOB,
          { settings: { name, days }, tags },
          `Dagster has no ${KEEP_JOB} job. Dipper Connectors adds it in the release that deletes expired checks, so until that upgrade a check stays until its draft is published or discarded.`,
          signal,
        ),
    },
    checkTables: checkTables(ask),
    pipeChecks: pipeChecks(ask),
    lookups: lookups(ask),
    drops: drops(ask),
    adoptions: adoptions(ask),
  };
}
