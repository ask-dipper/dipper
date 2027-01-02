// Reads the events that carry run failures and step reports, including reports from check jobs.
import Type, { type Static } from "typebox";
import { CommandError } from "../errors.ts";
import type { Ask } from "./ask.ts";
import { Nullable } from "./reply.ts";
import { Raised } from "./run-logs.ts";

/** What Dipper reads of one entry of an event's metadata. */
export const ENTRY = `fragment Entry on MetadataEntry {
  __typename
  label
  ... on TextMetadataEntry { text }
  ... on IntMetadataEntry { intValue intRepr }
  ... on JsonMetadataEntry { jsonString }
  ... on BoolMetadataEntry { boolValue }
}`;

export const Entry = Type.Object({
  label: Type.String(),
  text: Type.Optional(Type.String()),
  intValue: Nullable(Type.Integer()),
  intRepr: Type.Optional(Type.String()),
  jsonString: Type.Optional(Type.String()),
  boolValue: Nullable(Type.Boolean()),
});

/** An entry's whole number as text. Dagster leaves intValue null past 32 bits, and intRepr is exact. */
export const integerText = ({ intValue, intRepr }: Static<typeof Entry>): string | undefined =>
  intRepr ?? (typeof intValue === "number" ? String(intValue) : undefined);

/** What a job reported about a step's failure: its own words, and details by name. */
const FailureMetadata = Nullable(
  Type.Object({
    description: Nullable(Type.String()),
    metadataEntries: Type.Array(Entry),
  }),
);

const Event = Type.Object({
  __typename: Type.String(),
  stepKey: Nullable(Type.String()),
  error: Raised,
  assetKey: Nullable(Type.Object({ path: Type.Array(Type.String()) })),
  metadataEntries: Type.Optional(Type.Array(Entry)),
  failureMetadata: FailureMetadata,
});

export type ReportEvent = Static<typeof Event>;

const PAGE_SIZE = 500;
const MAX_PAGES = 10;

const PAGE_FIELDS = `cursor hasMore events {
  __typename
  ... on ExecutionStepFailureEvent {
    stepKey
    error { message causes { message } }
    failureMetadata { description metadataEntries { ...Entry } }
  }
  ... on RunFailureEvent { error { message causes { message } } }
  ... on MaterializationEvent { stepKey assetKey { path } metadataEntries { ...Entry } }
  ... on ExecutionStepOutputEvent { stepKey metadataEntries { ...Entry } }
}`;

export const FIRST_EVENTS = `eventConnection(limit: ${String(PAGE_SIZE)}) { ${PAGE_FIELDS} }`;

const MORE = `query ReportEvents($id: ID!, $after: String!) {
  logsForRun(runId: $id, afterCursor: $after, limit: ${String(PAGE_SIZE)}) {
    __typename
    ... on EventConnection { ${PAGE_FIELDS} }
  }
}
${ENTRY}`;

export const EventPage = Type.Object({
  cursor: Type.String(),
  hasMore: Type.Boolean(),
  events: Type.Array(Event),
});

const More = Type.Object({
  logsForRun: Type.Union([
    Type.Object({ __typename: Type.Literal("EventConnection"), ...EventPage.properties }),
    Type.Object({ __typename: Type.String() }),
  ]),
});

/** The first page comes with the run. Read subsequent pages by that run's id. */
export async function* reportPages(
  ask: Ask,
  run: { runId: string; eventConnection: Static<typeof EventPage> },
  signal: AbortSignal | undefined,
): AsyncGenerator<Static<typeof EventPage>> {
  let page = run.eventConnection;
  yield page;
  for (let count = 1; page.hasMore && count < MAX_PAGES; count += 1) {
    const variables = { id: run.runId, after: page.cursor };
    const { logsForRun } = await ask({ query: MORE, variables, signal }, More);
    if (!("events" in logsForRun)) {
      throw new CommandError(
        "upstream",
        `Dagster couldn't read the run's events (${logsForRun.__typename}).`,
      );
    }
    if (logsForRun.hasMore && logsForRun.cursor === page.cursor) {
      throw new CommandError("upstream", "Dagster returned the same event cursor twice.");
    }
    page = logsForRun;
    yield page;
  }
}
