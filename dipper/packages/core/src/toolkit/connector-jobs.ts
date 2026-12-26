// Dipper Connectors jobs that are startable in Dagster but are not loads: draft checks, raw look,
// connection lookups, drops, and history trims (concept/data-stack.md#loading). Listed once here
// so load filtering and People-facing job titles share one catalog. Browser code imports titles.ts,
// so keep this module free of Node built-ins.

/** Location metadata promising a new server on a clean shutdown, even after a bad edit. */
export const RESTART_LOCATION = { key: "analytics/reload", value: "restart" } as const;

/** The tag Dipper Connectors puts on every startable job, saying what kind of job it is. */
export const JOB_ROLE_TAG = "analytics/job-role";

/** The roles of the jobs Dipper lists as loads. */
export const LISTED_ROLES = ["load", "build"] as const;

/** Dipper Connectors' build of the client's dbt project. */
export const DBT_BUILD_JOB = "dbt_build";

/** Each Dipper Connectors non-load job and its plain-English title. */
export const NON_LOAD_JOBS = {
  dbt_check: "Model check",
  dbt_rules: "Model rules check",
  source_check: "Source check",
  raw_look: "Inspect raw table",
  google_sheets_tabs: "List a spreadsheet's tabs",
  bigquery_key_check: "Check a BigQuery table's key",
  snowflake_key_check: "Check a Snowflake table's key",
  source_drop: "Delete a source's data",
  source_table_drop: "Delete a removed table",
  source_table_empty: "Confirm an emptied table",
  source_check_drop: "Delete a source check's scratch",
  dbt_check_drop: "Delete a model check's scratch",
  dbt_model_drop: "Delete a removed model's table",
  source_history_trim: "Trim source history",
  dbt_history_trim_check: "Check history trim",
} as const satisfies Readonly<Record<string, string>>;

/** A startable Dipper Connectors job that is never listed as a load. */
export type NonLoadJob = keyof typeof NON_LOAD_JOBS;

/** What Dipper Connectors' contract says of its jobs. Each of them carries a role. */
export interface PipelineJobs {
  readonly drops: ReadonlySet<string>;
}
