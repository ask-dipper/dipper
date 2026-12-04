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

export type Runs = ReadById<OneRun>;

const going = (run: OneRun): boolean => inFlight(run.status);

/**
 * Whether a failed read may pass: Dipper's server, or the service it asks such as Dagster, didn't
 * answer. Any other refusal, such as a run Dagster doesn't have or no Dagster set up, stands.
 */
const passing = (error: Error): boolean =>
  error instanceof ApiError && (error.code === undefined || error.code === "upstream");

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
): ReadById<T> {
  const [byId, setById] = useState<ReadById<T>>({});
  const key = ids.join(" ");
  useEffect(() => {
    if (key === "") {
      return undefined;
    }
    let stopped = false;
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const follow = (id: string): void => {
      const later = (): void => {
        timers.set(
          id,
          setTimeout(() => {
            follow(id);
          }, EVERY_MS),
        );
      };
      read(id).then(
        (found) => {
          if (stopped) {
            return;
          }
          setById((before) => ({ ...before, [found.id]: found }));
          if (goes(found)) {
            later();
          }
        },
        (error: unknown) => {
          // What the row says without the reading stands. Anything else is a bug.
          if (!(error instanceof Error)) {
            throw error;
          }
          if (!stopped && passing(error)) {
            later();
          }
        },
      );
    };
    for (const id of key.split(" ")) {
      follow(id);
    }
    return () => {
      stopped = true;
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
    };
  }, [key, read, goes]);
  return byId;
}

/**
 * The runs by id, read now and again every few seconds while any still goes. A run that can't be
 * read, as where Dagster isn't set up, is left out, and its step keeps what the plan says.
 */
export function useRuns(ids: readonly string[], getRun: GetRun): Runs {
  return usePolled(ids, getRun, going);
}
