// The questions that list Dagster's runs: the newest that match one filter, and the newest that match
// each of several filters, asked at once.
import Type, { type Static } from "typebox";
import { CommandError } from "../errors.ts";
import type { Ask } from "./ask.ts";
import { ListedRun, Run } from "./job-runs.ts";

export const RUN =
  "runId status jobName creationTime startTime endTime hasTerminatePermission tags { key value }";

const WINDOW = `query Window($filter: RunsFilter!, $limit: Int!, $cursor: String) {
  runsOrError(filter: $filter, limit: $limit, cursor: $cursor) {
    __typename
    ... on Runs { results { ${RUN} } }
  }
}`;

const Window = Type.Object({
  runsOrError: Type.Object({
    __typename: Type.String(),
    results: Type.Optional(Type.Array(ListedRun)),
  }),
});

/** The runs WINDOW finds, newest first. `failure` says what a refusal means, from Dagster's name for it. */
export async function windowRuns(
  ask: Ask,
  variables: {
    readonly filter: unknown;
    readonly limit: number;
    readonly cursor?: string | undefined;
  },
  failure: (typename: string) => string,
  signal: AbortSignal | undefined,
): Promise<Static<typeof ListedRun>[]> {
  const { runsOrError } = await ask({ query: WINDOW, variables, signal }, Window);
  if (runsOrError.results === undefined) {
    throw new CommandError("upstream", failure(runsOrError.__typename));
  }
  return runsOrError.results;
}

const Each = Type.Record(
  Type.String(),
  Type.Object({ __typename: Type.String(), results: Type.Optional(Type.Array(Run)) }),
);

/** One lookup for each filter, all in one question. */
const eachQuery = (names: readonly string[]): string => `query RunsOfEach(
  $limit: Int!, ${names.map((name) => `$${name}: RunsFilter!`).join(", ")}
) {
  ${names
    .map(
      (name) => `${name}: runsOrError(filter: $${name}, limit: $limit) {
    __typename
    ... on Runs { results { runId status startTime endTime } }
  }`,
    )
    .join("\n  ")}
}`;

/** The newest runs that match each filter, by the filter's key. Asks nothing for no filters. */
export async function runsOfEach<K>(
  ask: Ask,
  filters: ReadonlyMap<K, unknown>,
  limit: number,
  signal: AbortSignal | undefined,
): Promise<Map<K, Static<typeof Run>[]>> {
  if (filters.size === 0) {
    return new Map();
  }
  const named = [...filters].map(([key, filter], index) => ({
    key,
    filter,
    name: `f${String(index)}`,
  }));
  const variables = Object.fromEntries(named.map(({ name, filter }) => [name, filter]));
  const query = eachQuery(named.map(({ name }) => name));
  const found = await ask({ query, variables: { ...variables, limit }, signal }, Each);
  return new Map(
    named.map(({ key, name }) => {
      const runs = found[name];
      if (runs?.results === undefined) {
        const why = runs?.__typename ?? "no reply";
        throw new CommandError("upstream", `Dagster couldn't list its runs (${why}).`);
      }
      return [key, runs.results];
    }),
  );
}
