// Reads one run of a Pipelines lookup job from Dagster's GraphQL API (sources/table-lookup.ts):
// the run, and what its op leaves as metadata under one label, the same way as a check's report
// (checks.ts).
import type { Looked } from "../sources/table-option.ts";
import { type CheckedRun, jsonOf, reported } from "./checks.ts";
import { runOf } from "./job-runs.ts";

/** The filter that finds one run by its id. */
export const runFilter = (id: string, job?: string): Record<string, unknown> => ({
  filter: { runIds: [id], ...(job === undefined ? {} : { pipelineName: job }) },
});

/** The lookup in Dipper's words, or undefined when Dagster has no such run. */
export function lookedUp(checked: CheckedRun | undefined, entry: string): Looked | undefined {
  if (checked === undefined) {
    return undefined;
  }
  const { entries, reason } = reported(checked.event);
  const found = jsonOf(entries, entry);
  return {
    run: runOf(checked.run),
    ...(found === undefined ? {} : { found }),
    ...(reason === undefined ? {} : { reason }),
  };
}
