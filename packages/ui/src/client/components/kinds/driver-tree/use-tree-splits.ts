// Client state and async fetching for live ad-hoc driver-tree dimension splits.
import type {
  DriverNodeOrigin,
  DriverNodeSplitSpec,
  DriverNodeSplitState,
  SplitDimension,
} from "@dipper/core/browser";
import { useCallback, useEffect, useRef, useState } from "react";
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

const EMPTY_SPECS: TreeSplitsBucket["specs"] = new Map();
const EMPTY_STATES: TreeSplitsBucket["states"] = new Map();

/** The splits of this app: none when the page has moved to another app since. */
function bucketOf(appId: string, bucket?: TreeSplitsBucket): TreeSplitsBucket {
  return bucket?.appId === appId ? bucket : { appId, specs: EMPTY_SPECS, states: EMPTY_STATES };
}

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
  return { ...prev, states: new Map(prev.states).set(nodeId, nextState) };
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
    setCache((prev) => new Map(prev).set(key, value));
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

interface SplitRead extends Pick<ReturnType<typeof usePage>, "api" | "inputs"> {
  readonly signal: AbortSignal;
}

/** A node's dataset, split by a dimension. A failed read is an answer too. */
async function readSplit(
  appId: string,
  { spec, origin }: ActiveSplitEntry,
  { api, inputs, signal }: SplitRead,
): Promise<DriverNodeSplitState> {
  try {
    const result = await api.runDataset(appId, origin.dataset, inputs, {
      splitBy: spec.dimension,
      ...(origin.slice.length === 0 ? {} : { slice: [...origin.slice] }),
      signal,
    });
    return { status: "ready", spec, result };
  } catch (error) {
    return { status: "error", spec, ...errorOf(error) };
  }
}

function useSplitFetcher(
  requestKey: string,
  { appId, specs }: TreeSplitsBucket,
  setBucket: React.Dispatch<React.SetStateAction<TreeSplitsBucket>>,
) {
  const { api, inputs } = usePage();
  const controllersRef = useRef<Map<string, AbortController>>(new Map());
  const specsRef = useRef(specs);
  const apiRef = useRef(api);
  const inputsRef = useRef(inputs);

  useEffect(() => {
    specsRef.current = specs;
    apiRef.current = api;
    inputsRef.current = inputs;
  }, [specs, api, inputs]);

  const runFetch = useCallback(
    (nodeId: string, entry: ActiveSplitEntry) => {
      const controllers = controllersRef.current;
      abortControllers(controllers, (id) => id === nodeId);
      const controller = new AbortController();
      controllers.set(nodeId, controller);
      setBucket((prev) => {
        const base = bucketOf(appId, prev);
        const states = withoutSubtree(base.states, nodeId);
        return { ...base, states: states.set(nodeId, { status: "loading", spec: entry.spec }) };
      });
      const read = { api: apiRef.current, inputs: inputsRef.current, signal: controller.signal };
      void readSplit(appId, entry, read).then((state) => {
        if (!controller.signal.aborted) {
          setBucket((prev) => withBucketState(prev, appId, nodeId, state));
        }
      });
    },
    [appId, setBucket],
  );

  // New inputs read every split again. The cleanup aborts the old reads, so none can answer late.
  useEffect(() => {
    const controllers = controllersRef.current;
    for (const [nodeId, entry] of specsRef.current) {
      runFetch(nodeId, entry);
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
        runFetch(nodeId, entry);
      }
    },
    [runFetch],
  );

  return { runFetch, cancelNode, retrySplit };
}

export function useTreeSplits(requestKey: string): TreeSplitsResult {
  const { app } = usePage();
  const appId = app.id;

  const [bucket, setBucket] = useState(() => bucketOf(appId));
  const activeBucket = bucketOf(appId, bucket);
  const { runFetch, cancelNode, retrySplit } = useSplitFetcher(requestKey, activeBucket, setBucket);

  const splitNode = useCallback(
    (nodeId: string, spec: DriverNodeSplitSpec, origin: DriverNodeOrigin) => {
      setBucket((prev) => {
        const base = bucketOf(appId, prev);
        const specs = withoutSubtree(base.specs, nodeId).set(nodeId, { spec, origin });
        return { ...base, specs, states: withoutSubtree(base.states, nodeId) };
      });
      runFetch(nodeId, { spec, origin });
    },
    [appId, runFetch],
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
