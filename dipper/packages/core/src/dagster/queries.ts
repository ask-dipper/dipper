// The GraphQL Dipper sends Dagster (dagster/client.ts). Dagster calls a job a pipeline and an op a
// solid in this API.
import { RECENT } from "./recent-runs.ts";

// hasStartPermission and hasStopPermission say whether this connection may switch the schedule
// (docs/dagster-conventions.md#a-start-only-connection).
const SCHEDULE = `
  name
  cronSchedule
  executionTimezone
  description
  tags { key value }
  futureTicks(limit: 1) { results { timestamp } }
`;
const STATE = "id status hasStartPermission hasStopPermission";

// The newest runs of a job or of one schedule: the last one, and enough to say how long they take.
const RUNS = `runs(limit: ${String(RECENT)}) { runId status startTime endTime }`;

// What Dipper reads of a job: its tags, its sensors, and what its ops can be configured with.
const JOB = `
    name
    description
    tags { key value }
    sensors { name sensorState { status } }
    solidHandles {
      solid {
        name
        definition {
          ... on SolidDefinition {
            configField {
              configType {
                ... on CompositeConfigType {
                  fields { name description isRequired configTypeKey }
                }
              }
            }
          }
        }
      }
    }
`;

// A job keeps tables by day when Dagster has a partition set for it. The repository lists them,
// where a job's own partitionKeysOrError fails for Dagster's hidden job of every asset once two
// sources start on different days.
const BY_DAY = `partitionSets { pipelineName }`;

/**
 * Every repository's jobs and schedules, for the list of loads. A job's own schedules and runs take
 * Dagster a lookup for each job, so this reads the schedules once from the repository, and
 * recent-runs.ts reads the runs.
 */
export const LIST = `query Loads {
  workspaceOrError {
    ... on Workspace {
      locationEntries {
        name
        locationOrLoadError {
          __typename
          ... on PythonError { message causes { message } }
        }
      }
    }
  }
  repositoriesOrError {
    __typename
    ... on RepositoryConnection {
      nodes {
        name
        location { name }
        ${BY_DAY}
        pipelines { ${JOB} }
        schedules { pipelineName ${SCHEDULE} scheduleState { ${STATE} } }
      }
    }
  }
}`;

/** Every repository's jobs by name and tags alone, to find where one job is. */
export const NAMES = `query Names {
  repositoriesOrError {
    __typename
    ... on RepositoryConnection {
      nodes {
        name
        location { name }
        ${BY_DAY}
        pipelines { name tags { key value } }
      }
    }
  }
}`;

/** One job, with all Dipper reads of it, where NAMES found it. */
export const ONE_JOB = `query Job($selector: PipelineSelector!) {
  pipelineOrError(params: $selector) {
    __typename
    ... on Pipeline {
      ${JOB}
      ${RUNS}
      schedules { ${SCHEDULE} scheduleState { ${STATE} ${RUNS} } }
    }
    ... on PipelineNotFoundError { message }
    ... on PythonError { message }
  }
}`;

export const START = `mutation Start($params: ExecutionParams!) {
  launchRun(executionParams: $params) {
    __typename
    ... on LaunchRunSuccess { run { runId status } }
    ... on RunConfigValidationInvalid { errors { message } }
  }
}`;

/** What a schedule would start if it ran now: the run's config and tags, and nothing started. */
export const DRY_RUN = `mutation DryRun($selector: ScheduleSelector!, $at: Float) {
  scheduleDryRun(selectorData: $selector, timestamp: $at) {
    __typename
    ... on DryRunInstigationTick {
      evaluationResult {
        skipReason
        error { message }
        runRequests { runConfigYaml assetSelection { path } tags { key value } }
      }
    }
    ... on ScheduleNotFoundError { message }
    ... on PythonError { message }
  }
}`;

// Switching a schedule answers alike either way. Dagster stops a schedule by its state's id.
const SWITCHED = `__typename
    ... on ScheduleStateResult { scheduleState { status } }
    ... on ScheduleNotFoundError { message }
    ... on PythonError { message }`;

export const SWITCH_ON = `mutation On($selector: ScheduleSelector!) {
  switched: startSchedule(scheduleSelector: $selector) {
    ${SWITCHED}
  }
}`;

export const SWITCH_OFF = `mutation Off($id: String!) {
  switched: stopRunningSchedule(id: $id) {
    ${SWITCHED}
  }
}`;

// A reload answers with the location, which may have failed to load, or with why it didn't run.
export const RELOAD = `mutation Reload($location: String!) {
  reloaded: reloadRepositoryLocation(repositoryLocationName: $location) {
    __typename
    ... on WorkspaceLocationEntry {
      locationOrLoadError {
        __typename
        ... on PythonError { message causes { message } }
      }
    }
    ... on ReloadNotSupported { message }
    ... on RepositoryLocationNotFound { message }
    ... on UnauthorizedError { message }
    ... on PythonError { message }
  }
}`;
