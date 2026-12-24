// Reads that start one at a time, when the person first needs each, and stay until the scope they
// belong to changes, such as the filters.
import { useEffect, useMemo } from "react";
import { LOADING, settle, type Load } from "../../../data/load.ts";
import { store } from "../../../data/store.ts";

interface Reads<T> {
  readonly scope: string;
  /** Whether the key was read already, even since the last render. */
  readonly has: (key: string) => boolean;
  /** Reads the key, again if it was read already. An earlier answer that comes late is dropped. */
  readonly read: (key: string, load: (signal: AbortSignal) => Promise<T>) => void;
  /** Stops and forgets the reads whose key matches. */
  readonly drop: (matches: (key: string) => boolean) => void;
}

function lazyReads<T>(scope: string) {
  const loads = store<ReadonlyMap<string, Load<T>>>(new Map());
  const controllers = new Map<string, AbortController>();
  const put = (key: string, load: Load<T>): void => {
    loads.set(new Map(loads.get()).set(key, load));
  };
  const reads: Reads<T> = {
    scope,
    has: (key) => loads.get().has(key),
    read: (key, load) => {
      controllers.get(key)?.abort();
      const controller = new AbortController();
      controllers.set(key, controller);
      put(key, LOADING);
      void settle(load(controller.signal)).then((result) => {
        if (!controller.signal.aborted) {
          put(key, result);
        }
      });
    },
    drop: (matches) => {
      for (const key of [...loads.get().keys()].filter(matches)) {
        controllers.get(key)?.abort();
        controllers.delete(key);
      }
      loads.set(new Map([...loads.get()].filter(([key]) => !matches(key))));
    },
  };
  return { reads, useLoads: loads.use };
}

/** The reads of one scope. A new scope starts with none, and the old one's are stopped. */
export function useLazyReads<T>(
  scope: string,
): Reads<T> & { readonly loads: ReadonlyMap<string, Load<T>> } {
  const { reads, useLoads } = useMemo(() => lazyReads<T>(scope), [scope]);
  useEffect(
    () => () => {
      reads.drop(() => true);
    },
    [reads],
  );
  return { ...reads, loads: useLoads() };
}
