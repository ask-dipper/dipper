// Runs the stack's existing dbt_build once after a load, and checks Dagster isn't loading too.
import { setTimeout as sleep } from "node:timers/promises";
import { changed, mark, note, rows } from "./store.ts";
import { Turns } from "./turns.ts";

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
  readonly tags: readonly { readonly key: string }[];
}

async function find(filter: object): Promise<BuildRun[]> {
  const { runsOrError } = await graphql<{ runsOrError: { results: BuildRun[] } }>(
    `query Find($filter: RunsFilter!) {
      runsOrError(filter: $filter, limit: 10) {
        ... on Runs { results { runId status tags { key } } }
      }
    }`,
    { filter: { pipelineName: "dbt_build", ...filter } },
  );
  return runsOrError.results;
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

const QUEUED = "Its data has loaded. Its dbt build is waiting in Dagster's queue.";
const asking = new Turns(1);

/**
 * Takes a build another load asked for that hasn't started, since it will read this load's rows
 * too. Otherwise asks for one. Loads that end together take turns here, so they share it.
 */
async function request(run: string, load: string): Promise<void> {
  await asking.hold(true, new AbortController().signal, async () => {
    const waiting = await find({ statuses: ["QUEUED"] });
    const shared = waiting.find(({ tags }) => tags.some(({ key }) => key === TAG));
    if (shared !== undefined) {
      await changed("update load_worker.runs set build_id=$2 where id=$1", [run, shared.runId]);
      note(run, `Sharing dbt_build ${shared.runId}, which hasn't started yet`);
      return;
    }
    const sql = "update load_worker.runs set build_asked=true where id=$1 and not build_asked";
    if (await changed(sql, [run])) await launch(run, load).catch(() => undefined);
  });
}

/**
 * Asks once, ever. The intent is saved before the request, so after a lost reply or a crash this
 * only looks for the build by its tag and never starts a second.
 */
export async function build(run: string, load: string): Promise<string> {
  const known = async () => {
    const sql = "select build_id from load_worker.runs where id=$1";
    return (await rows<{ build_id: string | null }>(sql, [run]))[0]?.build_id ?? undefined;
  };
  const look = async (id: string | undefined) =>
    (await find(id === undefined ? { tags: [{ key: TAG, value: run }] } : { runIds: [id] }))[0];
  let id = await known();
  if (id === undefined && (await look(id)) === undefined) {
    await request(run, load);
    id = await known();
  }
  const deadline = Date.now() + LONGEST_MS;
  for (let missing = 0; Date.now() < deadline; await sleep(POLL_MS)) {
    // Dagster restarting for a moment must not fail a build that is still going.
    const now = await look(id).catch(() => null);
    if (now === null) continue;
    if (now === undefined) {
      if (++missing >= 9) throw new Error("The build never appeared in Dagster");
      continue;
    }
    if (id === undefined) {
      id = now.runId;
      await changed("update load_worker.runs set build_id=$2 where id=$1", [run, id]);
      note(run, `Running dbt_build ${id}`);
    }
    if (now.status === "QUEUED") mark(run, "waiting", QUEUED);
    else mark(run, "building");
    if (now.status === "SUCCESS") return id;
    if (now.status === "FAILURE" || now.status === "CANCELED") {
      throw new Error(`dbt_build ${id} ended as ${now.status}`);
    }
  }
  throw new Error("dbt_build took longer than four hours");
}
