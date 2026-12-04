// Combines eager page.datasets reads with lazy branch expansion, retry, and hover sparkline fetches.
import {
  driverTreeDatasets,
  type DatasetResult,
  type DriverDatasetState,
  type DriverNodeOrigin,
  type DriverTreeComponent,
} from "@dipper/core/browser";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "../../../api.ts";
import type { Load } from "../../../data/load.ts";
import { usePage } from "../../../page.ts";

interface LazyResultState {
  readonly requestKey: string;
  readonly state: DriverDatasetState;
}

interface LazyTracker {
  key: string;
  names: Set<string>;
  spark: Set<string>;
  controller: AbortController | null;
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
  lazyMap: ReadonlyMap<string, LazyResultState>,
  requestKey: string,
): Map<string, DriverDatasetState> {
  const combined = new Map<string, DriverDatasetState>();
  for (const name of needed) {
    const lazy = lazyMap.get(name);
    if (lazy !== undefined && lazy.requestKey === requestKey) {
      combined.set(name, lazy.state);
    } else {
      combined.set(name, mapPageDataset(pageDatasets.get(name)));
    }
  }
  return combined;
}

function activeSparklines(
  sparkMap: ReadonlyMap<string, LazyResultState>,
  requestKey: string,
): Map<string, DriverDatasetState> {
  const active = new Map<string, DriverDatasetState>();
  for (const [name, entry] of sparkMap) {
    if (entry.requestKey === requestKey) {
      active.set(name, entry.state);
    }
  }
  return active;
}

function useTrackerReset(trackerRef: React.RefObject<LazyTracker>, requestKey: string): void {
  useEffect(() => {
    const prev = trackerRef.current;
    if (prev.key !== requestKey) {
      prev.controller?.abort();
      trackerRef.current = {
        key: requestKey,
        names: new Set(),
        spark: new Set(),
        controller: new AbortController(),
      };
    }
    const active = trackerRef.current.controller;
    return () => {
      active?.abort();
    };
  }, [requestKey, trackerRef]);
}

function updateLazyEntry(
  setter: React.Dispatch<React.SetStateAction<ReadonlyMap<string, LazyResultState>>>,
  dataset: string,
  requestKey: string,
  state: DriverDatasetState,
): void {
  setter((prev) => {
    const next = new Map(prev);
    next.set(dataset, { requestKey, state });
    return next;
  });
}

function sparklineTarget(dataset: string, isSparkline: boolean, origin?: DriverNodeOrigin) {
  if (!isSparkline || origin?.isAdHoc !== true) {
    return { dataset, slice: undefined };
  }
  const slice = origin.slice.length > 0 ? [...origin.slice] : undefined;
  return { dataset: origin.dataset, slice };
}

function useLazyFetchRunner({
  trackerRef,
  keyRef,
  setLazyMap,
  setSparkMap,
}: {
  readonly trackerRef: React.RefObject<LazyTracker>;
  readonly keyRef: React.RefObject<string>;
  readonly setLazyMap: React.Dispatch<React.SetStateAction<ReadonlyMap<string, LazyResultState>>>;
  readonly setSparkMap: React.Dispatch<React.SetStateAction<ReadonlyMap<string, LazyResultState>>>;
}): (dataset: string, isSparkline: boolean, origin?: DriverNodeOrigin) => void {
  const { api, app, inputs } = usePage();
  return useCallback(
    (dataset: string, isSparkline: boolean, origin?: DriverNodeOrigin) => {
      const targetKey = keyRef.current;
      const signal = trackerRef.current.controller?.signal;
      const setter = isSparkline ? setSparkMap : setLazyMap;
      const target = sparklineTarget(dataset, isSparkline, origin);
      updateLazyEntry(setter, dataset, targetKey, { status: "loading" });
      void api
        .runDataset(app.id, target.dataset, inputs, {
          ...(isSparkline ? { sparkline: true } : {}),
          ...(target.slice === undefined ? {} : { slice: target.slice }),
          ...(signal === undefined ? {} : { signal }),
        })
        .then(
          (result) => {
            if (keyRef.current === targetKey) {
              updateLazyEntry(setter, dataset, targetKey, { status: "ready", result });
            }
          },
          (error: unknown) => {
            if (keyRef.current === targetKey && signal?.aborted !== true) {
              updateLazyEntry(setter, dataset, targetKey, errorState(error));
            }
          },
        );
    },
    [api, app.id, inputs, keyRef, setLazyMap, setSparkMap, trackerRef],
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
): TreeDataResult {
  const page = usePage();
  const requestKey = useMemo(
    () => `${page.app.id}::${JSON.stringify(page.inputs)}`,
    [page.app.id, page.inputs],
  );
  const needed = useMemo(
    () => driverTreeDatasets(component, expandedIds),
    [component, expandedIds],
  );
  const [lazyMap, setLazyMap] = useState<ReadonlyMap<string, LazyResultState>>(() => new Map());
  const [sparkMap, setSparkMap] = useState<ReadonlyMap<string, LazyResultState>>(() => new Map());
  const trackerRef = useRef<LazyTracker>({
    key: "",
    names: new Set(),
    spark: new Set(),
    controller: null,
  });
  const keyRef = useRef(requestKey);
  const pageDatasetsRef = useRef(page.datasets);
  useTrackerReset(trackerRef, requestKey);

  useEffect(() => {
    keyRef.current = requestKey;
    pageDatasetsRef.current = page.datasets;
  }, [page.datasets, requestKey]);

  const runLazy = useLazyFetchRunner({ trackerRef, keyRef, setLazyMap, setSparkMap });

  useEffect(() => {
    for (const name of needed) {
      if (!pageDatasetsRef.current.has(name) && !trackerRef.current.names.has(name)) {
        trackerRef.current.names.add(name);
        runLazy(name, false);
      }
    }
  }, [needed, requestKey, runLazy]);

  const datasetStates = useMemo(
    () => combineDatasetStates(needed, page.datasets, lazyMap, requestKey),
    [lazyMap, needed, page.datasets, requestKey],
  );
  const sparklines = useMemo(() => activeSparklines(sparkMap, requestKey), [requestKey, sparkMap]);
  const { retryDataset, requestSparkline } = useTreeActions(trackerRef, pageDatasetsRef, runLazy);

  return {
    datasetStates,
    sparklines,
    settled: allSettled(datasetStates),
    retryDataset,
    requestSparkline,
  };
}
