// Reads a run's log from Dagster's GraphQL API (runs.ts): the events Dagster's own run page lists,
// with what the run's code logged and the error a failed step raised. Dagster pages a log forward
// from its start, so this reads to the end and keeps the last lines.
import Type, { type Static } from "typebox";
import { CommandError } from "../errors.ts";
import { redacted } from "../privacy/redact.ts";
import type { RunEvent, RunLog } from "../loads/run-reader.ts";
import type { Ask } from "./ask.ts";
import { Nullable } from "./reply.ts";

/** How many events one request reads, and how many requests one read makes at most. */
const PAGE = 1000;
const MAX_PAGES = 100;
/** Where a line is cut. A line with an error keeps the error, itself cut at MAX_REASON. */
const MAX_MESSAGE = 600;

const LOGS = `query Logs($id: ID!, $after: String, $limit: Int!) {
  logsForRun(runId: $id, afterCursor: $after, limit: $limit) {
    __typename
    ... on EventConnection {
      cursor
      hasMore
      events {
        __typename
        ... on MessageEvent { message timestamp level stepKey }
        ... on ExecutionStepFailureEvent { error { message causes { message } } }
        ... on RunFailureEvent { error { message causes { message } } }
        ... on EngineEvent { error { message causes { message } } }
      }
    }
  }
}`;

/** An error as Dagster reports it on an event: its message, and the errors that caused it. */
export const Raised = Nullable(
  Type.Object({
    message: Type.String(),
    causes: Type.Optional(Type.Array(Type.Object({ message: Type.String() }))),
  }),
);

/** Where a failure's reason is cut. */
const MAX_REASON = 1200;
/** The class Dagster names before the text of a failure a job raised on purpose. */
const RAISED_ON_PURPOSE = /^dagster\.[\w.]*\bFailure: /;

/** Text from a run on one line, with secrets masked, cut at `most`. */
export function oneLine(text: string, most: number = MAX_REASON): string {
  const line = redacted(text.split(/\s+/).filter(Boolean).join(" "));
  return line.length > most ? `${line.slice(0, most)}…` : line;
}

/**
 * The error on one line, with secrets masked: what the run's code raised, which Dagster keeps as
 * the last cause, or else Dagster's own message. All of its lines, since a loader's error names
 * the step first and the cause last. Never a stack trace: Dagster keeps that apart.
 */
export function raisedLine(error: Static<typeof Raised> | undefined): string | undefined {
  const raised = error?.causes?.at(-1)?.message ?? error?.message;
  const line = raised === undefined ? "" : oneLine(raised.trim().replace(RAISED_ON_PURPOSE, ""));
  return line === "" ? undefined : line;
}

const Event = Type.Object({
  __typename: Type.String(),
  message: Type.Optional(Type.String()),
  timestamp: Type.Optional(Type.String()),
  level: Type.Optional(Type.String()),
  stepKey: Nullable(Type.String()),
  error: Raised,
});

const Logs = Type.Object({
  logsForRun: Type.Object({
    __typename: Type.String(),
    cursor: Type.Optional(Type.String()),
    hasMore: Type.Optional(Type.Boolean()),
    events: Type.Optional(Type.Array(Event)),
  }),
});

/** What the event says: its message, and the error its code raised, on one line. */
function said({ message = "", error }: Static<typeof Event>): string {
  const reason = raisedLine(error);
  const masked = redacted(message.trim());
  if (reason !== undefined) {
    return `${masked} ${reason}`;
  }
  return masked.length > MAX_MESSAGE ? `${masked.slice(0, MAX_MESSAGE)}…` : masked;
}

/** Dagster's timestamps are milliseconds since 1970, as text. */
function lineOf(event: Static<typeof Event>): RunEvent {
  const at = new Date(Number(event.timestamp ?? "0")).toISOString();
  return {
    at,
    level: event.level ?? "INFO",
    kind: event.__typename.replace(/Event$/, ""),
    ...(typeof event.stepKey === "string" ? { step: event.stepKey } : {}),
    message: said(event),
  };
}

/**
 * The run's last `limit` log lines, or undefined when Dagster has no such run. Refuses a log whose
 * end is past the events Dipper reads, rather than give lines from its middle as the last.
 */
export async function runLog(
  ask: Ask,
  { id, limit }: { readonly id: string; readonly limit: number },
  signal: AbortSignal | undefined,
): Promise<RunLog | undefined> {
  let kept: Static<typeof Event>[] = [];
  let seen = 0;
  let after: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const variables = { id, after, limit: PAGE };
    const { logsForRun: logs } = await ask({ query: LOGS, variables, signal }, Logs);
    if (logs.__typename === "RunNotFoundError") {
      return undefined;
    }
    if (logs.events === undefined) {
      throw new CommandError(
        "upstream",
        `Dagster couldn't read the run's log (${logs.__typename}).`,
      );
    }
    seen += logs.events.length;
    kept = [...kept, ...logs.events].slice(-limit);
    after = logs.cursor;
    if (logs.hasMore !== true) {
      return { events: kept.map(lineOf), earlier: seen > kept.length };
    }
  }
  throw new CommandError(
    "upstream",
    "The run's log is too long for Dipper to reach its latest lines.",
  );
}

/**
 * Why a location failed to load, in one line: the error the definitions raised, such as a client.yaml
 * setting Dipper Connectors refused, or else the first line of Dagster's message. Never a stack trace.
 */
export function reasonOf(
  message: string | undefined,
  causes: readonly { message: string }[] = [],
): string {
  const firstLine = (text: string | undefined) =>
    text
      ?.split("\n")
      .map((line) => line.trim())
      .find((line) => line !== "");
  return oneLine(
    firstLine(causes.at(-1)?.message) ?? firstLine(message) ?? "Dagster gave no reason.",
  );
}
