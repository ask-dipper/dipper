// Whether Dipper can use a Dipper Connectors contract.json: its parser reads every part, and the jobs,
// tags, roles, steps, coverage and cadences Dipper names in its own code are the ones the file publishes.
// contract-reports.ts does the same for what the jobs report. contract.yml runs this, with the file's
// path, on the contract Dipper Connectors has in this repo now. released-contracts.ts has the released ones.
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Value } from "typebox/value";
import { COVERAGE_COLUMNS } from "../cubes/coverage-file.ts";
import { COVERAGE_RELATION } from "../cube/built-in.ts";
import { startables } from "../dagster/jobs.ts";
import { CHECK_JOB, RULES_JOB } from "../loads/dbt-checks.ts";
import { CommandError } from "../errors.ts";
import { intervalOf, minutesBetween, runsAt } from "../loads/cadence.ts";
import { baseWindow } from "../loads/calendar.ts";
import {
  DROPS,
  EMPTY_JOB,
  TRIM_CHECK_JOB,
  TRIM_CHECK_REPORT_STEP,
  TRIM_JOB,
  TRIM_REPORT_STEP,
} from "../loads/drop-runner.ts";
import {
  DBT_BUILD_JOB,
  NON_LOAD_JOBS,
  RESULTS_DATASET,
  RESULTS_JOB,
} from "../toolkit/connector-jobs.ts";
import { ScheduleRole } from "../loads/runner.ts";
import { checkDataset, PIPE_CHECK_JOB } from "../loads/pipe-checks.ts";
import { pipeLoad } from "../pipes/turn-on.ts";
import { readHistoryLibrary, readLibrary } from "../toolkit/library.ts";
import type { SourceSetup } from "../config.ts";
import { WRITTEN_TYPES } from "../functions/results-folder.ts";
import { KEY_CHECKS, keyCheckSettings } from "../sources/key-check.ts";
import { sheetTabs } from "../sources/sheet-tabs.ts";
import { byVersion } from "../toolkit/releases.ts";
import { Published, type Settings } from "./contract-published.ts";
import { reportProblems } from "./contract-reports.ts";

/** Every job Dipper names. */
const NAMED = [DBT_BUILD_JOB, RESULTS_JOB, ...Object.keys(NON_LOAD_JOBS)];

/**
 * The first toolkit with each job that OLDEST_TOOLKIT lacks. The command that starts one must say
 * to upgrade where Dagster doesn't have it.
 */
export const JOBS_SINCE: Readonly<Record<string, string>> = {
  source_table_empty: "9.0.0",
  source_history_adopt: "10.1.0",
  bigquery_key_check: "10.0.0",
  snowflake_key_check: "10.0.0",
  shopify_connection_check: "11.11.0",
  [RESULTS_JOB]: "12.1.0",
};

/** The settings Dipper gives a key check. */
const KEY_SETTINGS = Object.keys(
  keyCheckSettings({
    connection: "name",
    table: "table",
    primary_key: ["id"],
    window_column: "day",
    from: "2026-01-01",
    to: "2026-01-02",
  }),
);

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
  ["shopify_connection_check", ["choices"]],
  [RESULTS_JOB, ["table", "result"]],
  ...Object.values(KEY_CHECKS).map((job) => [job, KEY_SETTINGS] as const),
  ...Object.values(DROPS).map(({ job, setting }) => [job, [setting]] as const),
];

/** The steps Dipper reads a job's report from. */
const REPORT_STEPS = [
  [TRIM_JOB, TRIM_REPORT_STEP],
  [TRIM_CHECK_JOB, TRIM_CHECK_REPORT_STEP],
] as const;

type Jobs = ReadonlyMap<string, Settings>;

/** The settings of each published job that takes any. */
function jobsOf(contract: Published): Jobs {
  return new Map([
    ...Object.entries(contract.dbt_jobs.jobs),
    ...Object.entries(contract.drop_jobs.jobs).map(([name, job]) => [name, job.settings] as const),
    ...Object.entries(contract.source_jobs ?? {}).map(
      ([name, job]) => [name, job.settings] as const,
    ),
    ...[
      contract.raw_look,
      contract.google_sheets_tabs ?? [],
      contract.history_adoption ?? [],
      contract.function_results ?? [],
      contract.client_pipes.check_job,
    ]
      .flat()
      .map(({ name, settings }) => [name, settings] as const),
  ]);
}

function stepProblems(jobs: Jobs): string[] {
  return REPORT_STEPS.flatMap(([job, step]) => {
    const steps = jobs.get(job);
    return steps === undefined || step in steps ? [] : [`${job} has no step named ${step}.`];
  });
}

function jobProblems(contract: Published, named: readonly string[]): string[] {
  const { check_job: check, load_job: load } = contract.client_pipes;
  const jobs = jobsOf(contract);
  const names = new Set(jobs.keys());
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
    ...stepProblems(jobs),
    ...pipes.flatMap(([theirs, ours]) =>
      theirs === ours ? [] : [`It says ${theirs} where Dipper says ${ours}.`],
    ),
  ];
}

/** Lists a job that carries the published tags as Dagster would, and names what Dipper misses. */
function tagProblems({ startable_jobs: job, schedule_tags: schedule }: Published): string[] {
  const tagsOf = (tags: Readonly<Record<string, string>>) =>
    Object.entries(tags).map(([key, value]) => ({ key, value }));
  const name = "orders_load";
  const repository = {
    name: "repository",
    location: { name: "location" },
    partitionSets: [],
    pipelines: [
      {
        name,
        tags: tagsOf({ ...job.tag, [job.role_tag]: "load", [job.dataset_tag]: "raw_orders" }),
        solidHandles: [],
      },
    ],
    schedules: [
      {
        name: "orders_refresh_schedule",
        pipelineName: name,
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
  };
  const [found] = startables([repository], () => []);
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

/** Whether Dipper reads the relation and columns that coverage is published as. */
function coverageProblems({ coverage }: Published): string[] {
  const relation = `${coverage.schema}.${coverage.relation}`;
  const names = new Set(coverage.columns.map(({ name }) => name));
  return [
    ...(relation === COVERAGE_RELATION
      ? []
      : [`It publishes coverage as ${relation} where Dipper reads ${COVERAGE_RELATION}.`]),
    ...Object.values(COVERAGE_COLUMNS).flatMap((name) =>
      names.has(name) ? [] : [`Its coverage has no column ${name}.`],
    ),
  ];
}

/** The cron lines Dipper Connectors writes for the cadences not named for their minutes. */
const LINES: Readonly<Record<string, string>> = {
  hourly: "7 * * * *",
  daily: "7 6 * * *",
  weekly: "7 6 * * 0",
};

/** Whether Dipper knows how far apart a cadence's runs are, and can read and edit its schedule. */
function canTime(cadence: string): boolean {
  const step = minutesBetween(cadence);
  const cron =
    step === undefined ? LINES[cadence] : `${String(7 % step)}-59/${String(step)} * * * *`;
  if (cron === undefined || intervalOf(cadence) === undefined || !runsAt(cadence, cron)) {
    return false;
  }
  try {
    baseWindow(cron);
    return true;
  } catch (error) {
    if (error instanceof CommandError) {
      return false;
    }
    throw error;
  }
}

function cadenceProblems({ client_yaml: { cadences } }: Published): string[] {
  return cadences
    .filter((cadence) => !canTime(cadence))
    .map((cadence) => `Dipper can't time the cadence ${cadence}.`);
}

/** Where the web app keeps each connector's logo (packages/ui/src/client/components/source-icon.tsx). */
const LOGOS = join(import.meta.dirname, "../../../ui/public/logos");

/** Whether each of the library's connectors has a logo. */
function logoProblems({ client_yaml: { connectors } }: Published): string[] {
  return [...new Set(Object.values(connectors ?? {}))]
    .filter((name) => !existsSync(join(LOGOS, `${name}.png`)))
    .map((name) => `${name} has no logo in packages/ui/public/logos.`);
}

/** Whether the load of a function's result takes each type Dipper writes, where Dipper says it goes. */
function resultsProblems({ function_results: results }: Published): string[] {
  if (results === undefined) {
    return [];
  }
  return [
    ...WRITTEN_TYPES.filter((type) => results.types[type] === undefined).map(
      (type) => `A function's result takes no ${type} column.`,
    ),
    ...(results.dataset === RESULTS_DATASET
      ? []
      : [`It loads results to ${results.dataset} where Dipper says ${RESULTS_DATASET}.`]),
  ];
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
    [
      "the trim of Shopify's orders",
      (await readHistoryLibrary(setup)).trimWarnings(TRIM_JOB, "shopify_orders") !== undefined,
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
    ...coverageProblems(contract),
    ...cadenceProblems(contract),
    ...logoProblems(contract),
    ...resultsProblems(contract),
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
