// Dipper Connectors can replace a code server on a clean shutdown. Other Dagsters and
// older releases still reload in place. Only the running workspace can opt into a restart.
import { setTimeout as wait } from "node:timers/promises";
import Type, { type Static } from "typebox";
import { CommandError } from "../errors.ts";
import type { Reloaded } from "../loads/runner.ts";
import { RESTART_LOCATION } from "../toolkit/connector-jobs.ts";
import { NoReply } from "../upstream.ts";
import type { Ask } from "./ask.ts";
import { RELOAD } from "./queries.ts";
import { LocationResult, Tags, tagValue } from "./reply.ts";
import { reasonOf } from "./run-logs.ts";

const RELOAD_TIMEOUT_MS = 60_000;

// repositoriesOrError leaves out locations with invalid definitions. A rollback needs
// to restart exactly those locations, even when they no longer list a single job.
const LOCATIONS = `query Locations {
  workspaceOrError {
    ... on Workspace {
      locationEntries {
        name versionKey displayMetadata { key value }
        locationOrLoadError {
          __typename
          ... on PythonError { className message causes { message } }
        }
      }
    }
  }
}`;

const Entry = Type.Object({
  name: Type.String(),
  versionKey: Type.String({ minLength: 1 }),
  displayMetadata: Tags,
  locationOrLoadError: LocationResult,
});
type Entry = Static<typeof Entry>;

const Workspace = Type.Object({
  workspaceOrError: Type.Object({ locationEntries: Type.Optional(Type.Array(Entry)) }),
});

const SHUTDOWN = `mutation Shutdown($location: String!) {
  stopped: shutdownRepositoryLocation(repositoryLocationName: $location) {
    __typename
    ... on RepositoryLocationNotFound { message }
    ... on UnauthorizedError { message }
    ... on PythonError { message }
  }
}`;

const Reply = Type.Object({ __typename: Type.String(), message: Type.Optional(Type.String()) });
const Shutdown = Type.Object({ stopped: Reply });
const Reload = Type.Object({
  reloaded: Type.Object({ ...Reply.properties, locationOrLoadError: LocationResult }),
});

async function entries(ask: Ask, signal?: AbortSignal, timeoutMs = 15_000): Promise<Entry[]> {
  const { workspaceOrError } = await ask({ query: LOCATIONS, signal, timeoutMs }, Workspace);
  if (workspaceOrError.locationEntries === undefined) {
    throw new CommandError("upstream", "Dagster couldn't list its code locations.");
  }
  return workspaceOrError.locationEntries;
}

export async function listLocations(ask: Ask, signal?: AbortSignal): Promise<string[]> {
  // A failed location has no jobs. Repair it before a healthy location could
  // mistake the missing jobs for a successful removal.
  const healthy = (entry: Entry) =>
    Number(entry.locationOrLoadError?.__typename === "RepositoryLocation");
  return (await entries(ask, signal))
    .sort((a, b) => healthy(a) - healthy(b))
    .map(({ name }) => name);
}

function loaded(result: Entry["locationOrLoadError"]): Reloaded {
  return result?.__typename === "RepositoryLocation"
    ? { ok: true }
    : { ok: false, reason: reasonOf(result?.message, result?.causes) };
}

// A lost response does not mean the shutdown failed. Poll for its effect instead
// of issuing another shutdown, and let an explicit refusal through immediately.
function lostReply(error: unknown): undefined {
  if (error instanceof NoReply) {
    return undefined;
  }
  throw error;
}

/** The webserver can still show the old definitions while its watcher reconnects. A new
 * versionKey identifies the replacement, or the error it reported loading the edit. */
async function restart(ask: Ask, before: Entry): Promise<Reloaded> {
  const deadline = Date.now() + RELOAD_TIMEOUT_MS;
  // Finish waiting even if the caller leaves. A recovery restart sent while the old
  // server is still shutting down could otherwise be lost.
  const reply = await ask(
    { query: SHUTDOWN, variables: { location: before.name }, signal: undefined },
    Shutdown,
  ).catch(lostReply);
  if (reply && reply.stopped.__typename !== "ShutdownRepositoryLocationSuccess") {
    return { ok: false, reason: reasonOf(reply.stopped.message) };
  }
  while (Date.now() < deadline) {
    await wait(500);
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      break;
    }
    const current = await entries(ask, undefined, remaining).catch(lostReply);
    const now = current?.find(({ name }) => name === before.name);
    if (now === undefined || now.versionKey === before.versionKey) {
      continue;
    }
    const result = now.locationOrLoadError;
    if (result && result.className !== "DagsterUserCodeUnreachableError") {
      return loaded(result);
    }
  }
  return { ok: false, reason: "Dagster didn't confirm a new code server within 60 seconds." };
}

export async function reloadLocation(ask: Ask, location: string): Promise<Reloaded> {
  const before = (await entries(ask)).find(({ name }) => name === location);
  if (before === undefined) {
    return { ok: false, reason: "Dagster no longer lists this code location." };
  }
  if (tagValue(before.displayMetadata, RESTART_LOCATION.key) === RESTART_LOCATION.value) {
    return restart(ask, before);
  }
  const { reloaded } = await ask(
    { query: RELOAD, variables: { location }, signal: undefined, timeoutMs: RELOAD_TIMEOUT_MS },
    Reload,
  );
  return reloaded.__typename === "WorkspaceLocationEntry"
    ? loaded(reloaded.locationOrLoadError)
    : { ok: false, reason: reasonOf(reloaded.message) };
}
