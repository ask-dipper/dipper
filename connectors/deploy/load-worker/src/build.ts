// Runs the stack's existing dbt_build once after a load, and checks Dagster isn't loading too.
import { setTimeout as sleep } from "node:timers/promises";
import { changed, note, rows } from "./store.ts";

const URL = process.env.DAGSTER_URL ?? "http://webserver:3000/graphql";
const TAG = "analytics/dbos-request";
// dbt_build leaves unaffected tables in place only on runs this tag marks. Snowflake's own
// table change times tell it what the load wrote.
const AFTER_LOADS = "analytics/after-loads";
const POLL_MS = Number(process.env.BUILD_POLL_MS ?? 10_000);
const LONGEST_MS = 4 * 3600 * 1000;

async function graphql<T>(query: string, variables: object): Promise<T> {
  const reply = await fetch(URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await reply.json()) as { data?: T; errors?: unknown };
  if (!reply.ok || body.errors !== undefined || body.data === undefined) {
    throw new Error("Dagster refused the request");
  }
  return body.data;
}

interface BuildRun {
  readonly runId: string;
  readonly status: string;
}

async function find(run: string): Promise<BuildRun | undefined> {
  const { runsOrError } = await graphql<{ runsOrError: { results: BuildRun[] } }>(
    `query Find($filter: RunsFilter!) {
      runsOrError(filter: $filter, limit: 2) { ... on Runs { results { runId status } } }
    }`,
    { filter: { pipelineName: "dbt_build", tags: [{ key: TAG, value: run }] } },
  );
  return runsOrError.results[0];
}

async function launch(run: string, load: string): Promise<void> {
  await graphql(
    `mutation Run($params: ExecutionParams!) {
      launchRun(executionParams: $params) { ... on LaunchRunSuccess { run { runId } } }
    }`,
    {
      params: {
        selector: {
          repositoryLocationName: "transformations",
          repositoryName: "__repository__",
          pipelineName: "dbt_build",
        },
        runConfigData: {},
        executionMetadata: {
          tags: [
            { key: TAG, value: run },
            { key: AFTER_LOADS, value: load },
          ],
        },
      },
    },
  );
}

/** Throws while Dagster could write this load's tables too. */
export async function checkIdle(source: string): Promise<void> {
  const { runsOrError, scheduleOrError } = await graphql<{
    runsOrError: { count: number };
    scheduleOrError: { scheduleState?: { status: string } };
  }>(
    `query Idle($filter: RunsFilter!, $schedule: ScheduleSelector!) {
      runsOrError(filter: $filter) { ... on Runs { count } }
      scheduleOrError(scheduleSelector: $schedule) {
        ... on Schedule { scheduleState { status } }
      }
    }`,
    {
      filter: {
        pipelineName: `${source}_load`,
        statuses: ["STARTING", "STARTED", "QUEUED", "CANCELING"],
      },
      schedule: {
        repositoryName: "__repository__",
        repositoryLocationName: "ingestion",
        scheduleName: `${source}_refresh_schedule`,
      },
    },
  );
  if (scheduleOrError.scheduleState?.status !== "STOPPED" || runsOrError.count !== 0) {
    throw new Error("Dagster still runs this load");
  }
}

/**
 * Asks once, ever. The intent is saved before the request, so after a lost reply or a crash this
 * only looks for the build by its tag and never starts a second.
 */
export async function build(run: string, load: string): Promise<string> {
  const [row] = await rows<{ build_id: string | null }>(
    "select build_id from load_worker.runs where id=$1",
    [run],
  );
  let told = row?.build_id != null;
  let found = await find(run);
  if (
    found === undefined &&
    (await changed(
      "update load_worker.runs set build_asked=true where id=$1 and not build_asked",
      [run],
    ))
  ) {
    await launch(run, load).catch(() => undefined);
  }
  const deadline = Date.now() + LONGEST_MS;
  for (let missing = 0; Date.now() < deadline; await sleep(POLL_MS)) {
    // Dagster restarting for a moment must not fail a build that is still going.
    const now = await find(run).catch(() => null);
    if (now === null) continue;
    found = now;
    if (found === undefined) {
      if (++missing >= 9) throw new Error("The build never appeared in Dagster");
      continue;
    }
    if (!told) {
      await changed("update load_worker.runs set build_id=$2 where id=$1", [run, found.runId]);
      note(run, `Running dbt_build ${found.runId}`);
      told = true;
    }
    if (found.status === "SUCCESS") return found.runId;
    if (found.status === "FAILURE" || found.status === "CANCELED") {
      throw new Error(`dbt_build ${found.runId} ended as ${found.status}`);
    }
  }
  throw new Error("dbt_build took longer than four hours");
}
