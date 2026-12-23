// Whether Dipper can use a Pipelines contract.json: its parser reads every part, and the jobs and
// tags Dipper names in its own code are the ones the file publishes. contract.yml runs this, with
// the file's path, on the contract Pipelines has in this repo now. contract.test.ts covers the
// released ones.
import { readFile } from "node:fs/promises";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { startables } from "../dagster/jobs.ts";
import { CHECK_JOB, RULES_JOB } from "../dbt/checks.ts";
import { CommandError } from "../errors.ts";
import { DROPS, TRIM_CHECK_JOB, TRIM_JOB } from "../loads/drop-runner.ts";
import { DBT_BUILD_JOB, NON_LOAD_JOBS } from "../loads/pipelines-jobs.ts";
import { checkDataset, PIPE_CHECK_JOB } from "../pipes/checks.ts";
import { pipeLoad } from "../pipes/turn-on.ts";
import {
  canMoveLake,
  pipelineJobs,
  readLibrary,
  readPipeCodeRules,
  readStaging,
  type SourceSetup,
  trimRule,
} from "../sources/library.ts";
import { sheetTabs } from "../sources/sheet-tabs.ts";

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
    setting: Type.String(),
    cadences: Type.String(),
    time_setting: Type.String(),
    calendar: Type.String(),
  }),
  dbt_jobs: Type.Object({ jobs: Type.Record(Type.String(), Settings) }),
  drop_jobs: Type.Object({
    jobs: Type.Record(Type.String(), Type.Object({ settings: Settings })),
  }),
  raw_look: NamedJob,
  google_sheets_tabs: NamedJob,
  client_pipes: Type.Object({
    check_job: Type.Intersect([NamedJob, Type.Object({ dataset: Type.String() })]),
    load_job: Type.Object({ name: Type.String() }),
  }),
});
type Published = Static<typeof Published>;

/** Every job Dipper names, without the one that only an older Pipelines still has. */
const { google_sheets_tab_drop: _, ...current } = NON_LOAD_JOBS;
const NAMED = [DBT_BUILD_JOB, ...Object.keys(current)];

/** The settings Dipper gives each job it starts. */
const STARTS: readonly (readonly [string, readonly string[]])[] = [
  [DBT_BUILD_JOB, []],
  [CHECK_JOB, ["ref", "name"]],
  [RULES_JOB, ["ref", "name"]],
  [PIPE_CHECK_JOB, ["ref", "name"]],
  [TRIM_CHECK_JOB, ["source", "revision"]],
  [TRIM_JOB, ["source", "cutoff", "mode", "preview_run_id", "project_check_run_id"]],
  [sheetTabs.job, Object.keys(sheetTabs.asking("name", "id").settings)],
  ...Object.values(DROPS).map(({ job, setting }) => [job, [setting]] as const),
];

function jobProblems(contract: Published): string[] {
  const lake = contract.ducklake_relocation;
  const { check_job: check, load_job: load } = contract.client_pipes;
  const jobs = new Map([
    ...Object.entries(contract.dbt_jobs.jobs),
    ...Object.entries(contract.drop_jobs.jobs).map(([name, job]) => [name, job.settings] as const),
    ...[contract.raw_look, contract.google_sheets_tabs, check].map(
      ({ name, settings }) => [name, settings] as const,
    ),
  ]);
  const names = new Set([...jobs.keys(), lake.move_job, lake.rollback_job]);
  const missing = NAMED.filter((job) => !names.has(job)).map((job) => `It has no ${job} job.`);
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
              scheduleState: { id: "id", status: "STOPPED" },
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

/**
 * Reads every part Dipper reads, as its commands do, and names the parts it doesn't find. An older
 * release lacks some. Throws a CommandError for a contract the parser refuses.
 */
export async function missingParts(setup: SourceSetup): Promise<string[]> {
  const presets = await readLibrary(setup);
  const { rolesRequired } = await pipelineJobs(setup);
  const read: readonly (readonly [string, boolean])[] = [
    ["any source", presets.length > 0],
    ["a load for every source", presets.every(({ loads }) => loads.length > 0)],
    ["the job role tag", rolesRequired],
    ["the lake move jobs", await canMoveLake(setup)],
    ["the rules for a pipe's Python", (await readPipeCodeRules(setup)) !== undefined],
    ["the staging tables", (await readStaging(setup)) !== undefined],
    [
      "the trim of Shopify's orders",
      (await trimRule(setup, TRIM_JOB, "shopify_orders")) !== undefined,
    ],
  ];
  return read.flatMap(([part, found]) => (found ? [] : [part]));
}

async function parserProblems(setup: SourceSetup): Promise<string[]> {
  try {
    const missing = await missingParts(setup);
    await readLibrary(setup, { forKeyWrite: true });
    return missing.map((part) => `Dipper's parser doesn't find ${part}.`);
  } catch (error) {
    if (error instanceof CommandError) {
      return [error.message];
    }
    throw error;
  }
}

/** Why Dipper can't use the current contract.json at this path. Empty when it can. */
export async function contractProblems(path: string): Promise<string[]> {
  const problems = await parserProblems({ contract: path, settingsDir: "" });
  const contract: unknown = JSON.parse(await readFile(path, "utf8"));
  if (!Value.Check(Published, contract)) {
    const errors = Value.Errors(Published, contract);
    return [
      ...problems,
      ...errors.map((error) => `${error.instancePath || "/"} ${error.message}.`),
    ];
  }
  return [...problems, ...jobProblems(contract), ...tagProblems(contract)];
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
