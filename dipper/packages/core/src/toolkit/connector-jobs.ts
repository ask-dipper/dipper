// Dipper Connectors jobs that are startable in Dagster but are not loads: draft checks, raw look,
// connection lookups, drops, history trims, and copied history (concept/data-stack.md#loading). Listed
// once here so load filtering and People-facing job titles share one catalog. The job that records
// copied history also has its settings and report here, checked against the contract that publishes
// them. Browser code imports titles.ts, so keep this module free of Node built-ins.
import Type from "typebox";
import { Value } from "typebox/value";

/** Location metadata promising a new server on a clean shutdown, even after a bad edit. */
export const RESTART_LOCATION = { key: "analytics/reload", value: "restart" } as const;

/** The tag Dipper Connectors puts on every startable job, saying what kind of job it is. */
export const JOB_ROLE_TAG = "analytics/job-role";

/** The roles of the jobs Dipper lists as loads. */
export const LISTED_ROLES = ["load", "build"] as const;

/** Dipper Connectors' build of the client's dbt project. */
export const DBT_BUILD_JOB = "dbt_build";

/** Dipper Connectors' load of a table a function returned (concept/functions.md#writing-a-result). */
export const RESULTS_JOB = "function_results_load";

/** The dataset that load writes, one table a result. */
export const RESULTS_DATASET = "raw_functions";

/** Each Dipper Connectors non-load job and its plain-English title. */
export const NON_LOAD_JOBS = {
  dbt_check: "Model check",
  dbt_rules: "Model rules check",
  source_check: "Source check",
  raw_look: "Inspect raw table",
  google_sheets_tabs: "List a spreadsheet's tabs",
  bigquery_key_check: "Check a BigQuery table's key",
  snowflake_key_check: "Check a Snowflake table's key",
  shopify_connection_check: "Test the Shopify key",
  source_drop: "Delete a source's data",
  source_table_drop: "Delete a removed table",
  source_table_empty: "Confirm an emptied table",
  source_check_drop: "Delete a source check's scratch",
  dbt_check_drop: "Delete a model check's scratch",
  dbt_model_drop: "Delete a removed model's table",
  source_history_adopt: "Record copied history",
  source_history_trim: "Trim source history",
  dbt_history_trim_check: "Check history trim",
} as const satisfies Readonly<Record<string, string>>;

/** A startable Dipper Connectors job that is never listed as a load. */
export type NonLoadJob = keyof typeof NON_LOAD_JOBS;

/** What Dipper Connectors' contract says of its jobs. Each of them carries a role. */
export interface PipelineJobs {
  readonly drops: ReadonlySet<string>;
}

/** Dipper Connectors' job that records days copied from another pipeline as loaded. */
export const ADOPT_JOB = "source_history_adopt" satisfies NonLoadJob;
export const ADOPT_REPORT_STEP = "adopt_history";

/** Every setting Dipper gives the job. */
const ADOPT_SETTINGS = [
  "source",
  "tables",
  "first_day",
  "last_day",
  "leave_out",
  "mode",
  "preview_run_id",
] as const;
export type AdoptSettings = Readonly<Partial<Record<(typeof ADOPT_SETTINGS)[number], string>>>;

/** What Dipper reads of the job's report. */
const ADOPT_LABELS = ["source", "tables", "days", "mode", "absent_tables"] as const;
/** What it reads once a table, as rows:responses. */
const ADOPT_TABLE_LABELS = [
  "rows",
  "empty_day_count",
  "empty_days",
  "unchecked",
  "recorded",
] as const;

const Published = Type.Object({
  name: Type.Literal(ADOPT_JOB),
  settings: Type.Object({
    [ADOPT_REPORT_STEP]: Type.Record(Type.String(), Type.Object({ required: Type.Boolean() })),
  }),
  metadata: Type.Array(Type.String()),
  metadata_by_table: Type.Array(Type.String()),
});

/** Why Dipper can't use the job as the contract's history_adoption publishes it. Empty when it can. */
export function adoptionProblems(published: unknown): string[] {
  if (!Value.Check(Published, published)) {
    return [`Dipper can't read how ${ADOPT_JOB} is published.`];
  }
  const settings = published.settings[ADOPT_REPORT_STEP];
  const given: readonly string[] = ADOPT_SETTINGS;
  return [
    ...given
      .filter((name) => !(name in settings))
      .map((name) => `${ADOPT_JOB} takes no setting named ${name}.`),
    ...Object.entries(settings)
      .filter(([name, { required }]) => required && !given.includes(name))
      .map(([name]) => `${ADOPT_JOB} requires ${name}, which Dipper doesn't give.`),
    ...ADOPT_LABELS.filter((label) => !published.metadata.includes(label)).map(
      (label) => `${ADOPT_JOB} doesn't report ${label}.`,
    ),
    ...ADOPT_TABLE_LABELS.filter((label) => !published.metadata_by_table.includes(label)).map(
      (label) => `${ADOPT_JOB} doesn't report ${label} by table.`,
    ),
  ];
}
