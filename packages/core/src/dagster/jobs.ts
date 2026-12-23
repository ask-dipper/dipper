// Turns Dagster's list of jobs into Dipper's loads, and a load's settings into the run config
// Dagster takes (docs/dagster-conventions.md). Loads are a subset of startable jobs.
import Type, { type Static } from "typebox";
import { CommandError } from "../errors.ts";
import { JOB_ROLE_TAG, LISTED_ROLES } from "../loads/pipelines-jobs.ts";
import type { Load, SettingValue } from "../loads/runner.ts";
import { loadAbout, loadTitle } from "../loads/titles.ts";
import { recentOf, Run } from "./job-runs.ts";
import { nextRunOf, Schedule, scheduleOf, Sensor, sensorsOf, Tags } from "./schedules.ts";

/** The tag a stack puts on each job that a person or a tool may start. */
const STARTABLE = { key: "analytics/startable", value: "true" };

/** Don't turn an unfamiliar or conflicting role into an untagged job. */
function roleOf(tags: Static<typeof Tags>): Load["jobRole"] {
  const roles = tags.filter(({ key }) => key === JOB_ROLE_TAG);
  if (roles.length === 0) {
    return undefined;
  }
  const listed = LISTED_ROLES.find((role) => role === roles[0]?.value);
  return roles.length === 1 && listed !== undefined ? listed : "other";
}

/** The tag that names the dataset a load's rows land in (docs/dagster-conventions.md). */
const DATASET = "analytics/dataset";

/** A dataset's name and nothing more, so a tag can't pass on an address or a login. */
const DATASET_NAME = /^[A-Za-z_][A-Za-z0-9_$]*$/u;

/** The dataset the job's tag names, or undefined when it has none or it isn't a plain name. */
function datasetOf({ tags }: Pick<Static<typeof Job>, "tags">): string | undefined {
  const dataset = tags.find((tag) => tag.key === DATASET)?.value;
  return dataset !== undefined && DATASET_NAME.test(dataset) ? dataset : undefined;
}

const Field = Type.Object({
  name: Type.String(),
  description: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  isRequired: Type.Boolean(),
  configTypeKey: Type.String(),
});

// An op and what it can be configured with. Only an op with settings lists fields.
const Op = Type.Object({
  solid: Type.Object({
    name: Type.String(),
    definition: Type.Object({
      configField: Type.Optional(
        Type.Union([
          Type.Null(),
          Type.Object({ configType: Type.Object({ fields: Type.Optional(Type.Array(Field)) }) }),
        ]),
      ),
    }),
  }),
});

export const Job = Type.Object({
  name: Type.String(),
  description: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  tags: Tags,
  runs: Type.Array(Run),
  schedules: Type.Array(Schedule),
  sensors: Type.Optional(Type.Array(Sensor)),
  solidHandles: Type.Array(Op),
});

/** The jobs a repository keeps partitions of, which for a load are its days. */
const PartitionSets = Type.Array(Type.Object({ pipelineName: Type.String() }));

/** What Dipper reads from Dagster's list of repositories and their jobs. */
export const Repositories = Type.Array(
  Type.Object({
    name: Type.String(),
    location: Type.Object({ name: Type.String() }),
    partitionSets: PartitionSets,
    pipelines: Type.Array(Job),
  }),
);

/** A load, with where Dagster keeps its job and which ops take each setting. */
export interface Startable {
  readonly load: Load;
  readonly selector: {
    readonly repositoryLocationName: string;
    readonly repositoryName: string;
    readonly jobName: string;
  };
  /** The ops that take each setting, by setting name. */
  readonly ops: ReadonlyMap<string, readonly string[]>;
  /** Dagster's id for each schedule's state, by schedule name, which stopping one takes. */
  readonly scheduleIds: ReadonlyMap<string, string>;
}

/** The kind of value a setting takes, from Dagster's name for its type, such as Noneable.Int. */
function kindOf(configTypeKey: string): Load["settings"][number]["type"] {
  if (/Int|Float/.test(configTypeKey)) {
    return "number";
  }
  return configTypeKey.includes("Bool") ? "boolean" : "text";
}

function settingsOf(job: Static<typeof Job>): Pick<Startable, "ops"> & Pick<Load, "settings"> {
  const ops = new Map<string, string[]>();
  const settings = new Map<string, Load["settings"][number]>();
  for (const { solid } of job.solidHandles) {
    for (const field of solid.definition.configField?.configType.fields ?? []) {
      ops.set(field.name, [...(ops.get(field.name) ?? []), solid.name]);
      settings.set(field.name, {
        name: field.name,
        type: kindOf(field.configTypeKey),
        required: field.isRequired,
        ...(typeof field.description === "string" ? { description: field.description } : {}),
      });
    }
  }
  return { ops, settings: [...settings.values()] };
}

/** Each repository's jobs by name and tags, as Dipper reads them to find where one job is. */
export const Named = Type.Array(
  Type.Object({
    name: Type.String(),
    location: Type.Object({ name: Type.String() }),
    partitionSets: PartitionSets,
    pipelines: Type.Array(Type.Object({ name: Type.String(), tags: Job.properties.tags })),
  }),
);

/**
 * Where Dagster keeps a job: its repository and that repository's code location, with the jobs it
 * keeps partitions of.
 */
export interface Place {
  readonly name: string;
  readonly location: { readonly name: string };
  readonly partitionSets: Static<typeof PartitionSets>;
}

export const isStartable = (job: Pick<Static<typeof Job>, "tags">): boolean =>
  job.tags.some((tag) => tag.key === STARTABLE.key && tag.value === STARTABLE.value);

/** The repository that holds the startable job of that name, or undefined when none does. */
export function placeOf(repositories: Static<typeof Named>, name: string): Place | undefined {
  return repositories.find((repository) =>
    repository.pipelines.some((job) => job.name === name && isStartable(job)),
  );
}

const ROLE_ORDER: Readonly<Record<string, number>> = {
  refresh: 0,
  daily_audit: 1,
  weekly_audit: 2,
};

function orderedSchedules(schedules: readonly ReturnType<typeof scheduleOf>[]) {
  const off = schedules.some((s) => s.role === "refresh" && !s.on);
  return schedules
    .map((schedule) => {
      if (off && schedule.role?.endsWith("_audit") === true) {
        const { nextRunAt: _, ...waiting } = schedule;
        return waiting;
      }
      return schedule;
    })
    .map((schedule, index) => ({
      schedule,
      rank:
        schedule.role === undefined ? Number.POSITIVE_INFINITY : (ROLE_ORDER[schedule.role] ?? 3),
      index,
    }))
    .toSorted((a, b) => (a.rank === b.rank ? a.index - b.index : a.rank - b.rank))
    .map(({ schedule }) => schedule);
}

/** The job, kept in the repository, as a load. */
export function startableOf(repository: Place, job: Static<typeof Job>): Startable {
  const { ops, settings } = settingsOf(job);
  const schedules = orderedSchedules(
    job.schedules.map((schedule) => scheduleOf(schedule, job.name)),
  );
  const nextRunAt = nextRunOf(schedules);
  const sensors = sensorsOf(job.sensors, job.name);
  const about = loadAbout(job.name, job.description ?? undefined);
  const dataset = datasetOf(job);
  const jobRole = roleOf(job.tags);
  const byDay = repository.partitionSets.some(({ pipelineName }) => pipelineName === job.name);
  return {
    load: {
      name: job.name,
      title: loadTitle(job.name),
      ...(jobRole === undefined ? {} : { jobRole }),
      location: repository.location.name,
      ...(dataset === undefined ? {} : { dataset }),
      ...(byDay ? { byDay } : {}),
      ...(typeof job.description === "string" ? { description: job.description } : {}),
      ...(about === undefined ? {} : { about }),
      settings,
      schedules,
      ...(sensors.length === 0 ? {} : { sensors }),
      ...recentOf(job.runs),
      ...(nextRunAt === undefined ? {} : { nextRunAt }),
    },
    selector: {
      repositoryLocationName: repository.location.name,
      repositoryName: repository.name,
      jobName: job.name,
    },
    ops,
    scheduleIds: new Map(job.schedules.map((each) => [each.name, each.scheduleState.id])),
  };
}

/** The jobs tagged as startable, by name, each as a load. */
export function startables(repositories: Static<typeof Repositories>): Startable[] {
  return repositories
    .flatMap((repository) =>
      repository.pipelines.filter(isStartable).map((job) => startableOf(repository, job)),
    )
    .toSorted((a, b) => a.load.name.localeCompare(b.load.name));
}

const TAKES: Readonly<Record<Load["settings"][number]["type"], string>> = {
  text: "text",
  number: "a number",
  boolean: "true or false",
};

const KIND: Readonly<Record<string, Load["settings"][number]["type"]>> = {
  string: "text",
  number: "number",
  boolean: "boolean",
};

/** Refuses a setting the load doesn't take, or a value of another kind than it takes. */
function checkSettings({ name, settings }: Load, given: Readonly<Record<string, SettingValue>>) {
  for (const [setting, value] of Object.entries(given)) {
    const known = settings.find((candidate) => candidate.name === setting);
    if (known === undefined) {
      const names = settings.map((candidate) => candidate.name).join(", ");
      const takes =
        settings.length === 0
          ? `${name} takes no settings.`
          : `${name} takes no setting named ${setting}. Its settings are ${names}.`;
      throw new CommandError("invalid_input", takes);
    }
    if (KIND[typeof value] !== known.type) {
      throw new CommandError("invalid_input", `The setting ${setting} takes ${TAKES[known.type]}.`);
    }
  }
}

/** The run config Dagster takes: each setting under every op that takes it. */
export function runConfigOf(
  { load, ops }: Startable,
  given: Readonly<Record<string, SettingValue>>,
): Record<string, unknown> {
  checkSettings(load, given);
  const config = new Map<string, Record<string, SettingValue>>();
  for (const [setting, value] of Object.entries(given)) {
    for (const op of ops.get(setting) ?? []) {
      config.set(op, { ...config.get(op), [setting]: value });
    }
  }
  if (config.size === 0) {
    return {};
  }
  return { ops: Object.fromEntries([...config].map(([op, values]) => [op, { config: values }])) };
}
