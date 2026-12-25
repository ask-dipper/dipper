// Run Dipper Connectors' nightly lake jobs over what the steps before loaded. Dipper offers neither
// job to a person, so this asks Dagster for them by name.
import { dagsterAsk, readConfig } from "@dipper/core";
import Type from "typebox";
import { finished } from "./shared.ts";
import { need, StepFailed, type Step } from "./steps.ts";

const JOBS = `query Jobs { repositoriesOrError { ... on RepositoryConnection {
  nodes { name location { name } pipelines { name } } } } }`;
const Jobs = Type.Object({
  repositoriesOrError: Type.Object({
    nodes: Type.Array(
      Type.Object({
        name: Type.String(),
        location: Type.Object({ name: Type.String() }),
        pipelines: Type.Array(Type.Object({ name: Type.String() })),
      }),
    ),
  }),
});
const START = `mutation Start($params: ExecutionParams!) { launchRun(executionParams: $params) {
  ... on LaunchRunSuccess { run { runId } } } }`;
const Started = Type.Object({
  launchRun: Type.Object({ run: Type.Optional(Type.Object({ runId: Type.String() })) }),
});

async function start(job: string, runConfigData: unknown): Promise<string> {
  const ask = dagsterAsk(readConfig().dagsterUrl ?? "");
  const { repositoriesOrError } = await ask({ query: JOBS, signal: undefined }, Jobs);
  const home = repositoriesOrError.nodes.find(({ pipelines }) =>
    pipelines.some(({ name }) => name === job),
  );
  if (home === undefined) {
    throw new StepFailed(`Dagster has no ${job} job.`);
  }
  const selector = {
    pipelineName: job,
    repositoryName: home.name,
    repositoryLocationName: home.location.name,
  };
  const variables = { params: { selector, runConfigData } };
  const { launchRun } = await ask({ query: START, variables, signal: undefined }, Started);
  return need(launchRun.run?.runId, `a run of ${job}`);
}

const nightly = (name: string, job: string, config: unknown): Step => ({
  name,
  run: async (kit) => {
    const id = await start(job, config);
    await finished(kit, job, id);
    return `Run ${id} succeeded.`;
  },
});

/** Compacts the source's raw tables, then expires snapshots and deletes the files nothing reads. */
export const upkeepSteps = (source: string): Step[] => [
  nightly(`Compact ${source}'s raw tables`, "lake_compaction", {
    ops: { compact_source: { config: { source } } },
  }),
  nightly("Run the nightly lake maintenance", "lake_maintenance", {}),
];
