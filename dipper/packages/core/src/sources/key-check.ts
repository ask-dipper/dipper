// Checking a table's merge key before its first load: which sources Dipper Connectors has a job for,
// and what the job is asked. The job reads a range of the table at the source, as the connection,
// and reports only counts. A new source's check is one entry in KEY_CHECKS.
import type { NonLoadJob } from "../toolkit/connector-jobs.ts";

/** Each source's key check, by the source's name in Dipper Connectors' library. */
export const KEY_CHECKS: Readonly<Record<string, NonLoadJob>> = {
  bigquery: "bigquery_key_check",
  snowflake: "snowflake_key_check",
};

/** The candidate key, and the days of the table to try it on. */
export interface KeyCandidate {
  readonly connection: string;
  readonly table: string;
  readonly primary_key: readonly string[];
  readonly window_column: string;
  readonly from: string;
  readonly to: string;
}

/** The job's settings, which are all text. */
export const keyCheckSettings = (asked: KeyCandidate): Readonly<Record<string, string>> => ({
  connection: asked.connection,
  table: asked.table,
  primary_key: asked.primary_key.join(", "),
  window_column: asked.window_column,
  first_day: asked.from,
  last_day: asked.to,
});
