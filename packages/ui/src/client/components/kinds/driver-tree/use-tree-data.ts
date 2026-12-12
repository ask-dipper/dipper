// Combines eager page.datasets reads with lazy branch expansion, retry, and hover sparkline fetches.
import {
  driverTreeDatasets,
  type DatasetResult,
  type DriverDatasetState,
  type DriverNodeOrigin,
  type DriverTreeComponent,
} from "@dipper/core/browser";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { ApiError } from "../../../api.ts";
import type { Load } from "../../../data/load.ts";
import { store, type Store } from "../../../data/store.ts";
import { usePage } from "../../../page.ts";

type States = ReadonlyMap<string, DriverDatasetState>;

interface LazyResults {
  readonly requestKey: string;
  readonly branches: Store<States>;
  readonly sparklines: Store<States>;
}

interface LazyTracker {
  readonly names: Set<string>;
  readonly spark: Set<string>;
  readonly controller: AbortController | null;
}

export interface TreeDataResult {
  readonly datasetStates: ReadonlyMap<string, DriverDatasetState>;
  readonly sparklines: ReadonlyMap<string, DriverDatasetState>;
  readonly settled: boolean;
  readonly retryDataset: (dataset: string) => void;
  readonly requestSparkline: (dataset: string, origin?: DriverNodeOrigin) => void;
}

function errorState(error: unknown): DriverDatasetState {
  if (error instanceof ApiError) {
    return { status: "error", message: error.message, code: error.code };
  }
  return { status: "error", message: "Something went wrong." };
}

function mapPageDataset(entry: Load<DatasetResult> | undefined): DriverDatasetState {
  if (entry === undefined || entry.state === "loading") {
    return { status: "loading" };
  }
  if (entry.state === "failed") {
    return { status: "error", message: entry.message, code: entry.code };
  }
  return { status: "ready", result: entry.value };
}

function combineDatasetStates(
  needed: readonly string[],
  pageDatasets: ReadonlyMap<string, Load<DatasetResult>>,
  lazyMap: States,
): Map<string, DriverDatasetState> {
  const combined = new Map<string, DriverDatasetState>();
  for (const name of needed) {
    combined.set(name, lazyMap.get(name) ?? mapPageDataset(pageDatasets.get(name)));
  }
  return combined;
}

/** Branches and hover series belong to one set of filters. Drop both when those inputs change. */
function lazyResults(requestKey: string): LazyResults {
  return {
    requestKey,
    branches: store<States>(new Map()),
    sparklines: store<States>(new Map()),
  };
}

function useTrackerReset(trackerRef: React.RefObject<LazyTracker>, reads: LazyResults): void {
  useEffect(() => {
    // Each setup owns its requests. A remount can start another setup for the same key.
    const controller = new AbortController();
    trackerRef.current = { names: new Set(), spark: new Set(), controller };
    return () => {
      controller.abort();
    };
  }, [reads, trackerRef]);
}

function updateLazyEntry(results: Store<States>, dataset: string, state: DriverDatasetState): void {
  results.set(new Map(results.get()).set(dataset, state));
}

function sparklineTarget(dataset: string, isSparkline: boolean, origin?: DriverNodeOrigin) {
  if (!isSparkline || origin?.isAdHoc !== true) {
    return { dataset, slice: undefined };
  }
  const slice = origin.slice.length > 0 ? [...origin.slice] : undefined;
  return { dataset: origin.dataset, slice };
}

function useLazyFetchRunner(trackerRef: React.RefObject<LazyTracker>, reads: LazyResults) {
  const { api, app, inputs } = usePage();
  return useCallback(
    (dataset: string, isSparkline: boolean, origin?: DriverNodeOrigin) => {
      const signal = trackerRef.current.controller?.signal;
      const results = isSparkline ? reads.sparklines : reads.branches;
      const target = sparklineTarget(dataset, isSparkline, origin);
      updateLazyEntry(results, dataset, { status: "loading" });
      void api
        .runDataset(app.id, target.dataset, inputs, {
          ...(isSparkline ? { sparkline: true } : {}),
          ...(target.slice === undefined ? {} : { slice: target.slice }),
          ...(signal === undefined ? {} : { signal }),
        })
        .then(
          (result) => {
            if (signal?.aborted !== true) {
              updateLazyEntry(results, dataset, { status: "ready", result });
            }
          },
          (error: unknown) => {
            if (signal?.aborted !== true) {
              updateLazyEntry(results, dataset, errorState(error));
            }
          },
        );
    },
    [api, app.id, inputs, reads, trackerRef],
  );
}

function allSettled(states: ReadonlyMap<string, DriverDatasetState>): boolean {
  for (const state of states.values()) {
    if (state.status === "loading") {
      return false;
    }
  }
  return true;
}

function useTreeActions(
  trackerRef: React.RefObject<LazyTracker>,
  pageDatasetsRef: React.RefObject<ReadonlyMap<string, Load<DatasetResult>>>,
  runLazy: (dataset: string, isSparkline: boolean, origin?: DriverNodeOrigin) => void,
) {
  const retryDataset = useCallback(
    (dataset: string) => {
      const pageEntry = pageDatasetsRef.current.get(dataset);
      if (pageEntry?.state === "failed" && pageEntry.retry !== undefined) {
        pageEntry.retry();
        return;
      }
      trackerRef.current.names.add(dataset);
      runLazy(dataset, false);
    },
    [pageDatasetsRef, runLazy, trackerRef],
  );

  const requestSparkline = useCallback(
    (dataset: string, origin?: DriverNodeOrigin) => {
      if (!trackerRef.current.spark.has(dataset)) {
        trackerRef.current.spark.add(dataset);
        runLazy(dataset, true, origin);
      }
    },
    [runLazy, trackerRef],
  );

  return { retryDataset, requestSparkline };
}

export function useTreeData(
  component: DriverTreeComponent,
  expandedIds: ReadonlySet<string>,
  requestKey: string,
): TreeDataResult {
  const page = usePage();
  const needed = useMemo(
    () => driverTreeDatasets(component, expandedIds),
    [component, expandedIds],
  );
  const reads = useMemo(() => lazyResults(requestKey), [requestKey]);
  const lazyMap = reads.branches.use();
  const sparklines = reads.sparklines.use();
  const trackerRef = useRef<LazyTracker>({
    names: new Set(),
    spark: new Set(),
    controller: null,
  });
  const pageDatasetsRef = useRef(page.datasets);
  useTrackerReset(trackerRef, reads);

  useEffect(() => {
    pageDatasetsRef.current = page.datasets;
  }, [page.datasets]);

  const runLazy = useLazyFetchRunner(trackerRef, reads);

  useEffect(() => {
    for (const name of needed) {
      if (!pageDatasetsRef.current.has(name) && !trackerRef.current.names.has(name)) {
        trackerRef.current.names.add(name);
        runLazy(name, false);
      }
    }
  }, [needed, runLazy]);

  const datasetStates = useMemo(
    () => combineDatasetStates(needed, page.datasets, lazyMap),
    [lazyMap, needed, page.datasets],
  );
  const { retryDataset, requestSparkline } = useTreeActions(trackerRef, pageDatasetsRef, runLazy);

  return {
    datasetStates,
    sparklines,
    settled: allSettled(datasetStates),
    retryDataset,
    requestSparkline,
  };
}
