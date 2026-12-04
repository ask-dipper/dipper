// Reads Pipelines' source_check runs from Dagster's GraphQL API (pipes/checks.ts): the run, and the
// report its op leaves as metadata, the same way as a dbt draft's check (checks.ts).
import Type from "typebox";
import { Value } from "typebox/value";
import {
  PIPE_CHECK_JOB,
  PIPE_CHECK_TAGS,
  type CheckedTable,
  type PipeCheck,
} from "../pipes/checks.ts";
import { type CheckedRun, jsonOf, latestRun, reported, textOf } from "./checks.ts";

import type { ReportEvent } from "./run-events.ts";

/** The filter that finds a pipe's checks. */
export function pipeCheckFilter(pipe: string): Record<string, unknown> {
  return {
    filter: { pipelineName: PIPE_CHECK_JOB, tags: [{ key: PIPE_CHECK_TAGS.pipe, value: pipe }] },
  };
}

/** A table as Pipelines reports it. */
const ReportedTable = Type.Object({
  name: Type.String(),
  rows: Type.Integer(),
  columns: Type.Record(Type.String(), Type.String()),
  sample: Type.Array(Type.Record(Type.String(), Type.Unknown())),
});

function tablesOf(value: unknown): CheckedTable[] {
  return Value.Check(Type.Array(ReportedTable), value) ? value : [];
}

function hostsOf(value: unknown): string[] {
  return Value.Check(Type.Array(Type.String()), value) ? value : [];
}

function reportOf(event: ReportEvent | undefined): Omit<PipeCheck, "run" | "version"> {
  const { entries, reason } = reported(event);
  const commit = textOf(entries, "commit");
  const dataset = textOf(entries, "dataset");
  return {
    ...(commit === undefined ? {} : { commit }),
    ...(dataset === undefined ? {} : { dataset }),
    hosts: hostsOf(jsonOf(entries, "hosts")),
    ...(reason === undefined ? {} : { reason }),
    tables: tablesOf(jsonOf(entries, "tables")),
  };
}

/** The latest check of a pipe in Dipper's words, or undefined when it has none. */
export function latestPipeCheck(checked: CheckedRun | undefined): PipeCheck | undefined {
  return latestRun(checked, PIPE_CHECK_TAGS.version, reportOf);
}
