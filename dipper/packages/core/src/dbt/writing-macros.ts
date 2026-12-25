// Macros that write to the warehouse by themselves as dbt renders whatever names them. dbt renders
// with the warehouse's write login, in a check's build too, so no drafted model or macro may name
// one (concept/data-stack.md#the-projects-own-files).
//
// It is a list of names, so a macro an added package brings gets past it. Dipper Connectors' model
// checks follow what each macro calls instead, before a check builds anything. This list stays only
// for clients on a release without that rule, rendered_writes: once OLDEST_TOOLKIT has it, delete
// this file.

/** dbt's own steps, each a verb and what it acts on: drop_schema, load_csv_rows, run_hooks. */
const STEPS =
  "(?:drop|create|truncate|alter|rename|grant|revoke|load|run|write)_(?:relation|schema|table|view|materialized|column|index|csv|hooks|or_replace|foreign_key|to_file)\\w*";

/** Those that run SQL they are given, or whose name doesn't start with such a verb. */
const OTHERS = [
  "\\w*execute_build_sql",
  "materialized_view_(?:setup|teardown)",
  "handle_existing_table",
  "sync_column_schemas",
  "process_schema_changes",
  "build_snapshot_staging_table",
  "post_snapshot",
  "persist_docs",
  "reset_csv_table",
  "restore_foreign_key_dependents",
  "register_upstream_external_models",
  "store_relation",
  // It runs explain, and "explain analyze" runs the statement.
  "validate_sql",
  "submit_python_job",
  "call_dcl_statements",
  "apply_grants",
  // dbt_utils' own, which run the SQL they are given.
  "get_single_value",
  "get_query_results_as_dict",
  // Dipper Connectors' own.
  "analytics_drop_\\w+",
].join("|");

/**
 * One of them by name, called or not, since a macro can be put in a variable and called from there.
 * dbt keeps each warehouse's version under a prefix, such as default__drop_schema.
 */
export const WRITING_MACRO = new RegExp(`\\b(?:\\w+__)?(?:${STEPS}|${OTHERS})\\b`, "u");
