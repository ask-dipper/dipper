// Whether Dipper can use a Dipper Connectors contract.json: its parser reads every part, and the jobs,
// tags, roles and report labels Dipper names in its own code are the ones the file publishes. contract.yml runs this, with
// the file's path, on the contract Dipper Connectors has in this repo now. released-contracts.ts has the
// released ones.
import { readFile } from "node:fs/promises";
import { dirname } from "node:path";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { latestCheck } from "../dagster/checks.ts";
import { startables } from "../dagster/jobs.ts";
import { CHECK_JOB, RULES_JOB } from "../dbt/checks.ts";
import { CommandError } from "../errors.ts";
import { DROPS, EMPTY_JOB, TRIM_CHECK_JOB, TRIM_JOB } from "../loads/drop-runner.ts";
import { DBT_BUILD_JOB, NON_LOAD_JOBS } from "../loads/connector-jobs.ts";
import { ScheduleRole } from "../loads/runner.ts";
import { checkDataset, PIPE_CHECK_JOB } from "../pipes/checks.ts";
import { pipeLoad } from "../pipes/turn-on.ts";
import { canMoveLake, readLibrary, type SourceSetup, trimWarnings } from "../sources/library.ts";
import { sheetTabs } from "../sources/sheet-tabs.ts";
import { byVersion } from "../toolkit/releases.ts";

/** A job's settings, by the step that takes them. */
const Settings = Type.Record(
  Type.String(),
  Type.Record(Type.String(), Type.Object({ required: Type.Boolean() })),
);
const NamedJob = Type.Object({ name: Type.String(), settings: Settings });

/** The parts that publish the jobs and tags Dipper names itself. */
const Published = Type.Object({
  ducklake_relocation: Type.Object({ move_job: Type.String(), rollback_job: Type.String() }),
  startable_jobs: Type.Object({
    tag: Type.Record(Type.String(), Type.String()),
    role_tag: Type.String(),
    dataset_tag: Type.String(),
  }),
  schedule_tags: Type.Object({
    role: Type.String(),
    // Toolkits up to 8.2.0 list neither these roles nor what a check reports.
    role_values: Type.Optional(Type.Array(Type.String())),
    setting: Type.String(),
    cadences: Type.String(),
    time_setting: Type.String(),
    calendar: Type.String(),
  }),
  dbt_jobs: Type.Object({
    metadata: Type.Optional(Type.Record(Type.String(), Type.Array(Type.String()))),
    jobs: Type.Record(Type.String(), Settings),
  }),
  drop_jobs: Type.Object({
    jobs: Type.Record(Type.String(), Type.Object({ settings: Settings })),
  }),
  raw_look: NamedJob,
  // Each job a source offers beside its loads. Toolkits up to 8.2.0 publish the one there was, the
  // lookup of a spreadsheet's tabs, under a key of its own.
  source_jobs: Type.Optional(Type.Record(Type.String(), Type.Object({ settings: Settings }))),
  google_sheets_tabs: Type.Optional(NamedJob),
  client_pipes: Type.Object({
    check_job: Type.Intersect([NamedJob, Type.Object({ dataset: Type.String() })]),
    load_job: Type.Object({ name: Type.String() }),
  }),
});
type Published = Static<typeof Published>;

/** Every job Dipper names. */
const NAMED = [DBT_BUILD_JOB, ...Object.keys(NON_LOAD_JOBS)];

/**
 * The first toolkit with each job that OLDEST_TOOLKIT lacks. The command that starts one must say
 * to upgrade where Dagster doesn't have it.
 */
const JOBS_SINCE: Readonly<Record<string, string>> = { source_table_empty: "9.0.0" };

/** The settings Dipper gives each job it starts. */
const STARTS: readonly (readonly [string, readonly string[]])[] = [
  [DBT_BUILD_JOB, []],
  [CHECK_JOB, ["ref", "name"]],
  [RULES_JOB, ["ref", "name"]],
  [PIPE_CHECK_JOB, ["ref", "name"]],
  [TRIM_CHECK_JOB, ["source", "revision"]],
  [TRIM_JOB, ["source", "cutoff", "mode", "preview_run_id", "project_check_run_id"]],
  [EMPTY_JOB, ["source", "table", "mode", "preview_run_id"]],
  [sheetTabs.job, Object.keys(sheetTabs.asking("name", "id").settings)],
  ...Object.values(DROPS).map(({ job, setting }) => [job, [setting]] as const),
];

function jobProblems(contract: Published, named: readonly string[]): string[] {
  const lake = contract.ducklake_relocation;
  const { check_job: check, load_job: load } = contract.client_pipes;
  const jobs = new Map([
    ...Object.entries(contract.dbt_jobs.jobs),
    ...Object.entries(contract.drop_jobs.jobs).map(([name, job]) => [name, job.settings] as const),
    ...Object.entries(contract.source_jobs ?? {}).map(
      ([name, job]) => [name, job.settings] as const,
    ),
    ...[contract.raw_look, contract.google_sheets_tabs ?? [], check]
      .flat()
      .map(({ name, settings }) => [name, settings] as const),
  ]);
  const names = new Set([...jobs.keys(), lake.move_job, lake.rollback_job]);
  const missing = named.filter((job) => !names.has(job)).map((job) => `It has no ${job} job.`);
  const started = STARTS.filter(([job]) => names.has(job)).flatMap(([job, given]) => {
    const settings = Object.values(jobs.get(job) ?? {}).flatMap((step) => Object.entries(step));
    const known = new Set(settings.map(([name]) => name));
    return [
      ...given
        .filter((name) => !known.has(name))
        .map((name) => `${job} takes no setting named ${name}.`),
      ...settings
        .filter(([name, { required }]) => required && !given.includes(name))
        .map(([name]) => `${job} requires ${name}, which Dipper doesn't give.`),
    ];
  });
  const pipes = [
    [load.name, pipeLoad("<pipe>")],
    [check.dataset, checkDataset("<pipe>")],
  ] as const;
  return [
    ...missing,
    ...started,
    ...pipes.flatMap(([theirs, ours]) =>
      theirs === ours ? [] : [`It says ${theirs} where Dipper says ${ours}.`],
    ),
  ];
}

/** Lists a job that carries the published tags as Dagster would, and names what Dipper misses. */
function tagProblems({ startable_jobs: job, schedule_tags: schedule }: Published): string[] {
  const tagsOf = (tags: Readonly<Record<string, string>>) =>
    Object.entries(tags).map(([key, value]) => ({ key, value }));
  const [found] = startables([
    {
      name: "repository",
      location: { name: "location" },
      partitionSets: [],
      pipelines: [
        {
          name: "orders_load",
          tags: tagsOf({ ...job.tag, [job.role_tag]: "load", [job.dataset_tag]: "raw_orders" }),
          runs: [],
          solidHandles: [],
          schedules: [
            {
              name: "orders_refresh_schedule",
              cronSchedule: "0 * * * *",
              tags: tagsOf({
                [schedule.role]: "refresh",
                [schedule.setting]: "sources.orders.schedule.refresh",
                [schedule.cadences]: "hourly daily",
                [schedule.time_setting]: "sources.orders.schedule.at",
                [schedule.calendar]: "{}",
              }),
              scheduleState: {
                id: "id",
                status: "STOPPED",
                hasStartPermission: true,
                hasStopPermission: true,
              },
              futureTicks: { results: [] },
            },
          ],
        },
      ],
    },
  ]);
  if (found === undefined) {
    return [`Dipper doesn't know the tag of a startable job, ${Object.keys(job.tag).join(", ")}.`];
  }
  const { dataset, jobRole, schedules } = found.load;
  const [read] = schedules;
  const seen: readonly (readonly [string, boolean])[] = [
    [job.role_tag, jobRole === "load"],
    [job.dataset_tag, dataset === "raw_orders"],
    [schedule.role, read?.role === "refresh"],
    // Dipper reads a cadence only with both of its tags.
    [`${schedule.setting} or ${schedule.cadences}`, read?.cadence !== undefined],
    [
      schedule.time_setting,
      (read?.cadence?.timeSetting ?? read?.timeSetting) === "sources.orders.schedule.at",
    ],
    [schedule.calendar, read?.calendar !== undefined],
  ];
  return seen.flatMap(([tag, known]) => (known ? [] : [`Dipper doesn't know the tag ${tag}.`]));
}

function roleProblems({ schedule_tags: { role_values: roles } }: Published): string[] {
  return ScheduleRole.anyOf
    .map((role) => role.const)
    .filter((role) => roles?.includes(role) === false)
    .map((role) => `It has no schedule role ${role}.`);
}

/** Reads a report with the published labels, and names each part Dipper doesn't find. */
function reportProblems({ dbt_jobs: { metadata } }: Published): string[] {
  if (metadata === undefined) {
    return [];
  }
  const each = [{ rule: "rule", node: "node", message: "message", status: "fail" }];
  return [CHECK_JOB, RULES_JOB].flatMap((job) => {
    const metadataEntries = (metadata[job] ?? []).map((label) => ({
      label,
      text: "build",
      intValue: 1,
      jsonString: JSON.stringify(each),
    }));
    const report = latestCheck({
      run: { runId: "id", status: "FAILURE", tags: [] },
      event: { __typename: "ExecutionStepFailureEvent", failureMetadata: { metadataEntries } },
    });
    const { commit, namespace, failed, step, problems = [], nodes = [] } = report ?? {};
    const parts = { commit, namespace, failed, step, problems: problems[0], nodes: nodes[0] };
    return Object.entries(parts).flatMap(([part, found]) =>
      found === undefined ? [`Dipper finds no ${part} in what ${job} reports.`] : [],
    );
  });
}

/** What the parser accepts and Dipper still can't use. */
async function missingParts(setup: SourceSetup): Promise<string[]> {
  const presets = await readLibrary(setup, { forKeyWrite: true });
  const read: readonly (readonly [string, boolean])[] = [
    ["any source", presets.length > 0],
    ["a load for every source", presets.every(({ loads }) => loads.length > 0)],
    [
      "a cadence for every source with a schedule",
      presets.every(
        ({ settings, cadences }) => !settings.includes("schedule") || cadences.length > 0,
      ),
    ],
    ["the lake move jobs", await canMoveLake(setup)],
    [
      "the trim of Shopify's orders",
      (await trimWarnings(setup, TRIM_JOB, "shopify_orders")) !== undefined,
    ],
  ];
  return read.flatMap(([part, found]) => (found ? [] : [part]));
}

async function parserProblems(setup: SourceSetup): Promise<string[]> {
  try {
    return (await missingParts(setup)).map((part) => `Dipper's parser doesn't find ${part}.`);
  } catch (error) {
    if (error instanceof CommandError) {
      return [error.message];
    }
    throw error;
  }
}

/**
 * Why Dipper can't use the contract.json at this path. Empty when it can. A released toolkit may
 * lack the jobs added after it.
 */
export async function contractProblems(
  path: string,
  toolkit?: string,
  since = JOBS_SINCE,
): Promise<string[]> {
  const problems = await parserProblems({
    contract: path,
    settingsDir: "",
    repoDir: dirname(path),
  });
  const contract: unknown = JSON.parse(await readFile(path, "utf8"));
  if (!Value.Check(Published, contract)) {
    const errors = Value.Errors(Published, contract);
    return [
      ...problems,
      ...errors.map((error) => `${error.instancePath || "/"} ${error.message}.`),
    ];
  }
  const named = NAMED.filter(
    (job) => toolkit === undefined || byVersion(toolkit, since[job] ?? toolkit) >= 0,
  );
  return [
    ...problems,
    ...jobProblems(contract, named),
    ...tagProblems(contract),
    ...roleProblems(contract),
    ...reportProblems(contract),
  ];
}

if (import.meta.main) {
  const path = process.argv[2];
  if (path === undefined) {
    throw new Error("Pass the path of a contract.json.");
  }
  const problems = await contractProblems(path);
  if (problems.length > 0) {
    throw new Error(`Dipper can't use ${path}:\n${problems.map((each) => `- ${each}`).join("\n")}`);
  }
}
