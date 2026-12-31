// Reads Dipper Connectors' dbt_check runs from Dagster's GraphQL API (loads/dbt-checks.ts): the run, and the
// report its op leaves as metadata, on its output when the check passed and on its failure when
// it didn't. client.ts asks; this file says what to ask and reads the reply.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { CHECK_TAGS, CheckProblem, type CheckNode, type DbtCheck } from "../loads/dbt-checks.ts";
import { CommandError } from "../errors.ts";
import type { LoadRun } from "../loads/runner.ts";
import { Run, runOf } from "./job-runs.ts";
import { oneLine } from "./run-logs.ts";
import type { Ask } from "./ask.ts";
import { Nullable, Tags, tagValue } from "./reply.ts";
import {
  ENTRY,
  EventPage,
  FIRST_EVENTS,
  reportPages,
  type Entry,
  type ReportEvent,
} from "./run-events.ts";
import { parsedJson } from "../json.ts";

// The latest run of dbt_check that carries the draft's tag, with the events that hold its report.
const LATEST_CHECK = `query Check($filter: RunsFilter!) {
  runsOrError(filter: $filter, limit: 1) {
    __typename
    ... on Runs {
      results {
        runId
        status
        startTime
        endTime
        tags { key value }
        ${FIRST_EVENTS}
      }
    }
  }
}

${ENTRY}`;

const CheckRun = Type.Object({
  ...Run.properties,
  tags: Tags,
  eventConnection: EventPage,
});

/** What Dipper reads from Dagster's reply. */
const Checked = Type.Object({
  runsOrError: Type.Object({
    __typename: Type.String(),
    results: Type.Optional(Type.Array(CheckRun)),
  }),
});

export interface CheckedRun {
  run: Static<typeof Run> & { tags: Static<typeof Tags> };
  event: ReportEvent | undefined;
}

/**
 * The newest run the filter finds, with its report. Follow the selected run by id even if a newer
 * check starts between pages.
 */
export async function readCheck(
  ask: Ask,
  filter: Readonly<Record<string, unknown>>,
  signal: AbortSignal | undefined,
): Promise<CheckedRun | undefined> {
  const { runsOrError } = await ask(
    { query: LATEST_CHECK, variables: { filter }, signal },
    Checked,
  );
  if (runsOrError.results === undefined) {
    throw new CommandError(
      "upstream",
      `Dagster couldn't list the checks (${runsOrError.__typename}).`,
    );
  }
  const [run] = runsOrError.results;
  if (run === undefined) {
    return undefined;
  }
  for await (const page of reportPages(ask, run, signal)) {
    const event = page.events.find(isCheckReport);
    if (event !== undefined || !page.hasMore) {
      return { run, event };
    }
  }
  throw new CommandError("upstream", "The check's event limit was reached before its report.");
}

/** A node as Dipper Connectors reports it, with nulls for what doesn't apply. */
const ReportedNode = Type.Object({
  node: Type.String(),
  status: Type.String(),
  rows: Nullable(Type.Integer()),
  failures: Nullable(Type.Integer()),
  message: Nullable(Type.String()),
});

/** Where a node's message is cut: past a contract's mismatch table, as Dipper Connectors cuts it. */
const MAX_NODE_MESSAGE = 4000;

/** The report's nodes, or none where it isn't as Dipper Connectors writes it. */
function nodesOf(parsed: unknown): CheckNode[] {
  if (!Value.Check(Type.Array(ReportedNode), parsed)) {
    return [];
  }
  return parsed.map(({ node, status, rows, failures, message }) => ({
    node,
    status,
    ...(typeof rows === "number" ? { rows } : {}),
    ...(typeof failures === "number" ? { failures } : {}),
    ...(typeof message === "string" && message !== ""
      ? { message: oneLine(message, MAX_NODE_MESSAGE) }
      : {}),
  }));
}

/** The model checks the run's report lists, masked, or none where it can't be read. */
function problemsOf(parsed: unknown): Static<typeof CheckProblem>[] {
  if (!Value.Check(Type.Array(CheckProblem), parsed)) {
    return [];
  }
  return parsed.map(({ rule, node, message }) => ({
    rule,
    node,
    message: oneLine(message, MAX_NODE_MESSAGE),
  }));
}

const STEPS = ["parse", "rules", "build"] as const;

/** The step a failed check stopped at, as its report names it. */
function stepOf(text: string | undefined): DbtCheck["step"] {
  return STEPS.find((step) => step === text);
}

export type Entries = Static<typeof Entry>[];

function isCheckReport(event: ReportEvent): boolean {
  return (
    Boolean(event.failureMetadata) ||
    (event.__typename === "ExecutionStepOutputEvent" && (event.metadataEntries?.length ?? 0) > 0)
  );
}

/** The metadata the run's op left: on its output when it passed, on its failure when it didn't. */
export function reported(event: ReportEvent | undefined): { entries: Entries; reason?: string } {
  const failure = event?.failureMetadata;
  if (failure) {
    return {
      entries: failure.metadataEntries,
      ...(typeof failure.description === "string" ? { reason: oneLine(failure.description) } : {}),
    };
  }
  return { entries: event?.metadataEntries ?? [] };
}

/** The text an entry holds, unless it is empty. */
export function textOf(entries: Entries, label: string): string | undefined {
  const text = entries.find((each) => each.label === label)?.text;
  return text === undefined || text === "" ? undefined : text;
}

/** The report the run's op left, and why it failed, if it did. */
function reportOf(event: ReportEvent | undefined): Omit<DbtCheck, "run" | "version"> {
  const { entries, reason } = reported(event);
  const commit = textOf(entries, "commit");
  const namespace = textOf(entries, "namespace");
  const deferredTo = textOf(entries, "deferred_to");
  const failed = entries.find((each) => each.label === "failed")?.intValue;
  const step = stepOf(textOf(entries, "step"));
  return {
    ...(step === undefined ? {} : { step }),
    problems: problemsOf(jsonOf(entries, "problems")),
    ...(commit === undefined ? {} : { commit }),
    ...(namespace === undefined ? {} : { namespace }),
    ...(deferredTo === undefined ? {} : { deferredTo }),
    ...(typeof failed === "number" ? { failed } : {}),
    ...(reason === undefined ? {} : { reason }),
    nodes: nodesOf(jsonOf(entries, "nodes")),
  };
}

/** The JSON an entry holds, read, or undefined where it isn't JSON. */
export function jsonOf(entries: Entries, label: string): unknown {
  const json = entries.find((each) => each.label === label)?.jsonString;
  return json === undefined ? undefined : parsedJson(json);
}

/**
 * The latest run of a check job in Dipper's words, or undefined when there is none: its run, the
 * draft's version from its tag, and what its op reported.
 */
export function latestRun<R extends object>(
  checked: CheckedRun | undefined,
  versionTag: string,
  report: (event: ReportEvent | undefined) => R,
): (R & { run: LoadRun; version: number }) | undefined {
  if (checked === undefined) {
    return undefined;
  }
  const { run, event } = checked;
  const version = Number(tagValue(run.tags, versionTag));
  return {
    ...report(event),
    run: runOf(run),
    version: Number.isInteger(version) ? version : 0,
  };
}

/** The latest check in Dipper's words, or undefined when the model has none. */
export function latestCheck(checked: CheckedRun | undefined): DbtCheck | undefined {
  return latestRun(checked, CHECK_TAGS.version, reportOf);
}
