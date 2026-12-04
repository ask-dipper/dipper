// Client state and async fetching for live ad-hoc driver-tree dimension splits.
import type {
  DriverNodeOrigin,
  DriverNodeSplitSpec,
  DriverNodeSplitState,
  SplitDimension,
} from "@dipper/core/browser";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "../../../api.ts";
import { usePage } from "../../../page.ts";

export type DimensionsLoadState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly dimensions: readonly SplitDimension[] }
  | { readonly status: "error"; readonly message: string };

interface ActiveSplitEntry {
  readonly spec: DriverNodeSplitSpec;
  readonly origin: DriverNodeOrigin;
}

interface TreeSplitsBucket {
  readonly appId: string;
  readonly specs: ReadonlyMap<string, ActiveSplitEntry>;
  readonly states: ReadonlyMap<string, DriverNodeSplitState>;
}

const EMPTY_SPECS: ReadonlyMap<string, ActiveSplitEntry> = new Map();
const EMPTY_STATES: ReadonlyMap<string, DriverNodeSplitState> = new Map();

function errorOf(error: unknown): { readonly message: string; readonly code?: string | undefined } {
  if (error instanceof ApiError) {
    return { message: error.message, code: error.code };
  }
  return { message: "Couldn't split by this dimension." };
}

function isDescendantSplit(nodeId: string, ancestorId: string): boolean {
  return nodeId === ancestorId || nodeId.startsWith(`${ancestorId}__split__`);
}

function withoutSubtree<V>(map: ReadonlyMap<string, V>, ancestorId: string): Map<string, V> {
  const next = new Map<string, V>();
  for (const [key, value] of map) {
    if (!isDescendantSplit(key, ancestorId)) {
      next.set(key, value);
    }
  }
  return next;
}

function withBucketState(
  prev: TreeSplitsBucket,
  appId: string,
  nodeId: string,
  nextState: DriverNodeSplitState,
): TreeSplitsBucket {
  const dimension = prev.specs.get(nodeId)?.spec.dimension;
  if (prev.appId !== appId || dimension !== nextState.spec.dimension) {
    return prev;
  }
  const nextStates = new Map(prev.states);
  nextStates.set(nodeId, nextState);
  return { ...prev, states: nextStates };
}

function abortControllers(
  controllers: Map<string, AbortController>,
  predicate: (nodeId: string) => boolean,
): void {
  for (const [id, ctrl] of controllers) {
    if (predicate(id)) {
      ctrl.abort();
      controllers.delete(id);
    }
  }
}

export interface TreeSplitsResult {
  readonly splits: ReadonlyMap<string, DriverNodeSplitState>;
  readonly dimensionsFor: (dataset: string) => DimensionsLoadState | undefined;
  readonly loadDimensions: (dataset: string) => void;
  readonly splitNode: (nodeId: string, spec: DriverNodeSplitSpec, origin: DriverNodeOrigin) => void;
  readonly clearSplit: (nodeId: string) => void;
  readonly retrySplit: (nodeId: string) => void;
}

function useDimensionsCache(appId: string) {
  const { api } = usePage();
  const [cache, setCache] = useState<ReadonlyMap<string, DimensionsLoadState>>(() => new Map());
  const cacheRef = useRef(cache);

  useEffect(() => {
    cacheRef.current = cache;
  }, [cache]);

  const setEntry = useCallback((key: string, value: DimensionsLoadState) => {
    setCache((prev) => {
      const next = new Map(prev);
      next.set(key, value);
      return next;
    });
  }, []);

  const loadDimensions = useCallback(
    (dataset: string) => {
      const listFn = api.listSplitDimensions;
      if (listFn === undefined) {
        return;
      }
      const key = `${appId}::${dataset}`;
      const existing = cacheRef.current.get(key);
      if (existing?.status === "loading" || existing?.status === "ready") {
        return;
      }
      setEntry(key, { status: "loading" });
      void listFn(appId, dataset).then(
        (res) => {
          setEntry(key, { status: "ready", dimensions: res.dimensions });
        },
        (error: unknown) => {
          setEntry(key, { status: "error", message: errorOf(error).message });
        },
      );
    },
    [api, appId, setEntry],
  );

  const dimensionsFor = useCallback(
    (dataset: string): DimensionsLoadState | undefined => cache.get(`${appId}::${dataset}`),
    [appId, cache],
  );

  return { dimensionsFor, loadDimensions };
}

interface FetcherDeps {
  readonly appId: string;
  readonly requestKey: string;
  readonly activeSpecs: ReadonlyMap<string, ActiveSplitEntry>;
  readonly setBucket: React.Dispatch<React.SetStateAction<TreeSplitsBucket>>;
}

interface SplitDispatchArgs {
  readonly appId: string;
  readonly nodeId: string;
  readonly spec: DriverNodeSplitSpec;
  readonly origin: DriverNodeOrigin;
  readonly targetKey: string;
  readonly controllers: Map<string, AbortController>;
  readonly keyRef: React.RefObject<string>;
  readonly api: ReturnType<typeof usePage>["api"];
  readonly inputs: ReturnType<typeof usePage>["inputs"];
  readonly setBucket: React.Dispatch<React.SetStateAction<TreeSplitsBucket>>;
}

function executeSplitFetch({
  appId,
  nodeId,
  spec,
  origin,
  targetKey,
  controllers,
  keyRef,
  api,
  inputs,
  setBucket,
}: SplitDispatchArgs): void {
  abortControllers(controllers, (id) => id === nodeId);
  const controller = new AbortController();
  controllers.set(nodeId, controller);
  setBucket((prev) => {
    const base = prev.appId === appId ? prev : { appId, specs: EMPTY_SPECS, states: EMPTY_STATES };
    const nextStates = withoutSubtree(base.states, nodeId);
    nextStates.set(nodeId, { status: "loading", spec });
    return { ...base, states: nextStates };
  });
  const slice = origin.slice.length === 0 ? undefined : [...origin.slice];
  void api
    .runDataset(appId, origin.dataset, inputs, {
      splitBy: spec.dimension,
      ...(slice === undefined ? {} : { slice }),
      signal: controller.signal,
    })
    .then(
      (result) => {
        if (keyRef.current === targetKey && !controller.signal.aborted) {
          setBucket((prev) =>
            withBucketState(prev, appId, nodeId, { status: "ready", spec, result }),
          );
        }
      },
      (error: unknown) => {
        if (keyRef.current === targetKey && !controller.signal.aborted) {
          const err = errorOf(error);
          setBucket((prev) =>
            withBucketState(prev, appId, nodeId, {
              status: "error",
              spec,
              message: err.message,
              code: err.code,
            }),
          );
        }
      },
    );
}

function useSplitFetcher({ appId, requestKey, activeSpecs, setBucket }: FetcherDeps) {
  const { api, inputs } = usePage();
  const controllersRef = useRef<Map<string, AbortController>>(new Map());
  const keyRef = useRef(requestKey);
  const specsRef = useRef(activeSpecs);
  const apiRef = useRef(api);
  const inputsRef = useRef(inputs);

  useEffect(() => {
    keyRef.current = requestKey;
    specsRef.current = activeSpecs;
    apiRef.current = api;
    inputsRef.current = inputs;
  }, [activeSpecs, api, inputs, requestKey]);

  const runFetch = useCallback(
    (nodeId: string, spec: DriverNodeSplitSpec, origin: DriverNodeOrigin, targetKey: string) => {
      executeSplitFetch({
        appId,
        nodeId,
        spec,
        origin,
        targetKey,
        controllers: controllersRef.current,
        keyRef,
        api: apiRef.current,
        inputs: inputsRef.current,
        setBucket,
      });
    },
    [appId, setBucket],
  );

  useEffect(() => {
    const controllers = controllersRef.current;
    for (const [nodeId, entry] of specsRef.current) {
      runFetch(nodeId, entry.spec, entry.origin, requestKey);
    }
    return () => {
      abortControllers(controllers, () => true);
    };
  }, [requestKey, runFetch]);

  const cancelNode = useCallback((nodeId: string) => {
    abortControllers(controllersRef.current, (id) => isDescendantSplit(id, nodeId));
  }, []);

  const retrySplit = useCallback(
    (nodeId: string) => {
      const entry = specsRef.current.get(nodeId);
      if (entry !== undefined) {
        runFetch(nodeId, entry.spec, entry.origin, keyRef.current);
      }
    },
    [runFetch],
  );

  return { runFetch, cancelNode, retrySplit };
}

export function useTreeSplits(): TreeSplitsResult {
  const { app, inputs } = usePage();
  const appId = app.id;
  const requestKey = useMemo(() => `${appId}::${JSON.stringify(inputs)}`, [appId, inputs]);

  const [bucket, setBucket] = useState<TreeSplitsBucket>(() => ({
    appId,
    specs: EMPTY_SPECS,
    states: EMPTY_STATES,
  }));

  const activeBucket =
    bucket.appId === appId ? bucket : { appId, specs: EMPTY_SPECS, states: EMPTY_STATES };

  const { runFetch, cancelNode, retrySplit } = useSplitFetcher({
    appId,
    requestKey,
    activeSpecs: activeBucket.specs,
    setBucket,
  });

  const splitNode = useCallback(
    (nodeId: string, spec: DriverNodeSplitSpec, origin: DriverNodeOrigin) => {
      setBucket((prev) => {
        const base =
          prev.appId === appId ? prev : { appId, specs: EMPTY_SPECS, states: EMPTY_STATES };
        const nextSpecs = withoutSubtree(base.specs, nodeId);
        nextSpecs.set(nodeId, { spec, origin });
        return { ...base, specs: nextSpecs, states: withoutSubtree(base.states, nodeId) };
      });
      runFetch(nodeId, spec, origin, requestKey);
    },
    [appId, requestKey, runFetch],
  );

  const clearSplit = useCallback(
    (nodeId: string) => {
      cancelNode(nodeId);
      setBucket((prev) =>
        prev.appId !== appId
          ? prev
          : {
              ...prev,
              specs: withoutSubtree(prev.specs, nodeId),
              states: withoutSubtree(prev.states, nodeId),
            },
      );
    },
    [appId, cancelNode],
  );

  const { dimensionsFor, loadDimensions } = useDimensionsCache(appId);

  return {
    splits: activeBucket.states,
    dimensionsFor,
    loadDimensions,
    splitNode,
    clearSplit,
    retrySplit,
  };
}
