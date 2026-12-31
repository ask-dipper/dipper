// Reads every job, schedule, sensor, and asset from Dagster's GraphQL API (reads.ts).
// client.ts asks; this file says what to ask and reads the reply. Dagster calls a job a pipeline.
import Type, { type Static } from "typebox";
import { CommandError } from "../errors.ts";
import type { DagsterAsset, DagsterJob, DagsterReads, DagsterSensor, Tick } from "./reads.ts";
import type { Ask } from "./ask.ts";
import { buildRuns } from "./build-runs.ts";
import { heldRules } from "./held-rules.ts";
import { ENTRY, Entry, integerText } from "./run-events.ts";
import { instant, Run, runOf } from "./job-runs.ts";
import { MODEL_RESULTS } from "./model-results.ts";
import { oneLine, Raised, raisedLine } from "./run-logs.ts";
import { isStartable } from "./jobs.ts";
import { Nullable, Tags } from "./reply.ts";

/** Where one detail is cut. */
const MAX_DETAIL = 1000;

const TICKS =
  "ticks(limit: 1) { status timestamp skipReason runIds error { message causes { message } } }";

const JOBS = `query Jobs {
  repositoriesOrError {
    __typename
    ... on RepositoryConnection {
      nodes {
        location { name }
        pipelines {
          name
          description
          tags { key value }
          runs(limit: 1) { runId status startTime endTime }
        }
        schedules {
          name
          pipelineName
          cronSchedule
          executionTimezone
          description
          scheduleState { status ${TICKS} }
        }
        sensors {
          name
          description
          sensorType
          minIntervalSeconds
          targets { pipelineName }
          sensorState { status ${TICKS} }
        }
      }
    }
  }
}`;

const ASSETS = `query Assets {
  assetNodes {
    assetKey { path }
    groupName
    description
    kinds
    jobNames
    dependencyKeys { path }
    assetMaterializations(limit: 1) { runId timestamp metadataEntries { ...Entry } }
  }
}

${ENTRY}`;

const State = Type.Object({
  status: Type.String(),
  ticks: Type.Array(
    Type.Object({
      status: Type.String(),
      timestamp: Type.Number(),
      skipReason: Nullable(Type.String()),
      runIds: Type.Optional(Type.Array(Type.String())),
      error: Raised,
    }),
  ),
});

const Listed = Type.Object({
  repositoriesOrError: Type.Object({
    __typename: Type.String(),
    nodes: Type.Optional(
      Type.Array(
        Type.Object({
          location: Type.Object({ name: Type.String() }),
          pipelines: Type.Array(
            Type.Object({
              name: Type.String(),
              description: Nullable(Type.String()),
              tags: Tags,
              runs: Type.Array(Run),
            }),
          ),
          schedules: Type.Array(
            Type.Object({
              name: Type.String(),
              pipelineName: Type.String(),
              cronSchedule: Type.String(),
              executionTimezone: Nullable(Type.String()),
              description: Nullable(Type.String()),
              scheduleState: State,
            }),
          ),
          sensors: Type.Array(
            Type.Object({
              name: Type.String(),
              description: Nullable(Type.String()),
              sensorType: Type.String(),
              minIntervalSeconds: Nullable(Type.Number()),
              targets: Nullable(Type.Array(Type.Object({ pipelineName: Type.String() }))),
              sensorState: State,
            }),
          ),
        }),
      ),
    ),
  }),
});

const Key = Type.Object({ path: Type.Array(Type.String()) });

const AssetNodes = Type.Object({
  assetNodes: Type.Array(
    Type.Object({
      assetKey: Key,
      groupName: Nullable(Type.String()),
      description: Nullable(Type.String()),
      kinds: Type.Optional(Type.Array(Type.String())),
      jobNames: Type.Array(Type.String()),
      dependencyKeys: Type.Array(Key),
      assetMaterializations: Type.Array(
        Type.Object({
          runId: Type.String(),
          timestamp: Type.String(),
          metadataEntries: Type.Array(Entry),
        }),
      ),
    }),
  ),
});

type Location = NonNullable<Static<typeof Listed>["repositoriesOrError"]["nodes"]>[number];

/** A field Dagster may leave null, kept only when it says something. */
function said<K extends string>(
  key: K,
  text: string | null | undefined,
): Partial<Record<K, string>> {
  const found: Partial<Record<K, string>> = {};
  if (typeof text === "string" && text !== "") {
    found[key] = text;
  }
  return found;
}

/** Jobs Dagster makes for itself, such as the one behind "materialize" in its own pages. */
const isOwn = (name: string): boolean => name.startsWith("__");

/**
 * What a run's step or an asset's build reported, by name, as text with secrets masked. The report
 * on each model is left out: lineage.builds reads it, for those who may see the models.
 */
export function detailsOf(entries: readonly Static<typeof Entry>[]): Record<string, string> {
  const details: Record<string, string> = {};
  for (const entry of entries) {
    const { label, text, jsonString } = entry;
    const value = text ?? integerText(entry) ?? jsonString;
    if (value !== undefined && value !== "" && label !== MODEL_RESULTS.label) {
      details[label] = oneLine(value, MAX_DETAIL);
    }
  }
  return details;
}

function tickOf({ ticks }: Static<typeof State>): { lastTick?: Tick } {
  const [tick] = ticks;
  if (tick === undefined) {
    return {};
  }
  const why = raisedLine(tick.error) ?? tick.skipReason;
  const runs = tick.runIds ?? [];
  return {
    lastTick: {
      at: instant(tick.timestamp),
      status: tick.status.toLowerCase(),
      ...(typeof why === "string" && why !== "" ? { why: oneLine(why) } : {}),
      ...(runs.length > 0 ? { runs } : {}),
    },
  };
}

const isOn = (state: Static<typeof State>): boolean => state.status === "RUNNING";

function jobsOf({ location, pipelines, schedules, sensors }: Location): DagsterJob[] {
  return pipelines
    .filter(({ name }) => !isOwn(name))
    .map(({ name, description, tags, runs }) => {
      const [last] = runs;
      return {
        name,
        location: location.name,
        ...said("description", description),
        tags: Object.fromEntries(tags.map(({ key, value }) => [key, value])),
        startable: isStartable({ tags }),
        ...(last === undefined ? {} : { lastRun: runOf(last) }),
        schedules: schedules
          .filter((schedule) => schedule.pipelineName === name)
          .map((schedule) => ({
            name: schedule.name,
            cron: schedule.cronSchedule,
            ...said("timezone", schedule.executionTimezone),
            ...said("description", schedule.description),
            on: isOn(schedule.scheduleState),
            ...tickOf(schedule.scheduleState),
          })),
        sensors: sensors
          .filter(({ targets }) => (targets ?? []).some((target) => target.pipelineName === name))
          .map((sensor) => sensor.name),
      };
    });
}

function sensorsOf({ location, sensors }: Location): DagsterSensor[] {
  return sensors.map((sensor) => ({
    name: sensor.name,
    location: location.name,
    kind: sensor.sensorType.toLowerCase(),
    on: isOn(sensor.sensorState),
    ...said("description", sensor.description),
    starts: (sensor.targets ?? []).map((target) => target.pipelineName),
    ...(typeof sensor.minIntervalSeconds === "number"
      ? { everySeconds: Math.round(sensor.minIntervalSeconds) }
      : {}),
    ...tickOf(sensor.sensorState),
  }));
}

const keyOf = ({ path }: Static<typeof Key>): string => path.join("/");

function assetOf(node: Static<typeof AssetNodes>["assetNodes"][number]): DagsterAsset {
  const [built] = node.assetMaterializations;
  const details = built === undefined ? {} : detailsOf(built.metadataEntries);
  return {
    key: keyOf(node.assetKey),
    ...said("group", node.groupName),
    ...said("description", node.description),
    kinds: node.kinds ?? [],
    jobs: node.jobNames.filter((name) => !isOwn(name)),
    dependsOn: node.dependencyKeys.map(keyOf),
    ...(built === undefined
      ? {}
      : {
          last: {
            run: built.runId,
            // Dagster gives a materialization's time as milliseconds since 1970, as text.
            at: new Date(Number(built.timestamp)).toISOString(),
            ...(Object.keys(details).length > 0 ? { details } : {}),
          },
        }),
  };
}

/** Reads what Dagster lists, through `ask`. */
export function readsThrough(ask: Ask): DagsterReads {
  return {
    jobs: async (signal) => {
      const { repositoriesOrError: listed } = await ask({ query: JOBS, signal }, Listed);
      if (listed.nodes === undefined) {
        throw new CommandError(
          "upstream",
          `Dagster couldn't list its jobs (${listed.__typename}).`,
        );
      }
      const byName = <T extends { name: string }>(one: T, other: T) =>
        one.name.localeCompare(other.name);
      return {
        jobs: listed.nodes.flatMap(jobsOf).sort(byName),
        sensors: listed.nodes.flatMap(sensorsOf).sort(byName),
      };
    },
    assets: async (signal) => {
      const { assetNodes } = await ask({ query: ASSETS, signal }, AssetNodes);
      return assetNodes.map(assetOf).sort((one, other) => one.key.localeCompare(other.key));
    },
    builds: async (window, signal) => buildRuns(ask, window, signal),
    heldRules: async (signal) => heldRules(ask, signal),
  };
}
