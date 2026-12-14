// Pipelines jobs that are startable in Dagster but are not loads: draft checks, raw look,
// connection lookups, drops, history trims, and lake moves (concept/data-stack.md#loading). Listed once here
// so load filtering and People-facing job titles share one catalog. Browser code imports titles.ts,
// so keep this module free of Node built-ins.

/** Pipelines' build of the client's dbt project. */
export const DBT_BUILD_JOB = "dbt_build";

/** Keep storage operations out of Data health even on older servers that still list them. */
export const STORAGE_MAINTENANCE: ReadonlySet<string> = new Set(["lake_move", "lake_rollback"]);

/** Each Pipelines non-load job and its plain-English title. */
export const NON_LOAD_JOBS = {
  dbt_check: "Model check",
  dbt_rules: "Model rules check",
  source_check: "Source check",
  raw_look: "Inspect raw table",
  bigquery_estimate: "Estimate a BigQuery read",
  google_sheets_tabs: "List a spreadsheet's tabs",
  source_drop: "Delete a source's data",
  source_table_drop: "Delete a removed table",
  source_check_drop: "Delete a source check's scratch",
  dbt_check_drop: "Delete a model check's scratch",
  dbt_model_drop: "Delete a removed model's table",
  source_history_trim: "Trim source history",
  dbt_history_trim_check: "Check history trim",
  lake_move: "Move the lake to a bucket",
  lake_rollback: "Roll the lake back to disk",
  // Retired drop job an older Pipelines still has: kept out of loads when Dipper upgrades first.
  google_sheets_tab_drop: "Delete a removed tab",
} as const satisfies Readonly<Record<string, string>>;

/** A startable Pipelines job that is never listed as a load. */
export type NonLoadJob = keyof typeof NON_LOAD_JOBS;

/** Every Pipelines non-load job name, for keeping them out of load.list. */
export const NON_LOAD_JOB_NAMES: ReadonlySet<string> = new Set(Object.keys(NON_LOAD_JOBS));
