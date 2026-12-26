// The runs a chat row names, each read as the person now and again every few seconds while it still
// goes: a plan's steps (concept/chat.md#plans) and the runs Dipper waits on
// (concept/chat.md#a-followed-run).
import { ApiError } from "../api.ts";
import { inFlight } from "../data/run-status.ts";
import type { OneRun } from "@dipper/core/browser";
import { useEffect, useState } from "react";

/** Reads one run, as run.get gives it. */
export type GetRun = (run: string) => Promise<OneRun>;

/** How often a run still going is read again. */
const EVERY_MS = 5000;

/** What was read, by id. */
export type ReadById<T> = Readonly<Record<string, T>>;

const going = (run: OneRun): boolean => inFlight(run.status);

interface Readings<T> {
  readonly watch: ReadonlyMap<string, boolean>;
  readonly byId: ReadById<T>;
}

/**
 * Whether a failed read may pass: Dipper's server, or the service it asks such as Dagster, didn't
 * answer. Any other refusal, such as a run Dagster doesn't have or no Dagster set up, stands.
 */
const passing = (error: Error): boolean =>
  error instanceof ApiError && (error.code === undefined || error.code === "upstream");

function poll<T>(
  read: () => Promise<T>,
  goes: (found: T) => boolean,
  record: (found: T) => void,
): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function follow(): void {
    read().then(
      (found) => {
        if (stopped) {
          return;
        }
        record(found);
        if (goes(found)) {
          timer = setTimeout(follow, EVERY_MS);
        }
      },
      (error: unknown) => {
        if (!(error instanceof Error)) {
          throw error;
        }
        if (!stopped && passing(error)) {
          timer = setTimeout(follow, EVERY_MS);
        }
      },
    );
  }
  follow();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

/**
 * What `read` gives for each id, each read on its own now and again every few seconds while `goes`
 * says it still goes. One that can't be read is left out. After a failure that may pass, it is read
 * again; after a refusal, as where Dagster isn't set up, reading it stops. Either way the others go
 * on.
 */
export function usePolled<T extends { readonly id: string }>(
  ids: readonly string[],
  read: (id: string) => Promise<T>,
  goes: (found: T) => boolean,
  queued: readonly string[] = [],
): ReadById<T> {
  const waiting = new Set(queued);
  const next = new Map(ids.map((id): [string, boolean] => [id, waiting.has(id)]));
  const [{ watch, byId }, setReadings] = useState<Readings<T>>({ watch: next, byId: {} });
  if (watch.size !== next.size || ids.some((id) => watch.get(id) !== next.get(id))) {
    // A run can leave the queue without changing its step's status. Keep only readings
    // for runs the new plan still describes the same way.
    const kept = Object.entries(byId).filter(([id]) => next.get(id) === watch.get(id));
    setReadings({ watch: next, byId: Object.fromEntries(kept) });
  }
  useEffect(() => {
    const record = (found: T) => {
      setReadings((before) =>
        before.watch === watch ? { watch, byId: { ...before.byId, [found.id]: found } } : before,
      );
    };
    const stops = Array.from(watch.keys(), (id) => poll(async () => read(id), goes, record));
    return () => {
      for (const stop of stops) {
        stop();
      }
    };
  }, [watch, read, goes]);
  return byId;
}

/**
 * The runs by id, read now and again every few seconds while any still goes. A run that can't be
 * read, as where Dagster isn't set up, is left out, and its step keeps what the plan says.
 */
export function useRuns(
  ids: readonly string[],
  getRun: GetRun,
  queued: readonly string[] = [],
): ReadById<OneRun> {
  return usePolled(ids, getRun, going, queued);
}
