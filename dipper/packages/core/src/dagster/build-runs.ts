// Reads dbt_build's runs with what each says it did to every model: the model_results label its
// step reports on success and on failure alike. client.ts asks; this file says what to ask and
// reads the reply.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import { parsedJson } from "../json.ts";
import { DBT_BUILD_JOB } from "../toolkit/connector-jobs.ts";
import type { Ask } from "./ask.ts";
import { instant, ListedRun, runOf } from "./job-runs.ts";
import { MODEL_RESULTS, ModelResults } from "./model-results.ts";
import type { BuildRun, BuildRuns, BuildWindow } from "./reads.ts";
import { ENTRY, EventPage, FIRST_EVENTS, type ReportEvent } from "./run-events.ts";
import { RUN } from "./run-lists.ts";

// Each page carries every run's report, so it is far shorter than a page of plain runs.
const PAGE = 25;
/** A week of a build every fifteen minutes fits. */
const MOST_RUNS = 800;
/** How many runs before the window may be asked for the last builds they knew. */
const EARLIER = 5;

const BUILDS = `query Builds($filter: RunsFilter!, $limit: Int!, $cursor: String) {
  runsOrError(filter: $filter, limit: $limit, cursor: $cursor) {
    __typename
    ... on Runs { results { ${RUN} ${FIRST_EVENTS} } }
  }
}
${ENTRY}`;

const Reported = Type.Object({ ...ListedRun.properties, eventConnection: EventPage });

const Builds = Type.Object({
  runsOrError: Type.Object({
    __typename: Type.String(),
    results: Type.Optional(Type.Array(Reported)),
  }),
});

const reportedEntries = (event: ReportEvent) =>
  event.metadataEntries ?? event.failureMetadata?.metadataEntries ?? [];

/** The last report among the run's events: a step reports once, and a repeated event adds nothing. */
function reportOf(events: readonly ReportEvent[]): Pick<BuildRun, "report" | "unreadable"> {
  const text = events
    .flatMap(reportedEntries)
    .findLast(({ label }) => label === MODEL_RESULTS.label)?.jsonString;
  if (text === undefined) {
    return {};
  }
  const report = parsedJson(text);
  return Value.Check(ModelResults, report) ? { report } : { unreadable: true };
}

function buildRunOf(run: Static<typeof Reported>): BuildRun {
  return {
    ...runOf(run),
    askedAt: instant(run.creationTime),
    tags: Object.fromEntries(run.tags.map(({ key, value }) => [key, value])),
    ...reportOf(run.eventConnection.events),
  };
}

async function page(
  ask: Ask,
  variables: { filter: unknown; limit: number; cursor?: string },
  signal: AbortSignal | undefined,
): Promise<BuildRun[]> {
  const { runsOrError } = await ask({ query: BUILDS, variables, signal }, Builds);
  if (runsOrError.results === undefined) {
    throw new CommandError(
      "upstream",
      `Dagster couldn't list its dbt builds (${runsOrError.__typename}).`,
    );
  }
  return runsOrError.results.map(buildRunOf);
}

const seconds = (at: string): number => new Date(at).getTime() / 1000;

/** The builds of a window, newest first, and the last one before it that says what it did. */
export async function buildRuns(
  ask: Ask,
  { since, until, run }: BuildWindow,
  signal: AbortSignal | undefined,
): Promise<BuildRuns> {
  const job = { pipelineName: DBT_BUILD_JOB };
  if (run !== undefined) {
    return {
      runs: await page(ask, { filter: { ...job, runIds: [run] }, limit: 1 }, signal),
      truncated: false,
    };
  }
  const filter = { ...job, updatedAfter: seconds(since), createdBefore: seconds(until) };
  const found = new Map<string, BuildRun>();
  let cursor: string | undefined;
  do {
    const variables = { filter, limit: PAGE, ...(cursor === undefined ? {} : { cursor }) };
    const listed = await page(ask, variables, signal);
    const fresh = listed.filter(({ id }) => !found.has(id));
    fresh.forEach((each) => found.set(each.id, each));
    cursor = listed.length === PAGE && fresh.length > 0 ? listed.at(-1)?.id : undefined;
  } while (cursor !== undefined && found.size < MOST_RUNS);
  const earlier = await page(
    ask,
    { filter: { ...job, createdBefore: seconds(since) }, limit: EARLIER },
    signal,
  );
  const before = earlier.find(({ id, report }) => !found.has(id) && report !== undefined);
  return {
    runs: [...found.values()].slice(0, MOST_RUNS),
    truncated: cursor !== undefined,
    ...(before === undefined ? {} : { before }),
  };
}
